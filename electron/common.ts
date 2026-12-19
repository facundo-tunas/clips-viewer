import { app, type BrowserWindow } from "electron";
import path from "node:path";

/** Matches the sidecar's `APP_NAME`; user data lives in `<Documents>/<APP_NAME>`. */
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

export const errorMessage = (error: unknown) =>
  error instanceof Error ? error.message : String(error);
