//! Inyección de texto en la ventana que tenga el foco.
//!
//! El webview de Tauri no puede escribir dentro de otras aplicaciones, así que
//! cuando el usuario pulsa el atajo global de "pegar valor original" hay que
//! mandar el texto a la ventana ajena.
//!
//! Hay dos caminos, y se elige según el contenido:
//!
//! - **Texto corto de una sola línea** → se "teclea" con `SendInput` unicode.
//!   No toca el portapapeles, así que `Ctrl+V` sigue dando el valor mapeado y
//!   no hay ninguna carrera por restaurarlo.
//! - **Texto multilínea o largo** → el clásico swap del portapapeles: escribir,
//!   enviar Ctrl+V y volver al valor anterior. Para multilínea hay que pegar de
//!   verdad, porque teclear `\r` haría cosas distintas según la app destino.

use std::time::Duration;

use tauri_plugin_clipboard_manager::ClipboardExt;

/// Espera antes de restaurar el portapapeles, para dejar tiempo a la
/// aplicación destino a leerlo.
const RESTORE_DELAY: Duration = Duration::from_millis(400);

/// Límite para considerar un texto "corto" y teclearlo en vez de pegarlo.
const MAX_TYPED_CHARS: usize = 128;

fn is_typed_directly(text: &str) -> bool {
    !text.contains('\n') && !text.contains('\r') && text.chars().count() <= MAX_TYPED_CHARS
}

#[cfg(windows)]
mod win {
    use windows::Win32::UI::Input::KeyboardAndMouse::{
        SendInput, INPUT, INPUT_0, INPUT_KEYBOARD, KEYBDINPUT, KEYBD_EVENT_FLAGS, KEYEVENTF_KEYUP,
        KEYEVENTF_UNICODE, VIRTUAL_KEY, VK_CONTROL, VK_V,
    };

    fn key(vk: VIRTUAL_KEY, up: bool) -> INPUT {
        INPUT {
            r#type: INPUT_KEYBOARD,
            Anonymous: INPUT_0 {
                ki: KEYBDINPUT {
                    wVk: vk,
                    wScan: 0,
                    dwFlags: if up { KEYEVENTF_KEYUP } else { KEYBD_EVENT_FLAGS(0) },
                    time: 0,
                    dwExtraInfo: 0,
                },
            },
        }
    }

    fn unicode(scan: u16, up: bool) -> INPUT {
        INPUT {
            r#type: INPUT_KEYBOARD,
            Anonymous: INPUT_0 {
                ki: KEYBDINPUT {
                    wVk: VIRTUAL_KEY(0),
                    wScan: scan,
                    dwFlags: if up {
                        KEYEVENTF_UNICODE | KEYEVENTF_KEYUP
                    } else {
                        KEYEVENTF_UNICODE
                    },
                    time: 0,
                    dwExtraInfo: 0,
                },
            },
        }
    }

    fn send(inputs: &[INPUT]) -> bool {
        let sent = unsafe { SendInput(inputs, std::mem::size_of::<INPUT>() as i32) };
        sent as usize == inputs.len()
    }

    /// Sintetiza Ctrl+V en la ventana enfocada.
    pub fn send_paste_keystroke() -> bool {
        send(&[key(VK_CONTROL, false), key(VK_V, false), key(VK_V, true), key(VK_CONTROL, true)])
    }

    /// Escribe el texto carácter por carácter, sin tocar el portapapeles.
    pub fn send_text_keystrokes(text: &str) -> bool {
        let mut inputs: Vec<INPUT> = Vec::with_capacity(text.encode_utf16().count() * 2);
        for unit in text.encode_utf16() {
            inputs.push(unicode(unit, false));
            inputs.push(unicode(unit, true));
        }
        if inputs.is_empty() {
            return true;
        }
        send(&inputs)
    }
}

#[cfg(not(windows))]
mod win {
    pub fn send_paste_keystroke() -> bool {
        false
    }
    pub fn send_text_keystrokes(_text: &str) -> bool {
        false
    }
}

/// Pega `text` en la ventana enfocada.
///
/// `restore_to` es lo que debe quedar en el portapapeles al terminar (el valor
/// mapeado), para que `Ctrl+V` siga dando el reemplazo.
pub fn paste_text<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    text: &str,
    restore_to: &str,
) -> Result<(), String> {
    if text.is_empty() {
        return Err("No hay texto para pegar.".into());
    }

    if is_typed_directly(text) {
        // No tocamos el portapapeles: sin carreras y Ctrl+V intacto.
        if win::send_text_keystrokes(text) {
            return Ok(());
        }
        // Sin inyección disponible (p. ej. fuera de Windows): caemos al swap.
    }

    swap_paste_restore(app, text, restore_to)
}

/// Escribe `text` en el portapapeles, pega en la ventana enfocada y deja el
/// portapapeles en `restore_to`, salvo que algo lo haya cambiado mientras tanto.
pub fn swap_paste_restore<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    text: &str,
    restore_to: &str,
) -> Result<(), String> {
    app.clipboard()
        .write_text(text.to_string())
        .map_err(|e| format!("No se pudo escribir el portapapeles: {e}"))?;

    if !win::send_paste_keystroke() {
        return Err("No se pudo enviar el pegado a la ventana activa.".into());
    }

    std::thread::sleep(RESTORE_DELAY);

    // Solo restauramos si el portapapeles sigue con lo que nosotros escribimos;
    // si el usuario copió otra cosa mientras tanto, no la pisamos.
    match app.clipboard().read_text() {
        Ok(current) if current == text => app
            .clipboard()
            .write_text(restore_to.to_string())
            .map_err(|e| format!("No se pudo restaurar el portapapeles: {e}")),
        _ => Ok(()),
    }
}
