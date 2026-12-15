# -*- coding: utf-8 -*-
"""
Separa los documentos de objecion de uno o varios PDF consolidados, generando
un PDF por factura, solo para las facturas que aparecen en el Excel de glosas.

Detecta y separa DOS tipos de documento dentro de los PDF:
  - TRAMITE DE OBJECION
  - RECEPCION DE OBJECION

- Busca automaticamente los Excel (*.xlsx / *.xlsm) y los PDF de la carpeta.
- Si hay varios, muestra un menu para escoger (en PDF se puede escoger "T" = todos).
- La columna de factura NO se busca por nombre: se detecta por regex
  (SJP seguido de 6 a 12 digitos, con o sin ceros) en todas las hojas/celdas.
- El numero se normaliza internamente a 10 digitos: SJP796912 -> SJP0000796912
- Salida: subcarpeta "salida" con un PDF por factura/documento + reporte.

Uso:
    python separar_objeciones.py
    python separar_objeciones.py "glosas.xlsx" "documentos.pdf" "carpeta_salida"
    python separar_objeciones.py --todos          (usa todos los PDF de la carpeta)
"""

import re
import sys
from collections import defaultdict
from datetime import datetime
from pathlib import Path

import openpyxl
import pymupdf

BASE = Path(__file__).resolve().parent
EXCEL_DEFECTO = BASE / "glosas_devoluciones (5).xlsx"
CARPETA_PDFS_DEFECTO = BASE
SALIDA_DEFECTO = BASE / "salida"

EXT_EXCEL = ("*.xlsx", "*.xlsm")
PATRON_FACTURA = re.compile(r"^SJP[\s\-]*0*\d{6,12}$", re.IGNORECASE)
PATRONES_INICIO = (
    ("TRAMITE", re.compile(r"TR[AÁ]MITE\s+DE\s+OBJECI[OÓ]N", re.IGNORECASE)),
    ("RECEPCION", re.compile(r"RECEPCI[OÓ]N\s+DE\s+OBJECI[OÓ]N", re.IGNORECASE)),
)
PATRON_FACTURA_PDF = re.compile(
    r"FACTURA\s*:?\s*(?:N[°º]?\s*)?\s*(SJP[\s\-]*0*\d{6,12})", re.IGNORECASE
)
PATRON_SJP_SUELTO = re.compile(r"SJP[\s\-]*0*\d{6,12}", re.IGNORECASE)
PATRON_PAGINA = re.compile(r"^\s*(\d+)\s*/\s*(\d+)\s*$", re.MULTILINE)


def normalizar(valor):
    """Devuelve 'SJP' + 10 digitos, o None si no es una factura valida."""
    if valor is None:
        return None
    texto = re.sub(r"[\s\-]", "", str(valor)).upper()
    if not PATRON_FACTURA.match(texto):
        return None
    digitos = re.sub(r"\D", "", texto)
    if not 6 <= len(digitos) <= 12:
        return None
    return f"SJP{int(digitos):010d}"


def detectar_tipo_inicio(texto):
    """Devuelve 'TRAMITE', 'RECEPCION' o None si la pagina no inicia un documento."""
    cabecera = texto[:600]
    tipo = None
    for nombre, patron in PATRONES_INICIO:
        if patron.search(cabecera):
            tipo = nombre
            break
    if not tipo:
        return None

    # Si la cabecera trae numeracion "n/total", solo la pagina 1 inicia documento.
    # Asi se evita cortar de nuevo si el titulo se repite en las paginas siguientes.
    lineas = "\n".join(texto.splitlines()[:6])
    m = PATRON_PAGINA.search(lineas)
    if m and m.group(1) != "1":
        return None
    return tipo


def _tamano(ruta):
    try:
        return f"{ruta.stat().st_size / 1024 / 1024:6.2f} MB"
    except OSError:
        return "   ?    "


def _fecha(ruta):
    try:
        return datetime.fromtimestamp(ruta.stat().st_mtime).strftime("%Y-%m-%d %H:%M")
    except OSError:
        return "?"


def _es_archivo_temporal(ruta):
    return ruta.name.startswith("~$") or ruta.name.startswith(".")


def buscar_excels(carpeta, salida):
    vistos = []
    for patron in EXT_EXCEL:
        for ruta in sorted(carpeta.glob(patron)):
            if salida in ruta.parents or _es_archivo_temporal(ruta):
                continue
            if ruta not in vistos:
                vistos.append(ruta)
    return vistos


def buscar_pdfs(carpeta, salida):
    return [
        ruta
        for ruta in sorted(carpeta.glob("*.pdf"))
        if salida not in ruta.parents and not _es_archivo_temporal(ruta)
    ]


