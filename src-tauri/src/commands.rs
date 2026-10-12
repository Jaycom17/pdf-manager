use crate::convert::{self, Kind};
use crate::pdf_ops::{self, PageRef};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

#[derive(Serialize)]
pub struct Deps {
    pub libreoffice: Option<String>,
    pub pandoc: Option<String>,
    pub native_office: bool,
    pub os: String,
}

#[derive(Serialize)]
pub struct PdfInfo {
    pub num_pages: u32,
    pub title: Option<String>,
}

#[derive(Deserialize)]
pub struct BuildItem {
    pub path: String,
    pub page: u32,
}

#[derive(Serialize)]
pub struct ConvertResult {
    pub input: String,
    pub output: Option<String>,
    pub ok: bool,
    pub message: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConvertProgress {
    pub index: usize,
    pub total: usize,
    pub input: String,
}

#[tauri::command]
pub fn check_dependencies() -> Deps {
    Deps {
        libreoffice: convert::find_soffice(),
        pandoc: convert::find_pandoc(),
        native_office: true,
        os: std::env::consts::OS.to_string(),
    }
}

#[tauri::command]
pub async fn inspect_pdf(path: String) -> Result<PdfInfo, String> {
    tauri::async_runtime::spawn_blocking(move || {
        pdf_ops::inspect(&path).map(|(num_pages, title)| PdfInfo { num_pages, title })
    })
    .await
    .map_err(|e| format!("No se pudo inspeccionar el PDF: {e}"))?
}

#[tauri::command]
pub async fn build_pdf(items: Vec<BuildItem>, output_path: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let refs: Vec<PageRef> = items
            .into_iter()
            .map(|item| PageRef {
                path: item.path,
                page: item.page,
            })
            .collect();
        pdf_ops::build(&refs, Path::new(&output_path))?;
        Ok(output_path)
    })
    .await
    .map_err(|e| format!("No se pudo generar el PDF: {e}"))?
}

#[tauri::command]
pub async fn merge_pdfs(paths: Vec<String>, output_path: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        pdf_ops::build_full(&paths, Path::new(&output_path))?;
        Ok(output_path)
    })
    .await
    .map_err(|e| format!("No se pudo unir los PDFs: {e}"))?
}

#[tauri::command]
pub fn default_output_dir(paths: Vec<String>) -> Option<String> {
    let mut dir: Option<PathBuf> = None;
    for path in paths {
        let parent = Path::new(&path).parent()?.to_path_buf();
        match &dir {
            None => dir = Some(parent),
            Some(existing) => {
                if *existing != parent {
                    return None;
                }
            }
        }
    }
    dir.map(|d| d.to_string_lossy().to_string())
}

#[tauri::command]
pub fn unique_output_path(dir: String, filename: String) -> Result<String, String> {
    let dir = PathBuf::from(dir);
    std::fs::create_dir_all(&dir)
        .map_err(|e| format!("No se pudo usar la carpeta destino: {e}"))?;
    Ok(unique_path(&dir.join(filename))
        .to_string_lossy()
        .to_string())
}

/// Crea (si hace falta) la carpeta indicada y devuelve su ruta.
#[tauri::command]
pub fn ensure_dir(path: String) -> Result<String, String> {
    std::fs::create_dir_all(&path)
        .map_err(|e| format!("No se pudo crear la carpeta «{path}»: {e}"))?;
    Ok(path)
}

#[tauri::command]
pub async fn read_file(path: String) -> Result<tauri::ipc::Response, String> {
    tauri::async_runtime::spawn_blocking(move || {
        std::fs::read(&path)
            .map(tauri::ipc::Response::new)
            .map_err(|e| format!("No se pudo leer «{path}»: {e}"))
    })
    .await
    .map_err(|e| format!("No se pudo leer el archivo: {e}"))?
}

#[tauri::command]
pub async fn write_file(path: String, bytes: Vec<u8>) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        std::fs::write(&path, &bytes).map_err(|e| format!("No se pudo guardar «{path}»: {e}"))
    })
    .await
    .map_err(|e| format!("No se pudo guardar el archivo: {e}"))?
}

