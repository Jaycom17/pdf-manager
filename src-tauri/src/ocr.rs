//! OCR nativo local usando la API `Windows.Media.Ocr` (solo Windows).
//!
//! Se usa como respaldo cuando un PDF escaneado no tiene capa de texto. No
//! requiere descargar modelos ni ejecutables externos: usa los idiomas de
//! reconocimiento ya instalados en el sistema.

use serde::Serialize;

/// Palabra reconocida con su rectángulo en píxeles de la imagen (origen arriba-izquierda).
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OcrWord {
    pub text: String,
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
}

#[cfg(windows)]
mod imp {
    use super::OcrWord;
    use windows::Graphics::Imaging::{BitmapDecoder, BitmapPixelFormat, SoftwareBitmap};
    use windows::Media::Ocr::OcrEngine;
    use windows::Storage::Streams::{DataWriter, InMemoryRandomAccessStream};
    use windows::Win32::System::WinRT::{RoInitialize, RO_INIT_MULTITHREADED};

    fn err(context: &str, error: windows::core::Error) -> String {
        format!("{context}: {error}")
    }

    fn create_engine() -> Result<OcrEngine, String> {
        if let Ok(engine) = OcrEngine::TryCreateFromUserProfileLanguages() {
            return Ok(engine);
        }
        if let Ok(languages) = OcrEngine::AvailableRecognizerLanguages() {
            for language in languages {
                if let Ok(engine) = OcrEngine::TryCreateFromLanguage(&language) {
                    return Ok(engine);
                }
            }
        }
        Err("El OCR de Windows no tiene idiomas de reconocimiento instalados".into())
    }

    fn decode_bitmap(bytes: &[u8]) -> Result<SoftwareBitmap, String> {
        let stream = InMemoryRandomAccessStream::new()
            .map_err(|e| err("No se pudo preparar la imagen para OCR", e))?;
        let writer = DataWriter::CreateDataWriter(&stream)
            .map_err(|e| err("No se pudo preparar la imagen para OCR", e))?;
        writer
            .WriteBytes(bytes)
            .map_err(|e| err("No se pudo preparar la imagen para OCR", e))?;
        writer
            .StoreAsync()
            .map_err(|e| err("No se pudo preparar la imagen para OCR", e))?
            .get()
            .map_err(|e| err("No se pudo preparar la imagen para OCR", e))?;
        writer
            .FlushAsync()
            .map_err(|e| err("No se pudo preparar la imagen para OCR", e))?
            .get()
            .map_err(|e| err("No se pudo preparar la imagen para OCR", e))?;
        stream
            .Seek(0)
            .map_err(|e| err("No se pudo preparar la imagen para OCR", e))?;

        let decoder = BitmapDecoder::CreateAsync(&stream)
            .map_err(|e| err("La imagen para OCR no es válida", e))?
            .get()
            .map_err(|e| err("La imagen para OCR no es válida", e))?;
        let bitmap = decoder
            .GetSoftwareBitmapAsync()
            .map_err(|e| err("La imagen para OCR no es válida", e))?
            .get()
            .map_err(|e| err("La imagen para OCR no es válida", e))?;
        SoftwareBitmap::Convert(&bitmap, BitmapPixelFormat::Bgra8)
            .map_err(|e| err("El formato de imagen no es compatible con OCR", e))
    }

    pub fn ocr_png(bytes: &[u8]) -> Result<String, String> {
        if bytes.is_empty() {
            return Err("La imagen para OCR está vacía".into());
        }
        // En un hilo MTA se puede usar la API asíncrona de WinRT con `.get()`.
        unsafe {
            let _ = RoInitialize(RO_INIT_MULTITHREADED);
        }
        let engine = create_engine()?;
        let bitmap = decode_bitmap(bytes)?;
        let result = engine
            .RecognizeAsync(&bitmap)
            .map_err(|e| err("Falló el reconocimiento de texto", e))?
            .get()
            .map_err(|e| err("Falló el reconocimiento de texto", e))?;
        let text = result
            .Text()
            .map_err(|e| err("No se pudo leer el resultado de OCR", e))?;
        Ok(text.to_string())
    }

