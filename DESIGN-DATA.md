# Diseño de datos — Office Manager

> Documento de propuesta visual y de interacción centrado en la información que muestran las estaciones de facturación, soportes y RIPS.
> Complementa a [`DESIGN.md`](./DESIGN.md): **DESIGN.md define la carcasa** (materiales, tipografía, teclas, lámparas); este documento define **cómo se organiza la data dentro de esa carcasa**.

---

## 0. Resumen

Hoy las estaciones críticas abren con formularios y sólo después muestran datos. En `Descargar soportes`, la primera factura aparece tras ~600 px de configuración (API, Excel, carpeta, plantilla OCR y destino). En `Traer soportes`, `Consultar factura` e `ID-RIPS` ocurre lo mismo.

La propuesta invierte esa relación:

1. **La factura es la unidad de trabajo.** La estación abre con la lista o el buscador.
2. **Un solo patrón de tres paneles:** lista → documento → inspector.
3. **Un solo vocabulario de estado** para toda la app.
4. **La configuración vive en chips/popovers**, no en secciones apiladas.
5. **“Ver soportes” es el panel central**, no un visor dentro de una fila.
6. **RIPS muestra primero qué está mal** y después los 16 campos.

---

## 1. Inventario de datos

| Estación | Entidad | Datos disponibles | Decisión principal | Volumen |
|---|---|---|---|---|
| Descargar soportes | Factura del Excel de glosas | Número, variantes, filas de origen, ingreso, archivos, tamaño, estado, versión organizada, secciones OCR, avisos | Resolver varios archivos; conservar original u organizado | 10–1.000 |
| Traer soportes | Factura + paciente | Número, variantes, paciente, EPS, ingreso, archivos temporales, tamaño, origen, errores | Seleccionar PDFs y guardarlos | 10–500 |
| Consultar factura | Una factura | Número, paciente, EPS, ingreso, contrato, valor, fecha, HC, RAD, factura electrónica, soportes | Revisar, guardar copia, unir, organizar | 1 |
| ID-RIPS | Factura + servicios | Factura, RAD, paciente, fecha, 16 campos por servicio, estado, motivo, valor total | Encontrar problemas y exportar | 100–10.000 servicios |
| Visor | Documento | PDF/XLSX, páginas, texto, búsqueda | Leer, buscar, editar, guardar | 1–20 documentos |

**Datos que nunca deben competir por la atención:** rutas completas, `planCode`, `pathElec`, `OID`, `FACTURA_CONTENIDO`, regex, JSON de plantillas. Van al inspector o a “Detalles técnicos”.

---

## 2. Diagnóstico

### 2.1 Configuración antes que datos
`DescargarSoportesView.tsx:1744-1890` apila API, Excel, carpeta, plantilla y destino. `TraerSoportesView.tsx:594-670`, `ConsultarFacturaView.tsx:339-362` e `IdRipsView.tsx:369-446` repiten el patrón.

### 2.2 Tres interfaces para la misma entidad
- Tarjetas o tabla expandible en Descargar.
- Acordeón con visor incrustado en Traer.
- Ficha con panel de soportes en Consultar.

### 2.3 “Ver soportes” escondido y pesado
`MiniPdf` renderiza todas las páginas dentro de una fila de tabla; `SoportesFiles` mete un `PdfViewer` completo en un panel de 520 px. Hay scroll anidado y se pierde el contexto de la factura.

### 2.4 RIPS como hoja de cálculo
El detalle tiene 16 columnas y `min-w-[1500px]`. Las columnas importantes no están fijas ni priorizadas; el motivo del estado se trunca y el modal tapa la lista.

### 2.5 Estados fragmentados
`OK`, `Listo`, `Revisar`, `Organizado`, `Con soporte`, `Varios`, `Fallas`, `Parcial`, `Sin radicar`, `Sin ID RIPS`, `Sin contenido`, `No existe`. Cada pantalla inventa su vocabulario.

### 2.6 Destructivo como primario
“Aplicar y borrar los sobrantes” es una tecla ámbar y “Reemplazar por organizados” no pide confirmación. Las acciones de fila son iconos sin texto.

