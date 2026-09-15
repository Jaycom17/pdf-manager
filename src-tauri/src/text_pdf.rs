use image::codecs::jpeg::JpegEncoder;
use image::ExtendedColorType;
use lopdf::{dictionary, Document, Object, ObjectId, Stream};
use std::path::Path;

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Face {
    Sans,
    SansBold,
    Mono,
    MonoBold,
}

impl Face {
    fn base_font(self) -> &'static str {
        match self {
            Face::Sans => "Helvetica",
            Face::SansBold => "Helvetica-Bold",
            Face::Mono => "Courier",
            Face::MonoBold => "Courier-Bold",
        }
    }

    fn resource(self) -> &'static str {
        match self {
            Face::Sans => "F1",
            Face::SansBold => "F2",
            Face::Mono => "F3",
            Face::MonoBold => "F4",
        }
    }

    fn is_mono(self) -> bool {
        matches!(self, Face::Mono | Face::MonoBold)
    }
}

const ALL_FACES: [Face; 4] = [Face::Sans, Face::SansBold, Face::Mono, Face::MonoBold];

/// Helvetica advance widths (per mille) for ASCII 32..=126.
const HELV_W: [f32; 95] = [
    278.0, 278.0, 355.0, 556.0, 556.0, 889.0, 667.0, 191.0, 333.0, 333.0, 389.0, 584.0, 278.0,
    333.0, 278.0, 278.0, 556.0, 556.0, 556.0, 556.0, 556.0, 556.0, 556.0, 556.0, 556.0, 556.0,
    278.0, 278.0, 584.0, 584.0, 584.0, 556.0, 1015.0, 667.0, 667.0, 722.0, 722.0, 667.0, 611.0,
    778.0, 722.0, 278.0, 500.0, 667.0, 556.0, 833.0, 722.0, 778.0, 667.0, 778.0, 722.0, 667.0,
    611.0, 722.0, 667.0, 944.0, 667.0, 667.0, 611.0, 278.0, 278.0, 278.0, 469.0, 556.0, 333.0,
    556.0, 556.0, 500.0, 556.0, 556.0, 278.0, 556.0, 556.0, 222.0, 222.0, 500.0, 222.0, 833.0,
    556.0, 556.0, 556.0, 556.0, 333.0, 500.0, 278.0, 556.0, 500.0, 722.0, 500.0, 500.0, 500.0,
    334.0, 260.0, 334.0, 584.0,
];

#[derive(Clone)]
pub struct Line {
    pub text: String,
    pub face: Face,
    pub size: f32,
    pub indent: f32,
    pub gap_before: f32,
    /// Encoded image bytes (PNG/JPEG/…). When present, `text` is ignored and the
    /// image is laid out in the document flow.
    pub image: Option<Vec<u8>>,
}

impl Line {
    pub fn new(text: impl Into<String>) -> Self {
        Line {
            text: text.into(),
            face: Face::Sans,
            size: 11.0,
            indent: 0.0,
            gap_before: 0.0,
            image: None,
        }
    }

    pub fn mono(text: impl Into<String>) -> Self {
        Line {
            face: Face::Mono,
            ..Line::new(text)
        }
    }

    pub fn image(bytes: Vec<u8>) -> Self {
        Line {
            text: String::new(),
            face: Face::Sans,
            size: 11.0,
            indent: 0.0,
            gap_before: 0.0,
            image: Some(bytes),
        }
    }

    pub fn with_face(mut self, face: Face) -> Self {
        self.face = face;
        self
    }

    pub fn with_size(mut self, size: f32) -> Self {
        self.size = size;
        self
    }

    pub fn with_indent(mut self, indent: f32) -> Self {
        self.indent = indent;
        self
    }

    pub fn with_gap(mut self, gap: f32) -> Self {
        self.gap_before = gap;
        self
    }
}

pub struct DocMeta {
    pub title: Option<String>,
}

pub struct PageFormat {
    pub width: f32,
    pub height: f32,
    pub margin: f32,
}

impl PageFormat {
    pub fn a4_portrait() -> Self {
        PageFormat {
            width: 595.276,
            height: 841.89,
            margin: 46.0,
        }
    }

    pub fn a4_landscape() -> Self {
        PageFormat {
            width: 841.89,
            height: 595.276,
            margin: 46.0,
        }
    }
}

