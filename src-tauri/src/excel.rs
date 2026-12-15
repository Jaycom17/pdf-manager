use std::collections::HashMap;

use calamine::{open_workbook_auto, Data, Reader};
use rust_xlsxwriter::{Format, Workbook, Worksheet, XlsxError};
use serde::{Deserialize, Serialize};

const PREVIEW_ROWS: usize = 200;

pub(crate) fn data_to_string(data: &Data) -> String {
    match data {
        Data::Empty => String::new(),
        Data::Int(v) => v.to_string(),
        Data::Float(v) => {
            if v.fract() == 0.0 && v.abs() < 1e15 {
                format!("{}", *v as i64)
            } else {
                format!("{v}")
            }
        }
        Data::String(s) => s.clone(),
        Data::Bool(v) => v.to_string(),
        Data::DateTime(dt) => {
            let (y, mo, d, h, mi, s, milli) = dt.to_ymd_hms_milli();
            if h == 0 && mi == 0 && s == 0 && milli == 0 {
                format!("{y:04}-{mo:02}-{d:02}")
            } else if milli > 0 {
                format!("{y:04}-{mo:02}-{d:02} {h:02}:{mi:02}:{s:02}.{milli:03}")
            } else {
                format!("{y:04}-{mo:02}-{d:02} {h:02}:{mi:02}:{s:02}")
            }
        }
        Data::DateTimeIso(s) => s.clone(),
        Data::DurationIso(s) => s.clone(),
        Data::Error(e) => format!("{e}"),
    }
}

fn data_to_key(data: &Data) -> String {
    data_to_string(data).trim().to_lowercase()
}

fn header_name(value: &str, index: usize) -> String {
    if value.trim().is_empty() {
        format!("Columna {}", index + 1)
    } else {
        value.to_string()
    }
}

struct SheetData {
    headers: Vec<String>,
    rows: Vec<Vec<Data>>,
}

fn read_sheet_data(path: &str, sheet: &str) -> Result<SheetData, String> {
    let mut workbook =
        open_workbook_auto(path).map_err(|e| format!("No se pudo abrir '{path}': {e}"))?;
    let range = workbook
        .worksheet_range(sheet)
        .map_err(|e| format!("No se pudo leer la hoja '{sheet}' de '{path}': {e}"))?;

    let mut rows_iter = range.rows();
    let headers: Vec<String> = match rows_iter.next() {
        Some(row) => row
            .iter()
            .enumerate()
            .map(|(i, d)| header_name(&data_to_string(d), i))
            .collect(),
        None => Vec::new(),
    };
    let rows: Vec<Vec<Data>> = rows_iter.map(|row| row.to_vec()).collect();

    Ok(SheetData { headers, rows })
}

