mod backup;
mod clips;
mod delete;
mod gsr;

use std::collections::HashSet;
use tauri::menu::MenuBuilder;
use tauri::menu::MenuItemBuilder;
use tauri::tray::TrayIconBuilder;
use tauri::Manager;

use serde::Serialize;
#[cfg(windows)]
use std::io::Write;
use std::io::{BufRead, BufReader};
use std::process::{Command, Stdio};

use tauri::Emitter;
use tauri::Window;

pub use backup::backup_favourite_clips;
pub use clips::get_all_clips;
pub use clips::get_new_clips_since;

#[cfg(windows)]
use std::os::windows::process::CommandExt;

fn cmd_no_window(program: &str) -> Command {
    #[cfg(windows)]
    {
        let mut cmd = Command::new(program);
        cmd.creation_flags(0x08000000);
        cmd
    }
    #[cfg(not(windows))]
    Command::new(program)
}

#[derive(serde::Serialize)]
struct ProcessInfo {
    running_processes: HashSet<String>,
}

#[tauri::command]
async fn get_running_processes() -> Result<ProcessInfo, String> {
    tokio::task::spawn_blocking(|| {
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
    })
    .await
    .map_err(|e| format!("Join error: {}", e))?
}

#[tauri::command]
async fn get_foreground_window_title() -> Result<String, String> {
    #[cfg(windows)]
    let result = {
        let script = include_str!("../scripts/get-window-title.ps1");

        tokio::task::spawn_blocking(move || {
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

            Ok(String::from_utf8_lossy(&output.stdout).trim().to_string())
        })
        .await
        .map_err(|e| format!("Join error: {}", e))?
    };

    #[cfg(target_os = "linux")]
    let result = {
        tokio::task::spawn_blocking(|| {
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
        })
        .await
        .map_err(|e| format!("Join error: {}", e))?
    };

    result
}

#[tauri::command]
fn open_file_explorer(path: String) -> Result<(), String> {
    #[cfg(windows)]
    {
        Command::new("explorer")
            .arg("/select,")
            .arg(&path)
            .spawn()
            .map_err(|e| format!("Failed to open file explorer: {}", e))?;
    }

    #[cfg(not(windows))]
    {
        let parent = std::path::Path::new(&path)
            .parent()
            .ok_or("No parent directory")?;
        Command::new("xdg-open")
            .arg(parent.to_str().unwrap())
            .spawn()
            .map_err(|e| format!("Failed to open file manager: {}", e))?;
    }

    Ok(())
}