### 2.7 Ruido visual
Placas, lámparas, franjas y textos de 9 px en todas partes. La identidad funciona en la carcasa; las tablas necesitan superficies más calmadas.

### 2.8 Pérdida de contexto
Al abrir un PDF desaparece la factura: no se ve paciente, EPS, número ni origen.

---

## 3. Principios

1. **Data primero:** abrir con lista/buscador, no con configuración.
2. **Una factura, un contexto:** identidad siempre visible.
3. **Lista → detalle → inspector:** un scroll por panel.
4. **Progresión:** factura → archivos → páginas → OCR → metadatos.
5. **Estado único:** un componente, un vocabulario.
6. **Acción siguiente visible:** la barra inferior dice qué toca.
7. **Destructivo ≠ primario:** rojo, confirmación y backup por defecto.
8. **Números legibles:** `$ 1.246.300`, `10/09/2026`, `18/24`, `2,4 MB`.
9. **Técnico bajo demanda.**
10. **Densidad de herramienta:** filas de 36 px, etiquetas de 10 px, cifras tabulares.

---

## 4. Arquitectura de información

### 4.1 Shell de estación

```
┌──────────────────────────────────────────────────────────────────────────────┐
│ FASCIA 56  Office Manager   ● Listo   LibreOffice   Local    [Documentos]    │
├──────────────┬───────────────────────────────────────────────────────────────┤
│ RIEL 240     │ CABECERA 52   Descargar soportes                              │
│              │ [Excel: glosas.xlsx ▾] [Destino: …] [Plantilla: Nueva EPS ▾] │
│ PDF          ├───────────────────────────────────────────────────────────────┤
│ Excel        │ TOOLBAR 44   [Buscar factura…] [Todas 128] [Fallas 3] [⚙]    │
│ Devoluciones ├──────────────────┬──────────────────────────────┬─────────────┤
│ Facturación  │ LISTA 320–340    │ DOCUMENTO                    │ INSPECTOR   │
│ Herramientas │ ┌──────────────┐ │ ┌──────────────────────────┐ │ 300         │
│              │ │✓ SJP…2504    │ │ │ SJP…2504   ● Listo       │ │ Resumen     │
│              │ │  ING 5960745 │ │ │ [Soportes 3] [Organizado]│ │ Secciones   │
│              │ │  3 arch · 2MB│ │ ├──────────────────────────┤ │ Avisos      │
│              │ │  ⚠ 1 aviso   │ │ │  [rail páginas] [PDF]    │ │ Origen      │
│              │ └──────────────┘ │ │                          │ │ Actividad   │
├──────────────┴──────────────────┴──────────────────────────────┴─────────────┤
│ ACCIÓN 56   ● 12/128   ▓▓▓▓▓░░░░   [Organizar OCR (12)]   [Resolver varios]  │
└──────────────────────────────────────────────────────────────────────────────┘
```

**Medidas**

- Riel 240 px (colapsa a 64 px).
- Lista 320 px a 1280; 340 px a ≥1440.
- Inspector 300 px a ≥1500; por debajo, drawer de 320 px.
- Un solo scroll por panel; barra de acción fija.
- Fondo de datos `#0d1014`; controles `#1b2026`; borde `#3a424c`.

**Regla:** si no caben tres paneles, se sacrifica el inspector, nunca la lista ni el documento.

### 4.2 Fila de factura (56 px)

```
[✓]  SJP0000782504            ● Listo            3 arch · 2,4 MB
     ING 5960745 · $1.246.300                     ⚠ 1 aviso
```

- Checkbox 16 px con área de clic de 32 px.
- Número en Barlow Condensed 700, 14 px, tabular.
- Estado: pill con punto + texto, 10 px.
- Borde izquierdo de 2 px con color de estado, no fondo completo.
- Un solo `⚠` con tooltip resumido.

### 4.3 Barra de identidad (56 px)

```
SJP0000782504 [copiar]   ● Listo    ING 5960745    $1.246.300
PACIENTE · NUEVA EPS · Contrato 02_VCEVN… · 10/09/2026     [Venus] [Vulcano]
```

