import { app, BrowserWindow, dialog, ipcMain, Menu, nativeImage, Tray, type IpcMainEvent } from "electron";
import fsSync from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { backupFavouriteClips } from "./backup";
import { getAllClips, getNewClipsSince } from "./clips";
import { APP_NAME, appDataDir, errorMessage, isLinux, type CommandContext } from "./common";
import { calculateTotalSize, deleteOlderClips } from "./delete";
import { createClip } from "./ffmpeg";
import {
  gsrCheck,
  gsrSaveReplay,
  gsrShutdown,
  gsrStartSession,
  gsrStopSession,
  gsrSupported,
  saveReplayFromTray,
} from "./gsr";
import { APP_SCHEME, registerAppProtocol, registerAssetProtocol, registerSchemes } from "./protocol";
import { getForegroundWindowTitle, getRunningProcesses, openFileExplorer } from "./system";

const DEV_SERVER_URL = process.env.VITE_DEV_SERVER_URL;
const APP_URL = `${APP_SCHEME}://bundle/index.html`;

app.setName(APP_NAME);
registerSchemes();

function hardwareAccelerationEnabled(): boolean {
  try {
    const settingsPath = path.join(app.getPath("documents"), APP_NAME, "settings.json");
    const parsed = JSON.parse(fsSync.readFileSync(settingsPath, "utf8")) as {
      hardwareAcceleration?: unknown;
    };
    return parsed.hardwareAcceleration !== false;
  } catch {
    return true;
  }
}

if (!hardwareAccelerationEnabled()) {
  app.disableHardwareAcceleration();
}

if (isLinux) {
  // Use native Wayland when the session is Wayland, X11 otherwise.
  app.commandLine.appendSwitch("ozone-platform-hint", "auto");
}

let mainWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let quitting = false;

// ---------------------------------------------------------------------------
// Commands callable from the renderer (the equivalent of Tauri's invoke handlers)
// ---------------------------------------------------------------------------

type Handler = (args: any, ctx: CommandContext) => unknown;

const commands: Record<string, Handler> = {
  // clips
  get_all_clips: getAllClips,
  get_new_clips_since: getNewClipsSince,
  create_clip: createClip,
  calculate_total_size: calculateTotalSize,
  delete_older_clips: deleteOlderClips,
  backup_favourite_clips: backupFavouriteClips,

  // system
  get_running_processes: getRunningProcesses,
  get_foreground_window_title: getForegroundWindowTitle,
  open_file_explorer: openFileExplorer,

  // gpu-screen-recorder
  gsr_check: gsrCheck,
  gsr_supported: gsrSupported,
  gsr_start_session: gsrStartSession,
  gsr_stop_session: gsrStopSession,
  gsr_save_replay: gsrSaveReplay,

  // app + filesystem
  app_paths: () => ({ appDataDir: appDataDir(), sep: path.sep }),
  fs_read_text: ({ path: p }: { path: string }) => fs.readFile(p, "utf8"),
  fs_write_text: ({ path: p, contents }: { path: string; contents: string }) =>
    fs.writeFile(p, contents),
  fs_exists: async ({ path: p }: { path: string }) =>
    fs.access(p).then(
      () => true,
      () => false,
    ),
  fs_mkdir: async ({ path: p }: { path: string }) => {
    await fs.mkdir(p, { recursive: true });
  },
  fs_rename: ({ from, to }: { from: string; to: string }) => fs.rename(from, to),
  fs_remove: ({ path: p }: { path: string }) => fs.rm(p),

  // dialogs
  select_directory: async ({ title }: { title?: string }, ctx) => {
    const options = { title, properties: ["openDirectory" as const] };
    const result = ctx.window
      ? await dialog.showOpenDialog(ctx.window, options)
      : await dialog.showOpenDialog(options);
    return result.canceled ? null : (result.filePaths[0] ?? null);
  },

  // window controls
  window_minimize: (_a, ctx) => ctx.window?.minimize(),
  window_hide: (_a, ctx) => ctx.window?.hide(),
  window_maximize: (_a, ctx) => ctx.window?.maximize(),
  window_unmaximize: (_a, ctx) => ctx.window?.unmaximize(),
  window_is_maximized: (_a, ctx) => ctx.window?.isMaximized() ?? false,
  window_close: (_a, ctx) => ctx.window?.close(),
};

function isTrustedSender(event: IpcMainEvent): boolean {
  const url = event.senderFrame?.url ?? "";
  return DEV_SERVER_URL ? url.startsWith(DEV_SERVER_URL) : url.startsWith(`${APP_SCHEME}://bundle/`);
}

/**
 * Replies travel over the same channel as progress events (rather than
 * `ipcMain.handle`) so the renderer always sees a command's events before its result.
 */
ipcMain.on("native:invoke", async (event, id: number, command: string, args: unknown) => {
  const reply = (result: unknown) => {
    if (!event.sender.isDestroyed()) event.sender.send("native:result", id, result);
  };

  if (!isTrustedSender(event)) return reply({ ok: false, error: "Untrusted sender" });

  const handler = Object.hasOwn(commands, command) ? commands[command] : undefined;
  if (!handler) return reply({ ok: false, error: `Unknown command: ${command}` });

  const ctx: CommandContext = {
    emit: (channel, payload) => {
      if (!event.sender.isDestroyed()) event.sender.send(channel, payload);
    },
    window: BrowserWindow.fromWebContents(event.sender),
  };

  try {
    reply({ ok: true, value: (await handler(args ?? {}, ctx)) ?? null });
  } catch (error) {
    console.error(`[${command}]`, error);
    reply({ ok: false, error: errorMessage(error) });
  }
});

// ---------------------------------------------------------------------------
// Window + tray
// ---------------------------------------------------------------------------

const resourcePath = (file: string) =>
  app.isPackaged ? path.join(process.resourcesPath, file) : path.join(app.getAppPath(), "build", file);

function createWindow() {
  const window = new BrowserWindow({
    title: APP_NAME,
    frame: false,
    icon: resourcePath("icon.png"),
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    },
  });
  mainWindow = window;
  window.on("closed", () => {
    if (mainWindow === window) mainWindow = null;
  });

  if (DEV_SERVER_URL) {
    window.loadURL(DEV_SERVER_URL);
    window.webContents.on("before-input-event", (event, input) => {
      if (input.type === "keyDown" && (input.key === "F12" || (input.control && input.shift && input.key.toLowerCase() === "i"))) {
        window.webContents.toggleDevTools();
        event.preventDefault();
      }
    });
  } else {
    window.loadURL(APP_URL);
  }

  // Links never navigate the app window.
  window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
}

function createTray() {
  tray = new Tray(nativeImage.createFromPath(resourcePath("tray.png")));
  tray.setToolTip(APP_NAME);

  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: "Quit", click: () => app.quit() },
      { label: "Hide", click: () => mainWindow?.hide() },
      { label: "Show", click: () => mainWindow?.show() },
      { label: "Reload", click: () => mainWindow?.webContents.reload() },
      { label: "Save Replay", click: () => saveReplayFromTray() },
    ]),
  );
}

app.whenReady().then(() => {
  registerAssetProtocol();
  if (!DEV_SERVER_URL) registerAppProtocol(path.join(app.getAppPath(), "dist"));

  Menu.setApplicationMenu(null);
  createWindow();
  createTray();

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("window-all-closed", () => app.quit());

// Stop gpu-screen-recorder before exiting so it can finalise its files.
app.on("before-quit", (event) => {
  if (quitting) return;
  event.preventDefault();
  quitting = true;
  gsrShutdown().finally(() => app.exit(0));
});
