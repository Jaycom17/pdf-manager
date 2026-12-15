//! Copias temporales de los PDFs que viven en la carpeta compartida.
//!
//! El visor y los procesos de OCR trabajan sobre estas copias, nunca sobre el
//! archivo original. Así nadie queda bloqueado en la red. La carpeta de cada
//! sesión se borra al cerrar la app; al iniciar se limpian los restos de
//! sesiones anteriores.

use serde::Serialize;
use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use tauri::{AppHandle, Manager, State};

const STAGING_DIR: &str = "soportes-staging";
const LOCK_FILE: &str = ".pid";

#[derive(Default)]
pub struct StagingState {
    runs: Mutex<HashSet<String>>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StagedFile {
    pub source: String,
    pub path: String,
    pub name: String,
    pub size: u64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StageResult {
    pub files: Vec<StagedFile>,
    pub errors: Vec<String>,
}

fn cache_root(app: &AppHandle) -> Result<PathBuf, String> {
    app.path()
        .app_cache_dir()
        .map_err(|e| format!("No se pudo obtener la carpeta temporal: {e}"))
        .map(|dir| dir.join(STAGING_DIR))
}

fn sanitize_segment(value: &str) -> Result<String, String> {
    let cleaned: String = value
        .trim()
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '-' || c == '_' || c == '.' {
                c
            } else {
                '_'
            }
        })
        .collect();
    let cleaned = cleaned.trim_matches('.').to_string();
    if cleaned.is_empty() {
        return Err("Nombre de carpeta temporal inválido.".into());
    }
    Ok(cleaned)
}

fn unique_name(dir: &Path, name: &str, used: &mut HashSet<String>) -> String {
    let base = Path::new(name);
    let stem = base.file_stem().and_then(|s| s.to_str()).unwrap_or("archivo");
    let ext = base.extension().and_then(|s| s.to_str()).unwrap_or("");
    let mut candidate = name.to_string();
    let mut counter = 2;
    while used.contains(&candidate.to_lowercase()) || dir.join(&candidate).exists() {
        candidate = if ext.is_empty() {
            format!("{stem} ({counter})")
        } else {
            format!("{stem} ({counter}).{ext}")
        };
        counter += 1;
    }
    used.insert(candidate.to_lowercase());
    candidate
}

fn is_pdf(path: &Path) -> bool {
    path.extension()
        .map(|ext| ext.eq_ignore_ascii_case("pdf"))
        .unwrap_or(false)
}

fn collect_pdfs(path: &Path, out: &mut Vec<PathBuf>, errors: &mut Vec<String>) {
    if path.is_dir() {
        match std::fs::read_dir(path) {
            Ok(entries) => {
                for entry in entries.flatten() {
                    let child = entry.path();
                    if child.is_dir() {
                        collect_pdfs(&child, out, errors);
                    } else if child.is_file() && is_pdf(&child) {
                        out.push(child);
                    }
                }
            }
            Err(error) => errors.push(format!(
                "No se pudo leer la carpeta «{}»: {error}",
                path.display()
            )),
        }
    } else if path.is_file() {
        if is_pdf(path) {
            out.push(path.to_path_buf());
        } else {
            errors.push(format!("No es un PDF: {}", path.display()));
        }
    } else {
        errors.push(format!("No existe: {}", path.display()));
    }
}

/// Como `collect_pdfs`, pero no entra en subcarpetas. Se usa para la factura
/// electrónica: el PDF está en la carpeta de la factura y RIPS contiene los
/// soportes, que no deben mezclarse.
fn collect_pdfs_shallow(path: &Path, out: &mut Vec<PathBuf>, errors: &mut Vec<String>) {
    if path.is_dir() {
        match std::fs::read_dir(path) {
            Ok(entries) => {
                for entry in entries.flatten() {
                    let child = entry.path();
                    if child.is_file() && is_pdf(&child) {
                        out.push(child);
                    }
                }
            }
            Err(error) => errors.push(format!(
                "No se pudo leer la carpeta «{}»: {error}",
                path.display()
            )),
        }
    } else if path.is_file() {
        if is_pdf(path) {
            out.push(path.to_path_buf());
        } else {
            errors.push(format!("No es un PDF: {}", path.display()));
        }
    } else {
        errors.push(format!("No existe: {}", path.display()));
    }
}