fn row_key(row: &[Data], column: usize) -> String {
    row.get(column).map(data_to_key).unwrap_or_default()
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SheetSummary {
    pub name: String,
    pub headers: Vec<String>,
    pub row_count: usize,
    pub column_count: usize,
}

#[tauri::command]
pub fn list_sheets(path: String) -> Result<Vec<SheetSummary>, String> {
    let mut workbook = open_workbook_auto(&path).map_err(|e| format!("No se pudo abrir el archivo: {e}"))?;
    let names = workbook.sheet_names().to_vec();
    let mut result = Vec::with_capacity(names.len());

    for name in names {
        let mut summary = SheetSummary {
            name: name.clone(),
            headers: Vec::new(),
            row_count: 0,
            column_count: 0,
        };
        if let Ok(range) = workbook.worksheet_range(&name) {
            let (height, width) = range.get_size();
            summary.column_count = width;
            summary.row_count = height.saturating_sub(1);
            if let Some(first) = range.rows().next() {
                summary.headers = first
                    .iter()
                    .enumerate()
                    .map(|(i, d)| header_name(&data_to_string(d), i))
                    .collect();
            }
        }
        result.push(summary);
    }

    Ok(result)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TableData {
    pub headers: Vec<String>,
    pub rows: Vec<Vec<String>>,
    pub row_count: usize,
}

#[tauri::command]
pub fn read_sheet(path: String, sheet: String) -> Result<TableData, String> {
    let data = read_sheet_data(&path, &sheet)?;
    let row_count = data.rows.len();
    let rows = data
        .rows
        .iter()
        .map(|row| row.iter().map(data_to_string).collect())
        .collect();
    Ok(TableData {
        headers: data.headers,
        rows,
        row_count,
    })
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SourceConfig {
    pub path: String,
    pub sheet: String,
    #[serde(default)]
    pub key_column: Option<usize>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ColumnMapping {
    pub output_index: usize,
    #[serde(default)]
    pub output_header: String,
    pub source_index: usize,
    pub source_column: usize,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MergeRequest {
    #[serde(default)]
    pub template_path: Option<String>,
    #[serde(default)]
    pub template_sheet: Option<String>,
    pub sources: Vec<SourceConfig>,
    pub mappings: Vec<ColumnMapping>,
    #[serde(default = "default_join_type")]
    pub join_type: String,
    pub output_path: String,
    #[serde(default)]
    pub output_sheet_name: Option<String>,
}

fn default_join_type() -> String {
    "left".to_string()
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MergeResult {
    pub output_path: String,
    pub total_rows: usize,
    pub headers: Vec<String>,
    pub preview: Vec<Vec<String>>,
    pub skipped_rows: usize,
}

fn write_data(
    worksheet: &mut Worksheet,
    row: u32,
    col: u16,
    data: &Data,
    date_fmt: &Format,
    datetime_fmt: &Format,
) -> Result<(), XlsxError> {
    match data {
        Data::Empty => {}
        Data::Int(v) => {
            worksheet.write(row, col, *v)?;
        }
        Data::Float(v) => {
            worksheet.write(row, col, *v)?;
        }
        Data::String(s) => {
            worksheet.write(row, col, s.as_str())?;
        }
        Data::Bool(v) => {
            worksheet.write(row, col, *v)?;
        }
        Data::DateTime(dt) => {
            let (_, _, _, h, mi, s, milli) = dt.to_ymd_hms_milli();
            match rust_xlsxwriter::ExcelDateTime::from_serial_datetime(dt.as_f64()) {
                Ok(value) => {
                    if h == 0 && mi == 0 && s == 0 && milli == 0 {
                        worksheet.write_with_format(row, col, &value, date_fmt)?;
                    } else {
                        worksheet.write_with_format(row, col, &value, datetime_fmt)?;
                    }
                }
                Err(_) => {
                    worksheet.write(row, col, data_to_string(data).as_str())?;
                }
            }
        }
        Data::DateTimeIso(s) => {
            worksheet.write(row, col, s.as_str())?;
        }
        Data::DurationIso(s) => {
            worksheet.write(row, col, s.as_str())?;
        }
        Data::Error(e) => {
            worksheet.write(row, col, format!("{e}").as_str())?;
        }
    }
    Ok(())
}

#[tauri::command]
pub fn merge_files(request: MergeRequest) -> Result<MergeResult, String> {
    if request.sources.is_empty() {
        return Err("Debes agregar al menos un archivo de origen.".into());
    }

    let mut sources = Vec::with_capacity(request.sources.len());
    for source in &request.sources {
        sources.push(read_sheet_data(&source.path, &source.sheet)?);
    }

    let mut headers: Vec<String> = Vec::new();
    if let Some(template_path) = request.template_path.as_deref() {
        if !template_path.trim().is_empty() {
            let template_sheet = request
                .template_sheet
                .clone()
                .filter(|s| !s.trim().is_empty())
                .or_else(|| {
                    open_workbook_auto(template_path)
                        .ok()
                        .and_then(|wb| wb.sheet_names().first().cloned())
                })
                .unwrap_or_else(|| "Sheet1".to_string());
            let template = read_sheet_data(template_path, &template_sheet)?;
            headers = template.headers;
        }
    }

    let max_output = request
        .mappings
        .iter()
        .map(|m| m.output_index)
        .max()
        .unwrap_or(0);

    if headers.is_empty() {
        headers = vec![String::new(); max_output + 1];
        for mapping in &request.mappings {
            if !mapping.output_header.trim().is_empty() {
                headers[mapping.output_index] = mapping.output_header.clone();
            }
        }
    }
    if headers.len() <= max_output {
        headers.resize(max_output + 1, String::new());
    }

    let key_columns: Vec<Option<usize>> = request
        .sources
        .iter()
        .map(|source| source.key_column)
        .collect();

    let join_inner = request.join_type.eq_ignore_ascii_case("inner");

    if sources.len() > 1 {
        if let Some(pos) = key_columns.iter().position(|k| k.is_none()) {
            return Err(format!(
                "Falta elegir la columna que relaciona el archivo '{}'.",
                request.sources[pos].sheet
            ));
        }
    }

    let mut lookup: Vec<HashMap<String, usize>> = Vec::new();
    if sources.len() > 1 {
        for (index, source) in sources.iter().enumerate().skip(1) {
            let key_column = key_columns[index].unwrap();
            let mut map: HashMap<String, usize> = HashMap::new();
            for (row_index, row) in source.rows.iter().enumerate() {
                let key = row_key(row, key_column);
                if key.is_empty() {
                    continue;
                }
                map.entry(key).or_insert(row_index);
            }
            lookup.push(map);
        }
    }

    let mut col_source: Vec<Option<(usize, usize)>> = vec![None; headers.len()];
    for mapping in &request.mappings {
        if mapping.output_index < headers.len() {
            col_source[mapping.output_index] = Some((mapping.source_index, mapping.source_column));
        }
    }

    let mut combos: Vec<Vec<Option<usize>>> = Vec::new();
    let mut skipped = 0usize;

    if sources.len() == 1 {
        for row_index in 0..sources[0].rows.len() {
            combos.push(vec![Some(row_index)]);
        }
    } else {
        let key_column = key_columns[0].unwrap();
        for (row_index, row) in sources[0].rows.iter().enumerate() {
            let key = row_key(row, key_column);
            if key.is_empty() && join_inner {
                skipped += 1;
                continue;
            }
            let mut combo = vec![Some(row_index)];
            let mut all_matched = true;
            for map in &lookup {
                match map.get(&key) {
                    Some(other) => combo.push(Some(*other)),
                    None => {
                        combo.push(None);
                        all_matched = false;
                    }
                }
            }
            if join_inner && !all_matched {
                skipped += 1;
                continue;
            }
            combos.push(combo);
        }
    }

    let mut workbook = Workbook::new();
    let worksheet = workbook.add_worksheet();
    let sheet_name = request
        .output_sheet_name
        .clone()
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| "Resultado".to_string());
    worksheet.set_name(&sheet_name).map_err(|e| e.to_string())?;

    let header_fmt = Format::new().set_bold();
    let date_fmt = Format::new().set_num_format("yyyy-mm-dd");
    let datetime_fmt = Format::new().set_num_format("yyyy-mm-dd hh:mm:ss");

    for (index, header) in headers.iter().enumerate() {
        worksheet
            .write_with_format(0, index as u16, header.as_str(), &header_fmt)
            .map_err(|e| e.to_string())?;
    }

    let mut preview: Vec<Vec<String>> = Vec::new();
    let mut out_row: u32 = 1;

    for combo in &combos {
        let mut preview_row = vec![String::new(); headers.len()];
        for (index, mapping) in col_source.iter().enumerate() {
            if let Some((source_index, source_column)) = mapping {
                if let Some(Some(row_index)) = combo.get(*source_index) {
                    if let Some(data) = sources[*source_index]
                        .rows
                        .get(*row_index)
                        .and_then(|row| row.get(*source_column))
                    {
                        write_data(
                            worksheet,
                            out_row,
                            index as u16,
                            data,
                            &date_fmt,
                            &datetime_fmt,
                        )
                        .map_err(|e| e.to_string())?;
                        preview_row[index] = data_to_string(data);
                    }
                }
            }
        }
        if preview.len() < PREVIEW_ROWS {
            preview.push(preview_row);
        }
        out_row += 1;
    }

    workbook
        .save(&request.output_path)
        .map_err(|e| format!("No se pudo guardar el archivo de salida: {e}"))?;

    Ok(MergeResult {
        output_path: request.output_path,
        total_rows: combos.len(),
        headers,
        preview,
        skipped_rows: skipped,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    fn data_path(name: &str) -> String {
        PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("..")
            .join("test-data")
            .join(name)
            .to_string_lossy()
            .to_string()
    }

    fn source(file: &str, sheet: &str) -> SourceConfig {
        SourceConfig {
            path: data_path(file),
            sheet: sheet.to_string(),
            key_column: Some(0),
        }
    }

    #[test]
    fn lists_sheets_and_reads_rows() {
        let sheets = list_sheets(data_path("origen_clientes.xlsx")).unwrap();
        assert_eq!(sheets.len(), 1);
        assert_eq!(sheets[0].name, "Clientes");
        assert_eq!(sheets[0].headers, vec!["ID", "Nombre", "Email", "Ciudad"]);
        assert_eq!(sheets[0].row_count, 6);

        let table = read_sheet(data_path("origen_clientes.xlsx"), "Clientes".into()).unwrap();
        assert_eq!(table.row_count, 6);
        assert_eq!(table.rows[0][1], "Ana Torres");
    }

    fn merge_with(join_type: &str, output_name: &str) -> MergeResult {
        let output = std::env::temp_dir().join(output_name);
        let request = MergeRequest {
            template_path: Some(data_path("plantilla_resultado.xlsx")),
            template_sheet: Some("Resultado".into()),
            sources: vec![
                source("origen_clientes.xlsx", "Clientes"),
                source("origen_pedidos.xlsx", "Pedidos"),
            ],
            mappings: vec![
                ColumnMapping {
                    output_index: 0,
                    output_header: "ID".into(),
                    source_index: 0,
                    source_column: 0,
                },
                ColumnMapping {
                    output_index: 1,
                    output_header: "Nombre".into(),
                    source_index: 0,
                    source_column: 1,
                },
                ColumnMapping {
                    output_index: 2,
                    output_header: "Ciudad".into(),
                    source_index: 0,
                    source_column: 3,
                },
                ColumnMapping {
                    output_index: 3,
                    output_header: "Producto".into(),
                    source_index: 1,
                    source_column: 1,
                },
                ColumnMapping {
                    output_index: 4,
                    output_header: "Monto".into(),
                    source_index: 1,
                    source_column: 2,
                },
            ],
            join_type: join_type.to_string(),
            output_path: output.to_string_lossy().to_string(),
            output_sheet_name: Some("Resultado".into()),
        };
        let result = merge_files(request).unwrap();
        assert!(std::path::Path::new(&result.output_path).exists());
        result
    }

    #[test]
    fn left_join_keeps_all_first_table_rows() {
        let result = merge_with("left", "excel-manager-left.xlsx");
        assert_eq!(result.total_rows, 6);
        assert_eq!(result.headers, vec!["ID", "Nombre", "Ciudad", "Producto", "Monto", "Fecha"]);
        assert_eq!(result.preview[0][3], "Laptop");
        assert_eq!(result.preview[2][3], "Monitor");
        // Cliente 6 no tiene pedido -> columnas de pedidos vacias
        assert_eq!(result.preview[5][0], "6");
        assert_eq!(result.preview[5][3], "");
    }

    #[test]
    fn inner_join_drops_unmatched_rows() {
        let result = merge_with("inner", "excel-manager-inner.xlsx");
        assert_eq!(result.total_rows, 5);
    }

    #[test]
    fn missing_key_is_reported() {
        let mut request = MergeRequest {
            template_path: Some(data_path("plantilla_resultado.xlsx")),
            template_sheet: Some("Resultado".into()),
            sources: vec![
                source("origen_clientes.xlsx", "Clientes"),
                source("origen_pedidos.xlsx", "Pedidos"),
            ],
            mappings: vec![],
            join_type: "left".into(),
            output_path: std::env::temp_dir()
                .join("excel-manager-missing.xlsx")
                .to_string_lossy()
                .to_string(),
            output_sheet_name: None,
        };
        request.sources[1].key_column = None;
        let error = merge_files(request).err().unwrap();
        assert!(error.contains("relaciona"));
    }
}
