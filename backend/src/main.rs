//! Gaming Viewer backend sidecar. Electron's main process spawns this binary and
//! talks to it over stdin/stdout; see `rpc.rs` for the protocol.

mod backup;
mod clips;
mod delete;
mod ffmpeg;
mod gsr;
mod rpc;
mod system;

use rpc::Window;
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::io::BufRead;
use std::panic::{catch_unwind, AssertUnwindSafe};
use std::sync::Arc;
use std::thread;

/// Name of the per-user data folder inside Documents.
pub const APP_NAME: &str = "Gaming Viewer";

#[derive(Deserialize)]
struct Request {
    id: u64,
    cmd: String,
    #[serde(default)]
    args: Value,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct DirArgs {
    dir_path: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct NewClipsArgs {
    dir: String,
    since_timestamp: i64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct CreateClipArgs {
    input_file: String,
    start_time: String,
    end_time: String,
    output_file: String,
    mix_audio_tracks: bool,
}

#[derive(Deserialize)]
struct ClipsArgs {
    clips: Vec<delete::ClipInfo>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct DeleteArgs {
    clips: Vec<delete::ClipInfo>,
    threshold_gb: f64,
    deletion_enabled: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct BackupArgs {
    backup_dir: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct GsrStartArgs {
    game_name: String,
    games_dir: String,
    options: gsr::GsrOptions,
}

fn parse<T: DeserializeOwned>(args: Value) -> Result<T, String> {
    serde_json::from_value(args).map_err(|e| format!("Invalid arguments: {}", e))
}

fn to_value<T: Serialize>(value: T) -> Result<Value, String> {
    serde_json::to_value(value).map_err(|e| e.to_string())
}

fn dispatch(
    cmd: &str,
    args: Value,
    window: Window,
    gsr_state: &gsr::GsrState,
) -> Result<Value, String> {
    match cmd {
        "get_all_clips" => {
            let a: DirArgs = parse(args)?;
            to_value(clips::get_all_clips(a.dir_path, window)?)
        }
        "get_new_clips_since" => {
            let a: NewClipsArgs = parse(args)?;
            to_value(clips::get_new_clips_since(a.dir, a.since_timestamp)?)
        }
        "create_clip" => {
            let a: CreateClipArgs = parse(args)?;
            to_value(ffmpeg::create_clip(
                a.input_file,
                a.start_time,
                a.end_time,
                a.output_file,
                a.mix_audio_tracks,
                window,
            )?)
        }
        "get_running_processes" => to_value(system::get_running_processes()?),
        "get_foreground_window_title" => to_value(system::get_foreground_window_title()?),
        "calculate_total_size" => {
            let a: ClipsArgs = parse(args)?;
            to_value(delete::calculate_total_size(a.clips)?)
        }
        "delete_older_clips" => {
            let a: DeleteArgs = parse(args)?;
            to_value(delete::delete_older_clips(
                a.clips,
                a.threshold_gb,
                a.deletion_enabled,
            )?)
        }
        "backup_favourite_clips" => {
            let a: BackupArgs = parse(args)?;
            to_value(backup::backup_favourite_clips(window, a.backup_dir)?)
        }
        "gsr_supported" => to_value(gsr::gsr_supported()),
        "gsr_check" => to_value(gsr::gsr_check()?),
        "gsr_start_session" => {
            let a: GsrStartArgs = parse(args)?;
            to_value(gsr::gsr_start_session(
                gsr_state,
                a.game_name,
                a.games_dir,
                a.options,
            )?)
        }
        "gsr_stop_session" => to_value(gsr::gsr_stop_session(gsr_state)?),
        "gsr_save_replay" => to_value(gsr::gsr_save_replay(gsr_state)?),
        // Sent by Electron before it exits so the recorder can finalise its files.
        "gsr_shutdown" => {
            gsr::shutdown(gsr_state);
            Ok(Value::Null)
        }
        other => Err(format!("Unknown command: {}", other)),
    }
}

fn main() {
    let gsr_state = Arc::new(gsr::GsrState::default());

    for line in std::io::stdin().lock().lines().map_while(Result::ok) {
        if line.trim().is_empty() {
            continue;
        }

        let request: Request = match serde_json::from_str(&line) {
            Ok(request) => request,
            Err(e) => {
                eprintln!("Ignoring malformed request: {}", e);
                continue;
            }
        };

        // Commands run concurrently (a clip export must not block other calls).
        let state = Arc::clone(&gsr_state);
        thread::spawn(move || {
            let Request { id, cmd, args } = request;

            let result = catch_unwind(AssertUnwindSafe(|| {
                dispatch(&cmd, args, Window::new(id), &state)
            }))
            .unwrap_or_else(|_| Err(format!("Backend panicked while running {}", cmd)));

            rpc::reply(id, result);
        });
    }

    // stdin closed: Electron is gone, so don't leave the recorder running.
    gsr::shutdown(&gsr_state);
}