fn write_lock(run_dir: &Path) -> Result<(), String> {
    std::fs::create_dir_all(run_dir)
        .map_err(|e| format!("No se pudo crear la carpeta temporal: {e}"))?;
    std::fs::write(run_dir.join(LOCK_FILE), std::process::id().to_string())
        .map_err(|e| format!("No se pudo preparar la carpeta temporal: {e}"))
}

#[tauri::command]
pub async fn stage_paths(
    app: AppHandle,
    state: State<'_, StagingState>,
    run_id: String,
    group: String,
    sources: Vec<String>,
    recursive: Option<bool>,
) -> Result<StageResult, String> {
    let run_id = sanitize_segment(&run_id)?;
    let group = sanitize_segment(&group)?;
    let root = cache_root(&app)?;
    let run_dir = root.join(&run_id);
    let dest = run_dir.join(&group);
    let recursive = recursive.unwrap_or(true);

    if let Ok(mut runs) = state.runs.lock() {
        runs.insert(run_id.clone());
    }

    tauri::async_runtime::spawn_blocking(move || {
        write_lock(&run_dir)?;
        if dest.exists() {
            std::fs::remove_dir_all(&dest)
                .map_err(|e| format!("No se pudo limpiar la copia temporal: {e}"))?;
        }
        std::fs::create_dir_all(&dest)
            .map_err(|e| format!("No se pudo crear la carpeta temporal: {e}"))?;

        let mut collected = Vec::new();
        let mut errors = Vec::new();
        for source in sources {
            let trimmed = source.trim();
            if trimmed.is_empty() {
                continue;
            }
            if recursive {
                collect_pdfs(Path::new(trimmed), &mut collected, &mut errors);
            } else {
                collect_pdfs_shallow(Path::new(trimmed), &mut collected, &mut errors);
            }
        }

        // Un mismo PDF puede aparecer en varias rutas de la API.
        let mut seen = HashSet::new();
        collected.retain(|path| {
            let key = path.to_string_lossy().to_lowercase();
            seen.insert(key)
        });
        collected.sort_by(|a, b| {
            let an = a
                .file_name()
                .and_then(|n| n.to_str())
                .unwrap_or("")
                .to_lowercase();
            let bn = b
                .file_name()
                .and_then(|n| n.to_str())
                .unwrap_or("")
                .to_lowercase();
            an.cmp(&bn)
        });

        let mut used = HashSet::new();
        let mut files = Vec::new();
        for source in collected {
            let name = source
                .file_name()
                .and_then(|n| n.to_str())
                .unwrap_or("soporte.pdf");
            let target_name = unique_name(&dest, name, &mut used);
            let target = dest.join(&target_name);
            match std::fs::copy(&source, &target) {
                Ok(_) => {
                    let size = std::fs::metadata(&target).map(|m| m.len()).unwrap_or(0);
                    files.push(StagedFile {
                        source: source.to_string_lossy().to_string(),
                        path: target.to_string_lossy().to_string(),
                        name: target_name,
                        size,
                    });
                }
                Err(error) => errors.push(format!(
                    "No se pudo copiar «{}»: {error}",
                    source.display()
                )),
            }
        }

        Ok(StageResult { files, errors })
    })
    .await
    .map_err(|e| format!("No se pudieron copiar los archivos: {e}"))?
}

#[tauri::command]
pub fn staging_group_dir(
    app: AppHandle,
    state: State<'_, StagingState>,
    run_id: String,
    group: String,
) -> Result<String, String> {
    let run_id = sanitize_segment(&run_id)?;
    let group = sanitize_segment(&group)?;
    let run_dir = cache_root(&app)?.join(&run_id);
    write_lock(&run_dir)?;
    let dest = run_dir.join(&group);
    if dest.exists() {
        std::fs::remove_dir_all(&dest)
            .map_err(|e| format!("No se pudo limpiar la copia temporal: {e}"))?;
    }
    std::fs::create_dir_all(&dest)
        .map_err(|e| format!("No se pudo crear la carpeta temporal: {e}"))?;
    if let Ok(mut runs) = state.runs.lock() {
        runs.insert(run_id);
    }
    Ok(dest.to_string_lossy().to_string())
}

