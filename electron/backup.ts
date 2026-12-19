import fs from "node:fs/promises";
import path from "node:path";
import { appDataDir, pad, pathExists, type CommandContext } from "./common";

interface BackupProgress {
  status: string;
  current: number;
  total: number;
  success_count: number;
  failed_count: number;
  current_file: string;
}

async function loadFavourites(): Promise<string[]> {
  const dir = appDataDir();
  await fs.mkdir(dir, { recursive: true }).catch((e) => {
    throw new Error(`Failed to create directory: ${e.message}`);
  });

  let content: string;
  try {
    content = await fs.readFile(path.join(dir, "favourites.json"), "utf8");
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw new Error(`Failed to read favourites file: ${(e as Error).message}`);
  }

  if (!content) return [];
  try {
    return [...new Set(JSON.parse(content) as string[])];
  } catch (e) {
    throw new Error(`Failed to parse favourites: ${(e as Error).message}`);
  }
}

const ymd = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const folderStamp = (d: Date) => `${ymd(d)}_${pad(d.getHours())}-${pad(d.getMinutes())}-${pad(d.getSeconds())}`;
const logStamp = (d: Date) => `${ymd(d)} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;

/** Copies every favourite clip into a timestamped folder, grouped by game. */
export async function backupFavouriteClips(
  { backupDir }: { backupDir: string },
  ctx: CommandContext,
): Promise<string> {
  let favourites: string[];
  try {
    favourites = await loadFavourites();
  } catch (e) {
    throw new Error(`Failed to load favourites: ${(e as Error).message}`);
  }

  if (favourites.length === 0) throw new Error("No favourite clips found to backup");

  const total = favourites.length;
  let successCount = 0;
  const failed: string[] = [];

  const emit = (status: string, current: number, currentFile: string) =>
    ctx.emit("backup-progress", {
      status,
      current,
      total,
      success_count: successCount,
      failed_count: failed.length,
      current_file: currentFile,
    } satisfies BackupProgress);

  emit("Starting backup...", 0, "");

  const stat = await fs.stat(backupDir).catch(() => null);
  if (!stat?.isDirectory()) {
    throw new Error(`Invalid backup directory path: ${backupDir}`);
  }

  const backupFolder = path.join(backupDir, `GameClips_Backup_${folderStamp(new Date())}`);
  try {
    await fs.mkdir(backupFolder, { recursive: true });
  } catch (e) {
    throw new Error(`Failed to create backup folder: ${(e as Error).message}`);
  }

  emit("Created backup folder", 0, "");

  let current = 0;
  for (const clipPath of favourites) {
    current++;
    const fileName = path.basename(clipPath);
    emit("Copying files...", current, fileName);

    if (!(await pathExists(clipPath))) {
      failed.push(clipPath);
      continue;
    }

    // Keep the game folder name so the backup mirrors the library layout.
    const gameName = path.basename(path.dirname(clipPath)) || "Unknown_Game";
    const gameDir = path.join(backupFolder, gameName);

    try {
      await fs.mkdir(gameDir, { recursive: true });
    } catch (e) {
      failed.push(`${clipPath} (Error: ${(e as Error).message})`);
      continue;
    }

    try {
      await fs.copyFile(clipPath, path.join(gameDir, fileName));
      successCount++;
    } catch (e) {
      failed.push(`${clipPath} (Error: ${(e as Error).message})`);
    }

    if (current % 5 === 0 || current === total) {
      emit("Copying files...", current, fileName);
    }
  }

  emit("Creating backup log...", total, "backup_log.txt");

  const now = new Date();
  const log =
    `Backup completed on ${logStamp(now)}\n` +
    `Total favourite clips: ${total}\n` +
    `Successfully backed up: ${successCount}\n` +
    `Failed: ${failed.length}\n\n` +
    `Failed clips:\n${failed.length === 0 ? "None" : failed.join("\n")}`;

  try {
    await fs.writeFile(path.join(backupFolder, "backup_log.txt"), log);
  } catch (e) {
    throw new Error(`Failed to write backup log: ${(e as Error).message}`);
  }

  emit("Backup complete", total, "");

  return (
    `Backup completed successfully!\n` +
    `Location: ${backupFolder}\n` +
    `Total clips: ${total}\n` +
    `Successfully backed up: ${successCount}\n` +
    `Failed: ${failed.length}`
  );
}
