//! Native Office/ODF/HTML/RTF → text-blocks conversion.
//!
//! This is the fallback used when neither LibreOffice nor Microsoft Office is
//! installed. It extracts text, basic structure and embedded images and renders
//! them with the internal PDF engine. It is intentionally conservative: it will
//! never reproduce the exact original layout, but it keeps the document usable.

use crate::convert::TextDocument;
use crate::text_pdf::{DocMeta, Face, Line, PageFormat};
use quick_xml::events::{BytesStart, BytesText, Event};
use quick_xml::Reader;
use std::collections::HashMap;
use std::io::Read;
use std::path::Path;

pub fn to_document(input: &Path, ext: &str, title: &str) -> Result<TextDocument, String> {
    match ext {
        "docx" => docx(input, title),
        "pptx" => pptx(input, title),
        "odt" | "odp" => odf(input, title),
        "xlsx" | "xls" | "ods" | "xlsb" => spreadsheet(input, title),
        "rtf" => rtf(input, title),
        "html" | "htm" => html(input, title),
        "doc" | "ppt" => legacy(input, ext, title),
        other => Err(format!(
            "El formato «{other}» necesita LibreOffice o Microsoft Office instalado."
        )),
    }
}

fn build_document(lines: Vec<Line>, title: &str) -> TextDocument {
    TextDocument {
        lines,
        format: PageFormat::a4_portrait(),
        meta: DocMeta {
            title: Some(title.to_string()),
        },
    }
}

fn build_landscape(lines: Vec<Line>, title: &str) -> TextDocument {
    TextDocument {
        lines,
        format: PageFormat::a4_landscape(),
        meta: DocMeta {
            title: Some(title.to_string()),
        },
    }
}

// ---------------------------------------------------------------------------
// ZIP / XML helpers
// ---------------------------------------------------------------------------

fn zip_read(bytes: &[u8], name: &str) -> Option<Vec<u8>> {
    let mut archive = zip::ZipArchive::new(std::io::Cursor::new(bytes)).ok()?;
    let mut file = archive.by_name(name).ok()?;
    let mut buf = Vec::new();
    file.read_to_end(&mut buf).ok()?;
    Some(buf)
}

fn local(event: &BytesStart) -> String {
    event.local_name().as_ref().to_string()
}

fn attr(event: &BytesStart, name: &str) -> Option<String> {
    for attribute in event.attributes().flatten() {
        if attribute.key.local_name().as_ref() == name {
            return quick_xml::escape::unescape(attribute.value.as_ref())
                .ok()
                .map(|value| value.into_owned());
        }
    }
    None
}

fn text_content(text: &BytesText) -> String {
    let raw = text.xml10_content();
    quick_xml::escape::unescape(raw.as_ref())
        .map(|value| value.into_owned())
        .unwrap_or_else(|_| raw.into_owned())
}

fn parse_rels(data: &[u8], base: &str) -> HashMap<String, String> {
    let mut map = HashMap::new();
    let mut reader = Reader::from_reader(data);
    let mut buf = Vec::new();
    loop {
        match reader.read_event_into(&mut buf) {
            Ok(Event::Start(event)) | Ok(Event::Empty(event)) => {
                if local(&event) == "Relationship" {
                    if let (Some(id), Some(target)) = (attr(&event, "Id"), attr(&event, "Target")) {
                        let kind = attr(&event, "Type").unwrap_or_default();
                        if kind.contains("image")
                            || target.contains("media/")
                            || target.contains("Pictures/")
                        {
                            map.insert(id, resolve(base, &target));
                        }
                    }
                }
            }
            Ok(Event::Eof) => break,
            Err(_) => break,
            _ => {}
        }
        buf.clear();
    }
    map
}

fn resolve(base: &str, target: &str) -> String {
    let joined = if let Some(rest) = target.strip_prefix('/') {
        rest.to_string()
    } else {
        format!("{base}{target}")
    };
    let mut parts: Vec<&str> = Vec::new();
    let normalized = joined.replace('\\', "/");
    for segment in normalized.split('/') {
        match segment {
            "" | "." => {}
            ".." => {
                parts.pop();
            }
            other => parts.push(other),
        }
    }
    parts.join("/")
}

