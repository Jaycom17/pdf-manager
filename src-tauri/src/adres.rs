//! Flujo ADRES: filtra un Excel de glosas/epicrisis por número de factura y
//! exporta cada vista filtrada a PDF.
//!
//! El Excel original se clona y se le quitan las filas que no pertenecen a la
//! factura, conservando encabezados, estilos, anchos y combinaciones. Luego se
//! convierte a PDF con LibreOffice, Microsoft Office o, como último recurso, con
//! el motor interno de la aplicación.

use std::collections::{HashMap, HashSet};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::{SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};

fn normalize_text(value: &str) -> String {
    value
        .trim()
        .to_lowercase()
        .chars()
        .map(|c| match c {
            'á' | 'à' | 'ä' | 'â' => 'a',
            'é' | 'è' | 'ë' | 'ê' => 'e',
            'í' | 'ì' | 'ï' | 'î' => 'i',
            'ó' | 'ò' | 'ö' | 'ô' => 'o',
            'ú' | 'ù' | 'ü' | 'û' => 'u',
            'ñ' => 'n',
            _ => c,
        })
        .filter(|c| c.is_ascii_alphanumeric())
        .collect()
}

/// Los dígitos significativos de una factura (sin prefijo ni ceros a la
/// izquierda). Se usa para que SJP274425, 274425 y SJP0000274425 coincidan.
pub fn factura_digits(value: &str) -> String {
    let text = value.trim();
    if text.is_empty() {
        return String::new();
    }
    if let Ok(number) = text.parse::<f64>() {
        if text.contains(['e', 'E']) && number.is_finite() {
            return format!("{}", number.round() as i64)
                .trim_start_matches('0')
                .to_string();
        }
    }
    let digits: String = text.chars().filter(|c| c.is_ascii_digit()).collect();
    digits.trim_start_matches('0').to_string()
}

fn factura_key(value: &str) -> String {
    let digits = factura_digits(value);
    if digits.is_empty() {
        normalize_text(value)
    } else {
        digits
    }
}

fn is_invoice_header(value: &str) -> bool {
    matches!(
        normalize_text(value).as_str(),
        "numerofactura"
            | "numerodefactura"
            | "numerofacturas"
            | "nofactura"
            | "nrofactura"
            | "numfactura"
            | "nfactura"
            | "factura"
    )
}

/// Busca la fila de encabezados y la columna «Número Factura».
fn detect_header(sheet: &umya_spreadsheet::Worksheet) -> (u32, Option<u32>) {
    let highest_row = sheet.get_highest_row().max(1);
    let highest_col = sheet.get_highest_column().max(1);
    let limit = highest_row.min(120);

    // Preferencia: una fila que tenga exactamente el encabezado «Número Factura».
    for row in 1..=limit {
        let mut non_empty = 0usize;
        let mut invoice_col: Option<u32> = None;
        for col in 1..=highest_col {
            let value = sheet.get_value((col, row));
            if value.trim().is_empty() {
                continue;
            }
            non_empty += 1;
            if invoice_col.is_none() && is_invoice_header(&value) {
                invoice_col = Some(col);
            }
        }
        if invoice_col.is_some() && (non_empty >= 2 || row == 1) {
            return (row, invoice_col.map(|col| col - 1));
        }
    }

    // Alternativa: la primera fila con varias celdas (encabezado sin la columna).
    for row in 1..=limit {
        let non_empty = (1..=highest_col)
            .filter(|col| !sheet.get_value((*col, row)).trim().is_empty())
            .count();
        if non_empty >= 2 {
            return (row, None);
        }
    }

    (1, None)
}

