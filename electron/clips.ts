import fs from "node:fs/promises";
import path from "node:path";
import { appDataDir, formatLocal, formatUtc, pathExists, run, type CommandContext } from "./common";

export interface ClipInfo {
  game: string;
  name: string;
  filePath: string;
  formattedDate: string;
  date: number;
  isFavourite: boolean;
  thumbnail: string;
  videoDuration: number;
  newClip: boolean;
}

interface ClipsResult {
  favouritesSet: string[];
  allClips: ClipInfo[];
}

interface VideoDurationCache {
  duration: number;
  file_size: number;
  modified_time: number;
}

interface ClipLoadProgress {
  main_text: string;
  progress_text: string;
  progress: number;
  is_complete: boolean;
}

function daysInMonth(year: number, month: number) {
  return new Date(year, month, 0).getDate();
}

/** Parses `..._DD-MM-YYYY_HH-MM-SS.ext` (or MM-DD-YYYY) as local time into a unix timestamp. */
export function parseDateFromFilename(filename: string): number | null {
  const parts = filename.split("_");
  if (parts.length < 2) return null;

  const datePart = parts[parts.length - 2];
  const timePart = parts[parts.length - 1].split(".")[0];
  const match = /^(\d{1,2})-(\d{1,2})-(\d{1,4})$/.exec(datePart);
  const time = /^(\d{1,2})-(\d{1,2})-(\d{1,2})$/.exec(timePart);
  if (!match || !time) return null;

  const [first, second, year] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const [h, mi, s] = [Number(time[1]), Number(time[2]), Number(time[3])];
  if (h > 23 || mi > 59 || s > 59) return null;

  // DD-MM-YYYY first, then MM-DD-YYYY.
  for (const [day, month] of [
    [first, second],
    [second, first],
  ]) {
    if (month >= 1 && month <= 12 && day >= 1 && day <= daysInMonth(year, month)) {
      return Math.floor(new Date(year, month - 1, day, h, mi, s).getTime() / 1000);
    }
  }
  return null;
}

const extractTitleFromFilename = (filename: string) => filename.split("_")[0];

async function loadFavourites(): Promise<Set<string>> {
  const dir = appDataDir();
  await fs.mkdir(dir, { recursive: true }).catch((e) => {
    throw new Error(`Failed to create directory: ${e.message}`);
  });
  const file = path.join(dir, "favourites.json");

  let content: string;
  try {
    content = await fs.readFile(file, "utf8");
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") {
      await fs.writeFile(file, JSON.stringify([], null, 2)).catch((err) => {
        throw new Error(`Failed to create favourites file: ${err.message}`);
      });
      return new Set();
    }
    throw new Error(`Failed to read favourites file: ${(e as Error).message}`);
  }

  if (!content) return new Set();
  try {
    return new Set(JSON.parse(content) as string[]);
  } catch (e) {
    throw new Error(`Failed to parse favourites: ${(e as Error).message}`);
  }
}

async function getVideoDuration(file: string): Promise<number> {
  const out = await run("ffprobe", [
    "-v", "error",
    "-show_entries", "format=duration",
    "-of", "default=noprint_wrappers=1:nokey=1",
    file,
  ]);
  if (out.code !== 0) throw new Error(out.stderr);
  const duration = Number(out.stdout.trim());
  if (!Number.isFinite(duration)) throw new Error(`invalid float literal: "${out.stdout.trim()}"`);
  return duration;
}

export async function getCachedVideoDuration(file: string): Promise<number> {
  const dataDir = path.join(appDataDir(), "video_data");
  await fs.mkdir(dataDir, { recursive: true });
  const cachePath = path.join(dataDir, `${path.parse(file).name}.json`);

  const stat = await fs.stat(file).catch((e) => {
    throw new Error(`Failed to get video metadata: ${e.message}`);
  });
  const size = stat.size;
  const modified = Math.floor(stat.mtimeMs / 1000);

  try {
    const cached = JSON.parse(await fs.readFile(cachePath, "utf8")) as VideoDurationCache;
    if (cached.file_size === size && cached.modified_time === modified) {
      return cached.duration;
    }
  } catch {
    // missing or unreadable cache: recompute
  }

  const duration = await getVideoDuration(file);
  const cache: VideoDurationCache = { duration, file_size: size, modified_time: modified };
  await fs.writeFile(cachePath, JSON.stringify(cache, null, 2)).catch((e) => {
    throw new Error(`Failed to write cache file: ${e.message}`);
  });
  return duration;
}