fn push_zip_image(lines: &mut Vec<Line>, zip_bytes: &[u8], path: &str) {
    if let Some(data) = zip_read(zip_bytes, path) {
        if image::load_from_memory(&data).is_ok() {
            lines.push(Line::image(data).with_gap(0.25));
        }
    }
}

fn heading_level(style: &str) -> Option<u32> {
    let lower = style.to_ascii_lowercase();
    if lower.contains("heading")
        || lower.contains("title")
        || lower.contains("título")
        || lower.contains("titulo")
    {
        for ch in lower.chars() {
            if let Some(digit) = ch.to_digit(10) {
                return Some(digit);
            }
        }
        return Some(1);
    }
    None
}

fn flush_paragraph(lines: &mut Vec<Line>, paragraph: &mut String, heading: &mut Option<u32>) {
    let text = paragraph.trim_matches('\n').trim().to_string();
    if !text.is_empty() {
        let line = match *heading {
            Some(level) => {
                let size = match level {
                    1 => 16.0,
                    2 => 13.5,
                    3 => 12.0,
                    _ => 11.5,
                };
                Line::new(text)
                    .with_face(Face::SansBold)
                    .with_size(size)
                    .with_gap(if level <= 2 { 0.7 } else { 0.4 })
            }
            None => Line::new(text).with_gap(0.15),
        };
        lines.push(line);
    } else if !paragraph.is_empty() {
        lines.push(Line::new(" ").with_size(5.0));
    }
    paragraph.clear();
    *heading = None;
}

// ---------------------------------------------------------------------------
// DOCX / PPTX (OOXML)
// ---------------------------------------------------------------------------

fn extract_flow(
    xml: &[u8],
    media: &HashMap<String, String>,
    zip_bytes: &[u8],
    lines: &mut Vec<Line>,
) {
    let mut reader = Reader::from_reader(xml);
    let mut buf = Vec::new();
    let mut paragraph = String::new();
    let mut heading: Option<u32> = None;
    let mut in_text = false;

    loop {
        let event = match reader.read_event_into(&mut buf) {
            Ok(event) => event,
            Err(_) => break,
        };
        match event {
            Event::Start(event) => match local(&event).as_str() {
                "p" => {
                    paragraph.clear();
                    heading = None;
                }
                "t" => in_text = true,
                "tab" => paragraph.push_str("    "),
                "br" | "cr" => paragraph.push('\n'),
                "pStyle" => {
                    if let Some(value) = attr(&event, "val") {
                        heading = heading_level(&value);
                    }
                }
                "blip" | "imagedata" => {
                    if let Some(id) = attr(&event, "embed").or_else(|| attr(&event, "id")) {
                        flush_paragraph(lines, &mut paragraph, &mut heading);
                        if let Some(path) = media.get(&id) {
                            push_zip_image(lines, zip_bytes, path);
                        }
                    }
                }
                _ => {}
            },
            Event::Empty(event) => match local(&event).as_str() {
                "tab" => paragraph.push_str("    "),
                "br" | "cr" => paragraph.push('\n'),
                "pStyle" => {
                    if let Some(value) = attr(&event, "val") {
                        heading = heading_level(&value);
                    }
                }
                "blip" | "imagedata" => {
                    if let Some(id) = attr(&event, "embed").or_else(|| attr(&event, "id")) {
                        flush_paragraph(lines, &mut paragraph, &mut heading);
                        if let Some(path) = media.get(&id) {
                            push_zip_image(lines, zip_bytes, path);
                        }
                    }
                }
                _ => {}
            },
            Event::Text(text) => {
                if in_text {
                    paragraph.push_str(&text_content(&text));
                }
            }
            Event::End(event) => match event.local_name().as_ref() {
                "t" => in_text = false,
                "p" | "tc" => flush_paragraph(lines, &mut paragraph, &mut heading),
                _ => {}
            },
            Event::Eof => break,
            _ => {}
        }
        buf.clear();
    }
    flush_paragraph(lines, &mut paragraph, &mut heading);
}