fn char_width(c: char, face: Face, size: f32) -> f32 {
    if face.is_mono() {
        return 0.6 * size;
    }
    let code = c as u32;
    let units = if (32..=126).contains(&code) {
        HELV_W[(code - 32) as usize]
    } else {
        556.0
    };
    units / 1000.0 * size
}

fn text_width(text: &str, face: Face, size: f32) -> f32 {
    text.chars().map(|c| char_width(c, face, size)).sum()
}

/// Split a logical line into wrapped visual lines that fit `max_width`.
fn wrap_line(text: &str, face: Face, size: f32, max_width: f32) -> Vec<String> {
    if text.is_empty() {
        return vec![String::new()];
    }
    let mut result = Vec::new();
    for hard in text.split('\n') {
        if hard.is_empty() {
            result.push(String::new());
            continue;
        }
        let mut current = String::new();
        let mut current_w = 0.0f32;
        for word in hard.split(' ') {
            let word_w = text_width(word, face, size);
            let space_w = if current.is_empty() {
                0.0
            } else {
                char_width(' ', face, size)
            };
            if !current.is_empty() && current_w + space_w + word_w > max_width {
                result.push(std::mem::take(&mut current));
                current_w = 0.0;
            }
            // Break a single word that is wider than the line.
            if word_w > max_width && max_width > 0.0 {
                if !current.is_empty() {
                    result.push(std::mem::take(&mut current));
                }
                let mut chunk = String::new();
                let mut chunk_w = 0.0f32;
                for ch in word.chars() {
                    let cw = char_width(ch, face, size);
                    if chunk_w + cw > max_width && !chunk.is_empty() {
                        result.push(std::mem::take(&mut chunk));
                        chunk_w = 0.0;
                    }
                    chunk.push(ch);
                    chunk_w += cw;
                }
                current = chunk;
                current_w = chunk_w;
                continue;
            }
            if !current.is_empty() {
                current.push(' ');
                current_w += space_w;
            }
            current.push_str(word);
            current_w += word_w;
        }
        result.push(current);
    }
    result
}

/// Encode a string using Windows-1252 (approximated by Latin-1 for most glyphs).
fn encode_cp1252(s: &str) -> Vec<u8> {
    s.chars()
        .map(|c| {
            let u = c as u32;
            if u <= 0xFF {
                u as u8
            } else {
                match c {
                    '€' => 0x80,
                    '‚' => 0x82,
                    'ƒ' => 0x83,
                    '„' => 0x84,
                    '…' => 0x85,
                    '†' => 0x86,
                    '‡' => 0x87,
                    'ˆ' => 0x88,
                    '‰' => 0x89,
                    'Š' => 0x8A,
                    '‹' => 0x8B,
                    'Œ' => 0x8C,
                    'Ž' => 0x8E,
                    '‘' => 0x91,
                    '’' => 0x92,
                    '“' => 0x93,
                    '”' => 0x94,
                    '•' => 0x95,
                    '–' => 0x96,
                    '—' => 0x97,
                    '˜' => 0x98,
                    '™' => 0x99,
                    'š' => 0x9A,
                    '›' => 0x9B,
                    'œ' => 0x9C,
                    'ž' => 0x9E,
                    'Ÿ' => 0x9F,
                    _ => b'?',
                }
            }
        })
        .collect()
}

fn hex_string(s: &str) -> String {
    let bytes = encode_cp1252(s);
    let mut out = String::with_capacity(bytes.len() * 2 + 2);
    out.push('<');
    for b in bytes {
        out.push_str(&format!("{:02X}", b));
    }
    out.push('>');
    out
}

fn fmt_num(v: f32) -> String {
    let mut s = format!("{:.2}", v);
    while s.contains('.') && (s.ends_with('0') || s.ends_with('.')) {
        s.pop();
    }
    s
}

fn num(v: f32) -> Object {
    v.into()
}