def escoger(candidatos, que, permitir_todos=False, defecto=None, forzar=False):
    """Muestra menu numerado y devuelve la lista elegida."""
    if len(candidatos) == 1 and not forzar:
        print(f"  {que}: {candidatos[0].name} (unico encontrado)")
        return candidatos
    if len(candidatos) > 1:
        print(f"\nSe encontraron {len(candidatos)} archivos {que}:")
    for i, ruta in enumerate(candidatos, start=1):
        print(f"  [{i}] {ruta.name}  ({_tamano(ruta)}, {_fecha(ruta)})")
    if permitir_todos:
        print("  [T] Todos los PDF de la lista")

    if not sys.stdin.isatty():
        elegidos = candidatos if permitir_todos else [defecto or candidatos[0]]
        print(f"  -> Sin consola interactiva, se usan: {', '.join(p.name for p in elegidos)}")
        return elegidos

    while True:
        try:
            respuesta = input("Elige (ej. 1 o 1,3" + (" o T" if permitir_todos else "") + "): ").strip()
        except (EOFError, KeyboardInterrupt):
            print("\nCancelado.")
            sys.exit(1)
        if not respuesta:
            if defecto:
                print(f"  -> Se usa por defecto: {defecto.name}")
                return [defecto]
            continue
        if permitir_todos and respuesta.lower() in ("t", "todo", "todos", "*"):
            return candidatos
        indices = []
        for parte in re.split(r"[,;\s]+", respuesta):
            if not parte:
                continue
            if not parte.isdigit() or not 1 <= int(parte) <= len(candidatos):
                indices = []
                break
            indices.append(int(parte) - 1)
        if indices:
            return [candidatos[i] for i in dict.fromkeys(indices)]
        print("  Opcion no valida, intenta de nuevo.")


def leer_facturas_excel(ruta):
    """Detecta por regex todas las facturas del Excel, en cualquier hoja/columna."""
    wb = openpyxl.load_workbook(ruta, data_only=True, read_only=True)
    facturas = {}
    for ws in wb.worksheets:
        for fila in ws.iter_rows(values_only=True):
            for valor in fila:
                if not isinstance(valor, str):
                    continue
                clave = normalizar(valor)
                if not clave:
                    continue
                actual = facturas.get(clave)
                largo = len(re.sub(r"\D", "", valor))
                if actual is None or largo > actual["largo"]:
                    facturas[clave] = {
                        "original": valor.strip(),
                        "hoja": ws.title,
                        "largo": largo,
                    }
    wb.close()
    return facturas


def indexar_pdfs(rutas):
    """Devuelve una lista de documentos detectados.

    Cada documento es un diccionario con: pdf, inicio, fin, factura y tipo
    (TRAMITE o RECEPCION).
    """
    documentos = []
    for pdf in rutas:
        doc = pymupdf.open(pdf)
        try:
            inicios = []
            for i, pagina in enumerate(doc):
                tipo = detectar_tipo_inicio(pagina.get_text())
                if tipo:
                    inicios.append((i, tipo))
            if not inicios:
                print(f"  [aviso] {pdf.name}: no se detectaron tramites ni recepciones de objecion.")
                continue

            for n, (inicio, tipo) in enumerate(inicios):
                siguiente = inicios[n + 1][0] if n + 1 < len(inicios) else doc.page_count
                crudo = None
                # La factura suele estar en la cabecera; si no, se busca en las
                # primeras paginas del mismo documento.
                for j in range(inicio, min(siguiente, inicio + 3)):
                    texto = doc[j].get_text()
                    m = PATRON_FACTURA_PDF.search(texto) or PATRON_SJP_SUELTO.search(texto)
                    if m:
                        crudo = m.group(1) if m.groups() else m.group(0)
                        break
                documentos.append(
                    {
                        "pdf": pdf,
                        "inicio": inicio,
                        "fin": siguiente,
                        "factura": normalizar(crudo),
                        "tipo": tipo,
                    }
                )
        finally:
            doc.close()
    return documentos


