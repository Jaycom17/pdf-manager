use crate::text_pdf::{DocMeta, Face, Line, PageFormat};
use std::path::{Path, PathBuf};
use std::process::Command;

pub struct TextDocument {
    pub lines: Vec<Line>,
    pub format: PageFormat,
    pub meta: DocMeta,
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    Pdf,
    Office,
    Image,
    Text,
    Unsupported,
}

const IMAGE_EXTS: &[&str] = &[
    "jpg", "jpeg", "jpe", "png", "gif", "webp", "bmp", "tif", "tiff", "ico", "tga", "pnm", "ppm",
    "pgm", "pbm", "dds", "hdr", "exr", "qoi", "ff",
];

const TEXT_EXTS: &[&str] = &[
    "txt",
    "text",
    "csv",
    "tsv",
    "json",
    "jsonl",
    "ndjson",
    "xml",
    "yaml",
    "yml",
    "toml",
    "ini",
    "cfg",
    "conf",
    "log",
    "md",
    "markdown",
    "rst",
    "tex",
    "sql",
    "sh",
    "bash",
    "zsh",
    "bat",
    "ps1",
    "rs",
    "py",
    "js",
    "mjs",
    "cjs",
    "ts",
    "tsx",
    "jsx",
    "java",
    "kt",
    "c",
    "h",
    "cpp",
    "hpp",
    "cc",
    "cs",
    "go",
    "rb",
    "php",
    "swift",
    "lua",
    "pl",
    "r",
    "vb",
    "css",
    "scss",
    "sass",
    "less",
    "vue",
    "svelte",
    "dart",
    "env",
    "properties",
    "diff",
    "patch",
    "srt",
    "vtt",
    "gitignore",
];

const CODE_EXTS: &[&str] = &[
    "json", "jsonl", "ndjson", "xml", "yaml", "yml", "toml", "ini", "cfg", "conf", "log", "sql",
    "sh", "bash", "zsh", "bat", "ps1", "rs", "py", "js", "mjs", "cjs", "ts", "tsx", "jsx", "java",
    "kt", "c", "h", "cpp", "hpp", "cc", "cs", "go", "rb", "php", "swift", "lua", "pl", "r", "vb",
    "css", "scss", "sass", "less", "vue", "svelte", "dart", "diff", "patch",
];

pub fn classify(path: &Path) -> Kind {
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    match ext.as_str() {
        "pdf" => Kind::Pdf,
        "doc" | "docx" | "odt" | "rtf" | "xls" | "xlsx" | "ods" | "ppt" | "pptx" | "odp"
        | "html" | "htm" => Kind::Office,
        "" => {
            if file_looks_text(path) {
                Kind::Text
            } else {
                Kind::Unsupported
            }
        }
        _ => {
            if IMAGE_EXTS.contains(&ext.as_str()) {
                Kind::Image
            } else if TEXT_EXTS.contains(&ext.as_str()) {
                Kind::Text
            } else if file_looks_text(path) {
                Kind::Text
            } else {
                Kind::Unsupported
            }
        }
    }
}

pub fn is_pandoc_friendly(path: &Path) -> bool {
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    matches!(
        ext.as_str(),
        "docx" | "odt" | "rtf" | "html" | "htm" | "md" | "markdown" | "rst"
    )
}

fn file_looks_text(path: &Path) -> bool {
    use std::io::Read;
    let mut file = match std::fs::File::open(path) {
        Ok(file) => file,
        Err(_) => return false,
    };
    let mut buf = vec![0u8; 8192];
    let n = file.read(&mut buf).unwrap_or(0);
    let buf = &buf[..n];
    if buf.is_empty() {
        return true;
    }
    if buf.contains(&0) {
        return false;
    }
    let text = String::from_utf8_lossy(buf);
    let total = text.chars().count().max(1) as f32;
    let control = text
        .chars()
        .filter(|c| c.is_control() && *c != '\n' && *c != '\r' && *c != '\t')
        .count() as f32;
    control / total < 0.05
}

pub fn text_document(content: &str, ext: &str, filename: &str) -> TextDocument {
    match ext {
        "csv" | "tsv" => csv_document(content, filename),
        "json" | "jsonl" | "ndjson" => json_document(content, filename),
        "xml" => mono_document(&pretty_xml(content), filename, PageFormat::a4_landscape()),
        "md" | "markdown" => markdown_document(content, filename),
        _ => plain_document(content, ext, filename),
    }
}

