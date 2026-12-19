import { shell } from "electron";
import { isLinux, isWindows, run } from "./common";

/** Same script the Tauri build piped into PowerShell. */
const WINDOWS_TITLE_SCRIPT = `
Add-Type @"
using System;
using System.Runtime.InteropServices;
using System.Text;

public class APIFuncs {
    [DllImport("user32.dll", CharSet = CharSet.Auto, SetLastError = true)]
    public static extern int GetWindowText(IntPtr hwnd, StringBuilder lpString, int cch);

    [DllImport("user32.dll", SetLastError = true, CharSet = CharSet.Auto)]
    public static extern IntPtr GetForegroundWindow();

    [DllImport("user32.dll", SetLastError = true, CharSet = CharSet.Auto)]
    public static extern int GetWindowTextLength(IntPtr hWnd);
}
"@

$h = [APIFuncs]::GetForegroundWindow()
$len = [APIFuncs]::GetWindowTextLength($h)
$sb = New-Object System.Text.StringBuilder ($len + 1)
[APIFuncs]::GetWindowText($h, $sb, $sb.Capacity) | Out-Null
$sb.ToString()
`;

export async function getRunningProcesses(): Promise<{ running_processes: string[] }> {
  const names = new Set<string>();

  if (isWindows) {
    const out = await run("tasklist", []).catch((e) => {
      throw new Error(`Error executing tasklist: ${e.message}`);
    });
    if (out.code !== 0) throw new Error("Failed to get processes");

    // Fixed-width table: three header lines, image name in the first 25 columns.
    for (const line of out.stdout.split(/\r?\n/).slice(3)) {
      if (line.length < 25) continue;
      names.add(line.slice(0, 25).trim().toLowerCase());
    }
  } else {
    const out = await run("ps", ["-e", "-o", "comm="]).catch((e) => {
      throw new Error(`Error executing ps: ${e.message}`);
    });
    if (out.code !== 0) throw new Error("Failed to get processes");

    for (const line of out.stdout.split("\n")) {
      const name = line.trim().toLowerCase();
      if (name) names.add(name);
    }
  }

  return { running_processes: [...names] };
}

export async function getForegroundWindowTitle(): Promise<string> {
  if (isWindows) {
    const out = await run("powershell", ["-NoProfile", "-Command", "-"], {
      input: WINDOWS_TITLE_SCRIPT,
    }).catch((e) => {
      throw new Error(`Failed to spawn PowerShell: ${e.message}`);
    });
    if (out.code !== 0) throw new Error("Failed to get window title");
    return out.stdout.trim();
  }

  if (isLinux) {
    // Wayland / Hyprland
    if (process.env.WAYLAND_DISPLAY) {
      const out = await run("hyprctl", ["activewindow", "-j"]).catch(() => null);
      if (out && out.code === 0) {
        try {
          const title = JSON.parse(out.stdout)?.title;
          if (typeof title === "string") return title;
        } catch (e) {
          throw new Error(`Failed to parse hyprctl output: ${(e as Error).message}`);
        }
      }
    }

    // X11
    if (process.env.DISPLAY) {
      const out = await run("xdotool", ["getactivewindow", "getwindowname"]).catch((e) => {
        throw new Error(`Failed to run xdotool: ${e.message}`);
      });
      if (out.code !== 0) throw new Error("xdotool failed to get window title");
      return out.stdout.trim();
    }

    throw new Error("Could not determine the active window");
  }

  throw new Error("Active window detection is not supported on this platform");
}

export function openFileExplorer({ path }: { path: string }): void {
  shell.showItemInFolder(path);
}
