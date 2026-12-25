import { type ChildProcess } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import { isLinux, pad, run, sleep, spawnHidden } from "./common";

const VIDEO_EXTENSIONS = new Set(["mp4", "mkv", "mov", "flv", "webm", "avi"]);
const SOCKET_WAIT_MS = 3_000;
const IPC_TIMEOUT_MS = 60_000;
const CHILD_EXIT_TIMEOUT_MS = 15_000;

let ipcRequestId = 1;

export interface GsrOptions {
  captureTarget?: string;
  fps?: number;
  codec?: string;
  audioDevices?: string[];
  replaySeconds?: number;
  record?: boolean;
  mixAudioTracks?: boolean;
}

interface GsrStatus {
  available: boolean;
  version: string | null;
  supportsIpc: boolean;
  captureOptions: string[];
  audioDevices: { name: string; description: string }[];
  isWayland: boolean;
  error: string | null;
}

// ---------------------------------------------------------------------------
// Capability checks
// ---------------------------------------------------------------------------

export const gsrSupported = () => isLinux;

const isWayland = () =>
  process.env.XDG_SESSION_TYPE?.toLowerCase() === "wayland" || !!process.env.WAYLAND_DISPLAY;

async function helpText(): Promise<string> {
  const out = await run("gpu-screen-recorder", ["--help"]);
  return `${out.stdout}\n${out.stderr}`;
}

const supportsIpc = () =>
  helpText()
    .then((text) => text.includes("-ipc"))
    .catch(() => false);

async function detectVersion(help: string): Promise<string | null> {
  const out = await run("gpu-screen-recorder", ["--version"]).catch(() => null);
  const version = out?.stdout.trim();
  if (version) return version;

  return (
    help
      .split("\n")
      .map((l) => l.trim())
      .find((l) => l) ?? null
  );
}

export async function gsrCheck(): Promise<GsrStatus> {
  const unavailable = (error: string): GsrStatus => ({
    available: false,
    version: null,
    supportsIpc: false,
    captureOptions: [],
    audioDevices: [],
    isWayland: false,
    error,
  });

  if (!isLinux) return unavailable("GPU Screen Recorder is only supported on Linux");

  let help: string;
  try {
    help = await helpText();
  } catch (e) {
    return unavailable(`Could not run gpu-screen-recorder: ${(e as Error).message}`);
  }

  const captureOut = await run("gpu-screen-recorder", ["--list-capture-options"]).catch(() => null);
  const captureOptions =
    captureOut?.code === 0
      ? captureOut.stdout
          .split("\n")
          .map((l) => l.trim())
          .filter(Boolean)
      : [];

  const audioOut = await run("gpu-screen-recorder", ["--list-audio-devices"]).catch(() => null);
  const audioDevices =
    audioOut?.code === 0
      ? audioOut.stdout.split("\n").flatMap((line) => {
          const sep = line.indexOf("|");
          if (sep === -1) return [];
          return [{ name: line.slice(0, sep).trim(), description: line.slice(sep + 1).trim() }];
        })
      : [];

  return {
    available: true,
    version: await detectVersion(help),
    supportsIpc: help.includes("-ipc"),
    captureOptions,
    audioDevices,
    isWayland: isWayland(),
    error: null,
  };
}

// ---------------------------------------------------------------------------
// Signals
// ---------------------------------------------------------------------------

/** gpu-screen-recorder toggles replay recording on SIGRTMIN, which Node cannot name. */
function sigRtMin(): number {
  const header = (process.report?.getReport() as { header?: { glibcVersionRuntime?: string } })
    ?.header;
  // glibc reserves two real-time signals for itself (SIGRTMIN = 34); musl reserves three.
  return header?.glibcVersionRuntime ? 34 : 35;
}

function signal(pid: number, sig: NodeJS.Signals | number): void {
  if (!isLinux) throw new Error("GPU Screen Recorder is only supported on Linux");
  try {
    process.kill(pid, sig);
  } catch (e) {
    throw new Error((e as Error).message);
  }
}