fn docx(input: &Path, title: &str) -> Result<TextDocument, String> {
    let bytes = std::fs::read(input).map_err(|e| e.to_string())?;
    let rels = zip_read(&bytes, "word/_rels/document.xml.rels").unwrap_or_default();
    let media = parse_rels(&rels, "word/");
    let document = zip_read(&bytes, "word/document.xml")
        .ok_or("El archivo .docx está dañado o no contiene el documento.")?;
    let mut lines = Vec::new();
    extract_flow(&document, &media, &bytes, &mut lines);
    if lines.is_empty() {
        return Err("El documento no contiene texto extraíble.".into());
    }
    Ok(build_document(lines, title))
}

fn pptx(input: &Path, title: &str) -> Result<TextDocument, String> {
    let bytes = std::fs::read(input).map_err(|e| e.to_string())?;
    let mut slides: Vec<(u32, String)> = Vec::new();
    if let Ok(archive) = zip::ZipArchive::new(std::io::Cursor::new(bytes.as_slice())) {
        for name in archive.file_names() {
            if let Some(rest) = name.strip_prefix("ppt/slides/slide") {
                if let Some(number) = rest.strip_suffix(".xml") {
                    if let Ok(index) = number.parse::<u32>() {
                        slides.push((index, name.to_string()));
                    }
                }
            }
        }
    }
    slides.sort_by_key(|(index, _)| *index);
    if slides.is_empty() {
        return Err("La presentación no contiene diapositivas legibles.".into());
    }
    let mut lines = Vec::new();
    for (position, (index, name)) in slides.iter().enumerate() {
        if position > 0 {
            lines.push(Line::new(" ").with_size(8.0));
        }
        lines.push(
            Line::new(format!("Diapositiva {}", position + 1))
                .with_face(Face::SansBold)
                .with_size(13.0)
                .with_gap(0.2),
        );
        let rels = zip_read(
            &bytes,
            &format!("ppt/slides/_rels/slide{index}.xml.rels"),
        )
        .unwrap_or_default();
        let media = parse_rels(&rels, "ppt/slides/");
        if let Some(xml) = zip_read(&bytes, name) {
            extract_flow(&xml, &media, &bytes, &mut lines);
        }
    }
    Ok(build_document(lines, title))
}

// ---------------------------------------------------------------------------
// ODF (ODT / ODP)
// ---------------------------------------------------------------------------

fn odf(input: &Path, title: &str) -> Result<TextDocument, String> {
    let bytes = std::fs::read(input).map_err(|e| e.to_string())?;
    let content = zip_read(&bytes, "content.xml")
        .ok_or("El archivo ODF está dañado o no contiene content.xml.")?;
    let mut lines = Vec::new();
    extract_odf(&content, &bytes, &mut lines);
    if lines.is_empty() {
        return Err("El documento no contiene texto extraíble.".into());
    }
    Ok(build_document(lines, title))
}

