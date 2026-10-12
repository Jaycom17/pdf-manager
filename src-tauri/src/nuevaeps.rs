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

pub(crate) fn sanitize_sheet_name(name: &str, fallback: usize) -> String {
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

/// Marca de una fila de recepción: `row` es la fila de Excel (1-based).
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MarkRow {
    pub row: u32,
    pub hecho: bool,
    pub checkpoint: bool,
}

fn find_or_create_column(sheet: &mut umya_spreadsheet::Worksheet, title: &str) -> u32 {
    let highest = sheet.get_highest_column().max(1);
    for column in 1..=highest {
        let value = sheet.get_value((column, 1u32));
        if value.trim().eq_ignore_ascii_case(title) {
            return column;
        }
    }
    let column = highest + 1;
    sheet.get_cell_mut((column, 1u32)).set_value(title);
    column
}

/// Guarda el progreso de recepción (recibidas y checkpoints) en el mismo Excel,
/// agregando o actualizando las columnas «Hecho» y «Checkpoint».
#[tauri::command]
pub fn write_recepcion_marks(
    path: String,
    sheet: String,
    marks: Vec<MarkRow>,
) -> Result<(), String> {
    let mut book = umya_spreadsheet::reader::xlsx::read(&path)
        .map_err(|e| format!("No se pudo abrir «{path}»: {e}"))?;
    let worksheet = book
        .get_sheet_by_name_mut(&sheet)
        .ok_or_else(|| format!("No se encontró la hoja «{sheet}» en el archivo"))?;

    let hecho_col = find_or_create_column(worksheet, "Hecho");
    let checkpoint_col = find_or_create_column(worksheet, "Checkpoint");

    for mark in marks {
        if mark.row < 1 {
            continue;
        }
        worksheet
            .get_cell_mut((hecho_col, mark.row))
            .set_value(if mark.hecho { "X" } else { "" });
        worksheet
            .get_cell_mut((checkpoint_col, mark.row))
            .set_value(if mark.checkpoint { "X" } else { "" });
    }

    umya_spreadsheet::writer::xlsx::write(&book, &path)
        .map_err(|e| format!("No se pudo guardar «{path}»: {e}"))?;
    Ok(())
}

/// Reordena las filas de datos (fila >= 2) según `order` (números de fila 1-based),
/// conservando celdas y estilos. La fila 1 (encabezados) no se toca.
#[tauri::command]
pub fn sort_sheet_rows(path: String, sheet: String, order: Vec<u32>) -> Result<(), String> {
    use std::collections::{HashMap, HashSet};

    let mut book = umya_spreadsheet::reader::xlsx::read(&path)
        .map_err(|e| format!("No se pudo abrir «{path}»: {e}"))?;
    let worksheet = book
        .get_sheet_by_name_mut(&sheet)
        .ok_or_else(|| format!("No se encontró la hoja «{sheet}» en el archivo"))?;

    // Copia de las celdas de datos, agrupadas por su fila original.
    // El mapa interno de umya usa la clave (fila, columna).
    let mut by_row: HashMap<u32, Vec<umya_spreadsheet::Cell>> = HashMap::new();
    for ((row, _col), cell) in worksheet.get_collection_to_hashmap().iter() {
        if *row >= 2 {
            by_row.entry(*row).or_default().push((**cell).clone());
        }
    }

    // Quita las celdas de datos (se vuelven a insertar ya ordenadas).
    // `remove_cell` recibe (columna, fila).
    let to_remove: Vec<(u32, u32)> = worksheet
        .get_collection_to_hashmap()
        .keys()
        .filter(|(row, _)| *row >= 2)
        .map(|(row, col)| (*col, *row))
        .collect();
    for coordinate in to_remove {
        worksheet.remove_cell(coordinate);
    }

    // Filas pedidas + cualquier fila extra que no viniera en `order` (se conserva al final).
    let known: HashSet<u32> = order.iter().copied().collect();
    let mut rows: Vec<u32> = order;
    let mut extras: Vec<u32> = by_row.keys().copied().filter(|row| !known.contains(row)).collect();
    extras.sort_unstable();
    rows.extend(extras);

    for (index, source_row) in rows.iter().enumerate() {
        let target = index as u32 + 2;
        if let Some(cells) = by_row.get(source_row) {
            for cell in cells {
                let mut copy = cell.clone();
                copy.set_coordinate((*cell.get_coordinate().get_col_num(), target));
                worksheet.set_cell(copy);
            }
        }
    }

    umya_spreadsheet::writer::xlsx::write(&book, &path)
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

    #[test]
    fn guarda_y_relee_marcas_de_recepcion() {
        let root = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("..");
        let source = root.join("examples").join("glosas_devoluciones (47).xlsx");
        if !source.exists() {
            return;
        }
        let temp = std::env::temp_dir().join("recepcion-marcas-test.xlsx");
        std::fs::copy(&source, &temp).expect("copiar excel de ejemplo");
        let path = temp.to_string_lossy().to_string();
        let sheet = "glosas_devoluciones".to_string();

        write_recepcion_marks(
            path.clone(),
            sheet.clone(),
            vec![
                MarkRow { row: 2, hecho: true, checkpoint: false },
                MarkRow { row: 3, hecho: false, checkpoint: true },
            ],
        )
        .expect("guardar marcas");

        let table = crate::excel::read_sheet(path.clone(), sheet).expect("releer excel");
        let hecho = table
            .headers
            .iter()
            .position(|h| h.eq_ignore_ascii_case("Hecho"))
            .expect("columna Hecho");
        let checkpoint = table
            .headers
            .iter()
            .position(|h| h.eq_ignore_ascii_case("Checkpoint"))
            .expect("columna Checkpoint");
        assert_eq!(table.rows[0][hecho], "X");
        assert_eq!(table.rows[0][checkpoint], "");
        assert_eq!(table.rows[1][hecho], "");
        assert_eq!(table.rows[1][checkpoint], "X");

        let _ = std::fs::remove_file(&temp);
    }

    #[test]
    fn ordena_las_filas_del_excel() {
        let root = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("..");
        let source = root.join("examples").join("glosas_devoluciones (47).xlsx");
        if !source.exists() {
            return;
        }
        let temp = std::env::temp_dir().join("recepcion-sort-test.xlsx");
        std::fs::copy(&source, &temp).expect("copiar excel de ejemplo");
        let path = temp.to_string_lossy().to_string();
        let sheet = "glosas_devoluciones".to_string();

        let before = crate::excel::read_sheet(path.clone(), sheet.clone()).expect("leer original");
        let total = before.rows.len() as u32;
        let col = before
            .headers
            .iter()
            .position(|h| h.eq_ignore_ascii_case("Numero_Factura"))
            .expect("columna Numero_Factura");
        let first = before.rows[0][col].clone();
        let last = before.rows[(total - 1) as usize][col].clone();

        let order: Vec<u32> = (2..=total + 1).rev().collect();
        sort_sheet_rows(path.clone(), sheet.clone(), order).expect("ordenar");

        let after = crate::excel::read_sheet(path.clone(), sheet).expect("releer");
        assert_eq!(after.rows.len(), before.rows.len());
        assert_eq!(after.rows[0][col], last);
        assert_eq!(after.rows[(total - 1) as usize][col], first);

        let _ = std::fs::remove_file(&temp);
    }

    /// Genera un PDF de una página con el texto indicado (ligero y sin OCR).
    fn render_text_pdf(path: &Path, lines: &[String]) {
        let content = lines.join("\n");
        let stem = path.file_stem().and_then(|s| s.to_str()).unwrap_or("doc");
        let doc = crate::convert::text_document(&content, "txt", stem);
        crate::text_pdf::render(&doc.lines, &doc.meta, &doc.format, path)
            .unwrap_or_else(|e| panic!("generar {}: {e}", path.display()));
    }

    /// Escribe una fila con el formato de glosas_devoluciones.
    #[allow(clippy::too_many_arguments)]
    fn write_glosa_row(
        worksheet: &mut rust_xlsxwriter::Worksheet,
        row: u32,
        factura: &str,
        radicado: &str,
        tipo_doc: &str,
        documento: &str,
        codigo: &str,
        descripcion: &str,
    ) {
        let values = [
            "2026-07-08 16:12:00".to_string(),
            "FMED".to_string(),
            radicado.to_string(),
            "891580002".to_string(),
            factura.to_string(),
            "1000000.00".to_string(),
            "1".to_string(),
            "5199000".to_string(),
            "2026-07-08 16:08:00".to_string(),
            "1".to_string(),
            tipo_doc.to_string(),
            documento.to_string(),
            String::new(),
            codigo.to_string(),
            "1000000.00".to_string(),
            descripcion.to_string(),
            String::new(),
            String::new(),
            String::new(),
            String::new(),
            String::new(),
            String::new(),
        ];
        for (column, value) in values.iter().enumerate() {
            if value.is_empty() {
                continue;
            }
            worksheet.write(row, column as u16, value.as_str()).unwrap();
        }
    }

    /// Genera datos para probar el modo por lotes: una carpeta con muchos
    /// soportes (`SJP….pdf`) y trámites (`SJP…-T.pdf`), un glosas con más filas
    /// que archivos (para comprobar el cruce) y una plantilla de cargue.
    #[test]
    #[ignore = "genera test-data/nueva-eps-lotes (carpeta + glosas + plantilla)"]
    fn generar_datos_prueba_lotes() {
        let root = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("..");
        let out_dir = root.join("test-data").join("nueva-eps-lotes");
        let pdf_dir = out_dir.join("pdfs");
        if pdf_dir.exists() {
            let _ = std::fs::remove_dir_all(&pdf_dir);
        }
        std::fs::create_dir_all(&pdf_dir).expect("crear carpeta de PDFs");

        // Muchas facturas (por defecto 50 por chunk => 3 lotes).
        const EN_CARPETA: u32 = 120;
        const FUERA: u32 = 30;
        const BASE_FACTURA: u32 = 748000;

        // 1) Soportes y trámites. Cada PDF lleva una autorización (POS) para
        //    que DE1601 la encuentre. A propósito, algunas facturas quedan
        //    incompletas (solo soporte o solo trámite) para probar los errores.
        for n in 0..EN_CARPETA {
            let numero = BASE_FACTURA + n;
            let factura = format!("SJP{numero:010}");
            let pos = format!("{:02}-{:07}", 90 + (n % 9), 1234500 + n);
            let fecha = format!("2026-07-{:02}", (n % 28) + 1);

            let mut has_soporte = n % 5 != 0;
            let has_tramite = n % 4 != 0;
            if !has_soporte && !has_tramite {
                has_soporte = true;
            }

            if has_soporte {
                let soporte = vec![
                    format!("SOPORTE FACTURA {factura}"),
                    "Prestador: NUEVA EPS".to_string(),
                    format!("Fecha atencion: {fecha}"),
                    format!("Autorizacion N° (POS) {pos}"),
                ];
                render_text_pdf(&pdf_dir.join(format!("{factura}.pdf")), &soporte);
            }

            if has_tramite {
                let tramite = vec![
                    format!("TRAMITE DE OBJECION {factura}-T"),
                    format!("Autorizacion N° (POS) {pos}"),
                ];
                render_text_pdf(&pdf_dir.join(format!("{factura}-T.pdf")), &tramite);
            }
        }

        // 2) Glosas: las 120 facturas de la carpeta + 30 que no están.
        let mut workbook = Workbook::new();
        let bold = Format::new().set_bold();
        let worksheet = workbook.add_worksheet();
        worksheet.set_name("glosas_devoluciones").unwrap();
        for (column, header) in glosas_headers().iter().enumerate() {
            worksheet
                .write_with_format(0, column as u16, *header, &bold)
                .unwrap();
        }

        let tipos = ["CC", "CN", "RC", "TI"];
        let mut row = 1u32;
        for n in 0..EN_CARPETA {
            let numero = BASE_FACTURA + n;
            let factura = format!("SJP{numero}");
            let tipo_doc = tipos[(n as usize) % tipos.len()];
            let documento = format!("1061{}", 700000 + n);
            let fecha = format!("2026-07-{:02}", (n % 28) + 1);
            let codigo = if n % 5 == 0 { "DE5001" } else { "DE1601" };
            let radicado = format!("{}", 5093000 + n);
            let descripcion = format!(
                "La factura corresponde a una persona ({tipo_doc} {documento}), que pertenecía a otro responsable de pago en el momento de la atención ({fecha})"
            );
            write_glosa_row(
                worksheet,
                row,
                &factura,
                &radicado,
                tipo_doc,
                &documento,
                codigo,
                &descripcion,
            );
            row += 1;
        }
        for n in 0..FUERA {
            let factura = format!("SJP{}", 9000000 + n);
            let radicado = format!("50980{}", n);
            let descripcion = format!(
                "La factura corresponde a una persona (CC 1099{:06}), que pertenecía a otro responsable de pago en el momento de la atención (2026-07-01)",
                n
            );
            write_glosa_row(
                worksheet,
                row,
                &factura,
                &radicado,
                "CC",
                "1099000000",
                "DE1601",
                &descripcion,
            );
            row += 1;
        }

        workbook
            .save(out_dir.join("glosas_lotes.xlsx"))
            .expect("guardar glosas_lotes.xlsx");

        // 3) Plantilla de cargue de prueba (encabezados estándar).
        let mut plantilla = Workbook::new();
        let worksheet = plantilla.add_worksheet();
        worksheet.set_name("Respuestas").unwrap();
        for (column, header) in [
            "Nit",
            "Numero Radicado",
            "Numero Factura",
            "Codigo Devolucion/Glosa",
            "Codigo Respuesta",
            "Numero Contrato",
            "Justificacion",
        ]
        .iter()
        .enumerate()
        {
            worksheet
                .write_with_format(0, column as u16, *header, &bold)
                .unwrap();
        }
        plantilla
            .save(out_dir.join("plantilla_cargue.xlsx"))
            .expect("guardar plantilla_cargue.xlsx");

        std::fs::write(
            out_dir.join("_leeme.txt"),
            "Datos de prueba para el modo por lotes (chunks) de Nueva EPS.\n\n\
             1. En «Glosas de devoluciones» abre glosas_lotes.xlsx (hoja glosas_devoluciones).\n\
                150 filas: 120 facturas que SÍ están en la carpeta y 30 que no (se excluyen).\n\
             2. En «Plantilla de cargue» abre plantilla_cargue.xlsx.\n\
             3. En «Carpeta de PDFs» elige la carpeta pdfs/ (soportes y trámites -T;\n\
                algunas facturas quedan incompletas: solo soporte o solo trámite).\n\
             4. Activa «Procesar por lotes» y elige el tamaño del lote.\n\
                De las 120 facturas, 72 están completas y 48 incompletas.\n\
                Con las 72 completas: tamaño 50 (por defecto) => 2 chunks (50+22).\n\
                Tamaño 25 => 3 chunks. Tamaño 100 => 1 chunk.\n\
             5. Elige carpeta de salida y pulsa «Procesar devoluciones» y luego «Generar lotes».\n\n\
             Resultado esperado: las facturas incompletas aparecen como error (panel rojo y\n\
             reporte_fallas.xlsx) y NO entran a los lotes; las completas van en chunk 1..N\n\
             con facturas_chunk_N.pdf (trámite -T primero) y plantilla_cargue.xlsx,\n\
             más glosas_devoluciones_actualizado.xlsx (columnas Hecho/Chunk/Aviso_Proceso).\n",
        )
        .expect("escribir _leeme.txt");

        println!(
            "Datos de prueba (lotes) generados en {} ({} facturas en carpeta, {} filas fuera)",
            out_dir.display(),
            EN_CARPETA,
            FUERA
        );
    }
}

