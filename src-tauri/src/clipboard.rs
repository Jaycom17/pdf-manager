use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, Runtime};
use tauri_plugin_clipboard_manager::ClipboardExt;

const POLL_INTERVAL: Duration = Duration::from_millis(250);
const IGNORE_WINDOW: Duration = Duration::from_millis(700);
const EVENT_NAME: &str = "clipboard-mapped";

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ClipboardMapping {
    pub filter_value: String,
    pub value: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct MappedPayload {
    input: String,
    output: String,
    filter_value: String,
}

struct MappingEntry {
    value: String,
    filter_value: String,
}

struct WatchState {
    enabled: bool,
    last_text: Option<String>,
    ignore_until: Option<Instant>,
    mappings: Arc<HashMap<String, MappingEntry>>,
}

impl Default for WatchState {
    fn default() -> Self {
        Self {
            enabled: false,
            last_text: None,
            ignore_until: None,
            mappings: Arc::new(HashMap::new()),
        }
    }
}

#[derive(Clone, Default)]
pub struct ClipboardWatcher {
    inner: Arc<Mutex<WatchState>>,
}

fn normalize(value: &str) -> String {
    value.trim().to_lowercase()
}

fn build_mappings(entries: &[ClipboardMapping]) -> HashMap<String, MappingEntry> {
    let mut map: HashMap<String, MappingEntry> = HashMap::new();
    for entry in entries {
        let filter_value = entry.filter_value.trim().to_string();
        let value = entry.value.clone();
        if filter_value.is_empty() || value.trim().is_empty() {
            continue;
        }
        map.entry(normalize(&filter_value))
            .or_insert(MappingEntry { value, filter_value });
    }
    map
}

pub fn init<R: Runtime>(app: &AppHandle<R>) {
    app.manage(ClipboardWatcher::default());
    let handle = app.clone();
    std::thread::spawn(move || watch_loop(handle));
}

fn watch_loop<R: Runtime>(app: AppHandle<R>) {
    loop {
        std::thread::sleep(POLL_INTERVAL);

        let (enabled, last_text, ignore_until, mappings) = {
            let state = app.state::<ClipboardWatcher>();
            let inner = state.inner.lock().unwrap();
            (
                inner.enabled,
                inner.last_text.clone(),
                inner.ignore_until,
                inner.mappings.clone(),
            )
        };

        if !enabled {
            continue;
        }

        let text = match app.clipboard().read_text() {
            Ok(text) => text,
            Err(_) => continue,
        };

        if last_text.as_deref() == Some(text.as_str()) {
            continue;
        }

        let is_own_write = ignore_until.map(|until| Instant::now() < until).unwrap_or(false);

        {
            let state = app.state::<ClipboardWatcher>();
            state.inner.lock().unwrap().last_text = Some(text.clone());
        }

        if is_own_write {
            continue;
        }

        let (output, filter_value) = match mappings.get(&normalize(&text)) {
            Some(entry) => (entry.value.clone(), entry.filter_value.clone()),
            None => continue,
        };

        if output == text {
            continue;
        }

        if app.clipboard().write_text(output.clone()).is_err() {
            continue;
        }

        {
            let state = app.state::<ClipboardWatcher>();
            let mut inner = state.inner.lock().unwrap();
            inner.last_text = Some(output.clone());
            inner.ignore_until = Some(Instant::now() + IGNORE_WINDOW);
        }

        let _ = app.emit(
            EVENT_NAME,
            MappedPayload {
                input: text,
                output,
                filter_value,
            },
        );
    }
}

#[tauri::command]
pub async fn configure_clipboard_watch(
    app: AppHandle,
    enabled: bool,
    mappings: Vec<ClipboardMapping>,
) -> Result<(), String> {
    let current = app.clipboard().read_text().ok();
    let state = app.state::<ClipboardWatcher>();
    let mut inner = state.inner.lock().unwrap();
    let was_enabled = inner.enabled;
    inner.enabled = enabled;
    inner.mappings = Arc::new(build_mappings(&mappings));
    if !enabled {
        inner.last_text = None;
        inner.ignore_until = None;
    } else if !was_enabled {
        inner.last_text = current;
        inner.ignore_until = None;
    }
    Ok(())
}

#[tauri::command]
pub async fn write_clipboard(app: AppHandle, text: String) -> Result<(), String> {
    app.clipboard()
        .write_text(text.clone())
        .map_err(|e| e.to_string())?;
    let state = app.state::<ClipboardWatcher>();
    let mut inner = state.inner.lock().unwrap();
    inner.last_text = Some(text);
    inner.ignore_until = Some(Instant::now() + IGNORE_WINDOW);
    Ok(())
}
