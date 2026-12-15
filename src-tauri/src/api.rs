//! Consultas HTTP a la API interna del tablero de facturación.
//!
//! La aplicación web del trabajo vive en un servidor de la red local (HTTP
//! plano). Las peticiones se hacen desde Rust —y no desde el webview— para
//! evitar las restricciones de CORS y de contenido mixto del navegador.

use serde::Serialize;
use serde_json::Value;
use std::io::{Read, Write};
use std::net::TcpStream;
use std::path::Path;
use std::time::Duration;

const CONNECT_TIMEOUT: Duration = Duration::from_secs(15);
const IO_TIMEOUT: Duration = Duration::from_secs(60);

/// GET /api/tableros/factura/{factura} con el token Bearer indicado.
///
/// Devuelve el cuerpo JSON ya parseado. `base_url` acepta `http://host:puerto`,
/// `host:puerto` o una URL con ruta incluida.
#[tauri::command]
pub async fn fetch_factura(
    base_url: String,
    factura: String,
    token: String,
) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let (host, port, base_path) = parse_base_url(&base_url)?;
        let path = format!(
            "{}/api/tableros/factura/{}",
            base_path.trim_end_matches('/'),
            factura.trim()
        );
        let (status, body) = http_get(&host, port, &path, token.trim())?;
        let text = String::from_utf8_lossy(&body).to_string();
        if status >= 400 {
            return Err(format!(
                "La API respondió {status}: {}",
                truncate(&text, 300)
            ));
        }
        serde_json::from_str(&text).map_err(|e| {
            format!(
                "La respuesta de la API no es JSON válido ({e}): {}",
                truncate(&text, 300)
            )
        })
    })
    .await
    .map_err(|e| format!("Error consultando la API: {e}"))?
}

/// GET /api/tableros/factura-get-pde?income=…&planCode=…
///
/// Devuelve el JSON con la lista de PDFs adjuntos de la factura.
#[tauri::command]
pub async fn fetch_pde(
    base_url: String,
    token: String,
    income: String,
    plan_code: String,
) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let (host, port, base_path) = parse_base_url(&base_url)?;
        let path = format!(
            "{}/api/tableros/factura-get-pde?income={}&planCode={}",
            base_path.trim_end_matches('/'),
            url_encode(income.trim()),
            url_encode(plan_code.trim())
        );
        let (status, body) = http_request(&host, port, "GET", &path, token.trim(), None, None)?;
        let text = String::from_utf8_lossy(&body).to_string();
        if status >= 400 {
            return Err(format!("La API respondió {status}: {}", truncate(&text, 300)));
        }
        serde_json::from_str(&text).map_err(|e| {
            format!(
                "La respuesta de la API no es JSON válido ({e}): {}",
                truncate(&text, 300)
            )
        })
    })
    .await
    .map_err(|e| format!("Error consultando la API: {e}"))?
}

/// Resultado de una consulta a la API de radicación. A diferencia de las demás
/// consultas, aquí interesa conservar el cuerpo y el estado HTTP para poder
/// distinguir «no existe» (404), «token vencido» (401) y «sin contenido».
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FetchResult {
    pub status: u16,
    pub body: Option<Value>,
    pub error: Option<String>,
}

/// GET /api/radicacion/get-id-rips-factura/{factura}
#[tauri::command]
pub async fn fetch_id_rips(
    base_url: String,
    token: String,
    factura: String,
) -> Result<FetchResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let (host, port, base_path) = parse_base_url(&base_url)?;
        let path = format!(
            "{}/api/radicacion/get-id-rips-factura/{}",
            base_path.trim_end_matches('/'),
            url_encode(factura.trim())
        );
        let (status, body) = http_get(&host, port, &path, &token)?;
        let text = String::from_utf8_lossy(&body).to_string();
        let parsed = if text.trim().is_empty() {
            None
        } else {
            serde_json::from_str::<Value>(&text).ok()
        };
        let error = if status >= 400 {
            let detail = if text.trim().is_empty() {
                String::new()
            } else {
                format!(": {}", truncate(&text, 300))
            };
            Some(format!("La API respondió {status}{detail}"))
        } else if parsed.is_none() {
            Some(format!(
                "La respuesta de la API no es JSON válido: {}",
                truncate(&text, 300)
            ))
        } else {
            None
        };
        Ok(FetchResult {
            status,
            body: parsed,
            error,
        })
    })
    .await
    .map_err(|e| format!("Error consultando la API: {e}"))?
}

