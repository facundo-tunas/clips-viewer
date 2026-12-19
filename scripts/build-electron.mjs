// Bundles the Electron main process and preload script into dist-electron/.
import { build } from "esbuild";

export const electronBuildOptions = {
  entryPoints: { main: "electron/main.ts", preload: "electron/preload.ts" },
  outdir: "dist-electron",
  outExtension: { ".js": ".cjs" },
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node22",
  external: ["electron"],
  sourcemap: true,
  logLevel: "info",
};

if (import.meta.url === `file://${process.argv[1]}`) {
  await build(electronBuildOptions);
}
