//! Añade una capa de texto invisible (buscable) a un PDF conservando su aspecto
//! original. Se usa en la pestaña de OCR: las páginas escaneadas se reconocen y
//! el texto resultante se superpone sin cambiar la imagen.

use lopdf::{dictionary, Dictionary, Document, Object, ObjectId, Stream};
use serde::Deserialize;
use std::path::Path;

/// Palabra reconocida, con coordenadas normalizadas (0..1, origen arriba-izquierda).
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OcrWordRect {
    pub text: String,
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PageText {
    pub page: u32,
    pub words: Vec<OcrWordRect>,
}

fn dict_from(value: &Object) -> Dictionary {
    value.as_dict().cloned().unwrap_or_default()
}

/// Busca los recursos efectivos de la página, subiendo por los padres si hace falta.
fn effective_resources(doc: &Document, page_id: ObjectId) -> Dictionary {
    let mut current = Some(page_id);
    while let Some(id) = current {
        let Ok(object) = doc.get_object(id) else {
            break;
        };
        let Ok(dict) = object.as_dict() else {
            break;
        };
        if let Ok(resources) = dict.get(b"Resources") {
            return match resources {
                Object::Reference(reference) => doc
                    .get_object(*reference)
                    .map(dict_from)
                    .unwrap_or_default(),
                other => dict_from(other),
            };
        }
        current = dict.get(b"Parent").ok().and_then(|o| o.as_reference().ok());
    }
    Dictionary::new()
}

fn as_f64(value: &Object) -> Option<f64> {
    value
        .as_float()
        .ok()
        .map(|v| v as f64)
        .or_else(|| value.as_i64().ok().map(|v| v as f64))
}

/// MediaBox efectivo de la página (heredado si es necesario).
fn page_media_box(doc: &Document, page_id: ObjectId) -> (f64, f64, f64, f64) {
    let mut current = Some(page_id);
    while let Some(id) = current {
        let Ok(object) = doc.get_object(id) else {
            break;
        };
        let Ok(dict) = object.as_dict() else {
            break;
        };
        if let Ok(media) = dict.get(b"MediaBox") {
            let resolved = match media {
                Object::Reference(reference) => doc.get_object(*reference).ok(),
                other => Some(other),
            };
            if let Some(Object::Array(values)) = resolved {
                let nums: Vec<f64> = values.iter().filter_map(as_f64).collect();
                if nums.len() == 4 {
                    return (nums[0], nums[1], nums[2], nums[3]);
                }
            }
        }
        current = dict.get(b"Parent").ok().and_then(|o| o.as_reference().ok());
    }
    (0.0, 0.0, 612.0, 792.0)
}

/// Rotación efectiva de la página, normalizada a 0/90/180/270.
fn page_rotate(doc: &Document, page_id: ObjectId) -> i64 {
    let mut current = Some(page_id);
    while let Some(id) = current {
        let Ok(object) = doc.get_object(id) else {
            break;
        };
        let Ok(dict) = object.as_dict() else {
            break;
        };
        if let Ok(rotate) = dict.get(b"Rotate") {
            let value = match rotate {
                Object::Reference(reference) => doc
                    .get_object(*reference)
                    .ok()
                    .and_then(|o| o.as_i64().ok()),
                other => other.as_i64().ok(),
            };
            if let Some(value) = value {
                let normalized = ((value % 360) + 360) % 360;
                return match normalized {
                    90 | 180 | 270 => normalized,
                    _ => 0,
                };
            }
        }
        current = dict.get(b"Parent").ok().and_then(|o| o.as_reference().ok());
    }
    0
}

/// Ancho aproximado de Helvetica en milésimas de em.
fn helvetica_width(ch: char) -> f64 {
    match ch {
        ' ' => 278.0,
        'i' | 'l' | 'j' | 'I' | '!' | '|' | '.' | ',' | ':' | ';' | '\'' => 250.0,
        'f' | 't' | 'r' | '(' | ')' | '[' | ']' | '-' => 320.0,
        'm' | 'M' | 'w' | 'W' => 850.0,
        '0'..='9' => 556.0,
        'A'..='Z' => 680.0,
        'a'..='z' => 510.0,
        _ => 500.0,
    }
}

fn winansi_byte(ch: char) -> u8 {
    match ch {
        '\u{2018}' | '\u{2019}' => 0x92,
        '\u{201C}' | '\u{201D}' => 0x93,
        '\u{2013}' => 0x96,
        '\u{2014}' => 0x97,
        '\u{2022}' => 0x95,
        '\u{20AC}' => 0x80,
        _ => {
            let code = ch as u32;
            if code <= 0xFF {
                code as u8
            } else {
                b'?'
            }
        }
    }
}

fn build_text_layer(
    words: &[OcrWordRect],
    llx: f64,
    lly: f64,
    urx: f64,
    ury: f64,
    rotate: i64,
    font_name: &str,
) -> Vec<u8> {
    let mut out: Vec<u8> = Vec::new();
    out.extend_from_slice(b"q\nBT\n3 Tr\n");
    let pw = urx - llx;
    let ph = ury - lly;
    let (display_w, display_h) = if rotate == 90 || rotate == 270 {
        (ph, pw)
    } else {
        (pw, ph)
    };

    for word in words {
        if word.text.trim().is_empty() {
            continue;
        }
        let nx0 = word.x.clamp(0.0, 1.0);
        let ny0 = word.y.clamp(0.0, 1.0);
        let nx1 = (word.x + word.w).clamp(0.0, 1.0);
        let ny1 = (word.y + word.h).clamp(0.0, 1.0);
        let dx0 = nx0 * display_w;
        let dy0 = (1.0 - ny1) * display_h;
        let box_w = (nx1 - nx0) * display_w;
        let box_h = (ny1 - ny0) * display_h;
        if box_w <= 0.0 || box_h <= 0.0 {
            continue;
        }

        let (px, py) = match rotate {
            90 => (llx + pw - dy0, lly + dx0),
            180 => (llx + pw - dx0, lly + ph - dy0),
            270 => (llx + dy0, lly + ph - dx0),
            _ => (llx + dx0, lly + dy0),
        };
        let angle = match rotate {
            90 => std::f64::consts::FRAC_PI_2,
            180 => std::f64::consts::PI,
            270 => 3.0 * std::f64::consts::FRAC_PI_2,
            _ => 0.0,
        };

        let font_size = box_h.max(1.0);
        let natural: f64 = word.text.chars().map(helvetica_width).sum::<f64>() / 1000.0 * font_size;
        let scale = if natural > 0.0 {
            (box_w / natural * 100.0).clamp(5.0, 1000.0)
        } else {
            100.0
        };
        let cos = angle.cos();
        let sin = angle.sin();
        out.extend_from_slice(
            format!(
                "{cos:.4} {sin:.4} {:.4} {:.4} {px:.2} {py:.2} Tm /{font_name} {font_size:.2} Tf {scale:.2} Tz ",
                -sin, cos
            )
            .as_bytes(),
        );
        out.push(b'(');
        for ch in word.text.chars() {
            let byte = winansi_byte(ch);
            if byte == b'(' || byte == b')' || byte == b'\\' {
                out.push(b'\\');
            }
            out.push(byte);
        }
        out.extend_from_slice(b") Tj\n");
    }

    out.extend_from_slice(b"ET\nQ\n");
    out
}

#[tauri::command]
pub fn add_ocr_text_layer(
    input: String,
    output: String,
    pages: Vec<PageText>,
) -> Result<(), String> {
    let mut doc = Document::load(&input).map_err(|e| format!("No se pudo abrir «{input}»: {e}"))?;
    let page_map = doc.get_pages();
    if page_map.is_empty() {
        return Err("El PDF no tiene páginas.".into());
    }

    let font_id = doc.add_object(dictionary! {
        "Type" => "Font",
        "Subtype" => "Type1",
        "BaseFont" => "Helvetica",
        "Encoding" => "WinAnsiEncoding",
    });

    for page_text in &pages {
        let Some(&page_id) = page_map.get(&page_text.page) else {
            continue;
        };
        if page_text.words.is_empty() {
            continue;
        }
        let (llx, lly, urx, ury) = page_media_box(&doc, page_id);
        let rotate = page_rotate(&doc, page_id);

        let mut resources = effective_resources(&doc, page_id);
        let mut font_dict = match resources.get(b"Font") {
            Ok(Object::Reference(reference)) => doc
                .get_object(*reference)
                .map(dict_from)
                .unwrap_or_default(),
            Ok(other) => dict_from(other),
            Err(_) => Dictionary::new(),
        };
        let mut font_name = "OCRTXT".to_string();
        let mut suffix = 1;
        while font_dict.get(font_name.as_bytes()).is_ok() {
            suffix += 1;
            font_name = format!("OCRTXT{suffix}");
        }
        font_dict.set(font_name.as_bytes(), Object::Reference(font_id));
        resources.set("Font", Object::Dictionary(font_dict));
        let resources_id = doc.add_object(resources);

        let content = build_text_layer(&page_text.words, llx, lly, urx, ury, rotate, &font_name);
        let content_id = doc.add_object(Stream::new(Dictionary::new(), content));

        let page_dict = doc
            .get_object_mut(page_id)
            .map_err(|e| format!("No se pudo leer la página {}: {e}", page_text.page))?
            .as_dict_mut()
            .map_err(|e| format!("La página {} no es válida: {e}", page_text.page))?;
        page_dict.set("Resources", Object::Reference(resources_id));

        let contents = page_dict.get(b"Contents").ok().cloned();
        let new_contents = match contents {
            Some(Object::Reference(reference)) => {
                Object::Array(vec![Object::Reference(reference), Object::Reference(content_id)])
            }
            Some(Object::Array(mut array)) => {
                array.push(Object::Reference(content_id));
                Object::Array(array)
            }
            _ => Object::Reference(content_id),
        };
        page_dict.set("Contents", new_contents);
    }

    doc.compress();
    if let Some(parent) = Path::new(&output).parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    doc.save(&output)
        .map_err(|e| format!("No se pudo guardar «{output}»: {e}"))?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    #[test]
    #[ignore = "genera un PDF de prueba con capa de texto en la carpeta temporal"]
    fn add_layer_prueba() {
        let root = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("..");
        let input = root
            .join("test-data")
            .join("nueva-eps")
            .join("pdfs")
            .join("SJP0000747237.pdf");
        let output = std::env::temp_dir().join("ocr-layer-prueba.pdf");

        let page1 = PageText {
            page: 1,
            words: vec![
                OcrWordRect {
                    text: "PRUEBA OCR SJP747237".into(),
                    x: 0.10,
                    y: 0.10,
                    w: 0.55,
                    h: 0.03,
                },
                OcrWordRect {
                    text: "SEGUNDA LINEA DE TEXTO".into(),
                    x: 0.10,
                    y: 0.15,
                    w: 0.50,
                    h: 0.03,
                },
            ],
        };
        let page2 = PageText {
            page: 2,
            words: vec![OcrWordRect {
                text: "PAGINA DOS CON TEXTO".into(),
                x: 0.20,
                y: 0.15,
                w: 0.45,
                h: 0.04,
            }],
        };

        add_ocr_text_layer(
            input.to_string_lossy().to_string(),
            output.to_string_lossy().to_string(),
            vec![page1, page2],
        )
        .expect("agregar capa");

        assert!(output.exists());
        println!("PDF con capa: {}", output.display());
    }

    #[test]
    #[ignore = "requiere OCR_TEST_IMAGE (página escaneada renderizada) y OCR_TEST_PAGE"]
    fn ocr_layer_desde_imagen() {
        let image_path = std::env::var("OCR_TEST_IMAGE").expect("OCR_TEST_IMAGE");
        let page: u32 = std::env::var("OCR_TEST_PAGE")
            .ok()
            .and_then(|value| value.parse().ok())
            .unwrap_or(1);
        let bytes = std::fs::read(&image_path).expect("leer imagen");
        let (width, height) = image::image_dimensions(&image_path).expect("dimensiones");
        let words = crate::ocr::ocr_png_words(&bytes).expect("ocr");
        let normalized: Vec<OcrWordRect> = words
            .iter()
            .map(|word| OcrWordRect {
                text: word.text.clone(),
                x: word.x / width as f64,
                y: word.y / height as f64,
                w: word.w / width as f64,
                h: word.h / height as f64,
            })
            .collect();
        println!("Palabras OCR: {}", normalized.len());

        let root = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("..");
        let input = root
            .join("test-data")
            .join("nueva-eps")
            .join("pdfs")
            .join("SJP0000747237.pdf");
        let output = std::env::temp_dir().join("ocr-layer-real.pdf");
        add_ocr_text_layer(
            input.to_string_lossy().to_string(),
            output.to_string_lossy().to_string(),
            vec![PageText {
                page,
                words: normalized,
            }],
        )
        .expect("agregar capa");
        println!("PDF con capa real: {}", output.display());
    }
}

