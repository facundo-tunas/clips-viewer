import fs from "node:fs/promises";
import { GB } from "./common";

interface DeletableClip {
  filePath: string;
  isFavourite: boolean;
  date: number;
}

export interface CleanupResult {
  deletedCount: number;
  freedSpaceGb: number;
  totalSizeGb: number;
  deletedPaths: string[];
}

async function sizeOf(file: string): Promise<number | null> {
  try {
    return (await fs.stat(file)).size;
  } catch {
    return null;
  }
}

async function totalBytes(clips: DeletableClip[]) {
  let total = 0;
  for (const clip of clips) total += (await sizeOf(clip.filePath)) ?? 0;
  return total;
}

export async function calculateTotalSize({ clips }: { clips: DeletableClip[] }): Promise<number> {
  return (await totalBytes(clips)) / GB;
}

/** Deletes the oldest non-favourite clips until total size drops under the threshold. */
export async function deleteOlderClips({
  clips,
  thresholdGb,
  deletionEnabled,
}: {
  clips: DeletableClip[];
  thresholdGb: number;
  deletionEnabled: boolean;
}): Promise<CleanupResult> {
  if (!deletionEnabled || clips.length === 0) {
    return { deletedCount: 0, freedSpaceGb: 0, totalSizeGb: 0, deletedPaths: [] };
  }

  let currentSizeGb = (await totalBytes(clips)) / GB;
  if (currentSizeGb < thresholdGb) {
    return { deletedCount: 0, freedSpaceGb: 0, totalSizeGb: currentSizeGb, deletedPaths: [] };
  }

  const candidates = [...clips].sort((a, b) => a.date - b.date).filter((c) => !c.isFavourite);

  const deletedPaths: string[] = [];
  let freed = 0;

  for (const clip of candidates) {
    if (currentSizeGb < thresholdGb) break;

    const bytes = await sizeOf(clip.filePath);
    if (bytes === null) continue;

    try {
      await fs.rm(clip.filePath);
    } catch {
      continue;
    }

    const gb = bytes / GB;
    currentSizeGb -= gb;
    freed += gb;
    deletedPaths.push(clip.filePath);
  }

  return {
    deletedCount: deletedPaths.length,
    freedSpaceGb: freed,
    totalSizeGb: currentSizeGb,
    deletedPaths,
  };
}
