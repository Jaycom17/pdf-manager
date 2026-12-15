//! OCR local con PP-OCRv6 (PaddleOCR) usando `oar-ocr`.
//!
//! Los modelos y el diccionario van incrustados en el ejecutable, así que no
//! hacen falta descargas ni archivos externos. ONNX Runtime se enlaza de forma
//! estática al compilar. Todo el reconocimiento ocurre en este equipo.

use crate::ocr::OcrWord;
use oar_ocr::prelude::*;
use std::sync::{Mutex, OnceLock};

static DET_MODEL: &[u8] = include_bytes!("../assets/ocr/pp-ocrv6_small_det.onnx");
static REC_MODEL: &[u8] = include_bytes!("../assets/ocr/pp-ocrv6_small_rec.onnx");
static DICT: &str = include_str!("../assets/ocr/ppocrv6_dict.txt");

static ENGINE: OnceLock<Result<Mutex<OAROCR>, String>> = OnceLock::new();

fn engine() -> Result<&'static Mutex<OAROCR>, String> {
    match ENGINE.get_or_init(|| {
        OAROCRBuilder::new(DET_MODEL, REC_MODEL, "")
            .character_dict_content(DICT)
            .build()
            .map(Mutex::new)
            .map_err(|error| format!("No se pudo iniciar PP-OCRv6: {error}"))
    }) {
        Ok(engine) => Ok(engine),
        Err(error) => Err(error.clone()),
    }
}

/// Reconoce texto en una imagen PNG/JPEG y devuelve las líneas con su caja.
pub fn ocr_png_words(bytes: &[u8]) -> Result<Vec<OcrWord>, String> {
    if bytes.is_empty() {
        return Err("La imagen para OCR está vacía".into());
    }
    let image = image::load_from_memory(bytes)
        .map_err(|error| format!("La imagen para OCR no es válida: {error}"))?
        .to_rgb8();
    let engine = engine()?;
    let guard = engine
        .lock()
        .map_err(|_| "El motor OCR quedó bloqueado".to_string())?;
    let results = guard
        .predict(vec![image])
        .map_err(|error| format!("Falló PP-OCRv6: {error}"))?;

    let mut words = Vec::new();
    for result in results {
        for region in result.text_regions {
            let Some(text) = region.text.as_deref() else {
                continue;
            };
            let text = text.trim();
            if text.is_empty() {
                continue;
            }
            let bbox = &region.bounding_box;
            let x = bbox.x_min();
            let y = bbox.y_min();
            words.push(OcrWord {
                text: text.to_string(),
                x: x as f64,
                y: y as f64,
                w: (bbox.x_max() - x) as f64,
                h: (bbox.y_max() - y) as f64,
            });
        }
    }
    Ok(words)
}

#[tauri::command]
pub async fn ocr_image_words_ppocr(bytes: Vec<u8>) -> Result<Vec<OcrWord>, String> {
    tauri::async_runtime::spawn_blocking(move || ocr_png_words(&bytes))
        .await
        .map_err(|error| format!("El OCR falló: {error}"))?
}

#[cfg(test)]
mod tests {
    /// OCR manual con PP-OCRv6:
    /// `PPOCR_TEST_IMAGE=ruta.png cargo test ppocr_image_debug -- --ignored --nocapture`
    #[test]
    #[ignore = "requiere PPOCR_TEST_IMAGE apuntando a una imagen"]
    fn ppocr_image_debug() {
        let Ok(path) = std::env::var("PPOCR_TEST_IMAGE") else {
            eprintln!("Define PPOCR_TEST_IMAGE con la ruta de una imagen.");
            return;
        };
        let bytes = std::fs::read(&path).expect("leer imagen");
        match super::ocr_png_words(&bytes) {
            Ok(words) => {
                println!("LÍNEAS: {}", words.len());
                for word in words.iter().take(12) {
                    println!("{}", word.text);
                }
            }
            Err(error) => println!("PP-OCR ERROR: {error}"),
        }
    }
}
