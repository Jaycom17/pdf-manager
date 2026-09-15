//! Utilidades para el flujo de respuestas a devoluciones de Nueva EPS.
//!
//! Solo se encarga de leer el listado de PDFs de una carpeta y de escribir
//! los Excel de salida (glosas actualizadas, plantilla de cargue y reporte de
//! fallas). Toda la lógica de negocio y la extracción vive en el frontend.

use rust_xlsxwriter::{Format, Workbook};
use serde::Deserialize;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SheetOut {
    pub name: String,
    pub headers: Vec<String>,
    pub rows: Vec<Vec<String>>,
}

fn sanitize_sheet_name(name: &str, fallback: usize) -> String {
    let cleaned: String = name
        .chars()
        .map(|c| match c {
            '[' | ']' | ':' | '*' | '?' | '/' | '\\' => '_',
            _ => c,
        })
        .collect();
    let trimmed = cleaned.trim().trim_matches('\'').to_string();
    if trimmed.is_empty() {
        return format!("Hoja{fallback}");
    }
    trimmed.chars().take(31).collect()
}

#[tauri::command]
pub fn write_xlsx(path: String, sheets: Vec<SheetOut>) -> Result<(), String> {
    if sheets.is_empty() {
        return Err("No hay datos para escribir.".into());
    }

    let header_fmt = Format::new().set_bold();
    let mut workbook = Workbook::new();

    for (sheet_index, sheet) in sheets.iter().enumerate() {
        let worksheet = workbook.add_worksheet();
        let name = sanitize_sheet_name(&sheet.name, sheet_index + 1);
        worksheet.set_name(&name).map_err(|e| e.to_string())?;

        for (column, header) in sheet.headers.iter().enumerate() {
            worksheet
                .write_with_format(0, column as u16, header.as_str(), &header_fmt)
                .map_err(|e| e.to_string())?;
        }

        for (row_index, row) in sheet.rows.iter().enumerate() {
            for (column, value) in row.iter().enumerate() {
                if value.is_empty() {
                    continue;
                }
                worksheet
                    .write(row_index as u32 + 1, column as u16, value.as_str())
                    .map_err(|e| e.to_string())?;
            }
        }
    }

    workbook
        .save(&path)
        .map_err(|e| format!("No se pudo guardar «{path}»: {e}"))?;
    Ok(())
}

#[tauri::command]
pub fn list_pdfs(dir: String) -> Result<Vec<String>, String> {
    let mut files = Vec::new();
    let entries = std::fs::read_dir(&dir)
        .map_err(|e| format!("No se pudo leer la carpeta «{dir}»: {e}"))?;
    for entry in entries {
        let entry = entry.map_err(|e| format!("No se pudo leer la carpeta «{dir}»: {e}"))?;
        let path = entry.path();
        if !path.is_file() {
            continue;
        }
        let is_pdf = path
            .extension()
            .map(|ext| ext.eq_ignore_ascii_case("pdf"))
            .unwrap_or(false);
        if is_pdf {
            files.push(path.to_string_lossy().to_string());
        }
    }
    files.sort();
    Ok(files)
}

#[cfg(test)]
mod tests {
    use super::*;
    use lopdf::Document;
    use std::path::{Path, PathBuf};

    /// Un caso de prueba: una factura dentro de `examples/SOPORTES.pdf`.
    struct Caso {
        factura_completa: &'static str,
        factura_glosa: &'static str,
        radicado: &'static str,
        dev: &'static str,
        valor: &'static str,
        atencion: &'static str,
        documento: &'static str,
        inicio: u32,
        fin: u32,
    }

    const CASOS: [Caso; 8] = [
        Caso { factura_completa: "SJP0000747237", factura_glosa: "SJP747237", radicado: "5093950", dev: "5117347", valor: "2458811.00", atencion: "2026-06-12", documento: "1061756589", inicio: 1, fin: 4 },
        Caso { factura_completa: "SJP0000747776", factura_glosa: "SJP747776", radicado: "5093949", dev: "5117346", valor: "1001762.00", atencion: "2026-06-16", documento: "1061692267", inicio: 5, fin: 7 },
        Caso { factura_completa: "SJP0000749163", factura_glosa: "SJP749163", radicado: "5093947", dev: "5117344", valor: "4525110.00", atencion: "2026-06-13", documento: "1061803288", inicio: 8, fin: 11 },
        Caso { factura_completa: "SJP0000749950", factura_glosa: "SJP749950", radicado: "5093951", dev: "5117348", valor: "5039780.00", atencion: "2026-06-12", documento: "1061707454", inicio: 12, fin: 15 },
        Caso { factura_completa: "SJP0000751007", factura_glosa: "SJP751007", radicado: "5093952", dev: "5117350", valor: "120000.00", atencion: "2026-06-30", documento: "1061726770", inicio: 16, fin: 18 },
        Caso { factura_completa: "SJP0000751199", factura_glosa: "SJP751199", radicado: "5093948", dev: "5117345", valor: "3910400.00", atencion: "2026-06-23", documento: "1061741110", inicio: 19, fin: 21 },
        Caso { factura_completa: "SJP0000751671", factura_glosa: "SJP751671", radicado: "5093954", dev: "5117352", valor: "120000.00", atencion: "2026-07-01", documento: "1061812642", inicio: 22, fin: 24 },
        Caso { factura_completa: "SJP0000751922", factura_glosa: "SJP751922", radicado: "5093953", dev: "5117351", valor: "64300.00", atencion: "2026-01-01", documento: "10661729", inicio: 25, fin: 27 },
    ];