- En Descargar no hay paciente/EPS: se muestran ingreso, archivos y origen “Excel”.
- La ruta completa vive en el inspector, 10 px, truncada al medio.

### 4.4 Pestañas de factura

`Soportes (3)` · `Organizado` · `RIPS` · `Datos` · `Actividad`

- `Organizado` sólo si existe.
- `RIPS` sólo si hay consulta o carpeta RIPS.
- `Actividad` es el historial: descarga, OCR, unión, guardado, errores.

---

## 5. Estados canónicos

| Estado | Cuándo | Color | Ejemplo |
|---|---|---|---|
| `pendiente` | Sin procesar | Acero | En espera |
| `en-curso` | Descargando/consultando/organizando | Azul | Descargando… |
| `listo` | Un archivo, sin decisiones pendientes | Verde | Listo |
| `revisar` | Varios archivos, avisos o decisión pendiente | Ámbar | Por revisar |
| `organizado` | Existe versión OCR aprobada | Verde con borde | Organizado |
| `error` | Falló la operación | Rojo | Error · reintentar |
| `sin-datos` | No hay PDFs o no existe | Gris | Sin PDFs |

**Derivación (nunca se guarda a mano):**

```
error > en-curso > revisar > organizado > listo > pendiente
```

Para RIPS: `Correcta` (verde), `Parcial` (ámbar), `Sin radicar` (rojo), `Sin ID RIPS` (rojo con borde), `Sin contenido` (ámbar con borde), `No existe` (gris), `Error` (rojo).

---

## 6. Componentes

| Componente | Medida | Contenido | Estados |
|---|---|---|---|
| `InvoiceRow` | 56 px | Checkbox, número, estado, ingreso/valor, archivos, aviso | default, hover, selected, error, disabled |
| `InvoiceIdentity` | 56 px | Número, copiar, estado, ingreso, valor, paciente/EPS, origen | normal, loading, error |
| `StatusPill` | 20 px | Punto + texto | 7 estados |
| `FileRail` | 280 px | Miniatura 44×56, nombre, tamaño, badge, checkbox | normal, active, selected, missing |
| `DocumentCanvas` | flexible | Página, rail, zoom, búsqueda | loading, error, empty, comparing |
| `SectionSummary` | 32 px | Nombre, `3/3`, ✓/✗, “ver páginas” | ok, missing, optional |
| `WarningCard` | auto | Severidad, mensaje, página, acción | warning, error |
| `RipsCoverage` | 28 px | Barra 5 segmentos, `18/24`, `6 sin ID` | ok, parcial, crítico |
| `RipsServiceRow` | 40 px | Descripción, ID, POSITION, cantidad, valor | ok, sin ID, no aplicado |
| `ActionBar` | 56 px | Estado, progreso, primaria, secundarias | idle, running, done, error |
| `InspectorSection` | auto | Título 10 px, contenido, acción | collapsed/expanded |

---

## 7. Pantallas

### 7.1 Descargar soportes

**Antes:** cinco paneles → progreso → tarjetas/tabla.

**Después**

1. Cabecera con chips: `Excel: glosas.xlsx ▾`, `Hoja ▾`, `Destino ▾`, `Plantilla ▾`. Cada chip abre un popover.
2. Toolbar: búsqueda, filtros, contador.
3. Lista + detalle + inspector.
4. Barra inferior contextual:
   - sin datos: `[Cargar Excel]`;
   - descargado: `[Organizar OCR (12)]` + `[Resolver varios (3)]`;
   - factura seleccionada: acciones de esa factura.
5. Duplicadas se marca en la fila y se explica en el inspector; no es una tabla aparte.

### 7.2 Ver soportes

