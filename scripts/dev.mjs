// Starts the Vite dev server, bundles the Electron main process and launches Electron.
import { spawn, spawnSync } from "node:child_process";
import { build } from "esbuild";
import electron from "electron";
import { createServer } from "vite";
import { electronBuildOptions } from "./build-electron.mjs";

await build(electronBuildOptions);

// Debug build of the Rust backend sidecar.
const cargo = spawnSync("cargo", ["build", "--manifest-path", "backend/Cargo.toml"], {
  stdio: "inherit",
});
if (cargo.status !== 0) process.exit(cargo.status ?? 1);

const server = await createServer();
await server.listen();
const url = server.resolvedUrls?.local[0];
if (!url) throw new Error("Vite dev server did not report a URL");

const child = spawn(String(electron), ["."], {
  stdio: "inherit",
  env: { ...process.env, VITE_DEV_SERVER_URL: url.replace(/\/$/, "") },
});

const shutdown = async (code) => {
  await server.close();
  process.exit(code ?? 0);
};

child.on("exit", shutdown);
process.on("SIGINT", () => child.kill("SIGINT"));
process.on("SIGTERM", () => child.kill("SIGTERM"));
