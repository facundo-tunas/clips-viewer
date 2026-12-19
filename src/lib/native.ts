/**
 * Thin wrapper over the Electron preload bridge (`window.native`).
 * Command names and event payloads match what the app used under Tauri.
 */

export function invoke<T = unknown>(
  command: string,
  args?: Record<string, unknown>,
): Promise<T> {
  return window.native.invoke(command, args) as Promise<T>;
}

export async function listen<T = unknown>(
  event: string,
  handler: (event: { payload: T }) => void,
): Promise<() => void> {
  return window.native.listen(event, (payload) =>
    handler({ payload: payload as T }),
  );
}

/** URL the renderer can use in <img>/<video> for a file on disk. */
export const convertFileSrc = (filePath: string): string =>
  `asset://localhost/${encodeURIComponent(filePath)}`;

// --- paths ------------------------------------------------------------------

let appPaths: Promise<{ appDataDir: string; sep: string }> | null = null;

/** `<Documents>/Gaming Viewer` */
export async function appDataDir(): Promise<string> {
  appPaths ??= invoke("app_paths");
  return (await appPaths).appDataDir;
}

export function joinPath(base: string, ...parts: string[]): string {
  const sep = base.includes("\\") ? "\\" : "/";
  return [base.replace(/[\\/]+$/, ""), ...parts].join(sep);
}

// --- filesystem -------------------------------------------------------------

export const readTextFile = (path: string) =>
  invoke<string>("fs_read_text", { path });

export const writeTextFile = (path: string, contents: string) =>
  invoke("fs_write_text", { path, contents });

export const exists = (path: string) => invoke<boolean>("fs_exists", { path });

export const mkdir = (path: string) => invoke("fs_mkdir", { path });

export const rename = (from: string, to: string) =>
  invoke("fs_rename", { from, to });

export const remove = (path: string) => invoke("fs_remove", { path });

// --- dialogs + window -------------------------------------------------------

export const selectDirectory = (title?: string) =>
  invoke<string | null>("select_directory", { title });

export const appWindow = {
  minimize: () => invoke("window_minimize"),
  hide: () => invoke("window_hide"),
  maximize: () => invoke("window_maximize"),
  unmaximize: () => invoke("window_unmaximize"),
  isMaximized: () => invoke<boolean>("window_is_maximized"),
  close: () => invoke("window_close"),
};
