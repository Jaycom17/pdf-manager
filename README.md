# Office Manager

Aplicación de escritorio (Tauri 2 + React + Rust) para trabajar con PDFs y archivos de Excel de forma local y sin subir archivos a ningún servidor.

## Funciones

### PDF

- **Unir PDFs**: suelta varios PDFs; se muestran desplegados uno debajo de otro y haces clic en las páginas en el orden exacto en que quieres unirlas. También puedes añadir un archivo completo de una vez.
- **Unir por carpeta**: elige una carpeta y en un clic une todos sus PDFs en un solo archivo, ordenando las variantes por un patrón. Trae presets (p. ej. facturas `SJP0000123456-T.pdf` antes que `SJP0000123456.pdf`, ignorando ceros) y un modo personalizado con regex (grupo `base` obligatorio y `variant` opcional) y el orden de variantes. Muestra una vista previa del orden y omite los archivos que no coincidan.
- **Separar / extraer**: elige páginas concretas de un PDF para generar un documento nuevo.
- **Convertir a PDF**:
  - **Nativo (sin dependencias)**: TXT, CSV/TSV (como tabla), JSON, XML, YAML, Markdown y prácticamente cualquier archivo de texto o de código.
  - **Imágenes**: JPG, PNG, WEBP, GIF, BMP, TIFF, ICO, TGA, PNM, DDS, HDR, EXR, QOI. Una página por imagen.
  - **Office sin dependencias**: DOCX, XLSX/XLS/ODS, PPTX, ODT/ODP, RTF y HTML se convierten con un motor interno que extrae texto, tablas e imágenes (el diseño puede variar).
  - **Office con máxima fidelidad**: si hay LibreOffice instalado se usa automáticamente; en Windows, si no lo hay pero sí Microsoft Office, se usa Word/Excel/PowerPoint. Pandoc se emplea como respaldo para algunos formatos.
- **Arrastrar y soltar** archivos, y guardado automático junto al archivo original (o eligiendo carpeta cuando los originales están en rutas distintas).
- Reordenar las páginas de salida arrastrando y soltando.

### Excel

- **Unir Excel**: combina uno o varios archivos (`.xlsx`, `.xls`, `.xlsm`, `.xlsb`, `.ods`) sobre una **plantilla de salida** con las columnas finales. Permite elegir hoja, mapear cada columna del resultado a una columna de origen y unir por una columna clave (left / inner join).
- **Filtros + Portapapeles**: carga una hoja, elige una columna para generar botones de valores únicos y otra columna a copiar. Al hacer clic en un valor se filtra la tabla y se copia el valor asociado. Con el **copiado automático** activado, copiar en otra aplicación un valor de la columna de filtros lo reemplaza en el portapapeles por el valor configurado.
- Vista previa de la tabla, conteo de valores, límite de botones y estado del copiado.

La navegación es un menú lateral con las secciones: **PDF**, **Excel**, **Devoluciones**, **Dinámica Gerencial**, **Facturación** y **Herramientas**.

### Nueva EPS

- **Devoluciones**: carga las glosas, la plantilla de cargue y (si aplica) la carpeta con los PDFs de facturas; arma la respuesta según el **código de devolución** de cada fila, y genera el Excel de glosas actualizado, la plantilla de cargue y un reporte de avisos.
- **Según el código de devolución**: las plantillas están indexadas por código (DE1601, DE4401, DE5001, DE5601… de la Resolución 2284 de 2023, más códigos propios). Solo **DE1601** usa un mensaje distinto por tipo de documento (CC, CN, RC, TI) y busca los PDFs para extraer las autorizaciones (POS); los demás códigos solo aplican su texto. Un código sin plantilla usa la **genérica** y queda marcado con aviso.
- **Genera siempre que puede**: si la API del contrato no responde, si no se encuentra o no se puede leer un PDF, o si no se extrae ninguna autorización (POS), la fila se genera igualmente con los demás datos y el problema queda registrado como aviso (no vacía el Excel).
- Las **plantillas por código** (`{date}` y `{autorizaciones}` disponibles cuando el código extrae soportes) se guardan automáticamente y se conservan al cerrar el programa.
- **Códigos de respuesta por listas**: además del código por defecto (normalmente `999`), se pueden definir listas de facturas asociadas a un código de respuesta distinto; las facturas que no estén en ninguna lista usan el código por defecto.