```
┌ SJP0000782504 · ● Listo · 3 archivos · 2,4 MB ────────── [Comparar] [⤢] ─┐
│ ┌ ARCHIVOS 280 ─────┐ ┌ DOCUMENTO ─────────────────────────┐ ┌ INSPECTOR ┐│
│ │ [✓] thumb Original│ │ [1][2][3][4]   100%  [−][+] [🔍]  │ │ SECCIONES ││
│ │ SJP…2504.pdf      │ │ ┌─────────────────────────────────┐ │ │ Autori.3/3││
│ │ 2,1 MB · Venus    │ │ │                                 │ │ │ Estado 1/1││
│ │ [✓] thumb Original│ │ │        página del PDF           │ │ │ Descart. 4││
│ │ SJP…2504_2.pdf    │ │ │                                 │ │ │ AVISOS 1  ││
│ │ 0,3 MB · Venus    │ │ └─────────────────────────────────┘ │ │ Pág. 2    ││
│ │ [ ] thumb Organiz.│ │                                     │ │ Origen    ││
│ │ SJP…2504-org.pdf  │ │                                     │ │ Actividad ││
│ └────────────────────┘ └────────────────────────────────────┘ └───────────┘│
│ [Quedarme con esta]  [Unir 2 seleccionadas]  [Abrir en visor]  [⋯]         │
└────────────────────────────────────────────────────────────────────────────┘
```

- Rail de archivos siempre visible.
- Documento página a página, no todas renderizadas.
- Inspector con secciones OCR y avisos.
- Barra inferior según selección.

**Modo comparar**

```
┌ ORIGINAL · 6 páginas ─────────────┬ ORGANIZADO · 4 páginas ──────────────┐
│ [1][2][3][4][5][6]                │ [1][2][3][4]                         │
│ ┌───────────────────────────────┐ │ ┌──────────────────────────────────┐ │
│ │        página original        │ │ │        página organizada         │ │
│ └───────────────────────────────┘ │ └──────────────────────────────────┘ │
│ ✓ Autorizaciones (3)              │ ✓ Autorizaciones (3)                 │
│ ✓ Estado (1)                      │ ✓ Estado (1)                         │
│ ✗ Trámite (1) · ✗ Duplicada (1)   │                                      │
├───────────────────────────────────┴──────────────────────────────────────┤
│ [Conservar original]   [Quedarme con la organizada]   [Editar páginas]    │
└──────────────────────────────────────────────────────────────────────────┘
```

- Scroll sincronizado.
- Chips por página: `Conservada`, `Descartada · Trámite`, `Descartada · Duplicada`.
- Antes de aplicar: “Se conservarán 4 de 6 páginas; 2 archivos irán a la papelera”, con backup activado.

**Resolver varios archivos**

```
┌ ¿QUÉ HACER CON ESTOS 3 ARCHIVOS? ─────────────────────────────────────────┐
│ ( ) Unir todos en uno        → SJP0000782504.pdf (9 páginas)              │
│ (•) Quedarme con uno         → elige cuál: [miniatura] [miniatura]        │
│ ( ) Elegir varios y unir     → marca el orden: [1] [2] [3]                │
│                                                                           │
│ Resultado: SJP0000782504.pdf · 4 páginas · 1,8 MB                         │
│ [Cancelar]                         [Aplicar y mover sobrantes a papelera] │
└───────────────────────────────────────────────────────────────────────────┘
```

### 7.3 Traer soportes

- La entrada (Excel/TXT/pegar) es un drawer colapsable; la lista manda.
- Lista con checkbox, estado y conteo; al seleccionar, el centro muestra sus PDFs.
- Guardado en inspector de 3 pasos: `Destino` → `Formato` → `Guardar`.
- Resumen sticky: `12 archivos · 8 facturas · 34 MB`.
- Barra inferior: `[Guardar 12 archivos]`.

### 7.4 Consultar factura

- Buscador arriba con historial en chips; foco automático.
- Al resolver: identidad + tabs `Factura`, `Soportes`, `RIPS`, `Datos`.
- `Factura`: miniatura grande, metadatos, “Guardar copia”.
- `Soportes`: mismo patrón de Ver soportes.
- `Datos`: paciente, EPS, contrato, ingreso, valor, fecha, HC, RAD, `pathElec`, con copiar por campo.
- API y rutas en popover `⚙`.

### 7.5 ID-RIPS