fn fit_mono(total_chars: usize) -> (PageFormat, f32) {
    let portrait = PageFormat::a4_portrait();
    let landscape = PageFormat::a4_landscape();
    let base = 9.5f32;
    let fits = |width: f32, size: f32| total_chars as f32 * 0.6 * size <= width - 92.0;
    if fits(portrait.width, base) {
        (portrait, base)
    } else if fits(landscape.width, base) {
        (landscape, base)
    } else {
        let avail = landscape.width - 92.0;
        let size = (avail / (0.6 * total_chars.max(1) as f32)).clamp(5.0, base);
        (landscape, size)
    }
}

fn csv_document(content: &str, filename: &str) -> TextDocument {
    let mut reader = csv::ReaderBuilder::new()
        .flexible(true)
        .has_headers(false)
        .from_reader(content.as_bytes());
    let mut rows: Vec<Vec<String>> = Vec::new();
    for record in reader.records().take(20000) {
        match record {
            Ok(record) => rows.push(record.iter().map(|s| s.to_string()).collect()),
            Err(_) => break,
        }
    }
    if rows.is_empty() {
        return plain_document(content, "txt", filename);
    }
    let cols = rows.iter().map(|r| r.len()).max().unwrap_or(0);
    let mut widths = vec![0usize; cols];
    for row in &rows {
        for (i, cell) in row.iter().enumerate() {
            widths[i] = widths[i].max(cell.chars().count());
        }
    }
    for w in widths.iter_mut() {
        *w = (*w).min(40);
    }

    let mut lines = Vec::new();
    for (ri, row) in rows.iter().enumerate() {
        let mut text = String::new();
        for (i, width) in widths.iter().enumerate() {
            if i > 0 {
                text.push_str("  ");
            }
            let cell = row.get(i).map(String::as_str).unwrap_or("");
            let truncated: String = cell.chars().take(*width).collect();
            let pad = width.saturating_sub(truncated.chars().count());
            text.push_str(&truncated);
            text.push_str(&" ".repeat(pad));
        }
        let face = if ri == 0 { Face::MonoBold } else { Face::Mono };
        let mut line = Line::mono(text).with_face(face);
        if ri == 1 {
            line = line.with_gap(0.4);
        }
        lines.push(line);
    }

    let total: usize = widths.iter().sum::<usize>() + cols.saturating_sub(1) * 2;
    let (format, size) = fit_mono(total);
    for line in lines.iter_mut() {
        line.size = size;
    }
    TextDocument {
        lines,
        format,
        meta: DocMeta {
            title: Some(filename.to_string()),
        },
    }
}

fn json_document(content: &str, filename: &str) -> TextDocument {
    let pretty = serde_json::from_str::<serde_json::Value>(content)
        .ok()
        .and_then(|value| serde_json::to_string_pretty(&value).ok())
        .unwrap_or_else(|| content.to_string());
    let format = if content.lines().count() <= 3 {
        PageFormat::a4_landscape()
    } else {
        let max_len = pretty.lines().map(|l| l.chars().count()).max().unwrap_or(0);
        if max_len > 100 {
            PageFormat::a4_landscape()
        } else {
            PageFormat::a4_portrait()
        }
    };
    mono_document(&pretty, filename, format)
}

fn mono_document(content: &str, filename: &str, format: PageFormat) -> TextDocument {
    let mut lines = Vec::new();
    for raw in content.split('\n') {
        lines.push(Line::mono(raw.trim_end_matches('\r')).with_size(9.0));
    }
    TextDocument {
        lines,
        format,
        meta: DocMeta {
            title: Some(filename.to_string()),
        },
    }
}

fn plain_document(content: &str, ext: &str, filename: &str) -> TextDocument {
    let mono = CODE_EXTS.contains(&ext) || !TEXT_EXTS.contains(&ext);
    let face = if mono { Face::Mono } else { Face::Sans };
    let size = if mono { 9.5 } else { 11.0 };
    let format = if mono {
        PageFormat::a4_landscape()
    } else {
        PageFormat::a4_portrait()
    };
    let mut lines = Vec::new();
    for raw in content.split('\n') {
        lines.push(Line {
            text: raw.trim_end_matches('\r').to_string(),
            face,
            size,
            indent: 0.0,
            gap_before: 0.0,
            image: None,
        });
    }
    TextDocument {
        lines,
        format,
        meta: DocMeta {
            title: Some(filename.to_string()),
        },
    }
}

