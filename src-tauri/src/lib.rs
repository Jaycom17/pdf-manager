mod clipboard;
mod commands;
mod convert;
mod excel;
mod image_pdf;
mod nuevaeps;
mod ocr;
mod ocr_pdf;
mod office;
mod pdf_ops;
mod text_pdf;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .setup(|app| {
            clipboard::init(app.handle());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::check_dependencies,
            commands::inspect_pdf,
            commands::build_pdf,
            commands::default_output_dir,
            commands::unique_output_path,
            commands::read_file,
            commands::convert_files,
            excel::list_sheets,
            excel::read_sheet,
            excel::merge_files,
            nuevaeps::write_xlsx,
            nuevaeps::list_pdfs,
            ocr::ocr_image,
            ocr::ocr_image_words,
            ocr_pdf::add_ocr_text_layer,
            clipboard::configure_clipboard_watch,
            clipboard::write_clipboard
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