async function generateThumbnailIfMissing(file: string): Promise<string> {
  const thumbDir = path.join(appDataDir(), "thumbnails");
  await fs.mkdir(thumbDir, { recursive: true });
  const thumbPath = path.join(thumbDir, `${path.parse(file).name}.jpg`);

  if (await pathExists(thumbPath)) return thumbPath;

  const seek = ((await getCachedVideoDuration(file)) / 2).toFixed(3);
  const out = await run("ffmpeg", [
    "-loglevel", "error",
    "-ss", seek,
    "-i", file,
    "-frames:v", "1",
    "-vf", "scale=640:-1",
    "-c:v", "libwebp",
    "-lossless", "0",
    "-compression_level", "6",
    "-q:v", "75",
    "-y", thumbPath,
  ]);
  if (out.code !== 0) throw new Error(`ffmpeg failed for ${file}`);
  return thumbPath;
}

async function processFileEntry(file: string, fileName: string) {
  const name = extractTitleFromFilename(fileName);

  let unixTimestamp: number;
  let formattedDate: string;
  const parsed = parseDateFromFilename(fileName);
  if (parsed !== null) {
    unixTimestamp = parsed;
    formattedDate = formatLocal(new Date(parsed * 1000));
  } else {
    const stat = await fs.stat(file);
    unixTimestamp = Math.floor(stat.mtimeMs / 1000);
    // The Tauri build formatted the mtime fallback in UTC; kept as-is.
    formattedDate = formatUtc(stat.mtime);
  }

  const thumbnail = await generateThumbnailIfMissing(file);
  const videoDuration = await getCachedVideoDuration(file);
  return { file, name, unixTimestamp, formattedDate, thumbnail, videoDuration };
}

async function countFiles(dir: string): Promise<number> {
  let count = 0;
  for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) count += await countFiles(path.join(dir, entry.name));
    else count++;
  }
  return count;
}

export async function getAllClips(
  { dirPath }: { dirPath: string },
  ctx: CommandContext,
): Promise<ClipsResult> {
  const emit = (p: ClipLoadProgress) => ctx.emit("clip-loading-progress", p);

  emit({
    main_text: "Initializing clip loading...",
    progress_text: "Scanning directories...",
    progress: 0,
    is_complete: false,
  });

  const totalFiles = await countFiles(dirPath);
  const favourites = await loadFavourites();
  const allClips: ClipInfo[] = [];
  let processed = 0;

  const walk = async (dir: string, game: string | null): Promise<void> => {
    for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);

      if (entry.isDirectory()) {
        await walk(full, game ?? entry.name);
      } else if (game !== null) {
        processed++;
        emit({
          main_text: "Loading clips...",
          progress_text: `Processing ${game} (${processed}/${totalFiles})`,
          progress: totalFiles > 0 ? Math.floor((processed / totalFiles) * 100) : 0,
          is_complete: processed >= totalFiles,
        });

        const info = await processFileEntry(full, entry.name);
        allClips.push({
          game,
          name: info.name,
          filePath: full,
          formattedDate: info.formattedDate,
          date: info.unixTimestamp,
          isFavourite: favourites.has(full),
          thumbnail: info.thumbnail,
          videoDuration: info.videoDuration,
          newClip: false,
        });
      }
    }
  };

  await walk(dirPath, null);
  allClips.sort((a, b) => b.date - a.date);

  emit({
    main_text: `Loaded ${allClips.length} clips successfully!`,
    progress_text: `Completed (${processed}/${totalFiles})`,
    progress: 100,
    is_complete: true,
  });

  return { favouritesSet: [...favourites], allClips };
}

export async function getNewClipsSince({
  dir,
  sinceTimestamp,
}: {
  dir: string;
  sinceTimestamp: number;
}): Promise<ClipInfo[]> {
  const clips: ClipInfo[] = [];

  const walk = async (current: string, game: string | null): Promise<void> => {
    for (const entry of await fs.readdir(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name);

      if (entry.isDirectory()) {
        await walk(full, game ?? entry.name);
      } else if (game !== null) {
        const info = await processFileEntry(full, entry.name);
        if (info.unixTimestamp > sinceTimestamp) {
          clips.push({
            game,
            name: info.name,
            filePath: full,
            formattedDate: info.formattedDate,
            date: info.unixTimestamp,
            isFavourite: false,
            thumbnail: info.thumbnail,
            videoDuration: info.videoDuration,
            newClip: true,
          });
        }
      }
    }
  };

  await walk(dir, null);
  clips.sort((a, b) => b.date - a.date);
  return clips;
}
