use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, Runtime};
use tauri_plugin_clipboard_manager::ClipboardExt;
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};

use crate::paste;

const POLL_INTERVAL: Duration = Duration::from_millis(250);
const IGNORE_WINDOW: Duration = Duration::from_millis(700);
/// Ventana que cubre el ciclo completo de escritura + pegado + restauración.
const PASTE_IGNORE_WINDOW: Duration = Duration::from_millis(2000);
const EVENT_NAME: &str = "clipboard-mapped";
/// Estado del pegado dual (`PasteStatus`) cada vez que cambia.
const STATUS_EVENT: &str = "clipboard-armed";

/// Atajo que pega el **valor original** mientras hay un mapeo armado.
///
/// `Ctrl+V` no se toca: pega el valor mapeado de forma nativa. Este atajo solo
/// se registra cuando hay algo armado, para no robarle `Ctrl+Shift+V` (pegar
/// como texto plano) al navegador cuando no hay nada que pegar.
const PASTE_SHORTCUT: &str = "Ctrl+Shift+V";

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

/// Estado completo del "pegado dual", para que la interfaz pueda explicar qué
/// está pasando en vez de fallar en silencio.
#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PasteStatus {
    /// Hay un par original↔mapeado listo para pegar.
    pub armed: bool,
    pub original: Option<String>,
    pub mapped: Option<String>,
    /// `Ctrl+Shift+V` quedó registrado en el sistema operativo.
    pub hotkey: bool,
    /// Por qué no se pudo registrar el atajo (si es que falló).
    pub hotkey_error: Option<String>,
    /// Último error al intentar pegar el valor original.
    pub paste_error: Option<String>,
    pub shortcut: String,
}

struct MappingEntry {
    value: String,
    filter_value: String,
}

/// Par listo para pegar: lo que el usuario copió y su reemplazo.
#[derive(Debug, Clone)]
struct Armed {
    original: String,
    mapped: String,
}

