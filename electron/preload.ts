import { contextBridge, ipcRenderer, type IpcRendererEvent } from "electron";

/** Events the main process is allowed to push to the renderer. */
const EVENTS = new Set(["clip-progress", "clip-loading-progress", "backup-progress"]);

type InvokeResult = { ok: true; value: unknown } | { ok: false; error: string };

const pending = new Map<number, (result: InvokeResult) => void>();
let nextId = 1;

ipcRenderer.on("native:result", (_event, id: number, result: InvokeResult) => {
  pending.get(id)?.(result);
  pending.delete(id);
});

contextBridge.exposeInMainWorld("native", {
  invoke(command: string, args?: Record<string, unknown>) {
    return new Promise((resolve, reject) => {
      const id = nextId++;
      pending.set(id, (result) => (result.ok ? resolve(result.value) : reject(new Error(result.error))));
      ipcRenderer.send("native:invoke", id, command, args);
    });
  },

  listen(event: string, handler: (payload: unknown) => void) {
    if (!EVENTS.has(event)) throw new Error(`Unknown event: ${event}`);

    const listener = (_event: IpcRendererEvent, payload: unknown) => handler(payload);
    ipcRenderer.on(event, listener);
    return () => {
      ipcRenderer.removeListener(event, listener);
    };
  },
});
