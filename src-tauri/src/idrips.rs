//! Escritura del Excel de ID-RIPS con formato, filtros y hoja resumen.

use rust_xlsxwriter::{Color, Format, FormatAlign, Workbook};
use serde::Deserialize;

#[derive(Deserialize, Clone)]
#[serde(untagged)]
pub enum CellValue {
    Null,
    Bool(bool),
    Int(i64),
    Float(f64),
    Text(String),
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TypedSheet {
    pub name: String,
    pub headers: Vec<String>,
    pub rows: Vec<Vec<CellValue>>,
    pub currency_columns: Vec<usize>,
    pub center_columns: Vec<usize>,
    pub widths: Vec<f64>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SummaryRow {
    pub factura: String,
    pub paciente: String,
    pub fecha: String,
    pub estado: String,
    pub servicios: u32,
    pub con_ambos: u32,
    pub sin_position: u32,
    pub sin_id_rips: u32,
    pub valor_total: f64,
    pub rad: String,
    pub mensaje: String,
}

fn status_format(estado: &str) -> Format {
    match estado {
        "Correcta" => Format::new()
            .set_background_color(Color::RGB(0xE2EFDA))
            .set_font_color(Color::RGB(0x375623)),
        "Parcial" | "Sin contenido" => Format::new()
            .set_background_color(Color::RGB(0xFFF2CC))
            .set_font_color(Color::RGB(0x7F6000)),
        _ => Format::new()
            .set_background_color(Color::RGB(0xFCE4D6))
            .set_font_color(Color::RGB(0x9C0006)),
    }
}

#[tauri::command]
pub async fn write_id_rips_xlsx(
    path: String,
    sheets: Vec<TypedSheet>,
    summary: Vec<SummaryRow>,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || write_sync(&path, &sheets, &summary))
        .await
        .map_err(|e| format!("No se pudo escribir el Excel: {e}"))?
}

fn write_sync(
    path: &str,
    sheets: &[TypedSheet],
    summary: &[SummaryRow],
) -> Result<(), String> {
    if sheets.is_empty() && summary.is_empty() {
        return Err("No hay datos para escribir.".into());
    }

    let header = Format::new()
        .set_bold()
        .set_font_color(Color::White)
        .set_background_color(Color::RGB(0x1F4E78))
        .set_align(FormatAlign::Center)
        .set_text_wrap();
    let body = Format::new().set_font_size(10);
    let currency = Format::new().set_font_size(10).set_num_format("\"$\"#,##0");
    let center = Format::new()
        .set_font_size(10)
        .set_align(FormatAlign::Center);
    let currency_center = Format::new()
        .set_font_size(10)
        .set_align(FormatAlign::Center)
        .set_num_format("\"$\"#,##0");

    let mut workbook = Workbook::new();

    for (sheet_index, sheet) in sheets.iter().enumerate() {
        let worksheet = workbook.add_worksheet();
        let name = crate::nuevaeps::sanitize_sheet_name(&sheet.name, sheet_index + 1);
        worksheet.set_name(&name).map_err(|e| e.to_string())?;

        for (column, text) in sheet.headers.iter().enumerate() {
            worksheet
                .write_with_format(0, column as u16, text.as_str(), &header)
                .map_err(|e| e.to_string())?;
            let width = sheet.widths.get(column).copied().unwrap_or(12.0);
            worksheet
                .set_column_width(column as u16, width)
                .map_err(|e| e.to_string())?;
        }
        worksheet.set_freeze_panes(1, 0).map_err(|e| e.to_string())?;

        for (row_index, row) in sheet.rows.iter().enumerate() {
            let excel_row = (row_index + 1) as u32;
            for (column, value) in row.iter().enumerate() {
                let is_currency = sheet.currency_columns.contains(&column);
                let is_center = sheet.center_columns.contains(&column);
                let format = if is_currency && is_center {
                    &currency_center
                } else if is_currency {
                    &currency
                } else if is_center {
                    &center
                } else {
                    &body
                };
                match value {
                    CellValue::Null => {}
                    CellValue::Bool(value) => {
                        worksheet
                            .write_boolean_with_format(excel_row, column as u16, *value, format)
                            .map_err(|e| e.to_string())?;
                    }
                    CellValue::Int(value) => {
                        worksheet
                            .write_number_with_format(
                                excel_row,
                                column as u16,
                                *value as f64,
                                format,
                            )
                            .map_err(|e| e.to_string())?;
                    }
                    CellValue::Float(value) => {
                        worksheet
                            .write_number_with_format(excel_row, column as u16, *value, format)
                            .map_err(|e| e.to_string())?;
                    }
                    CellValue::Text(value) => {
                        if !value.is_empty() {
                            worksheet
                                .write_string_with_format(
                                    excel_row,
                                    column as u16,
                                    value.as_str(),
                                    format,
                                )
                                .map_err(|e| e.to_string())?;
                        }
                    }
                }
            }
        }

        let last_row = sheet.rows.len() as u32;
        let last_col = sheet.headers.len().saturating_sub(1) as u16;
        if last_row > 0 && last_col > 0 {
            worksheet
                .autofilter(0, 0, last_row, last_col)
                .map_err(|e| e.to_string())?;
        }
    }

    if !summary.is_empty() {
        let worksheet = workbook.add_worksheet();
        worksheet.set_name("Resumen").map_err(|e| e.to_string())?;
        let headers = [
            "Factura",
            "Paciente",
            "Fecha",
            "Estado",
            "Servicios",
            "Aplicados",
            "Sin aplicar",
            "Sin ID RIPS",
            "Valor total",
            "RAD",
            "Mensaje",
        ];
        let widths = [
            18.0, 34.0, 14.0, 18.0, 10.0, 11.0, 13.0, 12.0, 16.0, 14.0, 55.0,
        ];
        for (column, text) in headers.iter().enumerate() {
            worksheet
                .write_with_format(0, column as u16, *text, &header)
                .map_err(|e| e.to_string())?;
            worksheet
                .set_column_width(column as u16, widths[column])
                .map_err(|e| e.to_string())?;
        }
        worksheet.set_freeze_panes(1, 0).map_err(|e| e.to_string())?;

        let status_ok = status_format("Correcta");
        let status_warn = status_format("Parcial");
        let status_bad = status_format("Error");
        for (row_index, row) in summary.iter().enumerate() {
            let excel_row = (row_index + 1) as u32;
            let tinted = match row.estado.as_str() {
                "Correcta" => &status_ok,
                "Parcial" | "Sin contenido" => &status_warn,
                _ => &status_bad,
            };
            worksheet
                .write_string_with_format(excel_row, 0, row.factura.as_str(), &body)
                .map_err(|e| e.to_string())?;
            worksheet
                .write_string_with_format(excel_row, 1, row.paciente.as_str(), &body)
                .map_err(|e| e.to_string())?;
            worksheet
                .write_string_with_format(excel_row, 2, row.fecha.as_str(), &center)
                .map_err(|e| e.to_string())?;
            worksheet
                .write_string_with_format(excel_row, 3, row.estado.as_str(), tinted)
                .map_err(|e| e.to_string())?;
            worksheet
                .write_number_with_format(excel_row, 4, row.servicios as f64, &center)
                .map_err(|e| e.to_string())?;
            worksheet
                .write_number_with_format(excel_row, 5, row.con_ambos as f64, &center)
                .map_err(|e| e.to_string())?;
            worksheet
                .write_number_with_format(excel_row, 6, row.sin_position as f64, &center)
                .map_err(|e| e.to_string())?;
            worksheet
                .write_number_with_format(excel_row, 7, row.sin_id_rips as f64, &center)
                .map_err(|e| e.to_string())?;
            worksheet
                .write_number_with_format(excel_row, 8, row.valor_total, &currency)
                .map_err(|e| e.to_string())?;
            worksheet
                .write_string_with_format(excel_row, 9, row.rad.as_str(), &body)
                .map_err(|e| e.to_string())?;
            worksheet
                .write_string_with_format(excel_row, 10, row.mensaje.as_str(), &body)
                .map_err(|e| e.to_string())?;
        }

        worksheet
            .autofilter(0, 0, summary.len() as u32, 10)
            .map_err(|e| e.to_string())?;
    }

    workbook
        .save(path)
        .map_err(|e| format!("No se pudo guardar «{path}»: {e}"))?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use calamine::Reader;

    #[test]
    fn escribe_detalle_y_resumen() {
        let dir = std::env::temp_dir().join(format!(
            "pdf-manager-idrips-{}",
            std::process::id()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("salida.xlsx");

        let sheets = vec![TypedSheet {
            name: "ID RIPS".into(),
            headers: vec!["FACTURA".into(), "TOTAL".into()],
            rows: vec![vec![
                CellValue::Text("SJP0000782504".into()),
                CellValue::Float(1234.0),
            ]],
            currency_columns: vec![1],
            center_columns: vec![],
            widths: vec![18.0, 14.0],
        }];
        let summary = vec![SummaryRow {
            factura: "SJP0000782504".into(),
            paciente: "PACIENTE".into(),
            fecha: "2026-09-10".into(),
            estado: "Correcta".into(),
            servicios: 1,
            con_ambos: 1,
            sin_position: 0,
            sin_id_rips: 0,
            valor_total: 1234.0,
            rad: "RAD-1".into(),
            mensaje: "1 servicio completo.".into(),
        }];

        write_sync(
            path.to_str().unwrap(),
            &sheets,
            &summary,
        )
        .unwrap();

        let mut workbook = calamine::open_workbook_auto(path.to_str().unwrap()).unwrap();
        assert_eq!(
            workbook.sheet_names().to_vec(),
            vec!["ID RIPS".to_string(), "Resumen".to_string()]
        );
        let detail = workbook.worksheet_range("ID RIPS").unwrap();
        assert_eq!(detail.get_size(), (2, 2));
        let resumen = workbook.worksheet_range("Resumen").unwrap();
        assert_eq!(resumen.get_size(), (2, 11));

        let _ = std::fs::remove_dir_all(&dir);
    }
}