fn markdown_document(content: &str, filename: &str) -> TextDocument {
    let mut lines = Vec::new();
    for raw in content.split('\n') {
        let line = raw.trim_end_matches('\r');
        let trimmed = line.trim_start();
        if let Some(rest) = trimmed.strip_prefix("### ") {
            lines.push(
                Line::new(strip_inline(rest))
                    .with_face(Face::SansBold)
                    .with_size(12.0)
                    .with_gap(0.6),
            );
        } else if let Some(rest) = trimmed.strip_prefix("## ") {
            lines.push(
                Line::new(strip_inline(rest))
                    .with_face(Face::SansBold)
                    .with_size(13.5)
                    .with_gap(0.8),
            );
        } else if let Some(rest) = trimmed.strip_prefix("# ") {
            lines.push(
                Line::new(strip_inline(rest))
                    .with_face(Face::SansBold)
                    .with_size(16.0)
                    .with_gap(1.0),
            );
        } else if let Some(rest) = trimmed.strip_prefix("> ") {
            lines.push(Line::new(format!("│ {}", strip_inline(rest))).with_indent(14.0));
        } else if trimmed.starts_with("- ")
            || trimmed.starts_with("* ")
            || trimmed.starts_with("+ ")
        {
            lines.push(Line::new(format!("• {}", strip_inline(&trimmed[2..]))).with_indent(14.0));
        } else if matches!(trimmed, "---" | "***" | "___") {
            lines.push(Line::new("──────────────────────────────────────"));
        } else {
            lines.push(Line::new(strip_inline(line)));
        }
    }
    TextDocument {
        lines,
        format: PageFormat::a4_portrait(),
        meta: DocMeta {
            title: Some(filename.to_string()),
        },
    }
}

fn strip_inline(input: &str) -> String {
    let chars: Vec<char> = input.chars().collect();
    let mut out = String::new();
    let mut i = 0;
    while i < chars.len() {
        let c = chars[i];
        if c == '*' || c == '_' || c == '`' {
            i += 1;
            continue;
        }
        if c == '!' && i + 1 < chars.len() && chars[i + 1] == '[' {
            if let Some(end) = find_close(&chars, i + 1) {
                out.push_str("[imagen]");
                i = end + 1;
                continue;
            }
        }
        if c == '[' {
            if let Some(end) = find_close(&chars, i) {
                let text: String = chars[i + 1..end].iter().collect();
                if end + 1 < chars.len() && chars[end + 1] == '(' {
                    if let Some(offset) = chars[end + 2..].iter().position(|&x| x == ')') {
                        let url: String = chars[end + 2..end + 2 + offset].iter().collect();
                        out.push_str(&format!("{text} ({url})"));
                        i = end + 2 + offset + 1;
                        continue;
                    }
                }
                out.push_str(&text);
                i = end + 1;
                continue;
            }
        }
        out.push(c);
        i += 1;
    }
    out
}

fn find_close(chars: &[char], open: usize) -> Option<usize> {
    let mut i = open + 1;
    while i < chars.len() {
        if chars[i] == ']' {
            return Some(i);
        }
        i += 1;
    }
    None
}

fn pretty_xml(input: &str) -> String {
    let chars: Vec<char> = input.chars().collect();
    let mut out = String::new();
    let mut depth: i32 = 0;
    let mut text = String::new();
    let mut i = 0;
    while i < chars.len() {
        if chars[i] == '<' {
            let trimmed = text.trim();
            if !trimmed.is_empty() {
                out.push_str(&"  ".repeat(depth.max(0) as usize));
                out.push_str(trimmed);
                out.push('\n');
            }
            text.clear();
            let start = i;
            while i < chars.len() && chars[i] != '>' {
                i += 1;
            }
            let end = i.min(chars.len() - 1);
            let tag: String = chars[start..=end].iter().collect();
            i += 1;
            let is_close = tag.starts_with("</");
            let is_self = tag.ends_with("/>");
            let is_special = tag.starts_with("<?") || tag.starts_with("<!");
            if is_close {
                depth -= 1;
            }
            out.push_str(&"  ".repeat(depth.max(0) as usize));
            out.push_str(&tag);
            out.push('\n');
            if !is_close && !is_self && !is_special {
                depth += 1;
            }
        } else {
            text.push(chars[i]);
            i += 1;
        }
    }
    let trimmed = text.trim();
    if !trimmed.is_empty() {
        out.push_str(&"  ".repeat(depth.max(0) as usize));
        out.push_str(trimmed);
        out.push('\n');
    }
    out
}