#[tauri::command]
pub fn list_staged_files(
    app: AppHandle,
    run_id: String,
    group: String,
) -> Result<Vec<StagedFile>, String> {
    let run_id = sanitize_segment(&run_id)?;
    let group = sanitize_segment(&group)?;
    let dir = cache_root(&app)?.join(&run_id).join(&group);
    let mut files = Vec::new();
    if !dir.is_dir() {
        return Ok(files);
    }
    let entries = std::fs::read_dir(&dir)
        .map_err(|e| format!("No se pudo leer la copia temporal: {e}"))?;
    for entry in entries.flatten() {
        let path = entry.path();
        if !path.is_file() || !is_pdf(&path) {
            continue;
        }
        let size = entry.metadata().map(|m| m.len()).unwrap_or(0);
        let name = path
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("")
            .to_string();
        files.push(StagedFile {
            source: String::new(),
            path: path.to_string_lossy().to_string(),
            name,
            size,
        });
    }
    files.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
    Ok(files)
}

#[tauri::command]
pub async fn copy_file(from: String, to: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let target = PathBuf::from(&to);
        if target.exists() {
            return Err(format!("Ya existe «{to}»"));
        }
        if let Some(parent) = target.parent() {
            if !parent.as_os_str().is_empty() {
                std::fs::create_dir_all(parent)
                    .map_err(|e| format!("No se pudo crear la carpeta destino: {e}"))?;
            }
        }
        std::fs::copy(&from, &target)
            .map_err(|e| format!("No se pudo copiar «{from}»: {e}"))?;
        Ok(to)
    })
    .await
    .map_err(|e| format!("No se pudo copiar el archivo: {e}"))?
}

#[tauri::command]
pub async fn copy_files(
    paths: Vec<String>,
    dest_dir: String,
    subdir: Option<String>,
) -> Result<Vec<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let mut dir = PathBuf::from(&dest_dir);
        if let Some(sub) = subdir {
            dir = dir.join(sanitize_segment(&sub)?);
        }
        std::fs::create_dir_all(&dir)
            .map_err(|e| format!("No se pudo crear la carpeta destino: {e}"))?;
        let mut used = HashSet::new();
        let mut out = Vec::new();
        for from in paths {
            let source = PathBuf::from(&from);
            if !source.is_file() {
                return Err(format!("No existe «{from}»"));
            }
            let name = source
                .file_name()
                .and_then(|n| n.to_str())
                .unwrap_or("archivo.pdf");
            let target_name = unique_name(&dir, name, &mut used);
            let target = dir.join(&target_name);
            std::fs::copy(&source, &target)
                .map_err(|e| format!("No se pudo copiar «{from}»: {e}"))?;
            out.push(target.to_string_lossy().to_string());
        }
        Ok(out)
    })
    .await
    .map_err(|e| format!("No se pudieron copiar los archivos: {e}"))?
}

#[tauri::command]
pub fn staging_root(app: AppHandle) -> Result<String, String> {
    Ok(cache_root(&app)?.to_string_lossy().to_string())
}

#[tauri::command]
pub fn clear_staging(
    app: AppHandle,
    state: State<'_, StagingState>,
    run_id: Option<String>,
) -> Result<(), String> {
    let root = cache_root(&app)?;
    if let Some(run_id) = run_id {
        let run_id = sanitize_segment(&run_id)?;
        let dir = root.join(&run_id);
        if dir.exists() {
            std::fs::remove_dir_all(&dir)
                .map_err(|e| format!("No se pudieron borrar los temporales: {e}"))?;
        }
        if let Ok(mut runs) = state.runs.lock() {
            runs.remove(&run_id);
        }
        return Ok(());
    }

    if root.exists() {
        for entry in std::fs::read_dir(&root)
            .map_err(|e| format!("No se pudo leer la carpeta temporal: {e}"))?
            .flatten()
        {
            let path = entry.path();
            if path.is_dir() {
                std::fs::remove_dir_all(&path).map_err(|e| {
                    format!("No se pudieron borrar los temporales «{}»: {e}", path.display())
                })?;
            }
        }
    }
    if let Ok(mut runs) = state.runs.lock() {
        runs.clear();
    }
    Ok(())
}

