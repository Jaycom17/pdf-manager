use lopdf::{dictionary, Document, Object};
use std::collections::HashMap;
use std::path::Path;

pub struct PageRef {
    pub path: String,
    pub page: u32,
}

/// Merge whole PDFs (every page of each file) in the given order.
pub fn build_full(paths: &[String], output: &Path) -> Result<(), String> {
    if paths.is_empty() {
        return Err("No hay archivos para unir.".into());
    }
    let mut items = Vec::new();
    for path in paths {
        let doc = Document::load(path)
            .map_err(|e| format!("No se pudo abrir «{path}»: {e}"))?;
        let pages = doc.get_pages().len() as u32;
        if pages == 0 {
            return Err(format!("El archivo «{path}» no tiene páginas."));
        }
        for page in 1..=pages {
            items.push(PageRef {
                path: path.clone(),
                page,
            });
        }
    }
    build(&items, output)
}

pub fn inspect(path: &str) -> Result<(u32, Option<String>), String> {
    let doc = Document::load(path).map_err(|e| format!("No se pudo abrir el PDF «{path}»: {e}"))?;
    let num_pages = doc.get_pages().len() as u32;
    if num_pages == 0 {
        return Err(format!("El archivo «{path}» no tiene páginas."));
    }
    let title = doc
        .trailer
        .get(b"Info")
        .ok()
        .and_then(|info| info.as_reference().ok())
        .and_then(|id| doc.get_object(id).ok())
        .and_then(|obj| obj.as_dict().ok())
        .and_then(|dict| dict.get(b"Title").ok())
        .and_then(|title| title.as_str().ok())
        .map(|bytes| String::from_utf8_lossy(bytes).trim().to_string())
        .filter(|s| !s.is_empty());
    Ok((num_pages, title))
}

/// Build a new PDF from an ordered list of (source path, 1-based page).
/// Serves both "merge" (multiple sources) and "split/extract" (single source).
pub fn build(items: &[PageRef], output: &Path) -> Result<(), String> {
    if items.is_empty() {
        return Err("No hay páginas seleccionadas.".into());
    }

    // Load and renumber each distinct source so object ids never collide.
    let mut max_id: u32 = 1;
    let mut cache: HashMap<String, Document> = HashMap::new();
    for item in items {
        if cache.contains_key(&item.path) {
            continue;
        }
        let mut doc = Document::load(&item.path)
            .map_err(|e| format!("No se pudo abrir «{}»: {e}", item.path))?;
        doc.renumber_objects_with(max_id);
        max_id = doc.max_id + 1;
        cache.insert(item.path.clone(), doc);
    }

    let mut doc = Document::with_version("1.5");
    // Reserve object ids above every source id.
    doc.max_id = max_id;

    let pages_id = doc.new_object_id();
    let mut kids: Vec<Object> = Vec::new();
    let mut pending: Vec<(lopdf::ObjectId, Object)> = Vec::new();

    for item in items {
        let src = cache
            .get(&item.path)
            .ok_or_else(|| format!("Origen no cargado: {}", item.path))?;
        let pages = src.get_pages();
        let src_page_id = *pages.get(&item.page).ok_or_else(|| {
            format!(
                "La página {} no existe en «{}» (tiene {} páginas).",
                item.page,
                item.path,
                pages.len()
            )
        })?;
        let mut page = src
            .get_object(src_page_id)
            .map_err(|e| format!("No se pudo leer la página {}: {e}", item.page))?
            .to_owned();
        if let Object::Dictionary(ref mut dict) = page {
            dict.set("Parent", pages_id);
        }
        let new_id = doc.new_object_id();
        pending.push((new_id, page));
        kids.push(Object::Reference(new_id));
    }

    // Copy all source objects so fonts, images and resources remain resolvable.
    for source in cache.values() {
        for (id, object) in &source.objects {
            doc.objects.insert(*id, object.clone());
        }
    }
    for (id, object) in pending {
        doc.objects.insert(id, object);
    }

    let count = kids.len() as i64;
    doc.set_object(
        pages_id,
        dictionary! {
            "Type" => "Pages",
            "Kids" => Object::Array(kids),
            "Count" => count,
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