// ---------------------------------------------------------------------------
// External binaries (LibreOffice / Pandoc)
// ---------------------------------------------------------------------------

fn find_in_path(name: &str) -> Option<String> {
    let extensions: &[&str] = if cfg!(windows) {
        &[".exe", ".cmd", ".bat", ""]
    } else {
        &[""]
    };
    let paths = std::env::var_os("PATH")?;
    for dir in std::env::split_paths(&paths) {
        for ext in extensions {
            let candidate = dir.join(format!("{name}{ext}"));
            if candidate.is_file() {
                return Some(candidate.to_string_lossy().to_string());
            }
        }
    }
    None
}

pub fn find_soffice() -> Option<String> {
    if let Ok(path) = std::env::var("SOFFICE_PATH") {
        if Path::new(&path).is_file() {
            return Some(path);
        }
    }
    let mut candidates: Vec<String> = Vec::new();
    if cfg!(windows) {
        candidates.push(r"C:\Program Files\LibreOffice\program\soffice.exe".into());
        candidates.push(r"C:\Program Files (x86)\LibreOffice\program\soffice.exe".into());
    }
    if cfg!(target_os = "macos") {
        candidates.push("/Applications/LibreOffice.app/Contents/MacOS/soffice".into());
    }
    if cfg!(unix) && !cfg!(target_os = "macos") {
        candidates.push("/usr/bin/soffice".into());
        candidates.push("/usr/bin/libreoffice".into());
        candidates.push("/snap/bin/libreoffice".into());
        candidates.push("/opt/libreoffice/program/soffice".into());
    }
    for candidate in &candidates {
        if Path::new(candidate).is_file() {
            return Some(candidate.clone());
        }
    }
    if let Some(found) = find_in_path("soffice").or_else(|| find_in_path("libreoffice")) {
        return Some(found);
    }
    if cfg!(unix) {
        if let Ok(entries) = std::fs::read_dir("/opt") {
            for entry in entries.flatten() {
                let candidate = entry.path().join("program/soffice");
                if candidate.is_file() {
                    return Some(candidate.to_string_lossy().to_string());
                }
            }
        }
    }
    None
}

pub fn find_pandoc() -> Option<String> {
    if let Ok(path) = std::env::var("PANDOC_PATH") {
        if Path::new(&path).is_file() {
            return Some(path);
        }
    }
    let mut candidates: Vec<String> = vec![
        "/usr/bin/pandoc".into(),
        "/usr/local/bin/pandoc".into(),
        "/opt/homebrew/bin/pandoc".into(),
        "/snap/bin/pandoc".into(),
    ];
    if cfg!(windows) {
        candidates.push(r"C:\Program Files\Pandoc\pandoc.exe".into());
    }
    for candidate in &candidates {
        if Path::new(candidate).is_file() {
            return Some(candidate.clone());
        }
    }
    find_in_path("pandoc")
}

pub fn convert_with_soffice(soffice: &str, input: &Path, outdir: &Path) -> Result<PathBuf, String> {
    std::fs::create_dir_all(outdir).map_err(|e| e.to_string())?;
    let profile = std::env::temp_dir().join("pdf-manager-lo-profile");
    let profile_str = profile.to_string_lossy().replace('\\', "/");
    let profile_url = if profile_str.starts_with('/') {
        format!("file://{profile_str}")
    } else {
        format!("file:///{profile_str}")
    };

    let output = Command::new(soffice)
        .arg("--headless")
        .arg("--norestore")
        .arg("--nolockcheck")
        .arg("--nodefault")
        .arg(format!("-env:UserInstallation={profile_url}"))
        .arg("--convert-to")
        .arg("pdf")
        .arg("--outdir")
        .arg(outdir)
        .arg(input)
        .output()
        .map_err(|e| format!("No se pudo ejecutar LibreOffice: {e}"))?;

    let stem = input
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("salida");
    let produced = outdir.join(format!("{stem}.pdf"));
    if produced.is_file() {
        return Ok(produced);
    }
    let stdout = String::from_utf8_lossy(&output.stdout);
    let stderr = String::from_utf8_lossy(&output.stderr);
    Err(format!(
        "LibreOffice no generó el PDF. {}{}",
        stdout.trim(),
        stderr.trim()
    ))
}

