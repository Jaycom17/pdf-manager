use image::codecs::jpeg::JpegEncoder;
use image::ExtendedColorType;
use lopdf::{dictionary, Document, Object, Stream};
use std::path::Path;

fn fmt_num(value: f32) -> String {
    let mut text = format!("{value:.2}");
    while text.contains('.') && (text.ends_with('0') || text.ends_with('.')) {
        text.pop();
    }
    text
}

/// Create a PDF with one page per image. Images are composited over white and
/// embedded losslessly (Flate) for small images or as JPEG for large photos.
pub fn images_to_pdf(paths: &[String], output: &Path) -> Result<(), String> {
    if paths.is_empty() {
        return Err("No hay imágenes para convertir.".into());
    }

    let mut doc = Document::with_version("1.5");
    let pages_id = doc.new_object_id();
    let mut kids: Vec<Object> = Vec::new();

    for path in paths {
        let dynamic = image::open(path)
            .map_err(|error| format!("No se pudo leer la imagen «{path}»: {error}"))?;
        let rgba = dynamic.to_rgba8();
        let (width, height) = rgba.dimensions();
        if width == 0 || height == 0 {
            return Err(format!("Imagen sin contenido: {path}"));
        }

        let mut rgb = Vec::with_capacity(width as usize * height as usize * 3);
        for pixel in rgba.pixels() {
            let [r, g, b, a] = pixel.0;
            let alpha = a as u32;
            let blend =
                |channel: u8| (((channel as u32) * alpha + 255 * (255 - alpha)) / 255) as u8;
            rgb.push(blend(r));
            rgb.push(blend(g));
            rgb.push(blend(b));
        }

        // Page sized to the image (1px = 0.75pt at 96dpi), never upscaled, fit to A4.
        let mut page_w = width as f32 * 0.75;
        let mut page_h = height as f32 * 0.75;
        let scale = (595.276 / page_w).min(841.89 / page_h).min(1.0);
        page_w *= scale;
        page_h *= scale;

        let pixels = width as u64 * height as u64;
        let image_id = if pixels <= 2_000_000 {
            // Small images: keep them lossless.
            doc.add_object(Stream::new(
                dictionary! {
                    "Type" => "XObject",
                    "Subtype" => "Image",
                    "Width" => width as i64,
                    "Height" => height as i64,
                    "ColorSpace" => "DeviceRGB",
                    "BitsPerComponent" => 8,
                },
                rgb,
            ))
        } else {
            // Large photos: encode as JPEG to keep the file small.
            let mut jpeg = Vec::new();
            JpegEncoder::new_with_quality(&mut jpeg, 90)
                .encode(&rgb, width, height, ExtendedColorType::Rgb8)
                .map_err(|error| format!("No se pudo codificar la imagen «{path}»: {error}"))?;
            doc.add_object(Stream::new(
                dictionary! {
                    "Type" => "XObject",
                    "Subtype" => "Image",
                    "Width" => width as i64,
                    "Height" => height as i64,
                    "ColorSpace" => "DeviceRGB",
                    "BitsPerComponent" => 8,
                    "Filter" => "DCTDecode",
                },
                jpeg,
            ))
        };

        let content = format!(
            "q {} 0 0 {} 0 0 cm /Im0 Do Q",
            fmt_num(page_w),
            fmt_num(page_h)
        );
        let content_id =
            doc.add_object(Stream::new(lopdf::Dictionary::new(), content.into_bytes()));

        let resources = dictionary! {
            "XObject" => dictionary! { "Im0" => Object::Reference(image_id) },
        };

        let page_id = doc.add_object(dictionary! {
            "Type" => "Page",
            "Parent" => pages_id,
            "MediaBox" => vec![0.into(), 0.into(), page_w.into(), page_h.into()],
            "Resources" => resources,
            "Contents" => Object::Reference(content_id),
        });
        kids.push(Object::Reference(page_id));
    }

    let count = kids.len() as i64;
    doc.set_object(
        pages_id,
        dictionary! { "Type" => "Pages", "Kids" => Object::Array(kids), "Count" => count },
    );
    let catalog_id = doc.new_object_id();
    doc.set_object(
        catalog_id,
        dictionary! { "Type" => "Catalog", "Pages" => pages_id },
    );
    doc.trailer.set("Root", catalog_id);

    if let Some(parent) = output.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    doc.compress();
    doc.save(output)
        .map_err(|e| format!("No se pudo guardar el PDF: {e}"))?;
    Ok(())
}