#[tauri::command]
pub async fn delete_files(paths: Vec<String>) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        for path in paths {
            if path.trim().is_empty() {
                continue;
            }
            match std::fs::remove_file(&path) {
                Ok(_) => {}
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
                Err(error) => return Err(format!("No se pudo borrar «{path}»: {error}")),
            }
        }
        Ok(())
    })
    .await
    .map_err(|e| format!("No se pudieron borrar los archivos: {e}"))?
}

#[tauri::command]
pub fn rename_file(from: String, to: String) -> Result<String, String> {
    let from_path = PathBuf::from(&from);
    let to_path = PathBuf::from(&to);
    if from_path == to_path {
        return Ok(to);
    }
    if !from_path.exists() {
        return Err(format!("No existe el archivo «{from}»"));
    }
    if to_path.exists() {
        return Err(format!("Ya existe un archivo llamado «{to}»"));
    }
    move_file(&from_path, &to_path)?;
    Ok(to)
}

#[tauri::command]
pub async fn convert_files(
    paths: Vec<String>,
    output_dir: Option<String>,
    on_progress: tauri::ipc::Channel<ConvertProgress>,
) -> Result<Vec<ConvertResult>, String> {
    let total = paths.len();
    tauri::async_runtime::spawn_blocking(move || {
        let soffice = convert::find_soffice();
        let pandoc = convert::find_pandoc();
        let mut results = Vec::with_capacity(total);
        for (index, path) in paths.into_iter().enumerate() {
            let _ = on_progress.send(ConvertProgress {
                index,
                total,
                input: path.clone(),
            });
            results.push(convert_one(
                &path,
                output_dir.as_deref(),
                soffice.as_deref(),
                pandoc.as_deref(),
            ));
        }
        results
    })
    .await
    .map_err(|e| format!("La conversión falló: {e}"))
}

#[cfg(test)]
pub(crate) fn convert_files_sync(
    paths: Vec<String>,
    output_dir: Option<String>,
) -> Vec<ConvertResult> {
    let soffice = convert::find_soffice();
    let pandoc = convert::find_pandoc();
    paths
        .into_iter()
        .map(|path| {
            convert_one(
                &path,
                output_dir.as_deref(),
                soffice.as_deref(),
                pandoc.as_deref(),
            )
        })
        .collect()
}