**Resumen**

```
┌ ID-RIPS ─────────────────────────────────────────────────────────────────────┐
│ [Buscar factura, paciente o RAD…]  [Todas][Correctas][Parciales][Problemas] │
│ ┌ 128 ────┐ ┌ 96 ─────┐ ┌ 18 ────┐ ┌ 8 ──────┐ ┌ 6 ─────┐  [Descargar Excel]│
│ │Total    │ │Correctas│ │Parcial │ │Sin radic│ │Sin ID  │                   │
│ └─────────┘ └─────────┘ └────────┘ └─────────┘ └────────┘                   │
│ ▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓░░░░  distribución de estados                      │
├──────────────────────────────────────────────────────────────────────────────┤
│ Factura / RAD     Paciente        Fecha      Serv.  Cobertura        Valor   │
│ SJP0000782504     NOMBRE…         10/09/26   24     ▓▓▓▓▓░ 18/24     $1,2M  │
│ RAD 39929                                          6 sin ID         ● Parcial│
└──────────────────────────────────────────────────────────────────────────────┘
```

- `Cobertura` reemplaza “Sin aplicar” y “Sin ID RIPS”.
- 4 KPIs grandes + leyenda; no siete cajas iguales.
- Borde izquierdo rojo si hay servicios sin aplicar; ámbar si falta ID.

**Detalle (drawer)**

```
┌ LISTA (contexto) ─────────────┬ DETALLE RIPS ────────────────────────────────┐
│ …                             │ SJP0000782504 · PACIENTE… · ● Parcial       │
│ ▸ SJP…2504                    │ 24 servicios · 18 aplicados · $1.246.300    │
│   SJP…2505                    │ [Buscar…] [Solo problemas 6] [POSITION] [ID]│
│                               │ ┌──────────────────────────────────────────┐│
│                               │ │ DESCRIPCIÓN            ID RIPS  POS.  $  ││
│                               │ │ Consulta de…           ✓ 12345  ✓ OK   …  ││
│                               │ │ Procedimiento…         —        ✗ NO   …  ││
│                               │ │ ▸ CUPS · OID · HC · RAD · FACTURA_CONT.  ││
│                               │ └──────────────────────────────────────────┘│
└───────────────────────────────┴──────────────────────────────────────────────┘
```

- Drawer 62 %, lista visible detrás, `Esc` para cerrar.
- Columnas fijas: `DESCRIPCIÓN`, `ID RIPS`, `POSITION`, `CANT`, `VALOR`, `TOTAL`.
- Campos técnicos al expandir la fila.
- `POSITION` e `ID RIPS` como badges: `✓ Aplicado`, `✗ No aplicado`, `— Sin ID`.
- Exportar: `Todo`, `Filtrado`, `Seleccionado`.

**Pestaña RIPS en la factura:** estado ID-RIPS, aplicados/total, acceso a PDFs de la carpeta RIPS de Vulcano y acción “Consultar ID-RIPS”.

### 7.6 Visor

- Cabecera con factura, paciente, origen y “Volver a la factura”.
- Toolbar: `3 / 24`, zoom, ajustar, rotar, buscar `3 de 12`, capa de texto, OCR.
- Rail de miniaturas opcional.

---

## 8. Reglas de presentación

| Dato | Formato | Dónde |
|---|---|---|
| Factura | `SJP0000782504` mono 13 px, copiable | Lista/identidad |
| Factura secundaria | `782504` en tooltip | Identidad |
| Dinero | `$ 1.246.300` (`Intl.NumberFormat("es-CO")`), derecha, tabular | RIPS/identidad |
| Fecha | `10/09/2026` en tablas; `10 sep 2026` en fichas | Lista/identidad |
| Conteo | `18/24`, `3 arch`, `12 facturas` | Cobertura/listas |
| Tamaño | `2,4 MB` | Archivos |
| Ruta | Inspector, 10 px mono, truncada al medio | Inspector |
| Estado | Pill + texto; nunca sólo color | Toda la app |
| Aviso | Icono + texto + página; 3 visibles + “ver todos” | Inspector |
| Técnico | `false`, `planCode`, `pathElec` bajo “Detalles técnicos” | Inspector |