// ---------------------------------------------------------------------------
// IPC
// ---------------------------------------------------------------------------

function connectWithRetry(socketPath: string): Promise<net.Socket> {
  const deadline = Date.now() + SOCKET_WAIT_MS;

  return new Promise((resolve, reject) => {
    const attempt = () => {
      const socket = net.createConnection(socketPath);
      socket.once("connect", () => resolve(socket));
      socket.once("error", (error) => {
        socket.destroy();
        if (Date.now() >= deadline) {
          reject(new Error(`Could not connect to GPU Screen Recorder IPC socket: ${error.message}`));
        } else {
          setTimeout(attempt, 50);
        }
      });
    };
    attempt();
  });
}

async function sendIpc(socketPath: string, name: string, data?: unknown): Promise<unknown> {
  if (!isLinux) throw new Error("GPU Screen Recorder is only supported on Linux");

  const socket = await connectWithRetry(socketPath);
  socket.setTimeout(IPC_TIMEOUT_MS);

  try {
    const request: Record<string, unknown> = { id: ipcRequestId++, name };
    if (data !== undefined) request.data = data;
    socket.write(`${JSON.stringify(request)}\n`);

    const line = await new Promise<string>((resolve, reject) => {
      const rl = readline.createInterface({ input: socket });
      rl.once("line", (l) => {
        resolve(l); // before close(): its "close" event would otherwise resolve with ""
        rl.close();
      });
      rl.once("close", () => resolve(""));
      socket.once("timeout", () => reject(new Error("GPU Screen Recorder IPC request timed out")));
      socket.once("error", reject);
    });

    if (!line.trim()) throw new Error("GPU Screen Recorder returned an empty IPC response");

    const response = JSON.parse(line) as { result?: string; data?: unknown };
    if (response.result !== "ok") {
      throw new Error(
        typeof response.data === "string" ? response.data : "GPU Screen Recorder IPC request failed",
      );
    }
    return response.data;
  } finally {
    socket.destroy();
  }
}

// ---------------------------------------------------------------------------
// File naming
// ---------------------------------------------------------------------------

const isVideoFile = (file: string) =>
  VIDEO_EXTENSIONS.has(path.extname(file).slice(1).toLowerCase());

const isManagedFile = (file: string, game: string) => path.basename(file).startsWith(`${game}_`);

function sanitizeComponent(value: string): string {
  const sanitized = value
    .replace(/[/\\\0]/g, "-")
    .trim()
    .replace(/^\.+|\.+$/g, "");
  return sanitized || "Unknown Game";
}

/** Renames `<anything>.mp4` to `<game>_DD-MM-YYYY_HH-MM-SS.mp4` so the library can parse it. */
function renameFile(file: string, game: string): void {
  if (isManagedFile(file, game)) return;

  const extension = path.extname(file).slice(1) || "mp4";
  const parent = path.dirname(file);

  for (let offset = 0; offset < 120; offset++) {
    const t = new Date(Date.now() + offset * 1000);
    const stamp =
      `${pad(t.getDate())}-${pad(t.getMonth() + 1)}-${t.getFullYear()}` +
      `_${pad(t.getHours())}-${pad(t.getMinutes())}-${pad(t.getSeconds())}`;
    const target = path.join(parent, `${game}_${stamp}.${extension}`);

    if (fs.existsSync(target)) continue;

    try {
      fs.renameSync(file, target);
    } catch (e) {
      console.error(`Failed to rename GPU Screen Recorder clip ${file}: ${(e as Error).message}`);
    }
    return;
  }
}