pub fn render(
    lines: &[Line],
    meta: &DocMeta,
    fmt: &PageFormat,
    output: &Path,
) -> Result<(), String> {
    let margin = fmt.margin;
    let content_w = fmt.width - 2.0 * margin;
    let top = fmt.height - margin;
    let bottom = margin + 18.0;

    enum Kind {
        Text {
            face: Face,
            size: f32,
            text: String,
        },
        Image {
            rgb: Vec<u8>,
            px_w: u32,
            px_h: u32,
            w: f32,
            h: f32,
        },
    }
    struct Item {
        x: f32,
        y: f32,
        kind: Kind,
    }

    let mut pages: Vec<Vec<Item>> = Vec::new();
    let mut current: Vec<Item> = Vec::new();
    let mut y = top;

    // Title block on the first page.
    if let Some(title) = &meta.title {
        if !title.trim().is_empty() {
            y -= 20.0;
            current.push(Item {
                x: margin,
                y,
                kind: Kind::Text {
                    face: Face::SansBold,
                    size: 16.0,
                    text: title.clone(),
                },
            });
            y -= 8.0;
        }
    }

    let max_img_h = top - bottom;

    for line in lines {
        if let Some(bytes) = &line.image {
            match decode_over_white(bytes) {
                Some((rgb, px_w, px_h)) => {
                    let natural_w = px_w as f32 * 0.75;
                    let natural_h = px_h as f32 * 0.75;
                    let max_w = (content_w - line.indent).max(1.0);
                    let mut scale = (max_w / natural_w.max(1.0)).min(1.0);
                    if natural_h * scale > max_img_h {
                        scale = max_img_h / natural_h.max(1.0);
                    }
                    let w = (natural_w * scale).max(1.0);
                    let h = (natural_h * scale).max(1.0);
                    if y - line.gap_before * line.size - h < bottom {
                        pages.push(std::mem::take(&mut current));
                        y = top;
                    }
                    y -= line.gap_before * line.size;
                    y -= h;
                    current.push(Item {
                        x: margin + line.indent,
                        y,
                        kind: Kind::Image {
                            rgb,
                            px_w,
                            px_h,
                            w,
                            h,
                        },
                    });
                }
                None => {
                    for v in wrap_line(
                        "[imagen no compatible]",
                        line.face,
                        line.size,
                        content_w - line.indent,
                    ) {
                        let lh = line.size * 1.32;
                        if y - lh < bottom {
                            pages.push(std::mem::take(&mut current));
                            y = top;
                        }
                        y -= lh;
                        current.push(Item {
                            x: margin + line.indent,
                            y,
                            kind: Kind::Text {
                                face: Face::Sans,
                                size: line.size,
                                text: v,
                            },
                        });
                    }
                }
            }
            continue;
        }

        if line.text.trim().is_empty() {
            y -= line.size * (0.7 + line.gap_before);
            if y < bottom {
                pages.push(std::mem::take(&mut current));
                y = top;
            }
            continue;
        }
        let available = content_w - line.indent;
        let visual = wrap_line(&line.text, line.face, line.size, available);
        for (i, v) in visual.iter().enumerate() {
            let lh = line.size * 1.32;
            if i == 0 {
                y -= line.gap_before * line.size;
            }
            if y - lh < bottom {
                pages.push(std::mem::take(&mut current));
                y = top;
            }
            y -= lh;
            current.push(Item {
                x: margin + line.indent,
                y,
                kind: Kind::Text {
                    face: line.face,
                    size: line.size,
                    text: v.clone(),
                },
            });
        }
    }
    if !current.is_empty() || pages.is_empty() {
        pages.push(std::mem::take(&mut current));
    }

    // Build the PDF document.
    let mut doc = Document::with_version("1.5");

    let mut font_dict = lopdf::Dictionary::new();
    for face in ALL_FACES {
        let id = doc.add_object(dictionary! {
            "Type" => "Font",
            "Subtype" => "Type1",
            "BaseFont" => face.base_font(),
            "Encoding" => "WinAnsiEncoding",
        });
        font_dict.set(face.resource(), Object::Reference(id));
    }

    let pages_id = doc.new_object_id();
    let mut kids: Vec<Object> = Vec::new();
    let total = pages.len();

    for (idx, items) in pages.iter().enumerate() {
        let mut content = String::new();
        let mut xobjects = lopdf::Dictionary::new();
        let mut image_count = 0usize;
        for item in items {
            match &item.kind {
                Kind::Text { face, size, text } => {
                    content.push_str(&format!(
                        "BT\n/{} {} Tf\n1 0 0 1 {} {} Tm\n{} Tj\nET\n",
                        face.resource(),
                        fmt_num(*size),
                        fmt_num(item.x),
                        fmt_num(item.y),
                        hex_string(text)
                    ));
                }
                Kind::Image {
                    rgb,
                    px_w,
                    px_h,
                    w,
                    h,
                } => {
                    let name = format!("Im{image_count}");
                    image_count += 1;
                    let image_id = embed_image(&mut doc, rgb, *px_w, *px_h);
                    xobjects.set(name.as_str(), Object::Reference(image_id));
                    content.push_str(&format!(
                        "q\n{} 0 0 {} {} {} cm\n/{} Do\nQ\n",
                        fmt_num(*w),
                        fmt_num(*h),
                        fmt_num(item.x),
                        fmt_num(item.y),
                        name
                    ));
                }
            }
        }
        // Footer page number, centered.
        let label = format!("{} / {}", idx + 1, total);
        let w = text_width(&label, Face::Sans, 9.0);
        content.push_str(&format!(
            "BT\n/F1 9 Tf\n1 0 0 1 {} {} Tm\n{} Tj\nET",
            fmt_num((fmt.width - w) / 2.0),
            fmt_num(margin - 6.0),
            hex_string(&label)
        ));

        let content_id =
            doc.add_object(Stream::new(lopdf::Dictionary::new(), content.into_bytes()));
        let mut resources = lopdf::Dictionary::new();
        resources.set("Font", Object::Dictionary(font_dict.clone()));
        if !xobjects.is_empty() {
            resources.set("XObject", Object::Dictionary(xobjects));
        }
        let page_id = doc.add_object(dictionary! {
            "Type" => "Page",
            "Parent" => pages_id,
            "MediaBox" => vec![num(0.0), num(0.0), num(fmt.width), num(fmt.height)],
            "Resources" => resources,
            "Contents" => Object::Reference(content_id),
        });
        kids.push(Object::Reference(page_id));
    }

    doc.set_object(
        pages_id,
        dictionary! {
            "Type" => "Pages",
            "Kids" => Object::Array(kids),
            "Count" => total as i64,
        },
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

/// Decode arbitrary image bytes, composite over white and return raw RGB.
fn decode_over_white(bytes: &[u8]) -> Option<(Vec<u8>, u32, u32)> {
    let dynamic = image::load_from_memory(bytes).ok()?;
    let rgba = dynamic.to_rgba8();
    let (width, height) = rgba.dimensions();
    if width == 0 || height == 0 {
        return None;
    }
    let mut rgb = Vec::with_capacity(width as usize * height as usize * 3);
    for pixel in rgba.pixels() {
        let [r, g, b, a] = pixel.0;
        let alpha = a as u32;
        let blend = |channel: u8| (((channel as u32) * alpha + 255 * (255 - alpha)) / 255) as u8;
        rgb.push(blend(r));
        rgb.push(blend(g));
        rgb.push(blend(b));
    }
    Some((rgb, width, height))
}

/// Embed a raw RGB image as a PDF XObject (Flate for small, JPEG for large).
fn embed_image(doc: &mut Document, rgb: &[u8], width: u32, height: u32) -> ObjectId {
    let pixels = width as u64 * height as u64;
    if pixels <= 2_000_000 {
        return doc.add_object(Stream::new(
            dictionary! {
                "Type" => "XObject",
                "Subtype" => "Image",
                "Width" => width as i64,
                "Height" => height as i64,
                "ColorSpace" => "DeviceRGB",
                "BitsPerComponent" => 8,
            },
            rgb.to_vec(),
        ));
    }
    let mut jpeg = Vec::new();
    match JpegEncoder::new_with_quality(&mut jpeg, 90).encode(
        rgb,
        width,
        height,
        ExtendedColorType::Rgb8,
    ) {
        Ok(_) => doc.add_object(Stream::new(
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
        )),
        Err(_) => doc.add_object(Stream::new(
            dictionary! {
                "Type" => "XObject",
                "Subtype" => "Image",
                "Width" => width as i64,
                "Height" => height as i64,
                "ColorSpace" => "DeviceRGB",
                "BitsPerComponent" => 8,
            },
            rgb.to_vec(),
        )),
    }
}
