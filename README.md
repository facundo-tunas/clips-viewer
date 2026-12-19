![clipsViewer](https://github.com/user-attachments/assets/3bea25d1-92a8-4771-b519-ce0c739a709b)
<img width="1900" height="1025" alt="clipsViewerDark" src="https://github.com/user-attachments/assets/b6222ce8-5a46-4698-b300-597d992ce88a" />
<img width="1900" height="1025" alt="image" src="https://github.com/user-attachments/assets/33595775-8be9-4f77-9f3a-4ec81cd4776b" />


## Development

Gaming Viewer is an Electron app: a React + Vite renderer, a thin TypeScript main process in `electron/`, and a Rust backend in `backend/`. The backend is the original Tauri command code, run as a sidecar process that Electron talks to over JSON lines on stdin/stdout (protocol documented in `backend/src/rpc.rs`). Rust is required to build it.

```sh
pnpm install
pnpm dev            # Vite dev server + Electron
pnpm build          # renderer + main process + Rust backend (release)
pnpm build:backend  # Rust backend only
pnpm start          # run the production bundle
pnpm dist           # installers via electron-builder (output in release/)
pnpm build:pacman   # Arch package; then `pnpm install:pacman`
```

`ffmpeg` and `ffprobe` must be on your `PATH`. On Linux, `gpu-screen-recorder` is optional (recording), plus `xdotool` on X11 or `hyprctl` on Hyprland for game window detection.