function renameSavedFile(line: string, game: string, directories: string[]): void {
  const trimmed = line.trim().replace(/^"+|"+$/g, "");
  if (!trimmed) return;

  const file = path.resolve(trimmed);
  if (!isVideoFile(file) || !fs.existsSync(file) || !fs.statSync(file).isFile()) return;

  const inside = directories.some((dir) => {
    const rel = path.relative(dir, file);
    return rel !== "" && !rel.startsWith("..") && !path.isAbsolute(rel);
  });
  if (!inside) return;

  renameFile(file, game);
}

// ---------------------------------------------------------------------------
// Session
// ---------------------------------------------------------------------------

function buildArgs(
  options: GsrOptions,
  replayDir: string,
  recordingDir: string,
  socketPath: string | null,
): string[] {
  const captureTarget = options.captureTarget?.trim() || "portal";
  const codec = options.codec ?? "auto";
  const audioDevices = options.audioDevices?.length ? options.audioDevices : ["default_output"];
  const replaySeconds = Math.min(86400, Math.max(2, options.replaySeconds ?? 120));

  const args = [
    "-w", captureTarget,
    "-c", "mp4",
    "-f", String(Math.max(1, options.fps ?? 60)),
  ];

  if (codec !== "auto") args.push("-k", codec);

  const devices = audioDevices.map((d) => d.trim()).filter(Boolean);
  if (options.mixAudioTracks ?? true) {
    // "a|b" makes gpu-screen-recorder merge the sources into one track
    if (devices.length) args.push("-a", devices.join("|"));
  } else {
    for (const device of devices) args.push("-a", device);
  }

  args.push(
    "-r", String(replaySeconds),
    "-o", replayDir,
    "-ro", recordingDir,
    "-fallback-cpu-encoding", "yes",
  );

  if (socketPath) args.push("-ipc", socketPath);
  return args;
}

class GsrSession {
  recordingActive = false;
  private exited = false;
  private readonly closed: Promise<void>;

  constructor(
    readonly child: ChildProcess,
    readonly pid: number,
    readonly game: string,
    readonly replayDir: string,
    readonly recordingDir: string,
    readonly ipcPath: string | null,
  ) {
    const lines = readline.createInterface({ input: child.stdout! });
    lines.on("line", (line) =>
      renameSavedFile(line, game, [replayDir, recordingDir]),
    );

    this.closed = new Promise((resolve) => child.once("close", () => resolve()));
    this.closed.then(() => (this.exited = true));
    child.on("error", (e) => console.error("gpu-screen-recorder error:", e.message));
  }

  private ipcAvailable = () => !!this.ipcPath && fs.existsSync(this.ipcPath);

  async startRecording(): Promise<void> {
    if (this.recordingActive) return;

    if (this.ipcPath) {
      try {
        await sendIpc(this.ipcPath, "start-replay-recording");
        this.recordingActive = true;
        return;
      } catch {
        // fall back to the signal below
      }
    }

    signal(this.pid, sigRtMin());
    this.recordingActive = true;
  }

  private async stopRecording(): Promise<void> {
    if (!this.recordingActive) return;
    this.recordingActive = false;

    if (this.ipcAvailable()) {
      await sendIpc(this.ipcPath!, "stop-replay-recording");
      return;
    }
    signal(this.pid, sigRtMin());
  }

  async saveReplay(): Promise<void> {
    if (this.ipcAvailable()) {
      try {
        await sendIpc(this.ipcPath!, "save-replay");
        return;
      } catch {
        // fall back to the signal below
      }
    }
    signal(this.pid, "SIGUSR1");
  }

  async stop(): Promise<void> {
    const errors: string[] = [];

    if (!this.exited) {
      const usedIpc = this.ipcAvailable();

      if (this.recordingActive) {
        try {
          await this.stopRecording();
        } catch (e) {
          errors.push((e as Error).message);
        }
        if (!usedIpc) await sleep(800);
      }

      try {
        if (usedIpc) await sendIpc(this.ipcPath!, "stop");
        else signal(this.pid, "SIGINT");
      } catch (error) {
        if (usedIpc) {
          try {
            signal(this.pid, "SIGINT");
          } catch (signalError) {
            errors.push(`${(error as Error).message}; ${(signalError as Error).message}`);
          }
        } else {
          errors.push((error as Error).message);
        }
      }
    }

    await this.waitForExit();

    // Pick up anything gpu-screen-recorder wrote without announcing it on stdout.
    this.sweep(this.replayDir);
    this.sweep(this.recordingDir);

    if (errors.length) throw new Error(errors.join("; "));
  }