/// POST /api/tableros/desmaterializar-view-pdf con `{ urlPath, type }`.
///
/// Escribe el PDF resultante en `output_path`. Verifica la cabecera `%PDF`
/// antes de dar la descarga por buena.
#[tauri::command]
pub async fn download_pdf(
    base_url: String,
    token: String,
    url_path: String,
    pdf_type: String,
    output_path: String,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let (host, port, base_path) = parse_base_url(&base_url)?;
        let path = format!(
            "{}/api/tableros/desmaterializar-view-pdf",
            base_path.trim_end_matches('/')
        );
        let payload = serde_json::json!({ "urlPath": url_path, "type": pdf_type }).to_string();
        let (status, body) = http_request(
            &host,
            port,
            "POST",
            &path,
            token.trim(),
            Some("application/json"),
            Some(payload.as_bytes()),
        )?;
        if status >= 400 {
            let text = String::from_utf8_lossy(&body).to_string();
            return Err(format!("La API respondió {status}: {}", truncate(&text, 300)));
        }
        if body.len() < 4 || &body[..4] != b"%PDF" {
            return Err("La respuesta de la API no es un PDF válido.".into());
        }
        if let Some(parent) = Path::new(&output_path).parent() {
            if !parent.as_os_str().is_empty() {
                std::fs::create_dir_all(parent)
                    .map_err(|e| format!("No se pudo crear la carpeta destino: {e}"))?;
            }
        }
        std::fs::write(&output_path, &body)
            .map_err(|e| format!("No se pudo guardar «{output_path}»: {e}"))
    })
    .await
    .map_err(|e| format!("Error descargando el PDF: {e}"))?
}

/// Percent-encoding mínimo para valores de query string.
fn url_encode(value: &str) -> String {
    let mut out = String::with_capacity(value.len());
    for byte in value.as_bytes() {
        match byte {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                out.push(*byte as char)
            }
            _ => out.push_str(&format!("%{byte:02X}")),
        }
    }
    out
}

fn parse_base_url(input: &str) -> Result<(String, u16, String), String> {
    let trimmed = input.trim();
    if trimmed.is_empty() {
        return Err("Configura la URL de la API.".into());
    }
    if trimmed.starts_with("https://") {
        return Err("Solo se admite HTTP (sin cifrado) para la API interna.".into());
    }
    let without_scheme = trimmed.strip_prefix("http://").unwrap_or(trimmed);
    let (authority, path) = match without_scheme.find('/') {
        Some(index) => (&without_scheme[..index], without_scheme[index..].to_string()),
        None => (without_scheme, String::new()),
    };
    if authority.is_empty() {
        return Err("La URL de la API no es válida.".into());
    }
    let (host, port) = match authority.rsplit_once(':') {
        Some((host, port)) => (
            host.to_string(),
            port.parse::<u16>()
                .map_err(|_| "El puerto de la API no es válido.".to_string())?,
        ),
        None => (authority.to_string(), 80),
    };
    if host.is_empty() {
        return Err("La URL de la API no tiene host.".into());
    }
    Ok((host, port, path))
}

fn http_get(host: &str, port: u16, path: &str, token: &str) -> Result<(u16, Vec<u8>), String> {
    http_request(host, port, "GET", path, token, None, None)
}

fn normalize_token(token: &str) -> String {
    let trimmed = token.trim();
    let lower = trimmed.to_ascii_lowercase();
    if lower.starts_with("bearer ") {
        trimmed[7..].trim().to_string()
    } else {
        trimmed.to_string()
    }
}