fn extract_odf(xml: &[u8], zip_bytes: &[u8], lines: &mut Vec<Line>) {
    let mut reader = Reader::from_reader(xml);
    let mut buf = Vec::new();
    let mut paragraph = String::new();
    let mut heading: Option<u32> = None;

    loop {
        let event = match reader.read_event_into(&mut buf) {
            Ok(event) => event,
            Err(_) => break,
        };
        match event {
            Event::Start(event) => match local(&event).as_str() {
                "p" => paragraph.clear(),
                "h" => {
                    paragraph.clear();
                    heading = Some(
                        attr(&event, "outline-level")
                            .and_then(|value| value.parse::<u32>().ok())
                            .unwrap_or(1),
                    );
                }
                "s" => {
                    let count = attr(&event, "c")
                        .and_then(|value| value.parse::<usize>().ok())
                        .unwrap_or(1);
                    paragraph.push_str(&" ".repeat(count));
                }
                "tab" => paragraph.push_str("    "),
                "line-break" => paragraph.push('\n'),
                "image" => {
                    if let Some(href) = attr(&event, "href") {
                        flush_paragraph(lines, &mut paragraph, &mut heading);
                        push_zip_image(lines, zip_bytes, &resolve("", &href));
                    }
                }
                _ => {}
            },
            Event::Empty(event) => match local(&event).as_str() {
                "s" => {
                    let count = attr(&event, "c")
                        .and_then(|value| value.parse::<usize>().ok())
                        .unwrap_or(1);
                    paragraph.push_str(&" ".repeat(count));
                }
                "tab" => paragraph.push_str("    "),
                "line-break" => paragraph.push('\n'),
                "image" => {
                    if let Some(href) = attr(&event, "href") {
                        flush_paragraph(lines, &mut paragraph, &mut heading);
                        push_zip_image(lines, zip_bytes, &resolve("", &href));
                    }
                }
                _ => {}
            },
            Event::Text(text) => paragraph.push_str(&text_content(&text)),
            Event::End(event) => match event.local_name().as_ref() {
                "p" | "h" => flush_paragraph(lines, &mut paragraph, &mut heading),
                _ => {}
            },
            Event::Eof => break,
            _ => {}
        }
        buf.clear();
    }
    flush_paragraph(lines, &mut paragraph, &mut heading);
}

// ---------------------------------------------------------------------------
// Spreadsheets (XLSX / XLS / ODS / XLSB)
// ---------------------------------------------------------------------------

fn spreadsheet(input: &Path, title: &str) -> Result<TextDocument, String> {
    use calamine::{open_workbook_auto, Reader};
    let mut workbook =
        open_workbook_auto(input).map_err(|e| format!("No se pudo abrir la hoja de cálculo: {e}"))?;
    let sheets = workbook.sheet_names();
    if sheets.is_empty() {
        return Err("La hoja de cálculo no contiene hojas.".into());
    }
    let mut lines = Vec::new();
    for (position, name) in sheets.iter().enumerate() {
        if position > 0 {
            lines.push(Line::new(" ").with_size(6.0));
        }
        lines.push(
            Line::new(name.clone())
                .with_face(Face::SansBold)
                .with_size(13.0)
                .with_gap(if position == 0 { 0.2 } else { 0.7 }),
        );
        if let Ok(range) = workbook.worksheet_range(name) {
            let mut rows: Vec<Vec<String>> = range
                .rows()
                .take(10000)
                .map(|row| row.iter().take(60).map(|cell| cell.to_string()).collect())
                .collect();
            while rows
                .last()
                .map(|row| row.iter().all(|cell| cell.is_empty()))
                .unwrap_or(false)
            {
                rows.pop();
            }
            if !rows.is_empty() {
                table_lines(&rows, &mut lines);
            }
        }
    }
    Ok(build_landscape(lines, title))
}

fn table_lines(rows: &[Vec<String>], lines: &mut Vec<Line>) {
    let columns = rows.iter().map(|row| row.len()).max().unwrap_or(0);
    if columns == 0 {
        return;
    }
    let mut widths = vec![0usize; columns];
    for row in rows {
        for (index, cell) in row.iter().enumerate() {
            widths[index] = widths[index].max(cell.chars().count());
        }
    }
    for width in widths.iter_mut() {
        *width = (*width).min(40);
    }
    for (row_index, row) in rows.iter().enumerate() {
        let mut text = String::new();
        for (index, width) in widths.iter().enumerate() {
            if index > 0 {
                text.push_str("  ");
            }
            let cell = row.get(index).map(String::as_str).unwrap_or("");
            let truncated: String = cell.chars().take(*width).collect();
            let pad = width.saturating_sub(truncated.chars().count());
            text.push_str(&truncated);
            text.push_str(&" ".repeat(pad));
        }
        let face = if row_index == 0 {
            Face::MonoBold
        } else {
            Face::Mono
        };
        lines.push(Line::mono(text).with_face(face).with_size(8.0));
    }
}