  private async waitForExit(): Promise<void> {
    const timedOut = await Promise.race([
      this.closed.then(() => false),
      sleep(CHILD_EXIT_TIMEOUT_MS).then(() => true),
    ]);

    if (timedOut) {
      this.child.kill("SIGKILL");
      await this.closed;
    }
  }

  private sweep(directory: string): void {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(directory, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = path.join(directory, entry.name);
      if (entry.isFile() && isVideoFile(full)) renameFile(full, this.game);
    }
  }
}

let session: GsrSession | null = null;

const socketPath = () =>
  path.join(process.env.XDG_RUNTIME_DIR || os.tmpdir(), `gaming-viewer-gsr-${process.pid}.sock`);

export async function gsrStartSession({
  gameName,
  gamesDir,
  options,
}: {
  gameName: string;
  gamesDir: string;
  options: GsrOptions;
}): Promise<void> {
  if (!gameName.trim()) throw new Error("Game name is required");

  const game = sanitizeComponent(gameName);
  const gameDir = path.join(gamesDir, game);
  const replayDir = path.join(gameDir, "replays");
  const recordingDir = path.join(gameDir, "recordings");

  try {
    fs.mkdirSync(replayDir, { recursive: true });
  } catch (e) {
    throw new Error(`Failed to create replay directory: ${(e as Error).message}`);
  }
  try {
    fs.mkdirSync(recordingDir, { recursive: true });
  } catch (e) {
    throw new Error(`Failed to create recording directory: ${(e as Error).message}`);
  }

  if (session) throw new Error("A GPU Screen Recorder session is already running");

  const ipcSupported = await supportsIpc();
  const ipcPath = ipcSupported ? socketPath() : null;
  const args = buildArgs(options, replayDir, recordingDir, ipcPath);

  const child = spawnHidden("gpu-screen-recorder", args, { stdio: ["ignore", "pipe", "ignore"] });

  // spawn failures (e.g. ENOENT) are reported asynchronously
  await new Promise<void>((resolve, reject) => {
    child.once("spawn", resolve);
    child.once("error", (e) => reject(new Error(`Failed to start gpu-screen-recorder: ${e.message}`)));
  });

  const pid = child.pid!;
  const created = new GsrSession(child, pid, game, replayDir, recordingDir, ipcPath);
  session = created;

  if (options.record) {
    await sleep(ipcSupported ? 250 : 1500);

    if (session === created) {
      try {
        await created.startRecording();
      } catch (e) {
        session = null;
        await created.stop().catch(() => {});
        throw new Error(`Failed to start full-session recording: ${(e as Error).message}`);
      }
    }
  }
}

export async function gsrStopSession(): Promise<void> {
  const current = session;
  session = null;
  await current?.stop();
}

export async function gsrSaveReplay(): Promise<void> {
  if (!session) throw new Error("No GPU Screen Recorder session is running");
  await session.saveReplay();
}

/** Tray "Save Replay": errors are logged, never thrown. */
export function saveReplayFromTray(): void {
  session?.saveReplay().catch((e) => {
    console.error(`Failed to save GPU Screen Recorder replay: ${(e as Error).message}`);
  });
}

export async function gsrShutdown(): Promise<void> {
  const current = session;
  session = null;
  if (!current) return;

  try {
    await current.stop();
  } catch (e) {
    console.error(`Failed to stop GPU Screen Recorder: ${(e as Error).message}`);
  }
}
