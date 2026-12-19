import { execFile, spawn, type SpawnOptions } from "node:child_process";
import { app, type BrowserWindow } from "electron";
import path from "node:path";

/** Matches Tauri's `productName`; user data lives in `<Documents>/<APP_NAME>`. */
export const APP_NAME = "Gaming Viewer";

export const appDataDir = () => path.join(app.getPath("documents"), APP_NAME);

export const isLinux = process.platform === "linux";
export const isWindows = process.platform === "win32";

export type Emit = (channel: string, payload: unknown) => void;

export interface CommandContext {
  /** Sends an event to the window that issued the command. */
  emit: Emit;
  /** The window that issued the command, if it still exists. */
  window: BrowserWindow | null;
}

export interface RunResult {
  code: number;
  stdout: string;
  stderr: string;
}

/**
 * Runs a program to completion and captures its output. Never rejects for a
 * non-zero exit; it only rejects when the program cannot be started.
 */
export function run(
  program: string,
  args: string[],
  options: { input?: string; maxBuffer?: number } = {},
): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    const child = execFile(
      program,
      args,
      {
        windowsHide: true,
        encoding: "utf8",
        maxBuffer: options.maxBuffer ?? 64 * 1024 * 1024,
      },
      (error, stdout, stderr) => {
        if (error && typeof (error as NodeJS.ErrnoException).code !== "number") {
          reject(error);
          return;
        }
        resolve({
          code: error ? ((error as NodeJS.ErrnoException).code as unknown as number) : 0,
          stdout,
          stderr,
        });
      },
    );

    if (options.input !== undefined) {
      child.stdin?.end(options.input);
    }
  });
}

export function spawnHidden(program: string, args: string[], options: SpawnOptions = {}) {
  return spawn(program, args, { windowsHide: true, ...options });
}

export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export const errorMessage = (error: unknown) =>
  error instanceof Error ? error.message : String(error);

export async function pathExists(p: string): Promise<boolean> {
  const { access } = await import("node:fs/promises");
  try {
    await access(p);
    return true;
  } catch {
    return false;
  }
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const pad = (n: number) => String(n).padStart(2, "0");

/** "%d %b %Y, %H:%M" in local time. */
export function formatLocal(date: Date): string {
  return `${pad(date.getDate())} ${MONTHS[date.getMonth()]} ${date.getFullYear()}, ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** "%d %b %Y, %H:%M" in UTC. */
export function formatUtc(date: Date): string {
  return `${pad(date.getUTCDate())} ${MONTHS[date.getUTCMonth()]} ${date.getUTCFullYear()}, ${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}`;
}

export const GB = 1024 * 1024 * 1024;
export { pad };
