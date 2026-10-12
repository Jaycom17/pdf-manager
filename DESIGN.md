---
name: Office Manager
description: Panel de control de oficina para PDF y Excel, 100% local.
colors:
  amber-lamp: "#f5a623"
  amber-deep: "#b47520"
  amber-key: "#f0991f"
  amber-key-hi: "#ffd178"
  amber-edge: "#ffd27f"
  amber-edge-hi: "#ffe0a0"
  amber-seat: "#7a4d08"
  amber-ink: "#1c1405"
  readout-amber: "#f5c469"
  lamp-green: "#43c47a"
  lamp-red: "#e5484d"
  lamp-blue: "#4aa8e0"
  hazard-yellow: "#dcb13a"
  chassis-ground: "#0d1014"
  chassis-1000: "#06080b"
  chassis-900: "#1b2026"
  chassis-800: "#262d35"
  chassis-700: "#3a424c"
  steel-600: "#5c656f"
  steel-500: "#4c5560"
  steel-key: "#333b44"
  steel-key-edge: "#454e58"
  gasket: "#2f353d"
  slot-amber: "#14100a"
  plate-ivory: "#d3ccb9"
  ink: "#e6eaee"
  ink-soft: "#dfe4ea"
  ghost-ink: "#c3cad2"
  mute: "#9aa3ad"
  mute-deep: "#687079"
  relief-45: "rgba(0, 0, 0, 0.45)"
  relief-50: "rgba(0, 0, 0, 0.5)"
  relief-55: "rgba(0, 0, 0, 0.55)"
  relief-70: "rgba(0, 0, 0, 0.7)"
  highlight-55: "rgba(255, 255, 255, 0.55)"
typography:
  micro:
    fontFamily: "Barlow Condensed, Barlow, sans-serif"
    fontSize: "10px"
    fontWeight: 600
    letterSpacing: "0.14em"
  label:
    fontFamily: "Barlow Condensed, Barlow, sans-serif"
    fontSize: "11px"
    fontWeight: 600
    letterSpacing: "0.14em"
  small:
    fontFamily: "Barlow, ui-sans-serif, system-ui, sans-serif"
    fontSize: "13px"
    fontWeight: 400
    lineHeight: 1.45
  title:
    fontFamily: "Barlow Condensed, Barlow, sans-serif"
    fontSize: "16px"
    fontWeight: 700
    letterSpacing: "0.1em"
  body:
    fontFamily: "Barlow, ui-sans-serif, system-ui, sans-serif"
    fontSize: "15px"
    fontWeight: 400
    lineHeight: 1.5
  field:
    fontFamily: "Barlow, ui-sans-serif, system-ui, sans-serif"
    fontSize: "0.85rem"
    fontWeight: 400
  key:
    fontFamily: "Barlow, ui-sans-serif, system-ui, sans-serif"
    fontSize: "0.8rem"
    fontWeight: 600
  key-small:
    fontFamily: "Barlow, ui-sans-serif, system-ui, sans-serif"
    fontSize: "0.72rem"
    fontWeight: 600
  data:
    fontFamily: "Barlow Condensed, Barlow, sans-serif"
    fontSize: "16px"
    fontWeight: 700
    letterSpacing: "0.06em"
rounded:
  xs: "6px"
  sm: "7px"
  field: "8px"
  md: "9px"
  well: "10px"
  slot: "10px"
  lg: "12px"
  pill: "9999px"
spacing:
  xs: "6px"
  sm: "10px"
  md: "16px"
  lg: "24px"
components:
  button-primary:
    backgroundColor: "{colors.amber-lamp}"
    textColor: "{colors.chassis-ground}"
    rounded: "{rounded.md}"
    padding: "10px 20px"
  button-primary-hover:
    backgroundColor: "#ffc65e"
    textColor: "{colors.chassis-ground}"
  button-key:
    backgroundColor: "{colors.chassis-800}"
    textColor: "{colors.ink}"
    rounded: "{rounded.md}"
    padding: "9px 14px"
  button-ghost:
    backgroundColor: "#00000000"
    textColor: "{colors.plate-ivory}"
    rounded: "{rounded.md}"
    padding: "6px 10px"
  input-field:
    backgroundColor: "#0f1318"
    textColor: "{colors.ink}"
    rounded: "8px"
    padding: "8px 10px"
  slot-drop:
    backgroundColor: "#0f1318"
    textColor: "{colors.ink}"
    rounded: "{rounded.slot}"
    padding: "64px 32px"
  lamp:
    backgroundColor: "{colors.lamp-green}"
    size: "9px"
    rounded: "9999px"
---

# Design System: Office Manager

## Overview

**Creative North Star: "El Panel de Control"**

La aplicación es una máquina de oficina con estaciones. Cada módulo es una estación con su lámpara de estado, su ranura de entrada y una única tecla de arranque. La superficie es chapa de acero cepillado; los rótulos están grabados en placas de latón marfil; el color saturado es una lámpara encendida, nunca decoración. La persona que llega entiende en un vistazo dónde entra el material y qué produce la estación.

