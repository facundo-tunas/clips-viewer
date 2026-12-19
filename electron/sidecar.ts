import { app } from "electron";
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { isWindows, type Emit } from "./common";

/**
 * Client for the Rust backend (`backend/`). It is a child process speaking
 * newline-delimited JSON over stdin/stdout; see `backend/src/rpc.rs`.
 */

const BINARY = `gaming-viewer-backend${isWindows ? ".exe" : ""}`;
const SHUTDOWN_TIMEOUT_MS = 20_000;

interface Pending {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  emit?: Emit;
}

type Message =
  | { id: number; event: string; payload: unknown }
  | { id: number; ok: true; value: unknown }
  | { id: number; ok: false; error: string };

function binaryPath(): string {
  if (app.isPackaged) return path.join(process.resourcesPath, "backend", BINARY);

  const target = path.join(app.getAppPath(), "backend", "target");
  const order = process.env.VITE_DEV_SERVER_URL ? ["debug", "release"] : ["release", "debug"];
  for (const profile of order) {
    const candidate = path.join(target, profile, BINARY);
    if (fs.existsSync(candidate)) return candidate;
  }
  throw new Error(`Backend binary not found in ${target}. Run "pnpm build:backend" first.`);
}

class Sidecar {
  private child: ChildProcess | null = null;
  private pending = new Map<number, Pending>();
  private nextId = 1;

  private start(): ChildProcess {
    const child = spawn(binaryPath(), [], {
      stdio: ["pipe", "pipe", "inherit"],
      windowsHide: true,
    });
    this.child = child;

    readline.createInterface({ input: child.stdout! }).on("line", (line) => this.onLine(line));

    // Writing to a dead pipe must not crash the main process.
    child.stdin!.on("error", () => {});

    child.on("error", (error) => this.onExit(child, `Failed to start backend: ${error.message}`));
    child.on("exit", (code, signal) =>
      this.onExit(child, `Backend process exited (${signal ?? code})`),
    );
    return child;
  }

  private onLine(line: string) {
    let message: Message;
    try {
      message = JSON.parse(line);
    } catch {
      console.error("[backend] unexpected output:", line);
      return;
    }

    const pending = this.pending.get(message.id);
    if (!pending) return;

    if ("event" in message) {
      pending.emit?.(message.event, message.payload);
      return;
    }

    this.pending.delete(message.id);
    if (message.ok) pending.resolve(message.value);
    else pending.reject(new Error(message.error));
  }

  private onExit(child: ChildProcess, reason: string) {
    if (this.child !== child) return;
    this.child = null;

    for (const pending of this.pending.values()) pending.reject(new Error(reason));
    this.pending.clear();
  }

  /** Runs a backend command, forwarding any events it emits through `emit`. */
  call(command: string, args: unknown = {}, emit?: Emit): Promise<unknown> {
    return new Promise((resolve, reject) => {
      let child: ChildProcess;
      try {
        child = this.child ?? this.start();
      } catch (error) {
        reject(error);
        return;
      }

      const id = this.nextId++;
      this.pending.set(id, { resolve, reject, emit });
      child.stdin!.write(`${JSON.stringify({ id, cmd: command, args })}\n`);
    });
  }

  /** Stops the recorder, then closes the backend's stdin so it exits. */
  async shutdown(): Promise<void> {
    const child = this.child;
    if (!child) return;

    const exited = new Promise<void>((resolve) => child.once("exit", () => resolve()));
    const timeout = new Promise<void>((resolve) => setTimeout(resolve, SHUTDOWN_TIMEOUT_MS));

    await Promise.race([this.call("gsr_shutdown").catch(() => {}), timeout]);
    child.stdin!.end();
    await Promise.race([exited, new Promise<void>((r) => setTimeout(r, 2_000))]);
    if (child.exitCode === null) child.kill();
  }
}

export const sidecar = new Sidecar();

/** Builds a command handler that forwards to the backend. */
export const forward =
  (command: string) =>
  (args: unknown, ctx: { emit: Emit }) =>
    sidecar.call(command, args, ctx.emit);