// ---------------------------------------------------------------------------
// RTF
// ---------------------------------------------------------------------------

fn rtf(input: &Path, title: &str) -> Result<TextDocument, String> {
    let bytes = std::fs::read(input).map_err(|e| e.to_string())?;
    let source = String::from_utf8_lossy(&bytes);
    let text = rtf_to_text(&source);
    if text.trim().is_empty() {
        return Err("El documento RTF no contiene texto extraíble.".into());
    }
    let mut lines = Vec::new();
    for raw in text.split('\n') {
        lines.push(Line::new(raw.trim_end()).with_gap(0.1));
    }
    Ok(build_document(lines, title))
}

const RTF_SKIP: &[&str] = &[
    "fonttbl",
    "colortbl",
    "stylesheet",
    "info",
    "pict",
    "header",
    "footer",
    "headerf",
    "headerl",
    "headerr",
    "footerf",
    "footerl",
    "footerr",
    "footnote",
    "generator",
    "filetbl",
    "revtbl",
    "listtable",
    "listoverridetable",
    "rsidtbl",
    "themedata",
    "latentstyles",
    "datastore",
    "xmlnstbl",
];

fn rtf_to_text(source: &str) -> String {
    let chars: Vec<char> = source.chars().collect();
    let mut out = String::new();
    let mut index = 0usize;
    let mut depth: i32 = 0;
    let mut skip_depth: Option<i32> = None;

    while index < chars.len() {
        let current = chars[index];
        match current {
            '{' => {
                depth += 1;
                index += 1;
            }
            '}' => {
                depth -= 1;
                if let Some(target) = skip_depth {
                    if depth <= target {
                        skip_depth = None;
                    }
                }
                index += 1;
            }
            '\\' => {
                index += 1;
                if index >= chars.len() {
                    break;
                }
                let next = chars[index];
                match next {
                    '\\' | '{' | '}' => {
                        if skip_depth.is_none() {
                            out.push(next);
                        }
                        index += 1;
                    }
                    '\'' => {
                        index += 1;
                        if index + 1 < chars.len() {
                            let hex: String = chars[index..index + 2].iter().collect();
                            if let Ok(byte) = u8::from_str_radix(&hex, 16) {
                                if skip_depth.is_none() {
                                    out.push(byte as char);
                                }
                            }
                            index += 2;
                        }
                    }
                    '*' => {
                        index += 1;
                        if skip_depth.is_none() {
                            skip_depth = Some(depth);
                        }
                    }
                    _ => {
                        let mut word = String::new();
                        while index < chars.len() && chars[index].is_ascii_alphabetic() {
                            word.push(chars[index]);
                            index += 1;
                        }
                        let mut param = String::new();
                        if index < chars.len() && chars[index] == '-' {
                            param.push(chars[index]);
                            index += 1;
                        }
                        while index < chars.len() && chars[index].is_ascii_digit() {
                            param.push(chars[index]);
                            index += 1;
                        }
                        if index < chars.len() && chars[index] == ' ' {
                            index += 1;
                        }
                        if RTF_SKIP.contains(&word.as_str()) {
                            if skip_depth.is_none() {
                                skip_depth = Some(depth);
                            }
                        } else if skip_depth.is_none() {
                            match word.as_str() {
                                "par" | "line" => out.push('\n'),
                                "tab" => out.push_str("    "),
                                "u" => {
                                    if let Ok(value) = param.parse::<i32>() {
                                        let code = if value < 0 { value + 65536 } else { value };
                                        if let Some(character) = char::from_u32(code as u32) {
                                            out.push(character);
                                        }
                                    }
                                    if index < chars.len()
                                        && !matches!(chars[index], '\\' | '{' | '}')
                                    {
                                        index += 1;
                                    }
                                }
                                _ => {}
                            }
                        }
                    }
                }
            }
            _ => {
                if skip_depth.is_none() {
                    out.push(current);
                }
                index += 1;
            }
        }
    }
    out
}

