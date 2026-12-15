# Configuración

Guía para dejar funcionando **Office Manager** y los scripts auxiliares de `new-scripts-to-add/` en un equipo nuevo.

> **Importante:** los tokens no se versionan en el repositorio. Cada equipo debe configurar el suyo en la app, en un `.env` local o en un `token.txt`. Esos archivos están en `.gitignore`.

## 1. Aplicación Office Manager

### Requisitos

- Node.js 20+ y pnpm
- Rust 1.95+ (por `oar-ocr` / ONNX Runtime)
- Acceso de red al servidor interno de la API (`http://192.168.8.253:3000`)
- Acceso a las carpetas compartidas:
  - Facturas electrónicas (Vulcano): `\\vulcano\facturaelectronica`
  - Soportes / anexos (Venus): `\\venus\ANEXOS`

### API de facturación

La URL y el token se pueden configurar de dos formas:

1. **Desde la interfaz de la app** (recomendado): en los módulos de Facturación, ID-RIPS y Cargue recepción abre «Conexión con la API» y escribe:
   - URL del servidor: `http://192.168.8.253:3000`
   - Bearer token: el token JWT vigente

   La configuración queda guardada en el almacenamiento local del equipo (`facturacion.config.v1`).

2. **Con un archivo `.env` local** en la raíz del proyecto (ignorado por git):

   ```bash
   cp .env.example .env
   ```

   Luego completa:

   ```dotenv
   VITE_FACTURACION_BASE_URL=http://192.168.8.253:3000
   VITE_FACTURACION_TOKEN=eyJ...
   ```

   Los valores del `.env` se usan como respaldo cuando la app no tiene configuración guardada en ese equipo.

El token debe enviarse sin el prefijo `Bearer` (la app lo agrega automáticamente). Si la API responde `401`, el token venció y hay que reemplazarlo.

### Carpetas compartidas

Los módulos que copian PDFs desde la red tienen un campo para la ruta de origen:

- **Soportes** (Traer soportes, Consultar factura, Descargar soportes): por defecto `\\venus\ANEXOS`; se puede cambiar en la propia app.
- **Factura electrónica** (Consultar factura): por defecto `\\vulcano\facturaelectronica`; también configurable.

Desde la app puedes probar el acceso a la carpeta antes de usarla. El usuario de Windows necesita permisos de lectura sobre esas rutas UNC.

### Otros ajustes dentro de la app

- **Plantillas OCR** (Descargar soportes / Traer soportes): se guardan en el equipo y se pueden exportar/importar como JSON. Los modelos PP-OCRv6 ya van incluidos en el ejecutable; no requieren configuración.
- **Configuración de correo/formatos**: no aplica.
- **Datos locales**: historial de facturas consultadas, plantillas y preferencias quedan en el almacenamiento local de la app.

### API de pruebas (opcional)

Para desarrollo sin la API real:

```bash
pnpm mock-api
```

Queda escuchando en `http://localhost:3000` y acepta cualquier token no vacío (el valor `expired` simula un token vencido). Luego configura esa URL en la app.

## 2. Scripts auxiliares (`new-scripts-to-add/`)

Estos scripts son utilidades de línea de comandos independientes de la app. La IP interna de la API se conserva como valor por defecto, pero **el token se configura localmente** y no está en el repositorio.

### `facturas.js`

Consulta la API por factura y copia los PDFs desde Venus a una carpeta por factura.

Requisitos: Node.js 18+.

Configuración:

- Crea `new-scripts-to-add/facturas.txt` con una factura por línea (o separadas por coma/`;`). Admite `SJP0000782504`, `SJP782504` o `782504`.
- Token (elige una opción):
  - Variable de entorno: `JAYCOM_TOKEN=eyJ...`
  - Archivo `new-scripts-to-add/token.txt` con el token (con o sin `Bearer `).
- Opcionales por variable de entorno:
  - `JAYCOM_BASE` (por defecto `http://192.168.8.253:3000`)
  - `JAYCOM_SHARE` (por defecto `\\venus\ANEXOS`)

Ejecución:

```bash
node new-scripts-to-add/facturas.js
```

Los PDFs se copian en subcarpetas dentro de `new-scripts-to-add/`.

### `ID-RIPS.py`

Consulta masiva de ID-RIPS y genera un Excel con las columnas de servicios.

Requisitos: Python 3 y `openpyxl` (`pip install openpyxl`).

Configuración:

- Coloca el Excel de facturas en la misma carpeta del script (la app elige el `.xlsx`/`.xlsm` más reciente o te pregunta si hay varios).
- Token (elige una opción):
  - Variable de entorno: `JAYCOM_TOKEN=eyJ...`
  - Archivo `new-scripts-to-add/token.txt` con el token (con o sin `Bearer `).

Ejecución:

```bash
python new-scripts-to-add/ID-RIPS.py
```

Genera `ID-RIPS_Resultado_<fecha>.xlsx` junto al script.

### `separar_objeciones.py`

Detecta y separa trámites y recepciones de objeción desde PDFs consolidados.

Requisitos: Python 3, `openpyxl` y `pymupdf` (`pip install openpyxl pymupdf`). No necesita token.

Ejecución:

```bash
python new-scripts-to-add/separar_objeciones.py
# o indicando archivos:
python new-scripts-to-add/separar_objeciones.py glosas.xlsx documentos.pdf salida
```

## 3. Archivos que no se deben subir

Ya están en `.gitignore`:

- `.env`, `.env.local`, `.env.*.local`
- `token.txt` (incluido `new-scripts-to-add/token.txt`)
- `new-scripts-to-add/facturas.txt`
- Salidas e insumos pesados: `salida/`, `*.xlsx`, `*.xlsm`, `*.pdf` dentro de `new-scripts-to-add/`
- `test-data/`, `examples/`, `release/`, `src-tauri/target/`

No subas tokens reales en commits, capturas ni documentación.
