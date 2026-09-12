use lopdf::{dictionary, Document, Object, Stream};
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
}

impl Line {
    pub fn new(text: impl Into<String>) -> Self {
        Line {
            text: text.into(),
            face: Face::Sans,
            size: 11.0,
            indent: 0.0,
            gap_before: 0.0,
        }
    }

    pub fn mono(text: impl Into<String>) -> Self {
        Line {
            face: Face::Mono,
            ..Line::new(text)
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

    // Paginated dots: (x, y, face, size, encoded text)
    struct Dot {
        x: f32,
        y: f32,
        face: Face,
        size: f32,
        text: String,
    }

    let mut pages: Vec<Vec<Dot>> = Vec::new();
    let mut current: Vec<Dot> = Vec::new();
    let mut y = top;

    let push_page = |pages: &mut Vec<Vec<Dot>>, current: &mut Vec<Dot>| {
        pages.push(std::mem::take(current));
    };

    // Title block on the first page.
    if let Some(title) = &meta.title {
        if !title.trim().is_empty() {
            y -= 20.0;
            current.push(Dot {
                x: margin,
                y,
                face: Face::SansBold,
                size: 16.0,
                text: title.clone(),
            });
            y -= 8.0;
        }
    }

    for line in lines {
        if line.text.trim().is_empty() {
            y -= line.size * (0.7 + line.gap_before);
            if y < bottom {
                push_page(&mut pages, &mut current);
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
                push_page(&mut pages, &mut current);
                y = top;
            }
            y -= lh;
            current.push(Dot {
                x: margin + line.indent,
                y,
                face: line.face,
                size: line.size,
                text: v.clone(),
            });
        }
    }
    if !current.is_empty() || pages.is_empty() {
        pages.push(std::mem::take(&mut current));
    }

    // Build the PDF document.
    let mut doc = Document::with_version("1.5");

    let mut font_refs = Vec::new();
    let mut font_dict = lopdf::Dictionary::new();
    for face in ALL_FACES {
        let id = doc.add_object(dictionary! {
            "Type" => "Font",
            "Subtype" => "Type1",
            "BaseFont" => face.base_font(),
            "Encoding" => "WinAnsiEncoding",
        });
        font_dict.set(face.resource(), Object::Reference(id));
        font_refs.push(id);
    }
    let resources = dictionary! { "Font" => font_dict };

    let pages_id = doc.new_object_id();
    let mut kids: Vec<Object> = Vec::new();
    let total = pages.len();

    for (idx, dots) in pages.iter().enumerate() {
        let mut content = String::from("BT\n");
        let mut last_face: Option<Face> = None;
        for dot in dots {
            if last_face != Some(dot.face) {
                content.push_str(&format!(
                    "/{} {} Tf\n",
                    dot.face.resource(),
                    fmt_num(dot.size)
                ));
                last_face = Some(dot.face);
            }
            content.push_str(&format!(
                "1 0 0 1 {} {} Tm\n{} Tj\n",
                fmt_num(dot.x),
                fmt_num(dot.y),
                hex_string(&dot.text)
            ));
        }
        // Footer page number, centered.
        let label = format!("{} / {}", idx + 1, total);
        let w = text_width(&label, Face::Sans, 9.0);
        content.push_str(&format!(
            "/F1 9 Tf\n1 0 0 1 {} {} Tm\n{} Tj\n",
            fmt_num((fmt.width - w) / 2.0),
            fmt_num(margin - 6.0),
            hex_string(&label)
        ));
        content.push_str("ET");

        let content_id =
            doc.add_object(Stream::new(lopdf::Dictionary::new(), content.into_bytes()));
        let page_id = doc.add_object(dictionary! {
            "Type" => "Page",
            "Parent" => pages_id,
            "MediaBox" => vec![num(0.0), num(0.0), num(fmt.width), num(fmt.height)],
            "Resources" => resources.clone(),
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