#[derive(Default)]
struct WatchState {
    enabled: bool,
    last_text: Option<String>,
    ignore_until: Option<Instant>,
    mappings: Arc<HashMap<String, MappingEntry>>,
    armed: Option<Armed>,
    hotkey_error: Option<String>,
    paste_error: Option<String>,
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

fn build_status(inner: &WatchState) -> PasteStatus {
    let armed = inner.armed.as_ref();
    PasteStatus {
        armed: armed.is_some(),
        original: armed.map(|pair| pair.original.clone()),
        mapped: armed.map(|pair| pair.mapped.clone()),
        hotkey: armed.is_some() && inner.hotkey_error.is_none(),
        hotkey_error: inner.hotkey_error.clone(),
        paste_error: inner.paste_error.clone(),
        shortcut: PASTE_SHORTCUT.to_string(),
    }
}

fn emit_status<R: Runtime>(app: &AppHandle<R>) {
    let status = {
        let state = app.state::<ClipboardWatcher>();
        let inner = state.inner.lock().unwrap();
        build_status(&inner)
    };
    let _ = app.emit(STATUS_EVENT, status);
}

/// Sincroniza el atajo global con el estado "armado" y deja el error a la vista.
fn sync_paste_hotkey<R: Runtime>(app: &AppHandle<R>, armed: bool) {
    let shortcuts = app.global_shortcut();
    let outcome: Result<(), String> = if armed {
        if shortcuts.is_registered(PASTE_SHORTCUT) {
            Ok(())
        } else {
            shortcuts
                .on_shortcut(PASTE_SHORTCUT, |app, _shortcut, event| {
                    if event.state == ShortcutState::Pressed {
                        spawn_original_paste(app);
                    }
                })
                .map_err(|e| {
                    format!(
                        "No se pudo registrar {PASTE_SHORTCUT} ({e}). \
                         La combinación debe estar en uso por otra aplicación."
                    )
                })
        }
    } else {
        if shortcuts.is_registered(PASTE_SHORTCUT) {
            let _ = shortcuts.unregister(PASTE_SHORTCUT);
        }
        Ok(())
    };

    let state = app.state::<ClipboardWatcher>();
    let mut inner = state.inner.lock().unwrap();
    inner.hotkey_error = outcome.err();
}

/// Pega el valor original en la ventana enfocada y deja el portapapeles en el
/// valor mapeado, para que `Ctrl+V` siga dando el reemplazo.
fn perform_original_paste<R: Runtime>(app: &AppHandle<R>) {
    let pair = {
        let state = app.state::<ClipboardWatcher>();
        let mut inner = state.inner.lock().unwrap();
        let Some(pair) = inner.armed.clone() else {
            return;
        };
        // Evita que el hilo de vigilancia vuelva a mapear nuestras escrituras.
        inner.ignore_until = Some(Instant::now() + PASTE_IGNORE_WINDOW);
        inner.paste_error = None;
        pair
    };

    let result = paste::paste_text(app, &pair.original, &pair.mapped);

    // Refresca la caché con lo que haya quedado realmente en el portapapeles.
    let now = app.clipboard().read_text().ok();
    let state = app.state::<ClipboardWatcher>();
    let mut inner = state.inner.lock().unwrap();
    inner.last_text = now.or(Some(pair.mapped.clone()));
    inner.ignore_until = Some(Instant::now() + IGNORE_WINDOW);
    inner.paste_error = result.err();
    drop(inner);
    emit_status(app);
}

fn spawn_original_paste<R: Runtime>(app: &AppHandle<R>) {
    let app = app.clone();
    std::thread::spawn(move || perform_original_paste(&app));
}

pub fn init<R: Runtime>(app: &AppHandle<R>) {
    app.manage(ClipboardWatcher::default());
    let handle = app.clone();
    std::thread::spawn(move || watch_loop(handle));
}

/// Quita el par armado, si lo había, y avisa a la interfaz.
fn disarm<R: Runtime>(app: &AppHandle<R>) {
    let was_armed = {
        let state = app.state::<ClipboardWatcher>();
        let mut inner = state.inner.lock().unwrap();
        inner.armed.take().is_some()
    };
    if was_armed {
        sync_paste_hotkey(app, false);
        emit_status(app);
    }
}

fn arm<R: Runtime>(app: &AppHandle<R>, pair: Armed) {
    let was_armed = {
        let state = app.state::<ClipboardWatcher>();
        let mut inner = state.inner.lock().unwrap();
        let was = inner.armed.is_some();
        inner.armed = Some(pair);
        inner.paste_error = None;
        was
    };
    if !was_armed {
        sync_paste_hotkey(app, true);
    }
    emit_status(app);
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

        let Some(entry) = mappings.get(&normalize(&text)) else {
            // Copia sin mapeo: no hay nada distinto que pegar.
            disarm(&app);
            continue;
        };

        let pair = Armed {
            original: text.clone(),
            mapped: entry.value.clone(),
        };

        if pair.mapped == pair.original {
            disarm(&app);
            continue;
        }

        // El valor mapeado es lo que queda en el portapapeles: Ctrl+V lo pega de
        // forma nativa. El original se conserva para Ctrl+Shift+V.
        if app.clipboard().write_text(pair.mapped.clone()).is_err() {
            continue;
        }

        {
            let state = app.state::<ClipboardWatcher>();
            let mut inner = state.inner.lock().unwrap();
            inner.last_text = Some(pair.mapped.clone());
            inner.ignore_until = Some(Instant::now() + IGNORE_WINDOW);
        }

        arm(&app, pair.clone());

        let _ = app.emit(
            EVENT_NAME,
            MappedPayload {
                input: text,
                output: pair.mapped,
                filter_value: entry.filter_value.clone(),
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
    let was_armed = inner.armed.is_some();
    inner.enabled = enabled;
    inner.mappings = Arc::new(build_mappings(&mappings));
    if !enabled {
        inner.last_text = None;
        inner.ignore_until = None;
        inner.armed = None;
    } else if !was_enabled {
        inner.last_text = current;
        inner.ignore_until = None;
    }
    drop(inner);
    if was_armed && !enabled {
        sync_paste_hotkey(&app, false);
    }
    emit_status(&app);
    Ok(())
}

/// Escribe `text` en el portapapeles.
///
/// Si se pasa `original` y difiere de `text`, el par queda armado para que
/// `Ctrl+Shift+V` pueda devolver el original. Es lo que usan los botones
/// manuales de la estación, para que se comporten igual que el copiado automático.
#[tauri::command]
pub async fn write_clipboard(
    app: AppHandle,
    text: String,
    original: Option<String>,
) -> Result<PasteStatus, String> {
    app.clipboard()
        .write_text(text.clone())
        .map_err(|e| format!("No se pudo escribir el portapapeles: {e}"))?;

    let pair = original
        .map(|o| o.trim().to_string())
        .filter(|o| !o.is_empty() && *o != text)
        .map(|o| Armed {
            original: o,
            mapped: text.clone(),
        });

    {
        let state = app.state::<ClipboardWatcher>();
        let mut inner = state.inner.lock().unwrap();
        inner.last_text = Some(text);
        inner.ignore_until = Some(Instant::now() + IGNORE_WINDOW);
    }

    match pair {
        Some(pair) => arm(&app, pair),
        None => disarm(&app),
    }

    paste_status(app).await
}

/// Pega el valor original en la ventana enfocada (alternativa al atajo).
#[tauri::command]
pub async fn paste_original(app: AppHandle) -> Result<PasteStatus, String> {
    let armed = {
        let state = app.state::<ClipboardWatcher>();
        let inner = state.inner.lock().unwrap();
        inner.armed.is_some()
    };
    if armed {
        spawn_original_paste(&app);
    }
    paste_status(app).await
}

/// Estado del pegado dual, para que la interfaz pueda mostrarlo y diagnosticarlo.
#[tauri::command]
pub async fn paste_status(app: AppHandle) -> Result<PasteStatus, String> {
    let state = app.state::<ClipboardWatcher>();
    let inner = state.inner.lock().unwrap();
    Ok(build_status(&inner))
}