fn read_headers(sheet: &umya_spreadsheet::Worksheet, header_row: u32) -> Vec<String> {
    let highest_col = sheet.get_highest_column().max(1);
    (1..=highest_col)
        .map(|col| {
            let value = sheet.get_value((col, header_row));
            if value.trim().is_empty() {
                format!("Columna {col}")
            } else {
                value
            }
        })
        .collect()
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AdresSheetInfo {
    pub name: String,
    pub header_row: u32,
    /// Índice 0-based de la columna «Número Factura».
    pub invoice_column: Option<u32>,
    pub headers: Vec<String>,
    pub column_count: u32,
    pub row_count: u32,
}

#[tauri::command]
pub fn adres_list_sheets(path: String) -> Result<Vec<AdresSheetInfo>, String> {
    let book = umya_spreadsheet::reader::xlsx::read(&path)
        .map_err(|e| format!("No se pudo abrir «{path}»: {e}"))?;

    let mut result = Vec::new();
    for sheet in book.get_sheet_collection() {
        let (header_row, invoice_column) = detect_header(sheet);
        result.push(AdresSheetInfo {
            name: sheet.get_name().to_string(),
            header_row,
            invoice_column,
            headers: read_headers(sheet, header_row),
            column_count: sheet.get_highest_column(),
            row_count: sheet.get_highest_row().saturating_sub(header_row),
        });
    }
    Ok(result)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AdresTable {
    pub headers: Vec<String>,
    pub rows: Vec<Vec<String>>,
    pub row_count: usize,
    pub header_row: u32,
    pub invoice_column: Option<u32>,
}

#[tauri::command]
pub fn adres_read_sheet(path: String, sheet: String) -> Result<AdresTable, String> {
    let book = umya_spreadsheet::reader::xlsx::read(&path)
        .map_err(|e| format!("No se pudo abrir «{path}»: {e}"))?;
    let worksheet = book
        .get_sheet_by_name(&sheet)
        .ok_or_else(|| format!("No se encontró la hoja «{sheet}» en el archivo"))?;

    let (header_row, invoice_column) = detect_header(worksheet);
    let headers = read_headers(worksheet, header_row);
    let highest_row = worksheet.get_highest_row().max(header_row);

    let mut rows = Vec::new();
    for row in (header_row + 1)..=highest_row {
        let values: Vec<String> = (1..=headers.len())
            .map(|col| worksheet.get_value((col as u32, row)).trim().to_string())
            .collect();
        if values.iter().any(|value| !value.is_empty()) {
            rows.push(values);
        }
    }

    Ok(AdresTable {
        row_count: rows.len(),
        headers,
        rows,
        header_row,
        invoice_column,
    })
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AdresExportRequest {
    pub path: String,
    pub sheet: String,
    pub header_row: u32,
    /// Índice 0-based de la columna «Número Factura».
    pub invoice_column: u32,
    pub facturas: Vec<String>,
    pub output_dir: String,
    pub name_pattern: String,
    /// `original` | `digitos` | `ceros`
    pub factura_format: String,
    /// Carpeta con las notas crédito (opcional).
    #[serde(default)]
    pub nota_credito_dir: String,
    /// Carpeta con los demás soportes (opcional). Solo se usa el nombre.
    #[serde(default)]
    pub soportes_dir: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AdresFileResult {
    pub factura: String,
    pub factura_encontrada: String,
    pub path: Option<String>,
    pub filas: usize,
    pub notas: usize,
    pub soportes: usize,
    pub ok: bool,
    pub message: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AdresExportSummary {
    pub results: Vec<AdresFileResult>,
    pub missing: Vec<String>,
}

fn format_factura(value: &str, format: &str) -> String {
    let cleaned = value.trim();
    let digits = factura_digits(cleaned);
    match format {
        "digitos" => {
            if digits.is_empty() {
                cleaned.to_string()
            } else {
                digits
            }
        }
        "ceros" => {
            if digits.is_empty() {
                cleaned.to_string()
            } else {
                format!("SJP{digits:0>10}")
            }
        }
        _ => cleaned.to_string(),
    }
}

fn replace_token(pattern: &str, token: &str, value: &str) -> String {
    let needle = format!("{{{token}}}");
    let lower = pattern.to_lowercase();
    let mut result = String::new();
    let mut rest = pattern;
    let mut rest_lower = lower.as_str();

    while let Some(index) = rest_lower.find(&needle) {
        result.push_str(&rest[..index]);
        result.push_str(value);
        rest = &rest[index + needle.len()..];
        rest_lower = &rest_lower[index + needle.len()..];
    }
    result.push_str(rest);
    result
}

fn clean_filename(value: &str) -> String {
    let cleaned: String = value
        .chars()
        .map(|c| match c {
            '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*' => '-',
            c if c.is_control() => '-',
            c => c,
        })
        .collect();
    let trimmed = cleaned.trim().trim_end_matches(['.', ' ']).to_string();
    trimmed.chars().take(120).collect()
}

fn build_filename(pattern: &str, factura: &str, format: &str) -> String {
    let token = format_factura(factura, format);
    let pattern = if pattern.trim().is_empty() {
        "factura-{factura}"
    } else {
        pattern.trim()
    };
    let has_token = pattern.to_lowercase().contains("{factura}");
    let base = if has_token {
        replace_token(pattern, "factura", &token)
    } else {
        format!("{pattern}-{token}")
    };
    let without_ext = base
        .trim()
        .strip_suffix(".pdf")
        .or_else(|| base.trim().strip_suffix(".PDF"))
        .unwrap_or(base.trim());
    let clean = clean_filename(without_ext);
    if clean.is_empty() {
        format!("factura-{token}")
    } else {
        clean
    }
}

fn unique_path(path: &Path) -> PathBuf {
    if !path.exists() {
        return path.to_path_buf();
    }
    let stem = path
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("archivo");
    let ext = path.extension().and_then(|s| s.to_str()).unwrap_or("pdf");
    let parent = path.parent().unwrap_or(Path::new("."));
    for index in 1..10_000 {
        let candidate = parent.join(format!("{stem} ({index}).{ext}"));
        if !candidate.exists() {
            return candidate;
        }
    }
    path.to_path_buf()
}

struct ExportJob {
    xlsx: PathBuf,
    stem: String,
}

#[derive(Clone)]
struct JobTarget {
    result_index: usize,
    final_path: PathBuf,
    filas: usize,
    factura: String,
    encontrada: String,
    notas: Vec<Attachment>,
    soportes: Vec<Attachment>,
}

fn unique_stem(stem: &str, used: &mut HashSet<String>) -> String {
    if used.insert(stem.to_string()) {
        return stem.to_string();
    }
    for index in 2..10_000 {
        let candidate = format!("{stem} ({index})");
        if used.insert(candidate.clone()) {
            return candidate;
        }
    }
    stem.to_string()
}

#[derive(Clone, Debug)]
struct Attachment {
    path: String,
    suffix: u32,
    stem: String,
}

/// Separa el sufijo numérico final del nombre: `SJP123456-2` → (`SJP123456`, 2).
fn split_invoice_suffix(stem: &str) -> (String, Option<u32>) {
    let trimmed = stem.trim();
    for (index, character) in trimmed.char_indices().rev() {
        if character == '-' || character == '_' {
            let suffix = &trimmed[index + character.len_utf8()..];
            if !suffix.is_empty() && suffix.chars().all(|c| c.is_ascii_digit()) {
                let base = trimmed[..index].trim().to_string();
                if !base.is_empty() {
                    return (base, suffix.parse::<u32>().ok());
                }
            }
            break;
        }
    }
    (trimmed.to_string(), None)
}

/// Indexa una carpeta por los dígitos de la factura. Solo se usa el nombre del
/// archivo; no se lee su contenido.
fn index_attachments(dir: &str) -> Result<HashMap<String, Vec<Attachment>>, String> {
    let mut map: HashMap<String, Vec<Attachment>> = HashMap::new();
    if dir.trim().is_empty() {
        return Ok(map);
    }
    for path in crate::nuevaeps::list_pdfs(dir.to_string())? {
        let stem = Path::new(&path)
            .file_stem()
            .and_then(|value| value.to_str())
            .unwrap_or("")
            .trim()
            .to_string();
        if stem.is_empty() {
            continue;
        }
        let (base, suffix) = split_invoice_suffix(&stem);
        let key = factura_key(&base);
        if key.is_empty() {
            continue;
        }
        map.entry(key).or_default().push(Attachment {
            path,
            suffix: suffix.unwrap_or(0),
            stem,
        });
    }
    for attachments in map.values_mut() {
        attachments.sort_by(|a, b| {
            a.suffix
                .cmp(&b.suffix)
                .then_with(|| a.stem.to_lowercase().cmp(&b.stem.to_lowercase()))
        });
    }
    Ok(map)
}

fn attachments_for(index: &HashMap<String, Vec<Attachment>>, key: &str) -> Vec<Attachment> {
    index.get(key).cloned().unwrap_or_default()
}

fn merge_with_attachments(
    exported: &Path,
    notes: &[Attachment],
    supports: &[Attachment],
    out_dir: &Path,
    stem: &str,
) -> Result<PathBuf, String> {
    let target = out_dir.join(format!("{stem}__completo.pdf"));
    let mut paths = Vec::with_capacity(1 + notes.len() + supports.len());
    paths.push(exported.to_string_lossy().to_string());
    paths.extend(notes.iter().map(|item| item.path.clone()));
    paths.extend(supports.iter().map(|item| item.path.clone()));
    crate::pdf_ops::build_full(&paths, &target)?;
    Ok(target)
}

fn profile_url() -> String {
    let profile = std::env::temp_dir().join("pdf-manager-lo-profile");
    let profile_str = profile.to_string_lossy().replace('\\', "/");
    if profile_str.starts_with('/') {
        format!("file://{profile_str}")
    } else {
        format!("file:///{profile_str}")
    }
}

/// Convierte varios Excel a PDF en una sola invocación de LibreOffice.
fn convert_batch_with_soffice(
    soffice: &str,
    jobs: &[ExportJob],
    pdf_dir: &Path,
) -> Result<(), String> {
    let mut command = Command::new(soffice);
    command
        .arg("--headless")
        .arg("--norestore")
        .arg("--nolockcheck")
        .arg("--nodefault")
        .arg(format!("-env:UserInstallation={}", profile_url()))
        .arg("--convert-to")
        .arg("pdf")
        .arg("--outdir")
        .arg(pdf_dir);
    for job in jobs {
        command.arg(&job.xlsx);
    }
    let output = command
        .output()
        .map_err(|e| format!("No se pudo ejecutar LibreOffice: {e}"))?;
    if jobs
        .iter()
        .all(|job| pdf_dir.join(format!("{}.pdf", job.stem)).is_file())
    {
        return Ok(());
    }
    Err(format!(
        "LibreOffice no generó todos los PDFs. {}{}",
        String::from_utf8_lossy(&output.stdout).trim(),
        String::from_utf8_lossy(&output.stderr).trim()
    ))
}

fn convert_one_internal(job: &ExportJob, pdf_dir: &Path) -> Result<PathBuf, String> {
    let doc = crate::office::to_document(&job.xlsx, "xlsx", &job.stem)?;
    let target = pdf_dir.join(format!("{}.pdf", job.stem));
    crate::text_pdf::render(&doc.lines, &doc.meta, &doc.format, &target)?;
    Ok(target)
}

#[tauri::command]
pub async fn adres_export_pdfs(request: AdresExportRequest) -> Result<AdresExportSummary, String> {
    tauri::async_runtime::spawn_blocking(move || adres_export_pdfs_sync(request))
        .await
        .map_err(|e| format!("La exportación de PDFs falló: {e}"))?
}

fn adres_export_pdfs_sync(request: AdresExportRequest) -> Result<AdresExportSummary, String> {
    if request.facturas.is_empty() {
        return Err("Agrega al menos una factura al listado.".into());
    }
    if request.output_dir.trim().is_empty() {
        return Err("Elige la carpeta de salida.".into());
    }

    let book = umya_spreadsheet::reader::xlsx::read(&request.path)
        .map_err(|e| format!("No se pudo abrir «{}»: {e}", request.path))?;
    let source = book
        .get_sheet_by_name(&request.sheet)
        .ok_or_else(|| format!("No se encontró la hoja «{}» en el archivo", request.sheet))?
        .clone();

    let header_row = request.header_row.max(1);
    let highest_row = source.get_highest_row().max(header_row);
    let highest_col = source.get_highest_column().max(1);
    if request.invoice_column >= highest_col {
        return Err("La columna de número de factura no existe en la hoja.".into());
    }
    let invoice_col = request.invoice_column + 1;

    // Facturas disponibles en la hoja, agrupadas por sus dígitos. Se tienen en
    // cuenta las combinaciones verticales de la columna de factura.
    let invoice_merges: Vec<(u32, u32, u32, u32)> = source
        .get_merge_cells()
        .iter()
        .filter_map(|range| parse_merge_range(&range.get_range()))
        .filter(|(start_col, _, end_col, _)| *start_col <= invoice_col && invoice_col <= *end_col)
        .collect();
    let mut rows_by_key: HashMap<String, Vec<u32>> = HashMap::new();
    for row in (header_row + 1)..=highest_row {
        let raw = invoice_value_for_row(&source, invoice_col, row, &invoice_merges);
        if raw.trim().is_empty() {
            continue;
        }
        rows_by_key.entry(factura_key(&raw)).or_default().push(row);
    }

    let output_dir = Path::new(&request.output_dir);
    std::fs::create_dir_all(output_dir).map_err(|e| {
        format!(
            "No se pudo crear la carpeta de salida «{}»: {e}",
            request.output_dir
        )
    })?;

    let nonce = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|value| value.as_nanos())
        .unwrap_or(0);
    let temp_root =
        std::env::temp_dir().join(format!("pdf-manager-adres-{}-{nonce}", std::process::id()));
    std::fs::create_dir_all(&temp_root)
        .map_err(|e| format!("No se pudo crear la carpeta temporal: {e}"))?;
    let pdf_dir = temp_root.join("pdf");
    std::fs::create_dir_all(&pdf_dir)
        .map_err(|e| format!("No se pudo crear la carpeta temporal de PDFs: {e}"))?;

    let notas_index = index_attachments(&request.nota_credito_dir)?;
    let soportes_index = index_attachments(&request.soportes_dir)?;

    let mut results: Vec<AdresFileResult> = Vec::new();
    let mut missing: Vec<String> = Vec::new();
    let mut jobs: Vec<ExportJob> = Vec::new();
    let mut job_targets: Vec<JobTarget> = Vec::new();
    let mut seen: HashSet<String> = HashSet::new();
    let mut used_stems: HashSet<String> = HashSet::new();

    for factura in &request.facturas {
        let key = factura_key(factura);
        if key.is_empty() {
            continue;
        }
        if !seen.insert(key.clone()) {
            continue;
        }
        let rows = match rows_by_key.get(&key) {
            Some(rows) if !rows.is_empty() => rows.clone(),
            _ => {
                missing.push(factura.clone());
                continue;
            }
        };

        let encontrada = source.get_value((invoice_col, rows[0])).trim().to_string();
        let stem = unique_stem(
            &build_filename(&request.name_pattern, &encontrada, &request.factura_format),
            &mut used_stems,
        );
        let notas = attachments_for(&notas_index, &key);
        let mut soportes = attachments_for(&soportes_index, &key);
        // Si ambas carpetas apuntan al mismo archivo, se incluye una sola vez.
        if !notas.is_empty() {
            let note_paths: HashSet<&str> = notas.iter().map(|item| item.path.as_str()).collect();
            soportes.retain(|item| !note_paths.contains(item.path.as_str()));
        }

        let job_index = jobs.len();
        let job_dir = temp_root.join(format!("job-{job_index}"));
        if let Err(error) = std::fs::create_dir_all(&job_dir) {
            results.push(AdresFileResult {
                factura: factura.clone(),
                factura_encontrada: encontrada,
                path: None,
                filas: rows.len(),
                notas: notas.len(),
                soportes: soportes.len(),
                ok: false,
                message: format!("No se pudo crear la carpeta temporal: {error}"),
            });
            continue;
        }

        match build_filtered_workbook(
            &book,
            &request.sheet,
            header_row,
            request.invoice_column,
            &rows,
            &job_dir,
            &stem,
        ) {
            Ok(xlsx) => {
                let final_path = unique_path(&output_dir.join(format!("{stem}.pdf")));
                job_targets.push(JobTarget {
                    result_index: results.len(),
                    final_path,
                    filas: rows.len(),
                    factura: factura.clone(),
                    encontrada: encontrada.clone(),
                    notas,
                    soportes,
                });
                jobs.push(ExportJob { xlsx, stem });
                results.push(AdresFileResult {
                    factura: factura.clone(),
                    factura_encontrada: encontrada,
                    path: None,
                    filas: rows.len(),
                    notas: 0,
                    soportes: 0,
                    ok: false,
                    message: "Pendiente de conversión".into(),
                });
            }
            Err(error) => {
                results.push(AdresFileResult {
                    factura: factura.clone(),
                    factura_encontrada: encontrada,
                    path: None,
                    filas: rows.len(),
                    notas: notas.len(),
                    soportes: soportes.len(),
                    ok: false,
                    message: error,
                });
            }
        }
    }

    // Conversión por lotes.
    let mut converted: HashSet<usize> = HashSet::new();
    if !jobs.is_empty() {
        if let Some(soffice) = crate::convert::find_soffice() {
            if convert_batch_with_soffice(&soffice, &jobs, &pdf_dir).is_ok() {
                for index in 0..jobs.len() {
                    converted.insert(index);
                }
            }
        }

        if converted.is_empty() {
            #[cfg(windows)]
            {
                if crate::convert::ms_office_available() {
                    for (index, job) in jobs.iter().enumerate() {
                        if crate::convert::convert_with_ms_office(&job.xlsx, "xlsx", &pdf_dir)
                            .is_ok()
                        {
                            converted.insert(index);
                        }
                    }
                }
            }
        }

        // Último recurso: motor interno de la aplicación.
        for (index, job) in jobs.iter().enumerate() {
            if converted.contains(&index) {
                continue;
            }
            if convert_one_internal(job, &pdf_dir).is_ok() {
                converted.insert(index);
            }
        }
    }

    // Mueve los PDFs a la carpeta de salida, anexa los adjuntos y completa cada
    // resultado. El orden final es: Excel exportado → notas crédito → soportes.
    for (job_index, job) in jobs.iter().enumerate() {
        let Some(target) = job_targets.get(job_index).cloned() else {
            continue;
        };
        let produced = pdf_dir.join(format!("{}.pdf", job.stem));
        let message;
        let ok;
        let path;
        if produced.is_file() {
            let total_attachments = target.notas.len() + target.soportes.len();
            let mut merge_error: Option<String> = None;
            let source = if total_attachments > 0 {
                match merge_with_attachments(
                    &produced,
                    &target.notas,
                    &target.soportes,
                    &pdf_dir,
                    &job.stem,
                ) {
                    Ok(merged) => merged,
                    Err(error) => {
                        merge_error = Some(error);
                        produced.clone()
                    }
                }
            } else {
                produced.clone()
            };

            match std::fs::rename(&source, &target.final_path)
                .or_else(|_| std::fs::copy(&source, &target.final_path).map(|_| ()))
            {
                Ok(_) => {
                    ok = true;
                    path = Some(target.final_path.to_string_lossy().to_string());
                    message = if let Some(error) = merge_error {
                        format!("PDF generado, pero no se pudieron unir los adjuntos: {error}")
                    } else if total_attachments > 0 {
                        format!(
                            "PDF generado con {} nota(s) crédito y {} soporte(s).",
                            target.notas.len(),
                            target.soportes.len()
                        )
                    } else {
                        "PDF generado.".to_string()
                    };
                }
                Err(error) => {
                    ok = false;
                    path = Some(source.to_string_lossy().to_string());
                    message = format!(
                        "El PDF se generó pero no se pudo mover a la carpeta de salida: {error}"
                    );
                }
            }
        } else {
            ok = false;
            path = None;
            message = "No se pudo convertir el Excel filtrado a PDF.".to_string();
        }
        if let Some(result) = results.get_mut(target.result_index) {
            result.ok = ok;
            result.path = path;
            result.message = message;
            result.filas = target.filas;
            result.notas = target.notas.len();
            result.soportes = target.soportes.len();
            result.factura = target.factura;
            result.factura_encontrada = target.encontrada;
        }
    }

    let _ = std::fs::remove_dir_all(&temp_root);
    Ok(AdresExportSummary { results, missing })
}

fn column_index(letters: &str) -> Option<u32> {
    if letters.is_empty() {
        return None;
    }
    let mut value = 0u32;
    for character in letters.chars() {
        let digit = character.to_ascii_uppercase() as u8;
        if !(b'A'..=b'Z').contains(&digit) {
            return None;
        }
        value = value * 26 + (digit - b'A' + 1) as u32;
    }
    Some(value)
}

fn column_letters(mut column: u32) -> String {
    let mut result = String::new();
    while column > 0 {
        let remainder = ((column - 1) % 26) as u8;
        result.insert(0, (b'A' + remainder) as char);
        column = (column - 1) / 26;
    }
    result
}

fn parse_cell_reference(text: &str) -> Option<(u32, u32)> {
    let letters: String = text
        .chars()
        .take_while(|c| c.is_ascii_alphabetic())
        .collect();
    let digits: String = text
        .chars()
        .skip(letters.len())
        .take_while(|c| c.is_ascii_digit())
        .collect();
    if letters.is_empty() || digits.is_empty() {
        return None;
    }
    Some((column_index(&letters)?, digits.parse::<u32>().ok()?))
}

fn parse_merge_range(range: &str) -> Option<(u32, u32, u32, u32)> {
    let (start, end) = range.split_once(':')?;
    let (start_col, start_row) = parse_cell_reference(start.trim())?;
    let (end_col, end_row) = parse_cell_reference(end.trim())?;
    Some((start_col, start_row, end_col, end_row))
}

/// Valor de la factura en una fila. Si la celda está vacía porque la factura
/// está combinada verticalmente, toma el valor de la celda superior de la
/// combinación.
fn invoice_value_for_row(
    worksheet: &umya_spreadsheet::Worksheet,
    invoice_column: u32,
    row: u32,
    invoice_merges: &[(u32, u32, u32, u32)],
) -> String {
    let direct = worksheet.get_value((invoice_column, row));
    if !direct.trim().is_empty() {
        return direct;
    }
    for (start_col, start_row, end_col, end_row) in invoice_merges {
        if *start_row <= row
            && row <= *end_row
            && *start_col <= invoice_column
            && invoice_column <= *end_col
        {
            let value = worksheet.get_value((*start_col, *start_row));
            if !value.trim().is_empty() {
                return value;
            }
        }
    }
    String::new()
}

fn cell_number(worksheet: &umya_spreadsheet::Worksheet, column: u32, row: u32) -> Option<f64> {
    if let Some(value) = worksheet.get_value_number((column, row)) {
        return Some(value);
    }
    let text = worksheet.get_value((column, row));
    let cleaned: String = text
        .chars()
        .filter(|c| !matches!(c, '$' | ',' | ' ' | '\u{a0}'))
        .collect();
    cleaned.parse::<f64>().ok()
}

/// Columna a la que apunta un `SUBTOTAL(9,<col>12:<col>2990)`.
fn subtotal_column(formula: &str) -> Option<u32> {
    let upper = formula.to_uppercase();
    let start = upper.find("SUBTOTAL(")? + "SUBTOTAL(".len();
    let rest = &formula[start..];
    let comma = rest.find(',')?;
    let range = rest[comma + 1..].trim_start();
    let letters: String = range
        .chars()
        .take_while(|c| c.is_ascii_alphabetic())
        .collect();
    column_index(&letters)
}

fn last_content_row(worksheet: &umya_spreadsheet::Worksheet, from_row: u32) -> u32 {
    let highest_row = worksheet.get_highest_row().max(from_row);
    let highest_col = worksheet.get_highest_column().max(1);
    for row in (from_row..=highest_row).rev() {
        for col in 1..=highest_col {
            if !worksheet.get_value((col, row)).trim().is_empty() {
                return row;
            }
            if worksheet
                .get_cell((col, row))
                .map(|cell| !cell.get_formula().is_empty())
                .unwrap_or(false)
            {
                return row;
            }
        }
    }
    from_row.saturating_sub(1)
}

/// Deja en la hoja únicamente las filas de la factura y el bloque de resumen
/// que va después de los datos, moviéndolas al bloque contiguo justo debajo del
/// encabezado. Se copian celdas, estilos y combinaciones; además se recalculan
/// los SUBTOTAL del resumen para las filas que quedaron.
fn compact_rows(
    worksheet: &mut umya_spreadsheet::Worksheet,
    header_row: u32,
    keep_rows: &[u32],
    summary_rows: &[u32],
) {
    let keep: HashSet<u32> = keep_rows.iter().copied().collect();
    let summary: HashSet<u32> = summary_rows.iter().copied().collect();
    let highest_col = worksheet.get_highest_column().max(1);

    // Sumas por columna de las filas de la factura (sin contar el resumen).
    let mut sums = vec![0.0f64; highest_col as usize + 1];
    for row in keep_rows.iter().filter(|row| !summary.contains(row)) {
        for col in 1..=highest_col {
            if let Some(value) = cell_number(worksheet, col, *row) {
                sums[col as usize] += value;
            }
        }
    }

    // Fórmulas del resumen que hay que convertir a su total para esta factura.
    let mut overrides: Vec<(u32, u32, f64)> = Vec::new();
    for row in summary_rows {
        for col in 1..=highest_col {
            let Some(cell) = worksheet.get_cell((col, *row)) else {
                continue;
            };
            let formula = cell.get_formula();
            if formula.is_empty() || !formula.to_uppercase().contains("SUBTOTAL(") {
                continue;
            }
            if let Some(source_col) = subtotal_column(formula) {
                overrides.push((col, *row, sums[source_col as usize]));
            }
        }
    }

    // Combinaciones originales: se reconstruyen al final con las filas nuevas.
    let merges: Vec<(u32, u32, u32, u32)> = worksheet
        .get_merge_cells()
        .iter()
        .filter_map(|range| parse_merge_range(&range.get_range()))
        .collect();

    let mut source_to_target: HashMap<u32, u32> = HashMap::new();
    for (index, source_row) in keep_rows.iter().enumerate() {
        source_to_target.insert(*source_row, header_row + 1 + index as u32);
    }

    let mut by_row: HashMap<u32, Vec<umya_spreadsheet::Cell>> = HashMap::new();
    for ((row, _col), cell) in worksheet.get_collection_to_hashmap().iter() {
        if *row > header_row && keep.contains(row) {
            by_row.entry(*row).or_default().push((**cell).clone());
        }
    }

    let to_remove: Vec<(u32, u32)> = worksheet
        .get_collection_to_hashmap()
        .keys()
        .filter(|(row, _)| *row > header_row)
        .map(|(row, col)| (*col, *row))
        .collect();
    for coordinate in to_remove {
        worksheet.remove_cell(coordinate);
    }

    let heights: Vec<Option<f64>> = keep_rows
        .iter()
        .map(|row| {
            worksheet
                .get_row_dimension(row)
                .map(|dimension| *dimension.get_height())
        })
        .collect();
    let dimensions_to_remove: Vec<u32> = worksheet
        .get_row_dimensions_to_hashmap()
        .keys()
        .filter(|row| **row > header_row)
        .copied()
        .collect();
    for row in dimensions_to_remove {
        worksheet.get_row_dimensions_to_hashmap_mut().remove(&row);
    }

    for (index, source_row) in keep_rows.iter().enumerate() {
        let target_row = header_row + 1 + index as u32;
        if let Some(cells) = by_row.get(source_row) {
            for cell in cells {
                let mut copy = cell.clone();
                let col = *copy.get_coordinate().get_col_num();
                // En un PDF no se recalculan fórmulas y las referencias
                // quedarían apuntando a las filas originales; se conserva el
                // valor mostrado. El resumen se corrige más abajo.
                copy.get_cell_value_mut().remove_formula();
                copy.set_coordinate((col, target_row));
                worksheet.set_cell(copy);
            }
        }
        if let Some(Some(height)) = heights.get(index) {
            worksheet
                .get_row_dimension_mut(&target_row)
                .set_height(*height);
        }
    }

    for (col, source_row, value) in overrides {
        if let Some(target_row) = source_to_target.get(&source_row) {
            worksheet
                .get_cell_mut((col, *target_row))
                .set_value_number(value);
        }
    }

    // Reconstruye las combinaciones. Las del preámbulo se dejan intactas; las
    // de datos se remapean a las nuevas filas. Si una combinación original
    // abarcaba filas eliminadas de otra factura, se descarta.
    worksheet.get_merge_cells_mut().clear();
    for (start_col, start_row, end_col, end_row) in merges {
        if end_row <= header_row {
            worksheet.add_merge_cells(format!(
                "{}{}:{}{}",
                column_letters(start_col),
                start_row,
                column_letters(end_col),
                end_row
            ));
            continue;
        }
        if start_row <= header_row {
            continue;
        }
        let kept_in_range: Vec<u32> = keep_rows
            .iter()
            .copied()
            .filter(|row| *row >= start_row && *row <= end_row)
            .collect();
        if kept_in_range.is_empty() {
            continue;
        }
        let first = *kept_in_range.first().unwrap();
        let last = *kept_in_range.last().unwrap();
        if last - first + 1 != kept_in_range.len() as u32 {
            continue;
        }
        let Some(new_start) = source_to_target.get(&first).copied() else {
            continue;
        };
        let Some(new_end) = source_to_target.get(&last).copied() else {
            continue;
        };
        if new_start == new_end && start_col == end_col {
            continue;
        }
        worksheet.add_merge_cells(format!(
            "{}{}:{}{}",
            column_letters(start_col),
            new_start,
            column_letters(end_col),
            new_end
        ));
    }
}

fn paper_dimensions(paper_size: u32) -> (f64, f64) {
    match paper_size {
        1 => (612.0, 792.0),    // Letter
        5 => (612.0, 1008.0),   // Legal
        8 => (841.89, 1190.55), // A3
        _ => (595.28, 841.89),  // A4
    }
}

/// Evita que una fila o una combinación de celdas quede partida entre dos
/// páginas. Calcula bloques atómicos (filas unidas por combinaciones), ajusta
/// la escala si el bloque más alto no cabe y coloca saltos de página manuales
/// justo antes de cada bloque.
fn ensure_page_layout(worksheet: &mut umya_spreadsheet::Worksheet, header_row: u32) {
    let highest_row = worksheet.get_highest_row();
    if highest_row <= header_row {
        return;
    }

    let setup = worksheet.get_page_setup();
    let paper = *setup.get_paper_size();
    let (portrait_width, portrait_height) = paper_dimensions(paper);
    let landscape = matches!(
        *setup.get_orientation(),
        umya_spreadsheet::OrientationValues::Landscape
    );
    let (_, page_height) = if landscape {
        (portrait_height, portrait_width)
    } else {
        (portrait_width, portrait_height)
    };
    let margins = worksheet.get_page_margins();
    let usable = page_height - (*margins.get_top() + *margins.get_bottom()) * 72.0;
    if usable <= 0.0 {
        return;
    }

    let default_height = match *worksheet
        .get_sheet_format_properties()
        .get_default_row_height()
    {
        value if value > 0.0 => value,
        _ => 14.4,
    };
    let row_height = |worksheet: &umya_spreadsheet::Worksheet, row: u32| {
        worksheet
            .get_row_dimension(&row)
            .map(|dimension| *dimension.get_height())
            .filter(|height| *height > 0.0)
            .unwrap_or(default_height)
    };

    // Filas que forman un mismo bloque porque una combinación las une.
    let mut end_by_row: HashMap<u32, u32> = ((header_row + 1)..=highest_row)
        .map(|row| (row, row))
        .collect();
    for range in worksheet.get_merge_cells() {
        let Some((_, start_row, _, end_row)) = parse_merge_range(&range.get_range()) else {
            continue;
        };
        if end_row <= start_row || end_row <= header_row {
            continue;
        }
        let from = start_row.max(header_row + 1);
        let to = end_row.min(highest_row);
        for row in from..=to {
            if let Some(current) = end_by_row.get_mut(&row) {
                *current = (*current).max(to);
            }
        }
    }

    let mut blocks: Vec<(u32, u32)> = Vec::new();
    let mut row = header_row + 1;
    while row <= highest_row {
        let mut end = *end_by_row.get(&row).unwrap_or(&row);
        loop {
            let mut changed = false;
            for current in row..=end {
                if let Some(next) = end_by_row.get(&current) {
                    if *next > end {
                        end = *next;
                        changed = true;
                    }
                }
            }
            if !changed {
                break;
            }
        }
        blocks.push((row, end));
        row = end + 1;
    }

    let header_height: f64 = (1..=header_row).map(|row| row_height(worksheet, row)).sum();
    let max_block_height = blocks
        .iter()
        .map(|(start, end)| {
            (*start..=*end)
                .map(|row| row_height(worksheet, row))
                .sum::<f64>()
        })
        .fold(0.0f64, f64::max);

    let mut scale = (*setup.get_scale() as f64 / 100.0).clamp(0.1, 2.0);
    let safety = 6.0;
    if max_block_height > 0.0 {
        let needed = (usable - safety) / (max_block_height + header_height);
        if needed < scale {
            scale = (needed * 100.0).floor() / 100.0;
        }
    }
    scale = scale.clamp(0.25, 2.0);
    worksheet
        .get_page_setup_mut()
        .set_scale((scale * 100.0).round() as u32);

    let available = (usable - safety) / scale - header_height;
    if available <= 0.0 {
        return;
    }

    let mut breaks: Vec<u32> = Vec::new();
    let mut used = 0.0f64;
    for (start, end) in blocks {
        let height: f64 = (start..=end).map(|row| row_height(worksheet, row)).sum();
        if used > 0.0 && used + height > available {
            breaks.push(start.saturating_sub(1));
            used = 0.0;
        }
        used += height;
    }

    let mut row_breaks = umya_spreadsheet::RowBreaks::default();
    for id in breaks {
        let mut item = umya_spreadsheet::Break::default();
        item.set_id(id).set_max(16383).set_manual_page_break(true);
        row_breaks.add_break_list(item);
    }
    worksheet.set_row_breaks(row_breaks);
}

/// umya-spreadsheet conserva los nombres definidos del libro pero no los
/// expone, así que el área de impresión original (A1:L2996) seguiría mandando y
/// Excel/LibreOffice imprimiría decenas de páginas vacías. Se eliminan del XML
/// el área de impresión y el rango del filtro; las filas usadas quedan como
/// límite natural y se mantienen los títulos de impresión (filas 1-11).
fn remove_stale_defined_names(path: &Path) -> Result<(), String> {
    let file = std::fs::File::open(path)
        .map_err(|e| format!("No se pudo abrir el Excel filtrado: {e}"))?;
    let mut archive = zip::ZipArchive::new(file)
        .map_err(|e| format!("No se pudo leer el Excel filtrado: {e}"))?;

    let temp = path.with_extension("defined.tmp");
    let temp_file = std::fs::File::create(&temp)
        .map_err(|e| format!("No se pudo crear el temporal del Excel: {e}"))?;
    let mut writer = zip::ZipWriter::new(temp_file);
    let options = zip::write::SimpleFileOptions::default()
        .compression_method(zip::CompressionMethod::Deflated);

    let mut result: Result<(), String> = Ok(());
    for index in 0..archive.len() {
        let mut entry = match archive.by_index(index) {
            Ok(entry) => entry,
            Err(error) => {
                result = Err(format!("No se pudo leer una parte del Excel: {error}"));
                break;
            }
        };
        let name = entry.name().to_string();
        let mut bytes = Vec::new();
        if let Err(error) = entry.read_to_end(&mut bytes) {
            result = Err(format!("No se pudo leer «{name}» del Excel: {error}"));
            break;
        }

        let data = if name == "xl/workbook.xml" {
            let xml = String::from_utf8_lossy(&bytes).to_string();
            let mut output = String::with_capacity(xml.len());
            let mut rest = xml.as_str();
            while let Some(start) = rest.find("<definedName ") {
                output.push_str(&rest[..start]);
                let after = &rest[start..];
                let Some(end) = after.find("</definedName>") else {
                    output.push_str(after);
                    rest = "";
                    break;
                };
                let end = end + "</definedName>".len();
                let block = &after[..end];
                let lower = block.to_lowercase();
                if !lower.contains("print_area") && !lower.contains("_filterdatabase") {
                    output.push_str(block);
                }
                rest = &after[end..];
            }
            output.push_str(rest);
            output.into_bytes()
        } else {
            bytes
        };

        if let Err(error) = writer.start_file(name, options) {
            result = Err(format!("No se pudo reconstruir el Excel: {error}"));
            break;
        }
        if let Err(error) = writer.write_all(&data) {
            result = Err(format!("No se pudo escribir el Excel filtrado: {error}"));
            break;
        }
    }

    if let Err(error) = result {
        let _ = std::fs::remove_file(&temp);
        return Err(error);
    }

    writer
        .finish()
        .map_err(|e| format!("No se pudo cerrar el Excel filtrado: {e}"))?;
    std::fs::remove_file(path)
        .map_err(|e| format!("No se pudo reemplazar el Excel filtrado: {e}"))?;
    std::fs::rename(&temp, path)
        .map_err(|e| format!("No se pudo guardar el Excel filtrado: {e}"))?;
    Ok(())
}

fn build_filtered_workbook(
    book: &umya_spreadsheet::Spreadsheet,
    sheet_name: &str,
    header_row: u32,
    invoice_column: u32,
    keep_rows: &[u32],
    out_dir: &Path,
    stem: &str,
) -> Result<PathBuf, String> {
    let source = book
        .get_sheet_by_name(sheet_name)
        .ok_or_else(|| format!("No se encontró la hoja «{sheet_name}»"))?;
    let invoice_col = invoice_column + 1;

    // Los datos terminan en la última fila con factura. Lo que sigue es el
    // bloque de resumen (totales y cuadro de cálculo) que también se conserva.
    let invoice_merges: Vec<(u32, u32, u32, u32)> = source
        .get_merge_cells()
        .iter()
        .filter_map(|range| parse_merge_range(&range.get_range()))
        .filter(|(start_col, _, end_col, _)| *start_col <= invoice_col && invoice_col <= *end_col)
        .collect();
    let data_end = ((header_row + 1)..=source.get_highest_row())
        .rev()
        .find(|row| {
            !invoice_value_for_row(source, invoice_col, *row, &invoice_merges)
                .trim()
                .is_empty()
        })
        .unwrap_or(header_row);
    let summary_start = data_end + 1;
    let summary_end = last_content_row(source, summary_start).min(source.get_highest_row());
    let summary_rows: Vec<u32> = if summary_start <= summary_end {
        (summary_start..=summary_end).collect()
    } else {
        Vec::new()
    };

    let mut all_keep = keep_rows.to_vec();
    for row in &summary_rows {
        if !all_keep.contains(row) {
            all_keep.push(*row);
        }
    }
    all_keep.sort_unstable();

    let mut filtered = book.clone();

    // Conserva únicamente la hoja del archivo seleccionado.
    let names: Vec<String> = filtered
        .get_sheet_collection()
        .iter()
        .map(|sheet| sheet.get_name().to_string())
        .collect();
    for name in names {
        if name != sheet_name {
            let _ = filtered.remove_sheet_by_name(&name);
        }
    }

    let worksheet = filtered
        .get_sheet_by_name_mut(sheet_name)
        .ok_or_else(|| format!("No se encontró la hoja «{sheet_name}»"))?;
    compact_rows(worksheet, header_row, &all_keep, &summary_rows);
    ensure_page_layout(worksheet, header_row);
    worksheet.remove_auto_filter();

    // Quita el área de impresión y el rango del filtro original para que
    // LibreOffice/Excel no imprima filas vacías que ya no existen.
    let defined_names: Vec<umya_spreadsheet::DefinedName> = filtered
        .get_defined_names()
        .iter()
        .filter(|name| {
            let lower = name.get_name().to_lowercase();
            !lower.contains("print_area") && !lower.contains("filterdatabase")
        })
        .cloned()
        .collect();
    filtered.set_defined_names(defined_names);

    let output = out_dir.join(format!("{stem}.xlsx"));
    umya_spreadsheet::writer::xlsx::write(&filtered, &output)
        .map_err(|e| format!("No se pudo escribir el Excel filtrado: {e}"))?;
    remove_stale_defined_names(&output)?;
    Ok(output)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    fn example() -> String {
        PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("..")
            .join("examples")
            .join("epicrisis")
            .join("PAQUETE 31103.xlsx")
            .to_string_lossy()
            .to_string()
    }

    #[test]
    fn detects_invoice_header_and_exports_filtered_pdf() {
        let path = example();
        if !Path::new(&path).is_file() {
            eprintln!("Excel de ejemplo no disponible: test omitido");
            return;
        }

        let sheets = adres_list_sheets(path.clone()).unwrap();
        let hoja1 = sheets.iter().find(|sheet| sheet.name == "Hoja1").unwrap();
        assert_eq!(hoja1.header_row, 11);
        assert_eq!(hoja1.invoice_column, Some(1));
        assert!(hoja1
            .headers
            .iter()
            .any(|header| header == "Número Factura"));

        let out_dir =
            std::env::temp_dir().join(format!("pdf-manager-adres-test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&out_dir);
        let note_dir = out_dir.join("notas");
        let support_dir = out_dir.join("soportes");
        std::fs::create_dir_all(&note_dir).unwrap();
        std::fs::create_dir_all(&support_dir).unwrap();
        write_text_pdf(&note_dir.join("SJP0000274425.pdf"), "MARCA NOTA CREDITO");
        write_text_pdf(&support_dir.join("SJP274425.pdf"), "MARCA SOPORTE BASE");
        write_text_pdf(&support_dir.join("SJP274425-10.pdf"), "MARCA SOPORTE DIEZ");
        write_text_pdf(&support_dir.join("SJP274425-2.pdf"), "MARCA SOPORTE DOS");

        let summary = adres_export_pdfs_sync(AdresExportRequest {
            path,
            sheet: "Hoja1".into(),
            header_row: 11,
            invoice_column: 1,
            facturas: vec!["SJP274425".into(), "NO-EXISTE".into()],
            output_dir: out_dir.to_string_lossy().to_string(),
            name_pattern: "epicrisis-{factura}-81900".into(),
            factura_format: "original".into(),
            nota_credito_dir: note_dir.to_string_lossy().to_string(),
            soportes_dir: support_dir.to_string_lossy().to_string(),
        })
        .unwrap();

        assert_eq!(summary.missing, vec!["NO-EXISTE"]);
        assert_eq!(summary.results.len(), 1);
        assert!(summary.results[0].ok, "{}", summary.results[0].message);
        assert!(summary.results[0].filas > 0);
        assert_eq!(summary.results[0].notas, 1);
        assert_eq!(summary.results[0].soportes, 3);
        let pdf = summary.results[0].path.clone().unwrap();
        assert!(Path::new(&pdf).is_file());
        assert!(pdf.ends_with("epicrisis-SJP274425-81900.pdf"));
        let (pages, _) = crate::pdf_ops::inspect(&pdf).unwrap();
        assert!(pages >= 5);
        // Antes del arreglo del área de impresión salían ~70 páginas, casi
        // todas solo con el encabezado.
        assert!(pages <= 20, "se generaron demasiadas páginas: {pages}");

        let document = lopdf::Document::load(&pdf).unwrap();
        let texts: Vec<String> = (1..=pages)
            .map(|page| document.extract_text(&[page]).unwrap_or_default())
            .collect();
        let note_page = texts
            .iter()
            .position(|text| text.contains("MARCA NOTA CREDITO"))
            .expect("nota crédito en el PDF");
        let base_page = texts
            .iter()
            .position(|text| text.contains("MARCA SOPORTE BASE"))
            .expect("soporte base en el PDF");
        let two_page = texts
            .iter()
            .position(|text| text.contains("MARCA SOPORTE DOS"))
            .expect("soporte 2 en el PDF");
        let ten_page = texts
            .iter()
            .position(|text| text.contains("MARCA SOPORTE DIEZ"))
            .expect("soporte 10 en el PDF");
        assert!(note_page > 0);
        assert!(base_page > note_page);
        assert!(two_page > base_page);
        assert!(ten_page > two_page);

        let _ = std::fs::remove_dir_all(&out_dir);
    }

    #[test]
    fn filtered_workbook_keeps_preamble_and_only_invoice_rows() {
        let path = example();
        if !Path::new(&path).is_file() {
            eprintln!("Excel de ejemplo no disponible: test omitido");
            return;
        }

        let book = umya_spreadsheet::reader::xlsx::read(&path).unwrap();
        let source = book.get_sheet_by_name("Hoja1").unwrap();
        let header_row = 11;
        let invoice_col = 2;
        let rows: Vec<u32> = ((header_row + 1)..=source.get_highest_row())
            .filter(|row| factura_key(&source.get_value((invoice_col, *row))) == "274425")
            .collect();
        assert!(!rows.is_empty());

        let dir =
            std::env::temp_dir().join(format!("pdf-manager-adres-xlsx-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let output =
            build_filtered_workbook(&book, "Hoja1", header_row, 1, &rows, &dir, "filtrado")
                .unwrap();

        let filtered = umya_spreadsheet::reader::xlsx::read(&output).unwrap();
        let sheet = filtered.get_sheet_by_name("Hoja1").unwrap();
        assert_eq!(sheet.get_value((2u32, header_row)), "Número Factura");
        assert!(sheet.get_value((3u32, 9u32)).contains("ADMINISTRADORA"));

        let data_last = header_row + rows.len() as u32;
        // Después de los datos quedan el total y el cuadro de resumen (2991-2996).
        assert_eq!(sheet.get_highest_row(), data_last + 6);
        for row in (header_row + 1)..=data_last {
            let value = sheet.get_value((invoice_col, row));
            if !value.trim().is_empty() {
                assert_eq!(factura_key(&value), "274425");
            }
        }

        let source_sheet = book.get_sheet_by_name("Hoja1").unwrap();
        let sum = |column: u32| -> f64 {
            rows.iter()
                .filter_map(|row| cell_number(source_sheet, column, *row))
                .sum()
        };
        let total_row = data_last + 1;
        assert!((sheet.get_value_number((3u32, total_row)).unwrap() - sum(3)).abs() < 0.01);
        assert!((sheet.get_value_number((4u32, total_row)).unwrap() - sum(4)).abs() < 0.01);
        assert!((sheet.get_value_number((10u32, total_row)).unwrap() - sum(10)).abs() < 0.01);
        assert!((sheet.get_value_number((11u32, total_row)).unwrap() - sum(11)).abs() < 0.01);
        assert_eq!(sheet.get_value((9u32, data_last + 4)), "VLR TOTAL ACEPTADO");
        assert!((sheet.get_value_number((10u32, data_last + 4)).unwrap() - sum(10)).abs() < 0.01);

        assert!(
            sheet
                .get_merge_cells()
                .iter()
                .all(|range| parse_merge_range(&range.get_range())
                    .map(|(_, _, _, end_row)| end_row <= sheet.get_highest_row())
                    .unwrap_or(false)),
            "quedaron combinaciones fuera de las filas conservadas"
        );

        // Ningún salto de página manual puede caer dentro de una combinación.
        let breaks: Vec<u32> = sheet
            .get_row_breaks()
            .get_break_list()
            .iter()
            .map(|item| *item.get_id() + 1)
            .collect();
        for range in sheet.get_merge_cells() {
            let Some((_, start_row, _, end_row)) = parse_merge_range(&range.get_range()) else {
                continue;
            };
            if end_row > start_row && start_row > header_row {
                assert!(
                    !breaks.iter().any(|row| *row > start_row && *row <= end_row),
                    "salto de página dentro de la combinación {range:?}"
                );
            }
        }

        let _ = std::fs::remove_dir_all(&dir);
    }

    fn write_text_pdf(path: &Path, text: &str) {
        let document = crate::convert::text_document(text, "txt", "prueba");
        crate::text_pdf::render(&document.lines, &document.meta, &document.format, path).unwrap();
    }

    #[test]
    fn attachment_index_groups_and_sorts_by_numeric_suffix() {
        let dir =
            std::env::temp_dir().join(format!("pdf-manager-adres-order-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        for name in [
            "SJP274425-10.pdf",
            "SJP274425-2.pdf",
            "SJP0000274425-1.pdf",
            "SJP274425.pdf",
            "OTRA-1.pdf",
        ] {
            std::fs::write(dir.join(name), b"").unwrap();
        }

        let index = index_attachments(dir.to_str().unwrap()).unwrap();
        let stems: Vec<String> = index
            .get("274425")
            .unwrap()
            .iter()
            .map(|item| item.stem.clone())
            .collect();
        assert_eq!(
            stems,
            vec![
                "SJP274425",
                "SJP0000274425-1",
                "SJP274425-2",
                "SJP274425-10"
            ]
        );
        assert!(index.get("999999").is_none());

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn merge_keeps_exported_then_note_then_supports() {
        let dir =
            std::env::temp_dir().join(format!("pdf-manager-adres-merge-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();

        let exported = dir.join("exportado.pdf");
        write_text_pdf(&exported, "DOCUMENTO EXPORTADO");
        let note = dir.join("nota.pdf");
        write_text_pdf(&note, "NOTA CREDITO");
        let support1 = dir.join("soporte-1.pdf");
        write_text_pdf(&support1, "SOPORTE UNO");
        let support2 = dir.join("soporte-2.pdf");
        write_text_pdf(&support2, "SOPORTE DOS");

        let notes = vec![Attachment {
            path: note.to_string_lossy().to_string(),
            suffix: 0,
            stem: "nota".into(),
        }];
        let supports = vec![
            Attachment {
                path: support1.to_string_lossy().to_string(),
                suffix: 1,
                stem: "soporte-1".into(),
            },
            Attachment {
                path: support2.to_string_lossy().to_string(),
                suffix: 2,
                stem: "soporte-2".into(),
            },
        ];
        let merged = merge_with_attachments(&exported, &notes, &supports, &dir, "final").unwrap();

        let document = lopdf::Document::load(&merged).unwrap();
        assert_eq!(document.get_pages().len(), 4);
        let page1 = document.extract_text(&[1]).unwrap();
        let page2 = document.extract_text(&[2]).unwrap();
        let page3 = document.extract_text(&[3]).unwrap();
        let page4 = document.extract_text(&[4]).unwrap();
        assert!(page1.contains("EXPORTADO"));
        assert!(page2.contains("NOTA CREDITO"));
        assert!(page3.contains("SOPORTE UNO"));
        assert!(page4.contains("SOPORTE DOS"));

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn invoice_value_uses_vertical_merged_cell() {
        let mut book = umya_spreadsheet::new_file();
        let sheet = book.get_sheet_mut(&0).unwrap();
        sheet.get_cell_mut((1u32, 2u32)).set_value("SJP123456");
        sheet.add_merge_cells("A2:A4");

        let merges = vec![(1, 2, 1, 4)];
        assert_eq!(invoice_value_for_row(sheet, 1, 3, &merges), "SJP123456");
        assert_eq!(invoice_value_for_row(sheet, 1, 5, &merges), "");
    }

    #[test]
    fn builds_names_in_each_format() {
        assert_eq!(
            build_filename("epicrisis-{factura}-81900", "SJP274425", "original"),
            "epicrisis-SJP274425-81900"
        );
        assert_eq!(
            build_filename("epicrisis-{factura}-81900", "SJP274425", "digitos"),
            "epicrisis-274425-81900"
        );
        assert_eq!(
            build_filename("epicrisis-{factura}-81900", "SJP274425", "ceros"),
            "epicrisis-SJP0000274425-81900"
        );
        assert_eq!(
            build_filename("constante", "SJP274425", "original"),
            "constante-SJP274425"
        );
    }
}
