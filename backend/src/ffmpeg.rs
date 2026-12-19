use crate::rpc::{Emitter, Window};
use crate::system::cmd_no_window;
use serde::Serialize;
use std::io::{BufRead, BufReader};
use std::process::Stdio;

#[derive(Serialize, Clone)]
struct ClipProgress {
    main_text: String,
    progress_text: String,
    progress: Option<u8>,
    is_complete: bool,
}

pub fn create_clip(
    input_file: String,
    start_time: String,
    end_time: String,
    output_file: String,
    mix_audio_tracks: bool,
    window: Window,
) -> Result<String, String> {
    let start_seconds = parse_time_to_seconds(&start_time)?;
    let end_seconds = parse_time_to_seconds(&end_time)?;
    let total_duration = end_seconds - start_seconds;

    let args = build_clip_args(
        &input_file,
        &start_time,
        &end_time,
        &output_file,
        mix_audio_tracks,
    );
    let mut child = cmd_no_window("ffmpeg")
        .args(&args)
        .stdout(Stdio::null())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| {
            eprintln!("Failed to spawn FFmpeg: {}", e);
            e.to_string()
        })?;

    let stderr = child.stderr.take().ok_or("Failed to capture stderr")?;

    for log in BufReader::new(stderr).lines().map_while(Result::ok) {
        if let Some(time_pos) = log.find("out_time=") {
            let time_str = log[time_pos + 9..].trim();
            // `out_time` counts from the start of the output file, so it is already
            // relative to the cut (it must not be offset by the start time).
            let processed_seconds = parse_time_to_seconds(time_str).unwrap_or(0.0);
            let progress = ((processed_seconds / total_duration) * 100.0) as u8;
            let is_complete = log.contains("progress=end");

            let update = ClipProgress {
                main_text: "Processing clip...".to_string(),
                progress_text: format!(
                    "{}/{}",
                    format_time_from_seconds(processed_seconds),
                    format_time_from_seconds(total_duration)
                ),
                progress: Some(progress),
                is_complete,
            };

            if let Err(e) = window.emit("clip-progress", update) {
                eprintln!("Failed to emit progress event: {}", e);
            }
        }
    }

    let status = child.wait().map_err(|e| e.to_string())?;

    if status.success() {
        let completion = ClipProgress {
            main_text: "Clip created successfully".to_string(),
            progress_text: format!(
                "{}/{}",
                format_time_from_seconds(total_duration),
                format_time_from_seconds(total_duration)
            ),
            progress: Some(100),
            is_complete: true,
        };

        if let Err(e) = window.emit("clip-progress", completion) {
            eprintln!("Failed to emit completion event: {}", e);
        }

        Ok("Clip created successfully".to_string())
    } else {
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

    let tail = ["-movflags", "+faststart", "-progress", "pipe:2", "-nostats"];

    if mix_audio_tracks {
        if let Ok(audio_count) = count_audio_streams(input_file) {
            if audio_count >= 2 {
                let inputs: String = (0..audio_count).map(|i| format!("[0:a:{i}]")).collect();

                args.extend(
                    [
                        "-filter_complex",
                        &format!("{inputs}amix=inputs={audio_count}[aout]"),
                        "-map",
                        "0:v",
                        "-map",
                        "[aout]",
                        "-c:v",
                        "copy",
                        "-c:a",
                        "aac",
                    ]
                    .map(String::from),
                );
                args.extend(tail.map(String::from));
                args.push(output_file.to_string());
                return args;
            }
        }
    }

    args.extend(["-c", "copy"].map(String::from));
    args.extend(tail.map(String::from));
    args.push(output_file.to_string());
    args
}

fn parse_time_to_seconds(time_str: &str) -> Result<f64, String> {
    let parts: Vec<&str> = time_str.split(':').collect();
    let num = |s: &str| s.parse::<f64>().map_err(|e| e.to_string());

    match parts.len() {
        3 => Ok(num(parts[0])? * 3600.0 + num(parts[1])? * 60.0 + num(parts[2])?),
        2 => Ok(num(parts[0])? * 60.0 + num(parts[1])?),
        _ => Err("Invalid time format".to_string()),
    }
}

fn format_time_from_seconds(total_seconds: f64) -> String {
    let hours = (total_seconds / 3600.0).floor() as u32;
    let minutes = ((total_seconds % 3600.0) / 60.0).floor() as u32;
    let seconds = (total_seconds % 60.0).floor() as u32;
    format!("{:02}:{:02}:{:02}", hours, minutes, seconds)
}
