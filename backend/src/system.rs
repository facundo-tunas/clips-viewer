use serde::Serialize;
use std::collections::HashSet;
#[cfg(windows)]
use std::io::Write;
use std::process::Command;
#[cfg(windows)]
use std::process::Stdio;

#[cfg(windows)]
use std::os::windows::process::CommandExt;

pub fn cmd_no_window(program: &str) -> Command {
    #[cfg(windows)]
    {
        let mut cmd = Command::new(program);
        cmd.creation_flags(0x08000000);
        cmd
    }
    #[cfg(not(windows))]
    Command::new(program)
}

#[derive(Serialize)]
pub struct ProcessInfo {
    running_processes: HashSet<String>,
}

pub fn get_running_processes() -> Result<ProcessInfo, String> {
    #[cfg(windows)]
    let output = cmd_no_window("tasklist")
        .output()
        .map_err(|e| format!("Error executing tasklist: {}", e))?;

    #[cfg(not(windows))]
    let output = Command::new("ps")
        .args(["-e", "-o", "comm="])
        .output()
        .map_err(|e| format!("Error executing ps: {}", e))?;

    if !output.status.success() {
        return Err("Failed to get processes".into());
    }

    let processes = String::from_utf8_lossy(&output.stdout);

    #[cfg(windows)]
    let process_set: HashSet<String> = processes
        .lines()
        .skip(3)
        .filter_map(|line| {
            let name = line.get(0..=24)?.trim().to_lowercase();
            Some(name)
        })
        .collect();

    #[cfg(not(windows))]
    let process_set: HashSet<String> = processes
        .lines()
        .filter_map(|line| {
            let name = line.trim().to_lowercase();
            if name.is_empty() {
                None
            } else {
                Some(name)
            }
        })
        .collect();

    Ok(ProcessInfo {
        running_processes: process_set,
    })
}

pub fn get_foreground_window_title() -> Result<String, String> {
    #[cfg(windows)]
    {
        let script = include_str!("../get-window-title.ps1");

        let mut child = cmd_no_window("powershell")
            .arg("-NoProfile")
            .arg("-Command")
            .arg("-")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .spawn()
            .map_err(|e| format!("Failed to spawn PowerShell: {}", e))?;

        if let Some(mut stdin) = child.stdin.take() {
            stdin
                .write_all(script.as_bytes())
                .map_err(|e| format!("Failed to write to stdin: {}", e))?;
        }

        let output = child
            .wait_with_output()
            .map_err(|e| format!("Failed to read output: {}", e))?;

        if !output.status.success() {
            return Err("Failed to get window title".into());
        }

        return Ok(String::from_utf8_lossy(&output.stdout).trim().to_string());
    }

    #[cfg(target_os = "linux")]
    {
        // Wayland / Hyprland
        if std::env::var_os("WAYLAND_DISPLAY").is_some() {
            if let Ok(output) = Command::new("hyprctl")
                .args(["activewindow", "-j"])
                .output()
            {
                if output.status.success() {
                    let window: serde_json::Value = serde_json::from_slice(&output.stdout)
                        .map_err(|e| format!("Failed to parse hyprctl output: {}", e))?;

                    if let Some(title) = window["title"].as_str() {
                        return Ok(title.to_string());
                    }
                }
            }
        }

        // X11
        if std::env::var_os("DISPLAY").is_some() {
            let output = Command::new("xdotool")
                .args(["getactivewindow", "getwindowname"])
                .output()
                .map_err(|e| format!("Failed to run xdotool: {}", e))?;

            if !output.status.success() {
                return Err("xdotool failed to get window title".into());
            }

            return Ok(String::from_utf8_lossy(&output.stdout).trim().to_string());
        }

        Err("Could not determine the active window".into())
    }

    #[cfg(not(any(windows, target_os = "linux")))]
    Err("Active window detection is not supported on this platform".into())
}