    pub fn ocr_png_words(bytes: &[u8]) -> Result<Vec<OcrWord>, String> {
        if bytes.is_empty() {
            return Err("La imagen para OCR está vacía".into());
        }
        unsafe {
            let _ = RoInitialize(RO_INIT_MULTITHREADED);
        }
        let engine = create_engine()?;
        let bitmap = decode_bitmap(bytes)?;
        let result = engine
            .RecognizeAsync(&bitmap)
            .map_err(|e| err("Falló el reconocimiento de texto", e))?
            .get()
            .map_err(|e| err("Falló el reconocimiento de texto", e))?;
        let lines = result
            .Lines()
            .map_err(|e| err("No se pudo leer el resultado de OCR", e))?;

        let mut words = Vec::new();
        for line in lines {
            let line_words = line
                .Words()
                .map_err(|e| err("No se pudo leer el resultado de OCR", e))?;
            for word in line_words {
                let text = word.Text().map(|t| t.to_string()).unwrap_or_default();
                if text.trim().is_empty() {
                    continue;
                }
                let rect = word
                    .BoundingRect()
                    .map_err(|e| err("No se pudo leer el resultado de OCR", e))?;
                words.push(OcrWord {
                    text,
                    x: rect.X as f64,
                    y: rect.Y as f64,
                    w: rect.Width as f64,
                    h: rect.Height as f64,
                });
            }
        }
        Ok(words)
    }
}

#[cfg(windows)]
pub fn ocr_png(bytes: &[u8]) -> Result<String, String> {
    imp::ocr_png(bytes)
}

#[cfg(not(windows))]
pub fn ocr_png(_bytes: &[u8]) -> Result<String, String> {
    Err("El OCR nativo solo está disponible en Windows".into())
}

#[cfg(windows)]
pub fn ocr_png_words(bytes: &[u8]) -> Result<Vec<OcrWord>, String> {
    imp::ocr_png_words(bytes)
}

#[cfg(not(windows))]
pub fn ocr_png_words(_bytes: &[u8]) -> Result<Vec<OcrWord>, String> {
    Err("El OCR nativo solo está disponible en Windows".into())
}

#[tauri::command]
pub async fn ocr_image(bytes: Vec<u8>) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || ocr_png(&bytes))
        .await
        .map_err(|e| format!("El OCR falló: {e}"))?
}

#[tauri::command]
pub async fn ocr_image_words(bytes: Vec<u8>) -> Result<Vec<OcrWord>, String> {
    tauri::async_runtime::spawn_blocking(move || ocr_png_words(&bytes))
        .await
        .map_err(|e| format!("El OCR falló: {e}"))?
}

#[cfg(test)]
mod tests {
    /// OCR manual sobre una imagen: `OCR_TEST_IMAGE=ruta.png cargo test ocr_image_debug -- --ignored --nocapture`
    #[test]
    #[ignore = "requiere OCR_TEST_IMAGE apuntando a una imagen"]
    fn ocr_image_debug() {
        let Ok(path) = std::env::var("OCR_TEST_IMAGE") else {
            eprintln!("Define OCR_TEST_IMAGE con la ruta de una imagen.");
            return;
        };
        let bytes = std::fs::read(&path).expect("leer imagen");
        match super::ocr_png(&bytes) {
            Ok(text) => println!("OCR OK:\n{text}"),
            Err(error) => println!("OCR ERROR: {error}"),
        }
        match super::ocr_png_words(&bytes) {
            Ok(words) => println!("PALABRAS: {}", words.len()),
            Err(error) => println!("PALABRAS ERROR: {error}"),
        }
    }
}