    fn glosas_headers() -> Vec<&'static str> {
        vec![
            "Fecha_Hora_Radicacion",
            "Prefijo_Radicacion",
            "Numero_Radicacion",
            "NIT_Prestador",
            "Numero_Factura",
            "Valor_Total_Factura",
            "Tipo_Documento",
            "Numero_Glosa_Dev",
            "Fecha_Hora_Glosa",
            "Tipo_Glosa_Dev",
            "Tipo_Doc_Usuario",
            "Num_Doc_Usuario",
            "Codigo_Servicio",
            "Codigo_Glosa_Dev",
            "Valor_Glosa_Dev",
            "Descripcion_Nota_Aclaratoria",
            "Observacion_Auditoria",
            "Codigo_Respuesta_Glosa_Dev",
            "Detalle_Respuesta_Glosa_Dev",
            "Valor_Subsanado_Glosa_Dev",
            "Valor_Aceptado_Glosa_Dev",
            "Soporte_Respuesta_Glosa_Dev",
        ]
    }

    fn split_pages(source: &Path, inicio: u32, fin: u32, target: &Path) -> Result<(), String> {
        let mut doc = Document::load(source).map_err(|e| e.to_string())?;
        let total = doc.get_pages().len() as u32;
        let delete: Vec<u32> = (1..=total)
            .filter(|page| *page < inicio || *page > fin)
            .collect();
        doc.delete_pages(&delete);
        doc.prune_objects();
        doc.compress();
        if let Some(parent) = target.parent() {
            std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        doc.save(target).map_err(|e| e.to_string())?;
        Ok(())
    }

    #[test]
    #[ignore = "genera test-data/nueva-eps a partir de examples/SOPORTES.pdf"]
    fn generar_datos_prueba() {
        let root = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("..");
        let source = root.join("examples").join("SOPORTES.pdf");
        let out_dir = root.join("test-data").join("nueva-eps");
        let pdf_dir = out_dir.join("pdfs");
        std::fs::create_dir_all(&pdf_dir).expect("crear carpeta de PDFs");

        // 1) Dividir el PDF real en un archivo por factura (solo sus páginas).
        for caso in &CASOS {
            let target = pdf_dir.join(format!("{}.pdf", caso.factura_completa));
            split_pages(&source, caso.inicio, caso.fin, &target).expect("dividir PDF");
        }

        // 2) Escribir el Excel con el formato de glosas_devoluciones.
        let mut workbook = Workbook::new();
        let bold = Format::new().set_bold();
        let worksheet = workbook.add_worksheet();
        worksheet.set_name("Glosas").unwrap();

        for (column, header) in glosas_headers().iter().enumerate() {
            worksheet
                .write_with_format(0, column as u16, *header, &bold)
                .unwrap();
        }

        for (index, caso) in CASOS.iter().enumerate() {
            let row = index as u32 + 1;
            // Se varían los tipos de documento para poder probar cada plantilla.
            let tipos = ["CC", "CN", "RC", "TI", "CC", "CN", "RC", "TI"];
            let tipo_doc = tipos[index % tipos.len()];
            let descripcion = format!(
                "La factura corresponde a una persona ({} {}), que pertenecía a otro responsable de pago en el momento de la atención ({})",
                tipo_doc, caso.documento, caso.atencion
            );
            let values = [
                "2026-07-08 16:12:00",
                "FMED",
                caso.radicado,
                "891580002",
                caso.factura_glosa,
                caso.valor,
                "1",
                caso.dev,
                "2026-07-08 16:08:00",
                "1",
                tipo_doc,
                caso.documento,
                "",
                "DE1601",
                caso.valor,
                descripcion.as_str(),
                "",
                "",
                "",
                "",
                "",
                "",
            ];
            for (column, value) in values.iter().enumerate() {
                if value.is_empty() {
                    continue;
                }
                worksheet
                    .write(row, column as u16, *value)
                    .unwrap();
            }
        }

        let xlsx = out_dir.join("glosas_test.xlsx");
        workbook.save(&xlsx).expect("guardar glosas_test.xlsx");

        println!("Datos de prueba generados en {}", out_dir.display());
        for caso in &CASOS {
            println!("  {}.pdf (páginas {}-{})", caso.factura_completa, caso.inicio, caso.fin);
        }
    }
}

