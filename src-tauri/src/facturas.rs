//! Extracción de números de factura desde un Excel.
//!
//! Se revisan todas las hojas. Primero se busca la columna con más valores que
//! empiecen por SJP (igual que el script de escritorio); si no hay, se acepta
//! una columna cuyo encabezado sea «Factura» o «Número de factura».

use calamine::{open_workbook_auto, Data, Reader};
use serde::Serialize;
use std::collections::HashMap;

use crate::excel::data_to_string;

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct FacturaEncontrada {
    pub numero: String,
    pub key: String,
    pub raw: String,
    pub variants: Vec<String>,
    pub sheet: String,
    pub column: String,
    pub method: String,
    pub occurrences: usize,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FacturasExtract {
    pub facturas: Vec<FacturaEncontrada>,
    pub warnings: Vec<String>,
}

fn from_digits(digits: &str) -> Option<(String, String)> {
    let digits = digits.trim().trim_start_matches('0');
    if digits.is_empty() || digits.len() < 5 || digits.len() > 12 {
        return None;
    }
    let key = digits.to_string();
    let numero = format!("SJP{:0>10}", digits);
    Some((numero, key))
}

fn normalize_factura(value: &str) -> Option<(String, String)> {
    let text = value.trim();
    if text.is_empty() {
        return None;
    }

    // Notación científica de celdas numéricas: 7.84828E+08.
    if let Ok(number) = text.parse::<f64>() {
        if number.is_finite() && number > 0.0 && number.fract() == 0.0 {
            return from_digits(&format!("{number:.0}"));
        }
    }

    let upper = text.to_uppercase();
    let digits = if let Some(index) = upper.find("SJP") {
        text[index + 3..]
            .chars()
            .filter(|c| c.is_ascii_digit())
            .collect::<String>()
    } else {
        text.chars().filter(|c| c.is_ascii_digit()).collect::<String>()
    };
    from_digits(&digits)
}

fn column_letter(mut index: usize) -> String {
    let mut result = String::new();
    while index > 0 {
        let rem = (index - 1) % 26;
        result.insert(0, (b'A' + rem as u8) as char);
        index = (index - 1) / 26;
    }
    result
}

fn normalize_header(value: &str) -> String {
    value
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

fn is_invoice_header(header: &str) -> bool {
    header.contains("factura")
        && !header.contains("fecha")
        && !header.contains("valor")
        && !header.contains("total")
        && !header.contains("estado")
}

fn add_factura(
    list: &mut Vec<FacturaEncontrada>,
    index: &mut HashMap<String, usize>,
    numero: String,
    key: String,
    raw: String,
    sheet: &str,
    column: &str,
    method: &str,
) {
    if let Some(&position) = index.get(&key) {
        let entry = &mut list[position];
        entry.occurrences += 1;
        if !entry.variants.contains(&raw) {
            entry.variants.push(raw);
        }
        return;
    }
    index.insert(key.clone(), list.len());
    list.push(FacturaEncontrada {
        numero,
        key,
        raw: raw.clone(),
        variants: vec![raw],
        sheet: sheet.to_string(),
        column: column.to_string(),
        method: method.to_string(),
        occurrences: 1,
    });
}

#[tauri::command]
pub async fn extract_facturas(path: String) -> Result<FacturasExtract, String> {
    tauri::async_runtime::spawn_blocking(move || extract_sync(&path))
        .await
        .map_err(|e| format!("No se pudo leer el Excel: {e}"))?
}

fn extract_sync(path: &str) -> Result<FacturasExtract, String> {
    let mut workbook =
        open_workbook_auto(path).map_err(|e| format!("No se pudo abrir «{path}»: {e}"))?;
    let sheet_names = workbook.sheet_names().to_vec();
    let mut facturas = Vec::new();
    let mut index = HashMap::new();
    let mut warnings = Vec::new();
    let mut found_any = false;

    for sheet in sheet_names {
        let range = match workbook.worksheet_range(&sheet) {
            Ok(range) => range,
            Err(error) => {
                warnings.push(format!("Hoja «{sheet}»: {error}"));
                continue;
            }
        };
        let rows: Vec<Vec<Data>> = range.rows().map(|row| row.to_vec()).collect();
        if rows.is_empty() {
            continue;
        }

        // 1) La columna con más valores SJP de la hoja.
        let mut sjp_columns: HashMap<usize, Vec<(String, String, String)>> = HashMap::new();
        for row in &rows {
            for (col_index, cell) in row.iter().enumerate() {
                let text = data_to_string(cell);
                let trimmed = text.trim();
                if trimmed.len() < 6 || !trimmed.to_uppercase().starts_with("SJP") {
                    continue;
                }
                if let Some((numero, key)) = normalize_factura(trimmed) {
                    sjp_columns
                        .entry(col_index)
                        .or_default()
                        .push((trimmed.to_string(), numero, key));
                }
            }
        }
        if let Some((col, values)) = sjp_columns
            .into_iter()
            .max_by_key(|(_, values)| values.len())
        {
            found_any = true;
            let letter = column_letter(col + 1);
            for (raw, numero, key) in values {
                add_factura(
                    &mut facturas,
                    &mut index,
                    numero,
                    key,
                    raw,
                    &sheet,
                    &letter,
                    "sjp",
                );
            }
            continue;
        }

        // 2) Columna explícita «Factura» / «Número de factura».
        let headers = &rows[0];
        let mut best: Option<(usize, Vec<(String, String, String)>)> = None;
        for (col_index, cell) in headers.iter().enumerate() {
            let header = normalize_header(&data_to_string(cell));
            if !is_invoice_header(&header) {
                continue;
            }
            let mut values = Vec::new();
            for row in rows.iter().skip(1) {
                let Some(cell) = row.get(col_index) else {
                    continue;
                };
                if matches!(
                    cell,
                    Data::Empty
                        | Data::DateTime(_)
                        | Data::DateTimeIso(_)
                        | Data::DurationIso(_)
                        | Data::Error(_)
                ) {
                    continue;
                }
                let text = data_to_string(cell);
                if let Some((numero, key)) = normalize_factura(&text) {
                    values.push((text.trim().to_string(), numero, key));
                }
            }
            if values.is_empty() {
                continue;
            }
            if best
                .as_ref()
                .map(|(_, current)| values.len() > current.len())
                .unwrap_or(true)
            {
                best = Some((col_index, values));
            }
        }
        if let Some((col, values)) = best {
            found_any = true;
            let letter = column_letter(col + 1);
            for (raw, numero, key) in values {
                add_factura(
                    &mut facturas,
                    &mut index,
                    numero,
                    key,
                    raw,
                    &sheet,
                    &letter,
                    "columna",
                );
            }
        }
    }

    if !found_any {
        warnings.push(
            "No se encontraron facturas. Revisa que los valores empiecen por SJP o que la columna se llame «Factura»."
                .into(),
        );
    }

    Ok(FacturasExtract { facturas, warnings })
}

#[cfg(test)]
mod tests {
    use super::*;
    use rust_xlsxwriter::Workbook;

    #[test]
    fn extrae_facturas_de_varias_hojas() {
        let dir = std::env::temp_dir().join(format!(
            "pdf-manager-facturas-{}",
            std::process::id()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("facturas.xlsx");

        let mut workbook = Workbook::new();
        {
            let first = workbook.add_worksheet();
            first.write(0, 0, "Factura").unwrap();
            first.write(1, 0, "SJP796912").unwrap();
            first.write(2, 0, "SJP0000782504").unwrap();
        }
        {
            let second = workbook.add_worksheet();
            second.write(0, 0, "Otra columna").unwrap();
            second.write(1, 0, "SJP796912").unwrap();
        }
        workbook.save(&path).unwrap();

        let result = extract_sync(path.to_str().unwrap()).unwrap();
        assert_eq!(result.facturas.len(), 2);
        assert_eq!(result.facturas[0].numero, "SJP0000796912");
        assert_eq!(result.facturas[0].occurrences, 2);
        assert_eq!(result.facturas[1].numero, "SJP0000782504");

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn normaliza_facturas() {
        assert_eq!(
            normalize_factura("SJP796912"),
            Some(("SJP0000796912".into(), "796912".into()))
        );
        assert_eq!(
            normalize_factura("SJP0000782504"),
            Some(("SJP0000782504".into(), "782504".into()))
        );
        assert_eq!(
            normalize_factura("784828"),
            Some(("SJP0000784828".into(), "784828".into()))
        );
        assert_eq!(normalize_factura("12"), None);
    }

    #[test]
    fn encabezados_de_factura() {
        assert!(is_invoice_header(&normalize_header("Número_Factura")));
        assert!(is_invoice_header(&normalize_header("Factura")));
        assert!(!is_invoice_header(&normalize_header("Fecha Factura")));
        assert!(!is_invoice_header(&normalize_header("Valor Factura")));
    }
}