// ---------------------------------------------------------------------------
// HTML
// ---------------------------------------------------------------------------

fn html(input: &Path, title: &str) -> Result<TextDocument, String> {
    let bytes = std::fs::read(input).map_err(|e| e.to_string())?;
    let source = String::from_utf8_lossy(&bytes);
    let base = input.parent().unwrap_or(Path::new("."));
    let mut lines = Vec::new();
    extract_html(&source, base, &mut lines);
    if lines.is_empty() {
        return Err("La página no contiene texto extraíble.".into());
    }
    Ok(build_document(lines, title))
}

fn extract_html(source: &str, base: &Path, lines: &mut Vec<Line>) {
    let chars: Vec<char> = source.chars().collect();
    let mut paragraph = String::new();
    let mut heading: Option<u32> = None;
    let mut skip_until: Option<&'static str> = None;
    let mut index = 0usize;

    while index < chars.len() {
        if chars[index] == '<' {
            let start = index;
            let mut end = index + 1;
            while end < chars.len() && chars[end] != '>' {
                end += 1;
            }
            let tag: String = chars[start..end.min(chars.len())].iter().collect();
            index = (end + 1).min(chars.len());
            let lower = tag.to_ascii_lowercase();

            if let Some(name) = close_tag_name(&lower) {
                if skip_until == Some(name.as_str()) {
                    skip_until = None;
                } else if is_block(&name) {
                    flush_html(lines, &mut paragraph, &mut heading);
                }
                continue;
            }
            if let Some(name) = open_tag_name(&lower) {
                if name == "script" || name == "style" {
                    skip_until = Some(if name == "script" { "script" } else { "style" });
                    continue;
                }
                if name == "img" {
                    if let Some(src) = attr_html(&tag, "src") {
                        flush_html(lines, &mut paragraph, &mut heading);
                        push_file_image(lines, base, &src);
                    }
                    continue;
                }
                if name == "br" {
                    paragraph.push('\n');
                    continue;
                }
                if name.len() == 2
                    && name.starts_with('h')
                    && name.as_bytes()[1].is_ascii_digit()
                {
                    flush_html(lines, &mut paragraph, &mut heading);
                    heading = name[1..].parse::<u32>().ok();
                    continue;
                }
                if is_block(&name) {
                    flush_html(lines, &mut paragraph, &mut heading);
                }
            }
            continue;
        }
        if skip_until.is_none() {
            paragraph.push(chars[index]);
        }
        index += 1;
    }
    flush_html(lines, &mut paragraph, &mut heading);
}

fn flush_html(lines: &mut Vec<Line>, paragraph: &mut String, heading: &mut Option<u32>) {
    let decoded = decode_entities(paragraph);
    let text = decoded.trim();
    if !text.is_empty() {
        let line = match *heading {
            Some(level) => {
                let size = match level {
                    1 => 16.0,
                    2 => 14.0,
                    3 => 12.5,
                    _ => 11.5,
                };
                Line::new(text)
                    .with_face(Face::SansBold)
                    .with_size(size)
                    .with_gap(if level <= 2 { 0.7 } else { 0.4 })
            }
            None => Line::new(text).with_gap(0.15),
        };
        lines.push(line);
    }
    paragraph.clear();
    *heading = None;
}

fn push_file_image(lines: &mut Vec<Line>, base: &Path, src: &str) {
    let trimmed = src.trim();
    if trimmed.is_empty()
        || trimmed.starts_with("http://")
        || trimmed.starts_with("https://")
        || trimmed.starts_with("data:")
        || trimmed.starts_with("//")
    {
        return;
    }
    let path = base.join(trimmed.trim_start_matches('/'));
    if let Ok(data) = std::fs::read(&path) {
        if image::load_from_memory(&data).is_ok() {
            lines.push(Line::image(data).with_gap(0.25));
        }
    }
}