#[tauri::command]
async fn create_clip(
    input_file: String,
    start_time: String,
    end_time: String,
    output_file: String,
    mix_audio_tracks: bool,
    window: Window,
) -> Result<String, String> {
    println!("Starting create_clip function"); // Log function start

    #[derive(Serialize, Clone)]
    struct ClipProgress {
        main_text: String,
        progress_text: String,
        progress: Option<u8>,
        is_complete: bool,
    }

    println!("Parsing time values"); // Log parsing step
    let start_seconds = parse_time_to_seconds(&start_time)?;
    let end_seconds = parse_time_to_seconds(&end_time)?;
    let total_duration = end_seconds - start_seconds;

    println!("Starting FFmpeg process"); // Log process creation
    let args = build_clip_args(
        &input_file,
        &start_time,
        &end_time,
        &output_file,
        mix_audio_tracks,
    );
    let mut child = cmd_no_window("ffmpeg")
        .args(&args)
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| {
            println!("Failed to spawn FFmpeg: {}", e); // Log spawn error
            e.to_string()
        })?;

    println!("Getting stderr handle"); // Log stderr capture
    let stderr = child.stderr.take().ok_or("Failed to capture stderr")?;
    let reader = BufReader::new(stderr);

    println!("Starting to process FFmpeg output"); // Log processing start
    for line in reader.lines() {
        if let Ok(log) = line {
            if log.contains("out_time=") {
                if let Some(time_pos) = log.find("out_time=") {
                    let time_str = &log[time_pos + 9..].trim();
                    let processed_seconds =
                        parse_time_to_seconds(time_str).unwrap_or(start_seconds);
                    let progress =
                        (((processed_seconds - start_seconds) / total_duration) * 100.0) as u8;
                    let is_complete = log.contains("progress=end");

                    let progress_update = ClipProgress {
                        main_text: "Processing clip...".to_string(),
                        progress_text: format!(
                            "{}/{}",
                            format_time_from_seconds(processed_seconds - start_seconds),
                            format_time_from_seconds(total_duration)
                        ),
                        progress: Some(progress),
                        is_complete,
                    };

                    if let Err(e) = window.emit("clip-progress", progress_update) {
                        println!("Failed to emit progress event: {}", e); // Log emission failure
                    }
                }
            }
        }
    }

    println!("Waiting for FFmpeg process to complete"); // Log wait step
    let output = child.wait().map_err(|e| e.to_string())?;

    if output.success() {
        println!("FFmpeg process completed successfully"); // Log success
        let completion_update = ClipProgress {
            main_text: "Clip created successfully".to_string(),
            progress_text: format!(
                "{}/{}",
                format_time_from_seconds(total_duration),
                format_time_from_seconds(total_duration)
            ),
            progress: Some(100),
            is_complete: true,
        };

        if let Err(e) = window.emit("clip-progress", completion_update) {
            println!("Failed to emit completion event: {}", e); // Log final emission
        }

        Ok("Clip created successfully".to_string())
    } else {
        println!("FFmpeg process failed"); // Log failure
        Err("FFmpeg failed to process the clip".to_string())
    }
}
fn count_audio_streams(path: &str) -> Result<usize, String> {
    let output = cmd_no_window("ffprobe")
        .args([
            "-v",
            "error",
            "-select_streams",
            "a",
            "-show_entries",
            "stream=index",
            "-of",
            "csv=p=0",
            path,
        ])
        .output()
        .map_err(|e| e.to_string())?;

    if !output.status.success() {
        return Err(String::from_utf8_lossy(&output.stderr).to_string());
    }

    Ok(String::from_utf8_lossy(&output.stdout)
        .lines()
        .filter(|line| !line.trim().is_empty())
        .count())
}

fn build_clip_args(
    input_file: &str,
    start_time: &str,
    end_time: &str,
    output_file: &str,
    mix_audio_tracks: bool,
) -> Vec<String> {
    let mut args: Vec<String> = vec![
        "-ss".to_string(),
        start_time.to_string(),
        "-to".to_string(),
        end_time.to_string(),
        "-i".to_string(),
        input_file.to_string(),
    ];

    if mix_audio_tracks {
        if let Ok(audio_count) = count_audio_streams(input_file) {
            if audio_count >= 2 {
                let inputs: String = (0..audio_count)
                    .map(|i| format!("[0:a:{i}]"))
                    .collect::<Vec<_>>()
                    .concat();

                args.push("-filter_complex".to_string());
                args.push(format!("{inputs}amix=inputs={audio_count}[aout]"));
                args.push("-map".to_string());
                args.push("0:v".to_string());
                args.push("-map".to_string());
                args.push("[aout]".to_string());
                args.push("-c:v".to_string());
                args.push("copy".to_string());
                args.push("-c:a".to_string());
                args.push("aac".to_string());
                args.push("-movflags".to_string());
                args.push("+faststart".to_string());
                args.push("-progress".to_string());
                args.push("pipe:2".to_string());
                args.push("-nostats".to_string());
                args.push(output_file.to_string());
                return args;
            }
        }
    }

    args.push("-c".to_string());
    args.push("copy".to_string());
    args.push("-movflags".to_string());
    args.push("+faststart".to_string());
    args.push("-progress".to_string());
    args.push("pipe:2".to_string());
    args.push("-nostats".to_string());
    args.push(output_file.to_string());
    args
}