El mundo rechaza explícitamente la disposición por defecto de la categoría —barra lateral genérica con paneles de tarjetas flotantes— y el mundo visual anterior (slate azulado con acento sky), que queda como anti-referencia. La expresión nunca puede ocultar la tarea, el estado, ni un control familiar: es una herramienta de trabajo, no un tablero de exhibición.

La densidad es la de una herramienta: se muestra la información necesaria en el momento necesario, con los controles avanzados fuera del camino por defecto.

**Key Characteristics:**
- Fascia de acero con junta y tornillos; superficies hundidas para el contenido.
- Rótulos en mayúsculas grabadas, con cifras tabulares.
- Ámbar sólo como estado encendido y tecla de arranque.
- Una sola tecla primaria por estación, anclada abajo.
- Todo cambio de estado se ve y se lee.

## Colors

Paleta de instrumento: acero neutro como materia, y color reservado para el estado.

### Primary
- **Ámbar de lámpara** (#f5a623): tecla de arranque, lámpara de operación en curso, indicador de foco. Es el único color cálido saturado del sistema.
- **Ámbar profundo** (#b47520): extremo oscuro de la tecla primaria; el borde que asienta la tecla contra la chapa.

### Secondary (estados)
- **Verde de lámpara** (#43c47a): operación lista o completada con éxito.
- **Rojo de lámpara** (#e5484d): fallo, error, acción destructiva.
- **Azul de lámpara** (#4aa8e0): información y pasos guiados.
- **Amarillo de peligro** (#dcb13a): franja de aviso; acompaña a un mensaje, nunca lo reemplaza.

### Neutral
- **Tierra del chasis** (#0d1014): fondo de la aplicación.
- **Acero 900** (#1b2026) / **Acero 800** (#262d35): paneles y teclas.
- **Acero 700** (#3a424c): bordes, ranuras, separadores.
- **Acero 600** (#5c656f): bordes activos y hover.
- **Marfil de placa** (#d3ccb9): rótulos grabados, etiquetas de campo.
- **Tinta** (#e6eaee): texto principal.
- **Gris apagado** (#9aa3ad): texto secundario (≥4.5:1 sobre acero 950).

### Named Rules
**The Lit-Lamp Rule.** El ámbar sólo aparece en elementos encendidos: la tecla primaria, la lámpara de estado y el indicador de foco. Si un elemento no expresa estado, es acero.

**The Hazard Rule.** Los avisos llevan franja de peligro además de la lámpara. Nunca se comunica un aviso sólo por color.

## Typography

**Display Font:** Barlow Condensed (con Barlow, sans-serif)
**Body Font:** Barlow (con ui-sans-serif, system-ui, sans-serif)
**Label/Mono Font:** Barlow Condensed para rótulos y cifras; monoespaciada del sistema sólo para código y datos pegados (regex, listas de facturas).

**Character:** Una grotesca de trabajo con una condensada para rótulos grabados. Sin pareja decorativa: la voz es funcional, con mayúsculas espaciadas para lo que iría grabado en metal y cifras tabulares para todo conteo.

### Hierarchy
- **Title** (700, 16px, 1.15, letter-spacing 0.1em, mayúsculas): nombre de la estación y rótulos de sección.
- **Body** (400, 15px, 1.5): textos, ayudas y contenido de tabla. Medida de prosa 65–75ch.
- **Data** (700 condensed, 16px, tabular-nums, letter-spacing 0.06em): conteos, números de página, progreso.
- **Label** (600 condensed, 11px, letter-spacing 0.14em, mayúsculas): etiquetas de campo, nombres de estación en el riel, rótulos de placa.

### Named Rules
**The Engraved-Label Rule.** Todo rótulo pequeño va en mayúsculas espaciadas con sombra de grabado. Las cifras siempre tabulares. Ningún texto de interfaz en fuente de sistema como voz de display.

## Layout

Modelo de máquina: franja superior (fascia, 56px) con nombre de estación, estado de dependencias y sello local; debajo, riel de estaciones de 240px a la izquierda (colapsa a barra horizontal bajo 768px) y el área de estación, que ocupa el resto con `padding` de 12px. La cabecera de estación es una placa con el nombre, una descripción de una línea y sus acciones. El cuerpo de la estación hace scroll; la barra de arranque queda anclada abajo (panel plano con la tecla primaria y una lámpara de resultado).

Densidad de herramienta: grupos apretados, separación generosa entre secciones, más espacio arriba de un rótulo que debajo. Ritmo de espaciado en pasos de 6 / 10 / 16 / 24px. Responsive estructural: el riel cambia de forma, no la tipografía.

## Elevation & Depth

Sistema de materiales, no de sombras. La profundidad se construye con biseles y superficies hundidas: la fascia lleva un realce superior de 1px y una junta inferior; los paneles llevan realce superior y sombra interior inferior; el contenido vive en áreas hundidas (`.well`) con sombra interior. La elevación es estructural y de bajo contraste, como chapa remachada. No hay sombras difusas flotantes salvo la sombra ambiental mínima bajo paneles y la sombra dura de 2px que asienta las teclas.

### Shadow Vocabulary
- **Tecla asentada** (`inset 0 1px 0 rgba(255,255,255,0.10), 0 2px 0 #0e1115`): relieve por defecto de una tecla.
- **Superficie hundida** (`inset 0 2px 7px rgba(0,0,0,0.55)`): ranuras de entrada y áreas de contenido.
- **Panel** (`inset 0 1px 0 rgba(255,255,255,0.05), 0 12px 26px -20px #000`): sombra ambiental mínima, nunca flotante.

### Named Rules
**The Plate-Not-Card Rule.** Los contenedores son placas atornilladas o ranuras, no tarjetas flotantes. Radios contenidos (9–12px), borde de 1px o bisel; nunca radio grande con sombra amplia.

## Shapes

Forma de instrumento: esquinas contenidas (7–12px), bordes de 1px en acero, formas rectangulares con radios suaves. La tecla tiene relieve físico (gradiente vertical, borde claro, borde inferior duro) y se hunde al pulsar. La ranura de entrada es un rectángulo biselado con borde discontinuo y sombra interior. Las lámparas son círculos perfectos de 7–12px con halo encendido. La franja de peligro es una banda de rayas a 45°.

## Components

### Buttons
- **Shape:** esquinas de 9px, relieve de tecla con borde inferior oscuro de 2px.
- **Primary:** fondo ámbar con degradado (#ffc65e → #f0991f), texto oscuro (#1c1405), 10px 20px. Una sola por estación.
- **Hover / Focus:** el degradado se aclara; al pulsar la tecla se hunde 1px y pierde su sombra dura; foco con anillo ámbar de 2px.
- **Secondary (tecla) / Ghost:** tecla de acero (#333b44 → #232930) para acciones normales; variante fantasma para acciones de fila e icono.

### Cards / Containers
- **Corner Style:** 12px en paneles, 10px en superficies planas y hundidas.
- **Background:** paneles en degradado acero 800→900; contenido en tierra de chasis.
- **Shadow Strategy:** realce superior + sombra interior inferior; sombra ambiental mínima (ver Elevation).
- **Border:** 1px acero 700.
- **Internal Padding:** 16px.

### Inputs / Fields
- **Style:** fondo #0f1318, borde 1px acero 700, radio 8px, texto de tinta.
- **Focus:** borde ámbar + halo de 3px al 18% de ámbar.
- **Disabled:** texto apagado sobre fondo más plano. El selector lleva chevron dibujado; la casilla usa acento marfil de placa.

### Navigation
- **Style, estados:** riel de 240px con rótulos de bahía (PDF, Excel, Nueva EPS, Facturación) y teclas de estación con lámpara. La estación activa es una placa de acero más clara con su lámpara encendida en ámbar y el icono en ámbar; el resto en gris. Buscador de tarea arriba. Bajo 768px el riel colapsa a una barra horizontal desplazable.

### Drop Slot
- **Descripción:** la ranura de entrada de material. Rectángulo biselado con borde discontinuo, icono en círculo, título en placa, ayuda y una lámpara que se enciende al arrastrar. Al arrastrar pasa a borde sólido ámbar con halo.

### Result Strip
- **Descripción:** barra de arranque y prueba. Anclada abajo: lámpara de estado, mensaje (en curso / hecho / error / instrucción), tecla primaria de arranque y, al terminar, la ruta generada con su tecla de abrir carpeta.

## Do's and Don'ts

### Do:
- **Do** usar una sola tecla primaria ámbar por estación, anclada en la barra inferior.
- **Do** mostrar el estado con lámpara más texto: la lámpara nunca sustituye al texto.
- **Do** usar el área hundida (`.well`) para tablas, listas y resultados, y las placas para el resto.
- **Do** poner los rótulos en mayúsculas espaciadas condensadas y las cifras en tabulares.
- **Do** mantener al menos 4.5:1 de contraste en texto secundario sobre tierra de chasis.
- **Do** dejar las acciones de carga (abrir/añadir) como teclas de acero, no ámbar.

### Don't:
- **Don't** poner un rótulo tipo cejilla encima de un título (nada de «ESTACIÓN ACTIVA» sobre el nombre; el título carga su propio peso).
- **Don't** usar el ámbar en elementos que no sean estado encendido: selecciones y fondos inactivos son de acero.
- **Don't** introducir sombras difusas flotantes ni tarjetas de gran radio; el contenedor es placa o ranura.
- **Don't** usar texto en degradado, vidrio decorativo, ni emoji como iconos.
- **Don't** mostrar jerga (regex, grupos de captura) en el camino por defecto; vive bajo «Personalizado».
- **Don't** apilar varias teclas ámbar en la misma estación.