fn open_tag_name(tag_lower: &str) -> Option<String> {
    let inner = tag_lower.trim_start_matches('<');
    if inner.starts_with('/') || inner.starts_with('!') || inner.starts_with('?') {
        return None;
    }
    let name: String = inner
        .chars()
        .take_while(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == ':')
        .collect();
    if name.is_empty() {
        None
    } else {
        Some(name)
    }
}

fn close_tag_name(tag_lower: &str) -> Option<String> {
    let inner = tag_lower.trim_start_matches('<').strip_prefix('/')?;
    let name: String = inner
        .chars()
        .take_while(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == ':')
        .collect();
    if name.is_empty() {
        None
    } else {
        Some(name)
    }
}

fn attr_html(tag: &str, name: &str) -> Option<String> {
    let lower = tag.to_ascii_lowercase();
    let needle = format!("{name}=");
    let index = lower.find(&needle)?;
    let after = tag[index + needle.len()..].trim_start();
    if let Some(rest) = after.strip_prefix('"') {
        rest.split('"').next().map(|value| value.to_string())
    } else if let Some(rest) = after.strip_prefix('\'') {
        rest.split('\'').next().map(|value| value.to_string())
    } else {
        after
            .split_whitespace()
            .next()
            .map(|value| value.trim_end_matches('>').trim_end_matches('/').to_string())
    }
}

fn is_block(name: &str) -> bool {
    matches!(
        name,
        "p" | "div"
            | "li"
            | "ul"
            | "ol"
            | "tr"
            | "table"
            | "section"
            | "article"
            | "header"
            | "footer"
            | "blockquote"
            | "pre"
            | "h1"
            | "h2"
            | "h3"
            | "h4"
            | "h5"
            | "h6"
    )
}

fn decode_entities(input: &str) -> String {
    let mut out = String::new();
    let mut rest = input;
    while let Some(index) = rest.find('&') {
        out.push_str(&rest[..index]);
        let after = &rest[index..];
        match after.find(';') {
            Some(semi) => {
                let entity = &after[1..semi];
                if let Some(character) = entity_char(entity) {
                    out.push(character);
                    rest = &after[semi + 1..];
                } else {
                    out.push('&');
                    rest = &after[1..];
                }
            }
            None => {
                out.push('&');
                rest = &after[1..];
            }
        }
    }
    out.push_str(rest);
    out
}

fn entity_char(entity: &str) -> Option<char> {
    match entity {
        "amp" => Some('&'),
        "lt" => Some('<'),
        "gt" => Some('>'),
        "quot" => Some('"'),
        "apos" => Some('\''),
        "nbsp" => Some(' '),
        "ndash" => Some('–'),
        "mdash" => Some('—'),
        "hellip" => Some('…'),
        "laquo" => Some('«'),
        "raquo" => Some('»'),
        _ => {
            let number = entity.strip_prefix('#')?;
            let code = if let Some(hex) = number.strip_prefix(['x', 'X']) {
                u32::from_str_radix(hex, 16).ok()
            } else {
                number.parse::<u32>().ok()
            };
            code.and_then(char::from_u32)
        }
    }
}

// ---------------------------------------------------------------------------
// Legacy binary formats (DOC / PPT) — best effort
// ---------------------------------------------------------------------------

fn legacy(input: &Path, ext: &str, title: &str) -> Result<TextDocument, String> {
    let bytes = std::fs::read(input).map_err(|e| e.to_string())?;
    let text = extract_printable(&bytes);
    if text.trim().is_empty() {
        return Err(format!(
            "No se pudo extraer texto del archivo .{ext}. Instala LibreOffice o Microsoft Office para una conversión completa."
        ));
    }
    let mut lines = vec![Line::new(
        "Conversión aproximada: el formato antiguo se extrajo como texto; puede perder formato.",
    )
    .with_face(Face::Sans)
    .with_size(9.0)
    .with_gap(0.2)];
    for raw in text.split('\n') {
        if !raw.trim().is_empty() {
            lines.push(Line::new(raw.trim()).with_gap(0.1));
        }
    }
    Ok(build_document(lines, title))
}

