//! Escritura tipada de Excel para el cargue masivo de recepción de objeciones
//! de Dinámica Gerencial.
//!
//! A diferencia de `write_xlsx` (que guarda todo como texto), aquí cada celda
//! conserva su tipo real: texto, número o fecha, tal como lo exige el manual
//! del módulo «Archivo Objeciones y Trámites».

use rust_xlsxwriter::{ExcelDateTime, Format, Workbook};
use serde::Deserialize;

/// Celda con tipo explícito. Se serializa como `{"kind": "...", "value": ...}`.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", tag = "kind", content = "value")]
pub enum Cell {
    Text(String),
    Number(f64),
    /// Fecha en formato ISO `yyyy-mm-dd`.
    Date(String),
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TypedSheet {
    pub name: String,
    pub headers: Vec<String>,
    pub rows: Vec<Vec<Cell>>,
}

#[tauri::command]
pub fn write_typed_xlsx(path: String, sheets: Vec<TypedSheet>) -> Result<(), String> {
    if sheets.is_empty() {
        return Err("No hay datos para escribir.".into());
    }

    let header_fmt = Format::new().set_bold();
    let date_fmt = Format::new().set_num_format("dd/mm/yyyy");
    let mut workbook = Workbook::new();

    for (sheet_index, sheet) in sheets.iter().enumerate() {
        let worksheet = workbook.add_worksheet();
        let name = crate::nuevaeps::sanitize_sheet_name(&sheet.name, sheet_index + 1);
        worksheet.set_name(&name).map_err(|e| e.to_string())?;

        for (column, header) in sheet.headers.iter().enumerate() {
            worksheet
                .write_with_format(0, column as u16, header.as_str(), &header_fmt)
                .map_err(|e| e.to_string())?;
        }

        for (row_index, row) in sheet.rows.iter().enumerate() {
            let row_number = row_index as u32 + 1;
            for (column, cell) in row.iter().enumerate() {
                let column_number = column as u16;
                match cell {
                    Cell::Text(value) => {
                        if value.is_empty() {
                            continue;
                        }
                        worksheet
                            .write(row_number, column_number, value.as_str())
                            .map_err(|e| e.to_string())?;
                    }
                    Cell::Number(value) => {
                        worksheet
                            .write_number(row_number, column_number, *value)
                            .map_err(|e| e.to_string())?;
                    }
                    Cell::Date(value) => {
                        if value.trim().is_empty() {
                            continue;
                        }
                        let date = ExcelDateTime::parse_from_str(value).map_err(|e| e.to_string())?;
                        worksheet
                            .write_with_format(row_number, column_number, &date, &date_fmt)
                            .map_err(|e| e.to_string())?;
                    }
                }
            }
        }
    }

    workbook
        .save(&path)
        .map_err(|e| format!("No se pudo guardar «{path}»: {e}"))?;
    Ok(())
}