### ADRES

- **Exportar PDFs por factura**: carga un Excel como el paquete de epicrisis, pega el listado de facturas y la app filtra la columna **Número Factura** para cada una. Genera un PDF por factura con la vista filtrada, conservando el encabezado, las combinaciones de celdas y el formato original del Excel (usa LibreOffice u Office; si no están, cae al motor interno).
- Conserva el bloque de resumen (totales y cuadro de cálculo) y recalcula sus `SUBTOTAL` para las filas de cada factura. También elimina el área de impresión original para que no salgan páginas vacías repitiendo solo el encabezado.
- Ajusta la escala y los saltos de página para que ninguna fila ni combinación de celdas quede partida entre dos páginas.
- El nombre del archivo se define con un patrón como `epicrisis-{factura}-81900` y la factura puede ir tal como está en el Excel, solo con dígitos o como `SJP` + 10 dígitos.
- **Adjuntos opcionales**: puedes elegir una carpeta de **notas crédito** y otra de **otros soportes**. A cada PDF se le anexan en este orden: exportado → nota crédito → otros soportes. Solo se usa el nombre de los archivos para relacionarlos con la factura.
- Los soportes como `sjp123456`, `sjp123456-1`, `sjp123456-2`… se ordenan numéricamente, aunque tengan ceros (`sjp0000123456-1`).
- Las facturas sin filas se omiten y quedan reportadas al final.

### Facturación

- **Extraer ingreso**: consulta en la API el número de ingreso de cada factura.

## Requisitos

- [Node.js](https://nodejs.org/) 20+ y [pnpm](https://pnpm.io/)
- [Rust](https://www.rust-lang.org/tools/install) estable
- Linux: `libwebkit2gtk-4.1-dev`, `libgtk-3-dev`, `librsvg2-dev`, `libsoup-3.0-dev`
- **Opcional**: [LibreOffice](https://www.libreoffice.org/) para conversión de Office con diseño exacto, y [Pandoc](https://pandoc.org/) como respaldo.
  La app los detecta automáticamente. Si no están, Word/Excel/PowerPoint/ODF/HTML/RTF se convierten igualmente con el motor interno (texto, tablas e imágenes), así que estas funciones nunca quedan bloqueadas.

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
src/                      Interfaz React (menú lateral: PDF y Excel)
src/components/           Componentes compartidos (nav, drop zones, tablas…)
src/views/                Vistas (PDF, Excel, Nueva EPS y Facturación)
src/lib/                  Clientes Tauri, pdf.js, lógica de unión por carpeta y hooks de arrastrar y soltar
src-tauri/src/
  commands.rs             Comandos IPC y resolución de rutas de salida
  pdf_ops.rs              Unir / unir carpeta completa / extraer páginas (lopdf)
  text_pdf.rs             Generador de PDF de texto (fuentes base14) con soporte de imágenes
  image_pdf.rs            Imágenes a PDF
  office.rs               Conversión nativa de DOCX/XLSX/XLS/ODS/PPTX/ODT/ODP/RTF/HTML
  convert.rs              Clasificación de formatos, LibreOffice / Microsoft Office / Pandoc
  excel.rs                Leer hojas, listar hojas y unir Excel (calamine + rust_xlsxwriter)
  clipboard.rs            Vigilancia del portapapeles y reemplazo automático de valores
```

## Notas

- El generador de PDF de texto usa codificación WinAnsi (Latin-1); los caracteres fuera de ese rango (emoji, chino, cirílico…) se muestran como `?`.
- Los instaladores de Windows no están firmados por defecto, así que SmartScreen puede mostrar una advertencia.

## Versión portable (.exe)

Además del instalador, se puede generar un `.exe` portable (sin instalación):

```bash
pnpm tauri build
```

El ejecutable queda en `src-tauri/target/release/pdf-manager.exe`. Requiere el runtime
**WebView2** (incluido de serie en Windows 10/11 actualizados).

## Licencia

Uso propietario. Ver [`LICENSE`](./LICENSE). Se permite el uso personal del titular;
el uso profesional/comercial por terceros requiere autorización previa por escrito.