fn extract_printable(bytes: &[u8]) -> String {
    let mut out = String::new();
    let mut run = String::new();
    for &byte in bytes {
        let character = if (0x20..0x7F).contains(&byte) || (0xA0..=0xFF).contains(&byte) {
            Some(byte as char)
        } else {
            None
        };
        match character {
            Some(value) => run.push(value),
            None => {
                if run.chars().count() >= 4 {
                    out.push_str(&run);
                    out.push('\n');
                }
                run.clear();
            }
        }
    }
    if run.chars().count() >= 4 {
        out.push_str(&run);
        out.push('\n');
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    fn build_zip(entries: &[(&str, &[u8])]) -> Vec<u8> {
        let mut cursor = std::io::Cursor::new(Vec::new());
        {
            let mut writer = zip::ZipWriter::new(&mut cursor);
            let options = zip::write::SimpleFileOptions::default();
            for (name, data) in entries {
                writer.start_file(*name, options).unwrap();
                writer.write_all(data).unwrap();
            }
            writer.finish().unwrap();
        }
        cursor.into_inner()
    }

    fn png_bytes() -> Vec<u8> {
        let image = image::DynamicImage::new_rgb8(8, 8);
        let mut buffer = std::io::Cursor::new(Vec::new());
        image
            .write_to(&mut buffer, image::ImageFormat::Png)
            .unwrap();
        buffer.into_inner()
    }

    #[test]
    fn docx_extracts_text_and_images() {
        let document = br#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="w" xmlns:a="a" xmlns:r="r" xmlns:wp="wp"><w:body>
<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Titulo principal</w:t></w:r></w:p>
<w:p><w:r><w:t>Hola acentos</w:t></w:r><w:r><w:tab/></w:r><w:r><w:t>fin</w:t></w:r></w:p>
<w:p><w:r><w:drawing><wp:inline><a:graphic><a:blip r:embed="rId1"/></a:graphic></wp:inline></w:drawing></w:r></w:p>
</w:body></w:document>"#;
        let rels = br#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="rel"><Relationship Id="rId1" Type="http://x/image" Target="media/image1.png"/></Relationships>"#;
        let png = png_bytes();
        let zip = build_zip(&[
            ("word/document.xml", document),
            ("word/_rels/document.xml.rels", rels),
            ("word/media/image1.png", &png),
        ]);

        let dir = std::env::temp_dir().join(format!("pdf-manager-office-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("muestra.docx");
        std::fs::write(&path, &zip).unwrap();

        let doc = to_document(&path, "docx", "muestra").unwrap();
        assert!(doc
            .lines
            .iter()
            .any(|line| line.text.contains("Titulo principal") && line.face == Face::SansBold));
        assert!(doc.lines.iter().any(|line| line.text.contains("Hola acentos")));
        assert!(doc.lines.iter().any(|line| line.image.is_some()));

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn rtf_strips_control_words() {
        let source = r"{\rtf1\ansi{\fonttbl{\f0 Times;}}Hola\par Mundo\u233? \'e1}";
        let text = rtf_to_text(source);
        assert!(text.contains("Hola"));
        assert!(text.contains("Mundo"));
        assert!(text.contains("é"));
        assert!(text.contains("á"));
    }

    #[test]
    fn html_entities_and_tags() {
        assert_eq!(decode_entities("a&amp;b &lt;c&gt; &#233;"), "a&b <c> é");
        let mut lines = Vec::new();
        extract_html(
            "<h1>Titulo</h1><p>Hola <b>mundo</b></p><script>ignorar</script>",
            Path::new("."),
            &mut lines,
        );
        assert!(lines.iter().any(|line| line.text == "Titulo"));
        assert!(lines.iter().any(|line| line.text.contains("Hola mundo")));
        assert!(!lines.iter().any(|line| line.text.contains("ignorar")));
    }
}