pub fn pandoc_to_text(pandoc: &str, input: &Path) -> Result<String, String> {
    let output = Command::new(pandoc)
        .arg(input)
        .arg("-t")
        .arg("plain")
        .output()
        .map_err(|e| format!("No se pudo ejecutar Pandoc: {e}"))?;
    if !output.status.success() {
        return Err(format!(
            "Pandoc falló: {}",
            String::from_utf8_lossy(&output.stderr).trim()
        ));
    }
    Ok(String::from_utf8_lossy(&output.stdout).to_string())
}

// ---------------------------------------------------------------------------
// Microsoft Office (Windows) — used when LibreOffice is not installed but the
// user does have Word / Excel / PowerPoint.
// ---------------------------------------------------------------------------

#[cfg(windows)]
fn ps_escape(path: &Path) -> String {
    path.to_string_lossy().replace('\'', "''")
}

#[cfg(windows)]
fn ms_office_script(app: &str, input: &Path, output: &Path) -> String {
    let input = ps_escape(input);
    let output = ps_escape(output);
    match app {
        "Word" => format!(
            "$ErrorActionPreference='Stop';$w=New-Object -ComObject Word.Application;$w.Visible=$false;$d=$w.Documents.Open('{input}');$d.SaveAs([ref]'{output}',[ref]17);$d.Close($false);$w.Quit()"
        ),
        "Excel" => format!(
            "$ErrorActionPreference='Stop';$e=New-Object -ComObject Excel.Application;$e.Visible=$false;$e.DisplayAlerts=$false;$b=$e.Workbooks.Open('{input}');$b.ExportAsFixedFormat(0,'{output}');$b.Close($false);$e.Quit()"
        ),
        _ => format!(
            "$ErrorActionPreference='Stop';$p=New-Object -ComObject PowerPoint.Application;$d=$p.Presentations.Open('{input}',$true,$false,$false);$d.SaveAs('{output}',32);$d.Close();$p.Quit()"
        ),
    }
}

#[cfg(windows)]
pub fn ms_office_available() -> bool {
    use std::sync::OnceLock;
    static AVAILABLE: OnceLock<bool> = OnceLock::new();
    *AVAILABLE.get_or_init(|| {
        for program in [
            "Word.Application",
            "Excel.Application",
            "PowerPoint.Application",
        ] {
            if let Ok(output) = Command::new("reg")
                .args(["query", &format!(r"HKEY_CLASSES_ROOT\{program}")])
                .output()
            {
                if output.status.success() {
                    return true;
                }
            }
        }
        false
    })
}

#[cfg(windows)]
pub fn convert_with_ms_office(input: &Path, ext: &str, outdir: &Path) -> Result<PathBuf, String> {
    if !ms_office_available() {
        return Err("Microsoft Office no está instalado.".into());
    }
    let app = match ext {
        "doc" | "docx" | "odt" | "rtf" => "Word",
        "xls" | "xlsx" | "ods" => "Excel",
        "ppt" | "pptx" | "odp" => "PowerPoint",
        _ => return Err("Formato no compatible con Microsoft Office.".into()),
    };
    std::fs::create_dir_all(outdir).map_err(|e| e.to_string())?;
    let stem = input
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("salida");
    let target = outdir.join(format!("{stem}.pdf"));
    let script = ms_office_script(app, input, &target);
    let output = Command::new("powershell")
        .args([
            "-NoProfile",
            "-NonInteractive",
            "-ExecutionPolicy",
            "Bypass",
            "-Command",
            &script,
        ])
        .output()
        .map_err(|e| format!("No se pudo ejecutar Microsoft Office: {e}"))?;
    if target.is_file() {
        Ok(target)
    } else {
        Err(format!(
            "Microsoft Office no generó el PDF. {}",
            String::from_utf8_lossy(&output.stderr).trim()
        ))
    }
}