fn parse_time_to_seconds(time_str: &str) -> Result<f64, String> {
    let parts: Vec<&str> = time_str.split(':').collect();
    if parts.len() == 3 {
        let hours: f64 = parts[0].parse::<f64>().map_err(|e| e.to_string())?;
        let minutes: f64 = parts[1].parse::<f64>().map_err(|e| e.to_string())?;
        let seconds: f64 = parts[2].parse::<f64>().map_err(|e| e.to_string())?;
        Ok(hours * 3600.0 + minutes * 60.0 + seconds)
    } else if parts.len() == 2 {
        let minutes: f64 = parts[0].parse::<f64>().map_err(|e| e.to_string())?;
        let seconds: f64 = parts[1].parse::<f64>().map_err(|e| e.to_string())?;
        Ok(minutes * 60.0 + seconds)
    } else {
        Err("Invalid time format".to_string())
    }
}

fn format_time_from_seconds(total_seconds: f64) -> String {
    let hours = (total_seconds / 3600.0).floor() as u32;
    let minutes = ((total_seconds % 3600.0) / 60.0).floor() as u32;
    let seconds = (total_seconds % 60.0).floor() as u32;
    format!("{:02}:{:02}:{:02}", hours, minutes, seconds)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    #[cfg(target_os = "linux")]
    std::env::set_var("WEBKIT_DISABLE_DMABUF_RENDERER", "1");

    tauri::Builder::default()
        .manage(gsr::GsrState::default())
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            /* system tray setup */

            let quit = MenuItemBuilder::new("Quit").id("quit").build(app).unwrap();
            let hide = MenuItemBuilder::new("Hide").id("hide").build(app).unwrap();
            let show = MenuItemBuilder::new("Show").id("show").build(app).unwrap();
            let reload = MenuItemBuilder::new("Reload")
                .id("reload")
                .build(app)
                .unwrap();
            let save_replay = MenuItemBuilder::new("Save Replay")
                .id("save-replay")
                .build(app)
                .unwrap();
            let menu = MenuBuilder::new(app)
                .items(&[&quit, &hide, &show, &reload, &save_replay])
                .build()
                .unwrap();

            let _window = app.get_webview_window("main").unwrap();

            let _ = TrayIconBuilder::new()
                .tooltip("Gaming Viewer")
                .icon(app.default_window_icon().unwrap().clone())
                .menu(&menu)
                // events handling here
                .on_menu_event(|app, event| match event.id().as_ref() {
                    "quit" => {
                        gsr::shutdown(app.state::<gsr::GsrState>().inner());
                        app.exit(0)
                    }
                    "save-replay" => {
                        gsr::save_replay_from_state(app.state::<gsr::GsrState>().inner())
                    }
                    "hide" => {
                        dbg!("menu item hide clicked");
                        let window = app.get_webview_window("main").unwrap();
                        window.hide().unwrap();
                    }
                    "show" => {
                        dbg!("menu item show clicked");
                        let window = app.get_webview_window("main").unwrap();
                        window.show().unwrap();
                    }
                    "reload" => {
                        dbg!("menu item reload clicked");
                        let window = app.get_webview_window("main").unwrap();
                        window.eval("window.location.reload()").unwrap();
                    }
                    _ => {}
                })
                .build(app);

            Ok(())
        })
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_shell::init())
        .invoke_handler(tauri::generate_handler![
            get_all_clips,
            create_clip,
            get_running_processes,
            get_foreground_window_title,
            open_file_explorer,
            delete::calculate_total_size,
            delete::delete_older_clips,
            backup_favourite_clips,
            get_new_clips_since,
            gsr::gsr_check,
            gsr::gsr_supported,
            gsr::gsr_start_session,
            gsr::gsr_stop_session,
            gsr::gsr_save_replay,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