fn http_request(
    host: &str,
    port: u16,
    method: &str,
    path: &str,
    token: &str,
    content_type: Option<&str>,
    body: Option<&[u8]>,
) -> Result<(u16, Vec<u8>), String> {
    let token = normalize_token(token);
    let addr = format!("{host}:{port}");
    let mut stream = TcpStream::connect_timeout(
        &resolve(&addr)?,
        CONNECT_TIMEOUT,
    )
    .map_err(|e| format!("No se pudo conectar con {addr}: {e}"))?;
    let _ = stream.set_read_timeout(Some(IO_TIMEOUT));
    let _ = stream.set_write_timeout(Some(IO_TIMEOUT));

    let mut request = format!(
        "{method} {path} HTTP/1.1\r\n\
         Host: {addr}\r\n\
         Authorization: Bearer {token}\r\n\
         Accept: application/json\r\n\
         User-Agent: office-manager\r\n\
         Connection: close\r\n"
    );
    if let Some(content_type) = content_type {
        request.push_str(&format!("Content-Type: {content_type}\r\n"));
    }
    if let Some(body) = body {
        request.push_str(&format!("Content-Length: {}\r\n", body.len()));
    }
    request.push_str("\r\n");

    stream
        .write_all(request.as_bytes())
        .map_err(|e| format!("No se pudo enviar la solicitud: {e}"))?;
    if let Some(body) = body {
        stream
            .write_all(body)
            .map_err(|e| format!("No se pudo enviar la solicitud: {e}"))?;
    }

    let mut raw = Vec::new();
    stream
        .read_to_end(&mut raw)
        .map_err(|e| format!("No se pudo leer la respuesta de la API: {e}"))?;
    parse_response(&raw)
}

fn resolve(addr: &str) -> Result<std::net::SocketAddr, String> {
    use std::net::ToSocketAddrs;
    addr.to_socket_addrs()
        .map_err(|e| format!("No se pudo resolver «{addr}»: {e}"))?
        .next()
        .ok_or_else(|| format!("No se pudo resolver «{addr}»."))
}

fn parse_response(raw: &[u8]) -> Result<(u16, Vec<u8>), String> {
    let split = raw
        .windows(4)
        .position(|window| window == b"\r\n\r\n")
        .ok_or("La respuesta HTTP está vacía o mal formada.")?;
    let header_text = String::from_utf8_lossy(&raw[..split]);
    let body = &raw[split + 4..];

    let mut lines = header_text.split("\r\n");
    let status_line = lines.next().ok_or("Respuesta HTTP sin línea de estado.")?;
    let status: u16 = status_line
        .split_whitespace()
        .nth(1)
        .ok_or("No se pudo leer el código de estado HTTP.")?
        .parse()
        .map_err(|_| "Código de estado HTTP inválido.".to_string())?;

    let mut chunked = false;
    let mut content_length: Option<usize> = None;
    for line in lines {
        let lower = line.to_ascii_lowercase();
        if lower.starts_with("transfer-encoding:") && lower.contains("chunked") {
            chunked = true;
        } else if lower.starts_with("content-length:") {
            if let Some(value) = line.splitn(2, ':').nth(1) {
                content_length = value.trim().parse().ok();
            }
        }
    }

    let body = if chunked {
        decode_chunked(body)?
    } else if let Some(length) = content_length {
        if body.len() >= length {
            body[..length].to_vec()
        } else {
            body.to_vec()
        }
    } else {
        body.to_vec()
    };

    Ok((status, body))
}

fn decode_chunked(mut data: &[u8]) -> Result<Vec<u8>, String> {
    let mut out = Vec::new();
    loop {
        let line_end = find_crlf(data).ok_or("Bloque chunked mal formado.")?;
        let size_text = String::from_utf8_lossy(&data[..line_end]);
        let size_text = size_text.split(';').next().unwrap_or("").trim();
        let size = usize::from_str_radix(size_text, 16)
            .map_err(|_| "Tamaño de chunk inválido.".to_string())?;
        data = &data[line_end + 2..];
        if size == 0 {
            break;
        }
        if data.len() < size {
            out.extend_from_slice(data);
            break;
        }
        out.extend_from_slice(&data[..size]);
        data = &data[size..];
        if data.len() >= 2 {
            data = &data[2..];
        }
    }
    Ok(out)
}

fn find_crlf(data: &[u8]) -> Option<usize> {
    data.windows(2).position(|window| window == b"\r\n")
}

fn truncate(text: &str, max: usize) -> String {
    let trimmed = text.trim();
    if trimmed.chars().count() <= max {
        return trimmed.to_string();
    }
    let cut: String = trimmed.chars().take(max).collect();
    format!("{cut}…")
}
