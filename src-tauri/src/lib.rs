mod adres;
mod api;
mod clipboard;
mod commands;
mod convert;
mod dinamica;
mod excel;
mod facturas;
mod idrips;
mod image_pdf;
mod nuevaeps;
mod ocr;
mod ocr_pdf;
mod office;
mod paste;
mod pdf_ops;
mod ppocr;
mod staging;
mod text_pdf;

use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .manage(staging::StagingState::default())
        .setup(|app| {
            clipboard::init(app.handle());
            staging::cleanup_stale(app.handle());
            Ok(())
        })
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::Destroyed = event {
                let state = window.state::<staging::StagingState>();
                staging::cleanup_all_registered(window.app_handle(), &state);
            }
        })
        .invoke_handler(tauri::generate_handler![
            commands::check_dependencies,
            commands::inspect_pdf,
            commands::build_pdf,
            commands::merge_pdfs,
            commands::default_output_dir,
            commands::unique_output_path,
            commands::ensure_dir,
            commands::read_file,
            commands::write_file,
            commands::delete_files,
            commands::rename_file,
            commands::convert_files,
            excel::list_sheets,
            excel::read_sheet,
            adres::adres_list_sheets,
            adres::adres_read_sheet,
            adres::adres_export_pdfs,
            excel::merge_files,
            nuevaeps::write_xlsx,
            dinamica::write_typed_xlsx,
            nuevaeps::write_recepcion_marks,
            nuevaeps::sort_sheet_rows,
            nuevaeps::list_pdfs,
            api::fetch_factura,
            api::fetch_pde,
            api::download_pdf,
            api::fetch_id_rips,
            facturas::extract_facturas,
            idrips::write_id_rips_xlsx,
            staging::stage_paths,
            staging::staging_group_dir,
            staging::list_staged_files,
            staging::copy_file,
            staging::copy_files,
            staging::staging_root,
            staging::clear_staging,
            ocr::ocr_image,
            ocr::ocr_image_words,
            ppocr::ocr_image_words_ppocr,
            ocr_pdf::add_ocr_text_layer,
            clipboard::configure_clipboard_watch,
            clipboard::write_clipboard,
            clipboard::paste_original,
            clipboard::paste_status
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    fn temp_dir(name: &str) -> PathBuf {
        let dir =
            std::env::temp_dir().join(format!("pdf-manager-test-{}-{name}", std::process::id()));
        let _ = std::fs::create_dir_all(&dir);
        dir
    }

    #[test]
    fn text_pdf_roundtrip_and_merge() {
        let dir = temp_dir("merge");
        let first = dir.join("uno.pdf");
        let doc = convert::text_document("Hola mundo\nAcentos: áéíóú ñ ü ¿qué?", "txt", "uno");
        text_pdf::render(&doc.lines, &doc.meta, &doc.format, &first).unwrap();
        assert!(first.is_file());

        let second = dir.join("dos.pdf");
        let doc = convert::text_document("col1,col2\n1,2\n3,4\n5,6", "csv", "dos");
        text_pdf::render(&doc.lines, &doc.meta, &doc.format, &second).unwrap();

        let (pages_first, _) = pdf_ops::inspect(first.to_str().unwrap()).unwrap();
        let (pages_second, _) = pdf_ops::inspect(second.to_str().unwrap()).unwrap();
        assert!(pages_first >= 1);
        assert!(pages_second >= 1);

        let items = vec![
            pdf_ops::PageRef {
                path: first.to_string_lossy().to_string(),
                page: 1,
            },
            pdf_ops::PageRef {
                path: second.to_string_lossy().to_string(),
                page: 1,
            },
            pdf_ops::PageRef {
                path: first.to_string_lossy().to_string(),
                page: 1,
            },
        ];
        let merged = dir.join("unido.pdf");
        pdf_ops::build(&items, &merged).unwrap();
        let (pages_merged, _) = pdf_ops::inspect(merged.to_str().unwrap()).unwrap();
        assert_eq!(pages_merged, 3);

        if std::env::var("PDF_MANAGER_KEEP_TESTS").is_err() {
            let _ = std::fs::remove_dir_all(&dir);
        }
    }

    #[test]
    fn build_full_includes_every_page() {
        let dir = temp_dir("merge-full");
        let first = dir.join("uno.pdf");
        let doc = convert::text_document("Uno", "txt", "uno");
        text_pdf::render(&doc.lines, &doc.meta, &doc.format, &first).unwrap();

        let second = dir.join("dos.pdf");
        let doc = convert::text_document("Dos\nDos\nDos", "txt", "dos");
        text_pdf::render(&doc.lines, &doc.meta, &doc.format, &second).unwrap();

        let (pages_first, _) = pdf_ops::inspect(first.to_str().unwrap()).unwrap();
        let (pages_second, _) = pdf_ops::inspect(second.to_str().unwrap()).unwrap();

        let merged = dir.join("unido.pdf");
        pdf_ops::build_full(
            &[
                first.to_string_lossy().to_string(),
                second.to_string_lossy().to_string(),
            ],
            &merged,
        )
        .unwrap();

        let (pages_merged, _) = pdf_ops::inspect(merged.to_str().unwrap()).unwrap();
        assert_eq!(pages_merged, pages_first + pages_second);

        if std::env::var("PDF_MANAGER_KEEP_TESTS").is_err() {
            let _ = std::fs::remove_dir_all(&dir);
        }
    }

    #[test]
    #[ignore = "genera test-data/merge-carpeta con PDFs de ejemplo para Unir por carpeta"]
    fn generar_datos_prueba_merge() {
        let root = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("..");
        let dir = root.join("test-data").join("merge-carpeta");
        std::fs::create_dir_all(&dir).expect("crear carpeta de prueba");

        let pdf = |file: &str, lines: &[&str]| {
            let content = lines.join("\n");
            let stem = file.trim_end_matches(".pdf");
            let doc = convert::text_document(&content, "txt", stem);
            text_pdf::render(&doc.lines, &doc.meta, &doc.format, &dir.join(file))
                .unwrap_or_else(|e| panic!("generar {file}: {e}"));
        };

        // 1) Par simple: -T debe ir antes que el normal.
        pdf(
            "SJP0000123456-T.pdf",
            &[
                "ARCHIVO : SJP0000123456-T.pdf",
                "GRUPO   : SJP0000123456",
                "VARIANTE: -T",
                "",
                "Debe aparecer ANTES que SJP0000123456.pdf",
            ],
        );
        pdf(
            "SJP0000123456.pdf",
            &[
                "ARCHIVO : SJP0000123456.pdf",
                "GRUPO   : SJP0000123456",
                "VARIANTE: (sin sufijo)",
                "",
                "Debe aparecer DESPUES de SJP0000123456-T.pdf",
            ],
        );

        // 2) Par con el normal primero en orden alfabético: aun así el -T va delante.
        pdf(
            "SJP0000123457-T.pdf",
            &[
                "ARCHIVO : SJP0000123457-T.pdf",
                "GRUPO   : SJP0000123457",
                "VARIANTE: -T",
                "",
                "Debe aparecer ANTES que SJP0000123457.pdf",
            ],
        );
        pdf(
            "SJP0000123457.pdf",
            &[
                "ARCHIVO : SJP0000123457.pdf",
                "GRUPO   : SJP0000123457",
                "VARIANTE: (sin sufijo)",
                "",
                "Debe aparecer DESPUES de SJP0000123457-T.pdf",
            ],
        );

        // 3) Normal SIN ceros: debe agruparse con el -T de 10 dígitos.
        pdf(
            "SJP0000123458-T.pdf",
            &[
                "ARCHIVO : SJP0000123458-T.pdf",
                "GRUPO   : SJP0000123458",
                "VARIANTE: -T",
                "",
                "Debe aparecer ANTES que SJP123458.pdf (mismo grupo sin ceros)",
            ],
        );
        pdf(
            "SJP123458.pdf",
            &[
                "ARCHIVO : SJP123458.pdf",
                "GRUPO   : SJP123458 (sin ceros)",
                "VARIANTE: (sin sufijo)",
                "",
                "Debe aparecer DESPUES de SJP0000123458-T.pdf",
            ],
        );

        // 4) Orden natural de grupos: el 2 debe ir antes que el 10.
        pdf(
            "SJP0000000002-T.pdf",
            &[
                "ARCHIVO : SJP0000000002-T.pdf",
                "GRUPO   : SJP0000000002",
                "VARIANTE: -T",
                "",
                "Grupo 2: debe ir ANTES que el grupo 10",
            ],
        );
        pdf(
            "SJP0000000002.pdf",
            &[
                "ARCHIVO : SJP0000000002.pdf",
                "GRUPO   : SJP0000000002",
                "VARIANTE: (sin sufijo)",
                "",
                "Grupo 2: debe ir ANTES que el grupo 10",
            ],
        );
        pdf(
            "SJP0000000010-T.pdf",
            &[
                "ARCHIVO : SJP0000000010-T.pdf",
                "GRUPO   : SJP0000000010",
                "VARIANTE: -T",
                "",
                "Grupo 10: debe ir DESPUES del grupo 2",
            ],
        );
        pdf(
            "SJP0000000010.pdf",
            &[
                "ARCHIVO : SJP0000000010.pdf",
                "GRUPO   : SJP0000000010",
                "VARIANTE: (sin sufijo)",
                "",
                "Grupo 10: debe ir DESPUES del grupo 2",
            ],
        );

        // 5) Casos sueltos y minúsculas.
        pdf(
            "SJP0000123459-T.pdf",
            &[
                "ARCHIVO : SJP0000123459-T.pdf",
                "GRUPO   : SJP0000123459",
                "VARIANTE: -T (sin normal)",
                "",
                "Archivo suelto: aparece solo.",
            ],
        );
        pdf(
            "sjp0000123460.pdf",
            &[
                "ARCHIVO : sjp0000123460.pdf",
                "GRUPO   : SJP0000123460 (minusculas)",
                "VARIANTE: (sin sufijo)",
                "",
                "Debe agruparse pese a las minusculas.",
            ],
        );

        // 6) Archivo que NO debe incluirse (no coincide con el patrón SJP).
        pdf(
            "OTRO_documento.pdf",
            &[
                "ARCHIVO : OTRO_documento.pdf",
                "",
                "NO debe aparecer en el PDF unido: sale en la lista amarilla de omitidos.",
            ],
        );

        std::fs::write(
            dir.join("_orden-esperado.txt"),
            "Orden esperado con el preset «Facturas SJP · -T primero» (orden natural):\n\n\
             1.  SJP0000000002-T.pdf\n\
             2.  SJP0000000002.pdf\n\
             3.  SJP0000000010-T.pdf\n\
             4.  SJP0000000010.pdf\n\
             5.  SJP0000123456-T.pdf\n\
             6.  SJP0000123456.pdf\n\
             7.  SJP0000123457-T.pdf\n\
             8.  SJP0000123457.pdf\n\
             9.  SJP0000123458-T.pdf\n\
             10. SJP123458.pdf\n\
             11. SJP0000123459-T.pdf\n\
             12. sjp0000123460.pdf\n\n\
             Omitido: OTRO_documento.pdf\n",
        )
        .expect("escribir _orden-esperado.txt");

        // PDF de referencia ya unido, en el orden que debe producir la app.
        let out_dir = root.join("test-data").join("merge-carpeta-salida");
        std::fs::create_dir_all(&out_dir).expect("crear carpeta de salida");
        let expected_order = [
            "SJP0000000002-T.pdf",
            "SJP0000000002.pdf",
            "SJP0000000010-T.pdf",
            "SJP0000000010.pdf",
            "SJP0000123456-T.pdf",
            "SJP0000123456.pdf",
            "SJP0000123457-T.pdf",
            "SJP0000123457.pdf",
            "SJP0000123458-T.pdf",
            "SJP123458.pdf",
            "SJP0000123459-T.pdf",
            "sjp0000123460.pdf",
        ];
        let paths: Vec<String> = expected_order
            .iter()
            .map(|file| dir.join(file).to_string_lossy().to_string())
            .collect();
        let reference = out_dir.join("ejemplo-unido.pdf");
        pdf_ops::build_full(&paths, &reference).expect("unir referencia");
        let (pages, _) = pdf_ops::inspect(reference.to_str().unwrap()).unwrap();
        println!("Referencia unida: {} ({} páginas)", reference.display(), pages);

        println!("Datos de prueba generados en {}", dir.display());
        for entry in std::fs::read_dir(&dir).unwrap() {
            println!("  {}", entry.unwrap().file_name().to_string_lossy());
        }
    }

    #[test]
    fn classifies_formats() {
        use convert::Kind;
        assert!(matches!(
            convert::classify(std::path::Path::new("a.pdf")),
            Kind::Pdf
        ));
        assert!(matches!(
            convert::classify(std::path::Path::new("a.docx")),
            Kind::Office
        ));
        assert!(matches!(
            convert::classify(std::path::Path::new("a.png")),
            Kind::Image
        ));
        assert!(matches!(
            convert::classify(std::path::Path::new("a.csv")),
            Kind::Text
        ));
        assert!(matches!(
            convert::classify(std::path::Path::new("a.json")),
            Kind::Text
        ));
    }

    #[test]
    fn image_to_pdf() {
        let dir = temp_dir("image");
        let path = dir.join("muestra.png");
        let image = image::RgbImage::from_fn(80, 48, |x, y| {
            image::Rgb([(x * 3) as u8, (y * 5) as u8, 140])
        });
        image.save(&path).unwrap();

        let results = commands::convert_files_sync(vec![path.to_string_lossy().to_string()], None);
        assert_eq!(results.len(), 1);
        assert!(results[0].ok, "falló: {}", results[0].message);
        let produced = results[0].output.clone().unwrap();
        let (pages, _) = pdf_ops::inspect(&produced).unwrap();
        assert_eq!(pages, 1);

        // Large image goes through the JPEG (DCTDecode) branch.
        let big_path = dir.join("grande.jpg");
        let big = image::RgbImage::from_fn(2100, 1500, |x, y| {
            image::Rgb([(x % 256) as u8, (y % 256) as u8, ((x + y) % 256) as u8])
        });
        big.save(&big_path).unwrap();
        let big_results =
            commands::convert_files_sync(vec![big_path.to_string_lossy().to_string()], None);
        assert!(big_results[0].ok, "falló: {}", big_results[0].message);
        let big_pdf = big_results[0].output.clone().unwrap();
        let (big_pages, _) = pdf_ops::inspect(&big_pdf).unwrap();
        assert_eq!(big_pages, 1);

        if std::env::var("PDF_MANAGER_KEEP_TESTS").is_err() {
            let _ = std::fs::remove_dir_all(&dir);
        }
    }

    #[test]
    fn office_conversion_via_libreoffice() {
        if convert::find_soffice().is_none() {
            eprintln!("LibreOffice no disponible: test omitido");
            return;
        }
        let dir = temp_dir("office");
        let input = dir.join("saludo.html");
        std::fs::write(
            &input,
            "<html><body><h1>Hola</h1><p>Prueba de conversión con acentos: áéíóú ñ.</p></body></html>",
        )
        .unwrap();

        let results = commands::convert_files_sync(vec![input.to_string_lossy().to_string()], None);
        assert_eq!(results.len(), 1);
        assert!(results[0].ok, "falló: {}", results[0].message);
        let produced = results[0].output.clone().unwrap();
        assert!(PathBuf::from(&produced).is_file());
        let (pages, _) = pdf_ops::inspect(&produced).unwrap();
        assert!(pages >= 1);

        if std::env::var("PDF_MANAGER_KEEP_TESTS").is_err() {
            let _ = std::fs::remove_dir_all(&dir);
        }
    }

    #[test]
    fn pandoc_text_extraction() {
        let Some(pandoc) = convert::find_pandoc() else {
            eprintln!("Pandoc no disponible: test omitido");
            return;
        };
        let dir = temp_dir("pandoc");
        let input = dir.join("nota.html");
        std::fs::write(&input, "<h1>Título</h1><p>Contenido de prueba.</p>").unwrap();
        let text = convert::pandoc_to_text(&pandoc, &input).unwrap();
        assert!(text.contains("Contenido"));
        let _ = std::fs::remove_dir_all(&dir);
    }
}
