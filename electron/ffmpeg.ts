import readline from "node:readline";
import { run, spawnHidden, type CommandContext } from "./common";

interface ClipProgress {
  main_text: string;
  progress_text: string;
  progress: number;
  is_complete: boolean;
}

/** Accepts `HH:MM:SS(.fff)` or `MM:SS(.fff)`; returns null when malformed. */
export function parseTimeToSeconds(time: string): number | null {
  const parts = time.split(":").map((p) => (p.trim() === "" ? NaN : Number(p)));
  if (parts.some(Number.isNaN)) return null;
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  return null;
}

function formatTimeFromSeconds(seconds: number): string {
  const total = Math.max(0, seconds);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(Math.floor(total / 3600))}:${p(Math.floor((total % 3600) / 60))}:${p(Math.floor(total % 60))}`;
}

async function countAudioStreams(file: string): Promise<number> {
  const out = await run("ffprobe", [
    "-v", "error",
    "-select_streams", "a",
    "-show_entries", "stream=index",
    "-of", "csv=p=0",
    file,
  ]);
  if (out.code !== 0) throw new Error(out.stderr);
  return out.stdout.split("\n").filter((l) => l.trim()).length;
}

async function buildClipArgs(
  input: string,
  start: string,
  end: string,
  output: string,
  mixAudioTracks: boolean,
): Promise<string[]> {
  const args = ["-ss", start, "-to", end, "-i", input];
  const tail = ["-movflags", "+faststart", "-progress", "pipe:2", "-nostats", output];

  if (mixAudioTracks) {
    const audioCount = await countAudioStreams(input).catch(() => 0);
    if (audioCount >= 2) {
      const inputs = Array.from({ length: audioCount }, (_, i) => `[0:a:${i}]`).join("");
      args.push(
        "-filter_complex", `${inputs}amix=inputs=${audioCount}[aout]`,
        "-map", "0:v",
        "-map", "[aout]",
        "-c:v", "copy",
        "-c:a", "aac",
        ...tail,
      );
      return args;
    }
  }

  // without -map, ffmpeg keeps only one audio track
  args.push("-map", "0:v", "-map", "0:a?", "-c", "copy", ...tail);
  return args;
}

export async function createClip(
  {
    inputFile,
    startTime,
    endTime,
    outputFile,
    mixAudioTracks,
  }: {
    inputFile: string;
    startTime: string;
    endTime: string;
    outputFile: string;
    mixAudioTracks: boolean;
  },
  ctx: CommandContext,
): Promise<string> {
  const startSeconds = parseTimeToSeconds(startTime);
  const endSeconds = parseTimeToSeconds(endTime);
  if (startSeconds === null || endSeconds === null) throw new Error("Invalid time format");
  const totalDuration = endSeconds - startSeconds;

  const args = await buildClipArgs(inputFile, startTime, endTime, outputFile, mixAudioTracks);
  const child = spawnHidden("ffmpeg", args, { stdio: ["ignore", "ignore", "pipe"] });

  const exit = new Promise<number | null>((resolve, reject) => {
    child.once("error", reject);
    child.once("close", resolve);
  });

  const lines = readline.createInterface({ input: child.stderr! });
  lines.on("line", (line) => {
    const idx = line.indexOf("out_time=");
    if (idx === -1) return;

    // `out_time` counts from the start of the output file, i.e. already relative to the cut.
    const processed = parseTimeToSeconds(line.slice(idx + 9).trim()) ?? 0;
    const percent = Math.floor((processed / totalDuration) * 100);

    ctx.emit("clip-progress", {
      main_text: "Processing clip...",
      progress_text: `${formatTimeFromSeconds(processed)}/${formatTimeFromSeconds(totalDuration)}`,
      progress: Number.isFinite(percent) ? Math.min(100, Math.max(0, percent)) : 0,
      is_complete: line.includes("progress=end"),
    } satisfies ClipProgress);
  });

  const code = await exit;
  if (code !== 0) throw new Error("FFmpeg failed to process the clip");

  ctx.emit("clip-progress", {
    main_text: "Clip created successfully",
    progress_text: `${formatTimeFromSeconds(totalDuration)}/${formatTimeFromSeconds(totalDuration)}`,
    progress: 100,
    is_complete: true,
  } satisfies ClipProgress);

  return "Clip created successfully";
}