**Errores:** título corto, causa en una línea, `Reintentar`, `Ver detalle técnico` colapsable. Nunca `String(e)` crudo.

---

## 9. Responsive y accesibilidad

| Ancho | Layout |
|---|---|
| ≥1500 | Lista 340 + documento + inspector 300 |
| 1200–1499 | Lista 320 + documento; inspector drawer |
| 900–1199 | Lista 280 + documento; filtros en menú |
| <900 | Una columna con tabs Lista / Documento / Inspector |

- Foco de 2 px; `↑/↓`, `Enter`, `Espacio`, `Esc`, `Ctrl+F`.
- Filas seleccionables con teclado; checkbox con etiqueta.
- `aria-live="polite"` para progreso y resultado.
- Objetivos táctiles 32–44 px (hoy hay iconos de 28).
- `prefers-reduced-motion`.
- Contraste ≥4.5:1; estado siempre con texto.

---

## 10. Tokens

```css
:root {
  --data-bg: #0d1014;
  --data-surface: #14181d;
  --data-row: #1b2026;
  --data-row-hover: #232a31;
  --data-border: #3a424c;
  --data-text: #e6eaee;
  --data-muted: #9aa3ad;

  --status-ok: #43c47a;
  --status-warn: #dcb13a;
  --status-danger: #e5484d;
  --status-info: #4aa8e0;
  --status-idle: #5c656f;

  --selection: #4aa8e0;   /* nunca ámbar */
  --focus: #f5a623;

  --row-h: 36px;
  --row-h-comfy: 44px;
  --list-row-h: 56px;
}
```

**Regla de color:** ámbar sólo para la tecla primaria y la operación en curso. Filtros activos y selección usan acero o azul. Rojo sólo para error/destructivo. Verde sólo para éxito/listo.

---

## 11. Mapa de implementación

```
src/components/data/
  InvoiceList.tsx
  InvoiceRow.tsx
  InvoiceIdentity.tsx
  StatusPill.tsx
  FileRail.tsx
  DocumentCanvas.tsx
  SectionSummary.tsx
  WarningCard.tsx
  ActionBar.tsx
  Inspector.tsx
  RipsCoverage.tsx
  RipsServiceTable.tsx

src/lib/
  status.ts        # estados canónicos + derivación
  format.ts        # money, date, bytes, invoice
  factura-view.ts  # modelo InvoiceView

src/hooks/
  useFacturaWorkspace.ts

src/views/facturas/
  FacturasStation.tsx
  DescargarSoportesPanel.tsx
  TraerSoportesPanel.tsx
  ConsultarFacturaPanel.tsx
  VerSoportes.tsx
  RipsPanel.tsx
```

**Reutilización:** `SoportesFiles` se parte en `FileRail` + `DocumentCanvas`; `MiniPdf` se elimina y se usa `DocumentCanvas`. `IdRipsView` mantiene su lógica y cambia sólo la presentación.

**Modelo propuesto:**

```ts
type InvoiceStatus =
  | "pendiente" | "en-curso" | "listo" | "revisar"
  | "organizado" | "error" | "sin-datos";

type InvoiceView = {
  id: string;
  numero: string;
  key: string;
  variants: string[];
  source: "excel" | "carpeta" | "manual" | "api";
  info?: FacturaInfo;
  files: SupportFile[];
  organized?: OrganizedSupport;
  rips?: RipsSummary;
  warnings: Warning[];
  activity: ActivityEntry[];
};
```

---

## 12. Plan por fases

| Fase | Trabajo | Esfuerzo |
|---|---|---|
| 0 | Tokens, `StatusPill`, `InvoiceRow`, `ActionBar`, `InspectorSection` | 3–5 días |
| 1 | `FacturaWorkspace`: lista + identidad + tabs + inspector | 1 semana |
| 2 | Ver soportes: `FileRail` + `DocumentCanvas` + comparar + resolución múltiple | 1–1,5 semanas |
| 3 | Descargar soportes sobre el workspace | 1 semana |
| 4 | Traer + Consultar factura | 1 semana |
| 5 | ID-RIPS: resumen, drawer, tabla priorizada | 1–1,5 semanas |
| 6 | Visor con contexto + accesibilidad + responsive | 1 semana |