fn convert_one(
    path: &str,
    output_dir: Option<&str>,
    soffice: Option<&str>,
    pandoc: Option<&str>,
) -> ConvertResult {
    let input = Path::new(path);
    let fail = |message: String| ConvertResult {
        input: path.to_string(),
        output: None,
        ok: false,
        message,
    };

    if !input.is_file() {
        return fail("El archivo no existe.".into());
    }

    let stem = input
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("salida")
        .to_string();
    let ext = input
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    let dir: PathBuf = match output_dir {
        Some(dir) => PathBuf::from(dir),
        None => match input.parent() {
            Some(parent) => parent.to_path_buf(),
            None => return fail("No se pudo determinar la carpeta de destino.".into()),
        },
    };

    match convert::classify(input) {
        Kind::Pdf => ConvertResult {
            input: path.to_string(),
            output: Some(path.to_string()),
            ok: true,
            message: "El archivo ya es un PDF.".into(),
        },
        Kind::Unsupported => fail("Formato no soportado para conversión.".into()),
        Kind::Image => {
            let target = unique_path(&dir.join(format!("{stem}.pdf")));
            match crate::image_pdf::images_to_pdf(&[path.to_string()], &target) {
                Ok(_) => ConvertResult {
                    input: path.to_string(),
                    output: Some(target.to_string_lossy().to_string()),
                    ok: true,
                    message: "Imagen convertida a PDF.".into(),
                },
                Err(e) => fail(e),
            }
        }
        Kind::Office => {
            if let Some(soffice) = soffice {
                let temp = temp_subdir();
                let result = convert::convert_with_soffice(soffice, input, &temp);
                let outcome = match result {
                    Ok(produced) => {
                        let target = unique_path(&dir.join(format!("{stem}.pdf")));
                        match move_file(&produced, &target) {
                            Ok(_) => ConvertResult {
                                input: path.to_string(),
                                output: Some(target.to_string_lossy().to_string()),
                                ok: true,
                                message: "Convertido con LibreOffice.".into(),
                            },
                            Err(e) => fail(e),
                        }
                    }
                    Err(e) => fail(e),
                };
                let _ = std::fs::remove_dir_all(&temp);
                return outcome;
            }

            // Windows: use the installed Microsoft Office if available.
            #[cfg(windows)]
            {
                if convert::ms_office_available() {
                    let temp = temp_subdir();
                    let produced = convert::convert_with_ms_office(input, &ext, &temp);
                    if let Ok(produced) = produced {
                        let target = unique_path(&dir.join(format!("{stem}.pdf")));
                        let moved = move_file(&produced, &target);
                        let _ = std::fs::remove_dir_all(&temp);
                        return match moved {
                            Ok(_) => ConvertResult {
                                input: path.to_string(),
                                output: Some(target.to_string_lossy().to_string()),
                                ok: true,
                                message: "Convertido con Microsoft Office.".into(),
                            },
                            Err(e) => fail(e),
                        };
                    }
                    let _ = std::fs::remove_dir_all(&temp);
                }
            }

            if let Some(pandoc) = pandoc {
                if convert::is_pandoc_friendly(input) {
                    if let Ok(text) = convert::pandoc_to_text(pandoc, input) {
                        return render_text(&text, &ext, &stem, &dir, path);
                    }
                }
            }

            match crate::office::to_document(input, &ext, &stem) {
                Ok(document) => render_document(document, &dir, &stem, path),
                Err(e) => fail(e),
            }
        }
        Kind::Text => match std::fs::read(input) {
            Ok(bytes) => {
                let content = String::from_utf8_lossy(&bytes).to_string();
                render_text(&content, &ext, &stem, &dir, path)
            }
            Err(e) => fail(format!("No se pudo leer el archivo: {e}")),
        },
    }
}

fn render_text(content: &str, ext: &str, stem: &str, dir: &Path, input: &str) -> ConvertResult {
    let document = convert::text_document(content, ext, stem);
    render_document(document, dir, stem, input)
}

fn render_document(
    document: convert::TextDocument,
    dir: &Path,
    stem: &str,
    input: &str,
) -> ConvertResult {
    let target = unique_path(&dir.join(format!("{stem}.pdf")));
    match crate::text_pdf::render(&document.lines, &document.meta, &document.format, &target) {
        Ok(_) => ConvertResult {
            input: input.to_string(),
            output: Some(target.to_string_lossy().to_string()),
            ok: true,
            message: "Convertido a PDF.".into(),
        },
        Err(e) => ConvertResult {
            input: input.to_string(),
            output: None,
            ok: false,
            message: e,
        },
    }
}

fn unique_path(path: &Path) -> PathBuf {
    if !path.exists() {
        return path.to_path_buf();
    }
    let stem = path
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("salida")
        .to_string();
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .map(str::to_string);
    let parent = path.parent().unwrap_or(Path::new("."));
    for n in 1..10000 {
        let name = match &ext {
            Some(ext) => format!("{stem} ({n}).{ext}"),
            None => format!("{stem} ({n})"),
        };
        let candidate = parent.join(name);
        if !candidate.exists() {
            return candidate;
        }
    }
    path.to_path_buf()
}

fn temp_subdir() -> PathBuf {
    use std::sync::atomic::{AtomicU32, Ordering};
    static COUNTER: AtomicU32 = AtomicU32::new(0);
    let n = COUNTER.fetch_add(1, Ordering::SeqCst);
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let dir = std::env::temp_dir().join(format!("pdf-manager-{}-{nanos}-{n}", std::process::id()));
    let _ = std::fs::create_dir_all(&dir);
    dir
}

fn move_file(from: &Path, to: &Path) -> Result<(), String> {
    if let Some(parent) = to.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    match std::fs::rename(from, to) {
        Ok(_) => Ok(()),
        Err(_) => {
            std::fs::copy(from, to).map_err(|e| format!("No se pudo escribir el PDF: {e}"))?;
            let _ = std::fs::remove_file(from);
            Ok(())
        }
    }
}