pub fn cleanup_run(app: &AppHandle, run_id: &str) {
    if let Ok(root) = cache_root(app) {
        let _ = std::fs::remove_dir_all(root.join(run_id));
    }
}

pub fn cleanup_all_registered(app: &AppHandle, state: &StagingState) {
    let runs: Vec<String> = state
        .runs
        .lock()
        .map(|runs| runs.iter().cloned().collect())
        .unwrap_or_default();
    for run in runs {
        cleanup_run(app, &run);
    }
    if let Ok(mut runs) = state.runs.lock() {
        runs.clear();
    }
}

/// Borra carpetas de sesiones anteriores. Si el proceso que las creó sigue
/// vivo (otra instancia de la app), se respeta.
pub fn cleanup_stale(app: &AppHandle) {
    let Ok(root) = cache_root(app) else {
        return;
    };
    let Ok(entries) = std::fs::read_dir(&root) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if !path.is_dir() {
            continue;
        }
        let pid = std::fs::read_to_string(path.join(LOCK_FILE))
            .ok()
            .and_then(|text| text.trim().parse::<u32>().ok());
        match pid {
            Some(pid) if pid == std::process::id() => continue,
            Some(pid) if process_alive(pid) => continue,
            _ => {
                let _ = std::fs::remove_dir_all(&path);
            }
        }
    }
}

#[cfg(windows)]
fn process_alive(pid: u32) -> bool {
    use windows::Win32::Foundation::CloseHandle;
    use windows::Win32::System::Threading::{
        GetExitCodeProcess, OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION,
    };

    unsafe {
        let Ok(handle) = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) else {
            return false;
        };
        let mut code = 0u32;
        let ok = GetExitCodeProcess(handle, &mut code).is_ok();
        let _ = CloseHandle(handle);
        ok && code == 259 // STILL_ACTIVE
    }
}

#[cfg(not(windows))]
fn process_alive(_pid: u32) -> bool {
    false
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sanitiza_segmentos() {
        assert_eq!(sanitize_segment(" SJP0000782504 ").unwrap(), "SJP0000782504");
        assert_eq!(sanitize_segment("..\\otra/ruta").unwrap(), "_otra_ruta");
        assert!(sanitize_segment("   ").is_err());
    }

    #[test]
    fn recolecta_pdfs_de_subcarpetas() {
        let dir = std::env::temp_dir().join(format!(
            "pdf-manager-staging-rec-{}",
            std::process::id()
        ));
        let sub = dir.join("sub");
        std::fs::create_dir_all(&sub).unwrap();
        std::fs::write(dir.join("a.pdf"), b"%PDF").unwrap();
        std::fs::write(sub.join("b.PDF"), b"%PDF").unwrap();
        std::fs::write(dir.join("c.txt"), b"no pdf").unwrap();

        let mut files = Vec::new();
        let mut errors = Vec::new();
        collect_pdfs(&dir, &mut files, &mut errors);
        assert_eq!(files.len(), 2);
        assert!(errors.is_empty());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn recolecta_solo_pdfs_de_la_carpeta_para_la_factura() {
        let dir = std::env::temp_dir().join(format!(
            "pdf-manager-staging-factura-{}",
            std::process::id()
        ));
        let rips = dir.join("RIPS");
        std::fs::create_dir_all(&rips).unwrap();
        std::fs::write(dir.join("factura.pdf"), b"%PDF").unwrap();
        std::fs::write(rips.join("soporte.pdf"), b"%PDF").unwrap();

        let mut files = Vec::new();
        let mut errors = Vec::new();
        collect_pdfs_shallow(&dir, &mut files, &mut errors);
        assert_eq!(files.len(), 1);
        assert_eq!(files[0].file_name().unwrap(), "factura.pdf");
        assert!(errors.is_empty());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn evita_nombres_repetidos() {
        let dir = std::env::temp_dir().join(format!(
            "pdf-manager-staging-{}",
            std::process::id()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("soporte.pdf"), b"x").unwrap();
        let mut used = HashSet::new();
        assert_eq!(unique_name(&dir, "soporte.pdf", &mut used), "soporte (2).pdf");
        assert_eq!(unique_name(&dir, "otro.pdf", &mut used), "otro.pdf");
        let _ = std::fs::remove_dir_all(&dir);
    }
}
