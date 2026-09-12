# PDF Manager

Aplicación de escritorio (Tauri 2 + React + Rust) para trabajar con PDFs de forma local y sin subir archivos a ningún servidor.

## Funciones

- **Unir PDFs**: suelta varios PDFs; se muestran desplegados uno debajo de otro y haces clic en las páginas en el orden exacto en que quieres unirlas. También puedes añadir un archivo completo de una vez.
- **Separar / extraer**: elige páginas concretas de un PDF para generar un documento nuevo.
- **Convertir a PDF**:
  - **Nativo (sin dependencias)**: TXT, CSV/TSV (como tabla), JSON, XML, YAML, Markdown y prácticamente cualquier archivo de texto o de código.
  - **Imágenes**: JPG, PNG, WEBP, GIF, BMP, TIFF, ICO, TGA, PNM, DDS, HDR, EXR, QOI. Una página por imagen.
  - **Office (requiere LibreOffice)**: DOCX, XLSX, PPTX, ODT, ODS, HTML, RTF… con Pandoc como respaldo para algunos formatos.
- **Arrastrar y soltar** archivos, y guardado automático junto al archivo original (o eligiendo carpeta cuando los originales están en rutas distintas).
- Reordenar las páginas de salida arrastrando y soltando.

## Requisitos

- [Node.js](https://nodejs.org/) 20+ y [pnpm](https://pnpm.io/)
- [Rust](https://www.rust-lang.org/tools/install) estable
- Linux: `libwebkit2gtk-4.1-dev`, `libgtk-3-dev`, `librsvg2-dev`, `libsoup-3.0-dev`
- **Opcional**: [LibreOffice](https://www.libreoffice.org/) para Word/Excel/PowerPoint y [Pandoc](https://pandoc.org/) como respaldo.
  La app los detecta automáticamente; si no están, el resto de funciones siguen trabajando.

## Desarrollo

```bash
pnpm install
pnpm tauri dev
```

## Compilar

```bash
pnpm tauri build
```

Artefactos en `src-tauri/target/release/bundle/`.
Para Windows, compila en Windows (o con un runner `windows-latest` de GitHub Actions); Tauri no genera instaladores de Windows desde Linux. Ver [Tauri: distribución](https://v2.tauri.app/distribute/).

## Estructura

```
src/                      Interfaz React (pestañas Unir / Separar / Convertir)
src/lib/                  Clientes Tauri, pdf.js y hooks
src-tauri/src/
  commands.rs             Comandos IPC y resolución de rutas de salida
  pdf_ops.rs              Unir / extraer páginas (lopdf)
  text_pdf.rs             Generador de PDF de texto (fuentes base14)
  image_pdf.rs            Imágenes a PDF
  convert.rs              Clasificación de formatos y LibreOffice / Pandoc
```

## Notas

- El generador de PDF de texto usa codificación WinAnsi (Latin-1); los caracteres fuera de ese rango (emoji, chino, cirílico…) se muestran como `?`.
- Los instaladores de Windows no están firmados por defecto, así que SmartScreen puede mostrar una advertencia.
