//! Wire protocol between Electron's main process and this sidecar.
//!
//! One JSON object per line. stdin carries requests, stdout carries responses
//! and events. Nothing else may be written to stdout (use `eprintln!` for logs).
//!
//!   -> {"id": 7, "cmd": "get_all_clips", "args": {"dirPath": "..."}}
//!   <- {"id": 7, "event": "clip-loading-progress", "payload": {...}}   (zero or more)
//!   <- {"id": 7, "ok": true, "value": ...}  |  {"id": 7, "ok": false, "error": "..."}

use serde::Serialize;
use serde_json::{json, Value};
use std::io::Write;

fn write_line(value: Value) {
    // `Stdout` is line-buffered and its lock is process-wide, so each line is atomic.
    let mut out = std::io::stdout().lock();
    let _ = writeln!(out, "{}", value);
}

pub fn reply(id: u64, result: Result<Value, String>) {
    write_line(match result {
        Ok(value) => json!({ "id": id, "ok": true, "value": value }),
        Err(error) => json!({ "id": id, "ok": false, "error": error }),
    });
}

pub trait Emitter {
    fn emit<S: Serialize>(&self, event: &str, payload: S) -> Result<(), String>;
}

/// Handle for pushing events to the window that issued a request.
#[derive(Clone)]
pub struct Window {
    request_id: u64,
}

impl Window {
    pub fn new(request_id: u64) -> Self {
        Self { request_id }
    }
}

impl Emitter for Window {
    fn emit<S: Serialize>(&self, event: &str, payload: S) -> Result<(), String> {
        let payload = serde_json::to_value(payload).map_err(|e| e.to_string())?;
        write_line(json!({ "id": self.request_id, "event": event, "payload": payload }));
        Ok(())
    }
}