**Quick wins (1–2 días):** unificar estados, mover configuración a popovers, barra sticky, filtros sin ámbar, formatear dinero/fechas, drawer en RIPS, ocultar rutas del camino principal.

---

## 13. Métricas

- Tiempo hasta ver la primera factura.
- Clics para resolver una factura con varios archivos.
- % de acciones destructivas con confirmación y backup (100 %).
- Tiempo para encontrar un servicio con problema en RIPS.
- Errores “archivo no encontrado” por carreras OCR/descarga/reintento.
- Uso del modo comparar frente a “quedarme con uno”.
- Abandono tras un error con reintento visible.

---

## 14. Decisiones abiertas

1. ¿Se unifican `Traer soportes` y `Consultar factura` en una sola estación “Facturas” con modo `Una / Varias`?
2. ¿La pestaña `RIPS` debe mostrar también los PDFs de la carpeta RIPS de Vulcano, o sólo el estado ID-RIPS?
3. ¿“Actividad” se guarda en disco (historial entre sesiones) o sólo en memoria?
4. ¿La papelera de archivos debe ser del sistema o una carpeta `.papelera` dentro del destino?
5. ¿Se permite comparar más de dos versiones de un soporte a la vez?

---

## 15. Estado de implementación

**Implementado en esta iteración**

- `src/lib/format.ts`: dinero, fechas, porcentajes y números de factura.
- `src/components/data/StatusPill.tsx`, `ActionBar.tsx`, `RipsCoverage.tsx`, `InspectorSection.tsx`.
- Tokens `info-*` y variantes `selected` / `danger` de `Key`; el ámbar deja de usarse para filtros y selección.
- **ID-RIPS**: configuración plegable, 5 métricas, barra de distribución, tabla con `Cobertura`, estado y drawer de servicios con filtros (`Solo problemas`, `Sin ID`, `No aplicados`) y filas expandibles.
- **Traer soportes**: configuración plegable, encabezados de columna, conteos por filtro y `StatusPill` por factura.
- **Consultar factura**: conexión y carpetas plegables.
- **Descargar soportes**: configuración plegable, filtros en azul, acciones destructivas en rojo y confirmación con resumen de archivos afectados.
- **ErrorBoundary** por estación y `aria-live` en el toast.

**Pendiente para completar el diseño**

- Workspace de tres paneles real en Descargar/Traer (lista + documento + inspector).
- Extraer `FileRail`/`DocumentCanvas` de `SoportesFiles` y eliminar el `MiniPdf` duplicado.
- Pestaña `RIPS` y `Actividad` dentro de la factura.
- Reemplazo masivo con papelera/backup y deshacer.
- Focus trap, teclado en drag-and-drop y virtualización de listas.
- Tests de UI/E2E y CI.

---

## 16. Mockups

Fuente editable (HTML/CSS con los tokens del `DESIGN.md`):

- [`mockups.html#s1`](./docs/mockups/mockups.html#s1) — Descargar soportes: lista + documento + inspector.
- [`mockups.html#s2`](./docs/mockups/mockups.html#s2) — Ver soportes: comparación original / organizado.
- [`mockups.html#s3`](./docs/mockups/mockups.html#s3) — ID-RIPS: resumen + drawer de servicios.

**Ver en local**

```bash
node tools/serve-mockups.mjs
# http://127.0.0.1:8765/docs/mockups/mockups.html
```

**Generar los PNG** (Edge/Chrome headless, 1440×900)

```bash
# terminal 1
node tools/serve-mockups.mjs
# terminal 2
node tools/capture-mockups.mjs
# salida: docs/mockups/captures/01-facturas-descargar.png, 02-ver-soportes.png, 03-id-rips.png
```

La URL acepta `?screen=1`, `?screen=2` o `?screen=3` para ver una sola pantalla.