def main():
    argumentos = [a for a in sys.argv[1:] if not a.startswith("--")]
    usar_todos = "--todos" in sys.argv[1:]
    forzar_menu = "--menu" in sys.argv[1:]

    excel_arg = Path(argumentos[0]) if len(argumentos) > 0 else None
    pdfs_arg = Path(argumentos[1]) if len(argumentos) > 1 else None
    salida = Path(argumentos[2]) if len(argumentos) > 2 else SALIDA_DEFECTO
    salida.mkdir(parents=True, exist_ok=True)

    print("Buscando archivos en la carpeta...")
    if excel_arg:
        exceles = [excel_arg]
    else:
        exceles = buscar_excels(CARPETA_PDFS_DEFECTO, salida)
        if not exceles:
            print("  [error] No hay archivos .xlsx/.xlsm en la carpeta.")
            sys.exit(1)
        if EXCEL_DEFECTO in exceles:
            # el nombre por defecto tiene prioridad como opcion sugerida
            exceles = [EXCEL_DEFECTO] + [e for e in exceles if e != EXCEL_DEFECTO]

    excel = escoger(
        exceles,
        "Excel",
        defecto=EXCEL_DEFECTO if EXCEL_DEFECTO.exists() else None,
        forzar=forzar_menu,
    )[0]

    if pdfs_arg:
        pdfs = [pdfs_arg]
    else:
        pdfs = buscar_pdfs(CARPETA_PDFS_DEFECTO, salida)
        if not pdfs:
            print("  [error] No hay archivos .pdf en la carpeta.")
            sys.exit(1)
        pdfs = pdfs if usar_todos else escoger(pdfs, "PDF", permitir_todos=True, forzar=forzar_menu)

    print(f"\nExcel     : {excel.name}")
    print(f"PDFs ({len(pdfs)}): {', '.join(p.name for p in pdfs)}")
    print(f"Salida    : {salida}\n")

    print("Leyendo facturas del Excel...")
    facturas_excel = leer_facturas_excel(excel)
    print(f"  Facturas unicas detectadas: {len(facturas_excel)}")

    print("\nIndexando tramites y recepciones en los PDF...")
    documentos = indexar_pdfs(pdfs)
    total_tramites = sum(1 for d in documentos if d["tipo"] == "TRAMITE")
    total_recepciones = sum(1 for d in documentos if d["tipo"] == "RECEPCION")
    print(f"  Documentos encontrados: {len(documentos)}")
    print(f"    - Tramites de objecion   : {total_tramites}")
    print(f"    - Recepciones de objecion: {total_recepciones}")
    sin_factura = sum(1 for d in documentos if not d["factura"])
    if sin_factura:
        print(f"  Sin factura identificada: {sin_factura}")

    por_factura = defaultdict(list)
    for doc in documentos:
        if doc["factura"] and doc["factura"] in facturas_excel:
            por_factura[doc["factura"]].append(doc)

    print(f"\nGenerando PDFs ({len(por_factura)} facturas del Excel con documento)...")
    generados = 0
    archivos_generados = []
    for factura in sorted(por_factura):
        grupos = por_factura[factura]
        total_por_tipo = defaultdict(int)
        for doc in grupos:
            total_por_tipo[doc["tipo"]] += 1
        usados_por_tipo = defaultdict(int)

        for doc in grupos:
            if len(grupos) == 1:
                nombre = f"{factura}.pdf"
            else:
                usados_por_tipo[doc["tipo"]] += 1
                nombre = f"{factura}_{doc['tipo']}"
                if total_por_tipo[doc["tipo"]] > 1:
                    nombre += f"_{usados_por_tipo[doc['tipo']]}"
                nombre += ".pdf"

            destino = salida / nombre
            origen = pymupdf.open(doc["pdf"])
            nuevo = pymupdf.open()
            nuevo.insert_pdf(origen, from_page=doc["inicio"], to_page=doc["fin"] - 1)
            asunto = (
                "Tramite de objecion"
                if doc["tipo"] == "TRAMITE"
                else "Recepcion de objecion"
            )
            nuevo.set_metadata({"title": factura, "subject": asunto})
            nuevo.save(destino, garbage=4, deflate=True)
            nuevo.close()
            origen.close()
            generados += 1
            archivos_generados.append((nombre, doc))

    faltantes = sorted(set(facturas_excel) - set(por_factura))
    sobrantes = sorted({d["factura"] for d in documentos if d["factura"]} - set(facturas_excel))

    reporte = salida / "_REPORTE.txt"
    with open(reporte, "w", encoding="utf-8") as fh:
        fh.write("REPORTE DE SEPARACION DE TRAMITES Y RECEPCIONES DE OBJECION\n")
        fh.write("=" * 65 + "\n")
        fh.write(f"Excel                    : {excel.name}\n")
        fh.write(f"PDFs procesados          : {', '.join(p.name for p in pdfs)}\n")
        fh.write(f"Facturas unicas en Excel : {len(facturas_excel)}\n")
        fh.write(f"Documentos en PDF        : {len(documentos)}\n")
        fh.write(f"  - Tramites de objecion : {total_tramites}\n")
        fh.write(f"  - Recepciones          : {total_recepciones}\n")
        fh.write(f"Facturas con PDF generado: {len(por_factura)}\n")
        fh.write(f"Archivos PDF generados   : {generados}\n")
        fh.write(f"Facturas del Excel SIN documento (tramite/recepcion) en el PDF: {len(faltantes)}\n")
        if faltantes:
            fh.write("\n--- FACTURAS DEL EXCEL SIN DOCUMENTO EN EL PDF ---\n")
            for factura in faltantes:
                fh.write(f"{factura}\n")
        if archivos_generados:
            fh.write("\n--- ARCHIVOS GENERADOS ---\n")
            for nombre, doc in archivos_generados:
                fh.write(f"{nombre}  ({doc['tipo']})\n")
        if sobrantes:
            fh.write(f"\n--- DOCUMENTOS DEL PDF QUE NO ESTAN EN EL EXCEL: {len(sobrantes)} ---\n")
            for factura in sobrantes:
                fh.write(f"{factura}  (no se genero archivo)\n")

    print(f"\nListo: {generados} PDFs en {salida}")
    print(f"Facturas del Excel sin documento en el PDF: {len(faltantes)} (ver {reporte.name})")


if __name__ == "__main__":
    main()
