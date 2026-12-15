# -*- coding: utf-8 -*-
"""
ID-RIPS - Consulta masiva de facturas SJP contra la API de radicacion.

Uso:
  1. Coloque este .exe en la misma carpeta del Excel de facturas.
  2. Ejecute el .exe (doble clic).
  3. Detecta automaticamente la columna con valores SJP0000 / SJP.
  4. Consulta la API y genera un Excel de una sola hoja con las columnas
     exactas del array: RAD, FACTURA, FECHA FAC, HC, PACIENTE, ID RIPS,
     CODIGO, CUPS/CUM, DESCRIPCION, CANT, VALOR, VALOR PAC, TOTAL, OID,
     POSITION, FACTURA_CONTENIDO.

Token: define la variable de entorno JAYCOM_TOKEN o crea un archivo
token.txt en la misma carpeta (con o sin la palabra Bearer). No guardes el
token en el repositorio.
"""
import json
import os
import re
import sys
import tempfile
import time
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed

import openpyxl
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.utils import get_column_letter

VERSION = "1.0"

API_BASE = "http://192.168.8.253:3000/api/radicacion/get-id-rips-factura/"

COLS = ["RAD", "FACTURA", "FECHA FAC", "HC", "PACIENTE", "ID RIPS", "CODIGO",
        "CUPS/CUM", "DESCRIPCION", "CANT", "VALOR", "VALOR PAC", "TOTAL",
        "OID", "POSITION", "FACTURA_CONTENIDO"]
ANCHOS = [10, 18, 18, 14, 36, 12, 11, 11, 62, 7, 14, 12, 14, 12, 11, 18]
MONEDA = {10, 11, 12}
CENTRO = {0, 5, 6, 7, 9, 13, 14}
MAX_FILAS = 1048575

SJP_RE = re.compile(r"^SJP\s*\d+", re.IGNORECASE)
FONT_BODY = Font(size=10)
ALIGN_CENTER = Alignment(horizontal="center")
ALIGN_LEFT = Alignment(horizontal="left")


def carpeta_app():
    if getattr(sys, "frozen", False):
        return os.path.dirname(os.path.abspath(sys.executable))
    return os.path.dirname(os.path.abspath(__file__))


def pausar(mensaje="Presione Enter para salir..."):
    try:
        input(mensaje)
    except EOFError:
        pass


def mostrar(msg=""):
    print(msg, flush=True)


def elegir_excel(carpeta):
    candidatos = []
    for nombre in os.listdir(carpeta):
        bajo = nombre.lower()
        if not bajo.endswith((".xlsx", ".xlsm")):
            continue
        if nombre.startswith("~$") or bajo.startswith("id-rips"):
            continue
        if bajo.endswith(".xlsm"):
            pass
        candidatos.append(os.path.join(carpeta, nombre))

    if not candidatos:
        mostrar("No se encontro ningun archivo .xlsx/.xlsm en la carpeta:")
        mostrar("  " + carpeta)
        mostrar("Copie el Excel de facturas junto al .exe y vuelva a ejecutarlo.")
        pausar()
        return None

    candidatos.sort(key=lambda p: os.path.getmtime(p), reverse=True)
    if len(candidatos) == 1:
        return candidatos[0]

    mostrar("Se encontraron varios archivos Excel:")
    for i, ruta in enumerate(candidatos, start=1):
        mostrar(f"  {i}. {os.path.basename(ruta)}")
    try:
        opcion = input(f"Seleccione el numero del archivo [1]: ").strip()
    except EOFError:
        opcion = ""
    if not opcion:
        return candidatos[0]
    try:
        indice = int(opcion) - 1
        if 0 <= indice < len(candidatos):
            return candidatos[indice]
    except ValueError:
        pass
    mostrar("Opcion no valida, se usara el primero.")
    return candidatos[0]


def extraer_facturas(ruta):
    """Recorre todas las hojas y devuelve las facturas de la columna con mas SJP."""
    wb = openpyxl.load_workbook(ruta, data_only=True, read_only=True)
    facturas = []
    vistos = set()
    try:
        for ws in wb.worksheets:
            por_columna = {}
            for fila in ws.iter_rows(values_only=True):
                for indice, valor in enumerate(fila):
                    if not isinstance(valor, str):
                        continue
                    texto = valor.strip()
                    coincidencia = SJP_RE.match(texto)
                    if not coincidencia:
                        continue
                    factura = re.sub(r"\s+", "", coincidencia.group(0)).upper()
                    por_columna.setdefault(indice, []).append(factura)

            if not por_columna:
                continue
            mejor = max(por_columna.items(), key=lambda par: len(par[1]))
            columna = get_column_letter(mejor[0] + 1)
            mostrar(f"  Hoja '{ws.title}': columna {columna} "
                    f"({len(mejor[1])} facturas detectadas)")
            for factura in mejor[1]:
                if factura not in vistos:
                    vistos.add(factura)
                    facturas.append(factura)
    finally:
        wb.close()
    return facturas


def cargar_token(carpeta):
    token = os.environ.get("JAYCOM_TOKEN", "").strip()
    origen = "JAYCOM_TOKEN"
    if not token:
        ruta = os.path.join(carpeta, "token.txt")
        origen = "token.txt"
        if os.path.exists(ruta):
            try:
                with open(ruta, encoding="utf-8") as fh:
                    token = fh.read().strip()
            except Exception as exc:
                mostrar(f"ERROR: no se pudo leer token.txt ({exc}).")
                return ""
    if not token:
        mostrar("ERROR: falta el token de la API.")
        mostrar("Define JAYCOM_TOKEN o crea token.txt junto al script con el token Bearer.")
        return ""
    if not token.lower().startswith("bearer "):
        token = "Bearer " + token
    mostrar(f"Token cargado desde {origen}")
    return token


def consultar(factura, token):
    url = API_BASE + factura
    ultimo = None
    for intento in range(4):
        try:
            req = urllib.request.Request(url, headers={"Authorization": token})
            with urllib.request.urlopen(req, timeout=45) as resp:
                return {
                    "factura": factura,
                    "status": resp.status,
                    "json": json.loads(resp.read().decode("utf-8")),
                }
        except urllib.error.HTTPError as exc:
            ultimo = f"HTTP {exc.code}"
            if exc.code in (401, 403, 404):
                break
            time.sleep(1.5 * (intento + 1))
        except Exception as exc:
            ultimo = str(exc)
            time.sleep(1.5 * (intento + 1))
    return {"factura": factura, "status": 0, "error": ultimo or "desconocido"}


class EscritorExcel:
    """Escribe en una o varias hojas respetando el limite de filas de Excel."""

    def __init__(self, wb):
        self.wb = wb
        self.ws = None
        self.num_hoja = 0
        self.fila_actual = 0
        self.hojas = []
        self.filas_por_hoja = []

    def _nueva_hoja(self):
        self.num_hoja += 1
        nombre = "ID RIPS" if self.num_hoja == 1 else f"ID RIPS {self.num_hoja}"
        self.ws = self.wb.create_sheet(nombre)
        self.ws.freeze_panes = "A2"
        for i, ancho in enumerate(ANCHOS, start=1):
            self.ws.column_dimensions[get_column_letter(i)].width = ancho
        cabecera = []
        for nombre_col in COLS:
            celda = openpyxl.cell.WriteOnlyCell(self.ws)
            celda.value = nombre_col
            celda.font = Font(bold=True, color="FFFFFF", size=10)
            celda.fill = PatternFill("solid", fgColor="1F4E78")
            celda.alignment = Alignment(horizontal="center", vertical="center",
                                        wrap_text=True)
            cabecera.append(celda)
        self.ws.append(cabecera)
        self.fila_actual = 1
        self.hojas.append(self.ws)
        self.filas_por_hoja.append(1)

    def agregar(self, valores):
        if self.ws is None or self.fila_actual >= MAX_FILAS:
            self._nueva_hoja()
        celdas = []
        for i, valor in enumerate(valores):
            celda = openpyxl.cell.WriteOnlyCell(self.ws)
            celda.value = valor
            celda.font = FONT_BODY
            if i in MONEDA:
                celda.number_format = '"$"#,##0'
            if i in CENTRO:
                celda.alignment = ALIGN_CENTER
            else:
                celda.alignment = ALIGN_LEFT
            celdas.append(celda)
        self.ws.append(celdas)
        self.fila_actual += 1
        self.filas_por_hoja[-1] += 1

    def finalizar(self):
        for hoja, filas in zip(self.hojas, self.filas_por_hoja):
            hoja.auto_filter.ref = f"A1:P{filas}"


def main():
    inicio = time.time()
    carpeta = carpeta_app()
    mostrar("=" * 66)
    mostrar(" ID-RIPS - Consulta masiva de facturas SJP")
    mostrar(f" Version {VERSION}")
    mostrar("=" * 66)
    mostrar(f"Carpeta: {carpeta}")
    mostrar("")

    ruta_excel = elegir_excel(carpeta)
    if not ruta_excel:
        return 1
    mostrar(f"Archivo de entrada: {os.path.basename(ruta_excel)}")
    mostrar("Detectando facturas...")
    try:
        facturas = extraer_facturas(ruta_excel)
    except PermissionError:
        mostrar("ERROR: el Excel esta abierto o no se puede leer. Cierrelo e intente de nuevo.")
        pausar()
        return 1
    except Exception as exc:
        mostrar(f"ERROR leyendo el Excel: {exc}")
        pausar()
        return 1

    if not facturas:
        mostrar("No se encontraron valores que empiecen por SJP0000 o SJP.")
        mostrar("Verifique que el Excel tenga la columna de facturas.")
        pausar()
        return 1
    mostrar(f"Facturas unicas a consultar: {len(facturas):,}")
    mostrar("")

    token = cargar_token(carpeta)
    if not token:
        pausar()
        return 1
    tmp_jsonl = os.path.join(tempfile.gettempdir(), f"idrips_{os.getpid()}.jsonl")
    contador = {"ok": 0, "err": 0}
    inicio_api = time.time()

    mostrar("Consultando API...")
    with open(tmp_jsonl, "w", encoding="utf-8") as salida:
        with ThreadPoolExecutor(max_workers=8) as pool:
            futuros = {pool.submit(consultar, f, token): f for f in facturas}
            for i, futuro in enumerate(as_completed(futuros), start=1):
                reg = futuro.result()
                salida.write(json.dumps(reg, ensure_ascii=False) + "\n")
                salida.flush()
                if reg.get("error"):
                    contador["err"] += 1
                else:
                    contador["ok"] += 1
                if i % 250 == 0 or i == len(facturas):
                    transcurrido = time.time() - inicio_api
                    vel = i / transcurrido if transcurrido else 0
                    eta = (len(facturas) - i) / vel if vel else 0
                    mostrar(f"  {i:,}/{len(facturas):,} | ok={contador['ok']:,} "
                            f"err={contador['err']:,} | {vel:.0f}/s | "
                            f"faltan {eta/60:.1f} min")
    mostrar("Consulta terminada.")
    mostrar("")

    # indice de offsets para regenerar en el orden original sin cargar todo
    offsets = {}
    with open(tmp_jsonl, "rb") as fh:
        while True:
            pos = fh.tell()
            linea = fh.readline()
            if not linea:
                break
            try:
                reg = json.loads(linea)
                offsets[reg["factura"]] = (pos, len(linea))
            except Exception:
                pass

    # contar filas para informar y validar
    total_filas = 0
    with open(tmp_jsonl, "rb") as fh:
        for factura in facturas:
            if factura not in offsets:
                total_filas += 1
                continue
            pos, largo = offsets[factura]
            fh.seek(pos)
            reg = json.loads(fh.read(largo))
            arr = ((reg.get("json") or {}).get("data") or {}).get("arr") or []
            total_filas += len(arr) if arr else 1

    mostrar(f"Servicios a escribir en Excel: {total_filas:,}")
    if total_filas > MAX_FILAS:
        mostrar("Aviso: se dividira en varias hojas por el limite de Excel.")
    mostrar("Generando Excel...")

    wb = openpyxl.Workbook(write_only=True)
    escritor = EscritorExcel(wb)
    escritor._nueva_hoja()

    servicios = 0
    con_posicion = 0
    sin_posicion = 0
    valor_total = 0
    errores = 0

    with open(tmp_jsonl, "rb") as fh:
        for n, factura in enumerate(facturas, start=1):
            if factura not in offsets:
                escritor.agregar([None, factura, None, None,
                                  "SIN RESPUESTA DE LA API"] + [None] * 11)
                errores += 1
                continue
            pos, largo = offsets[factura]
            fh.seek(pos)
            reg = json.loads(fh.read(largo))
            if reg.get("error"):
                escritor.agregar([None, factura, None, None,
                                  "ERROR API: " + str(reg["error"])] + [None] * 11)
                errores += 1
                continue
            data = (reg.get("json") or {}).get("data") or {}
            arr = data.get("arr") or []
            if not arr:
                escritor.agregar([None, factura, None, None, "SIN CONTENIDO"] + [None] * 11)
                continue
            resumen = data.get("resumen") or {}
            valor_total += resumen.get("valorFacturas") or 0
            for servicio in arr:
                escritor.agregar([servicio.get(k) for k in COLS])
                servicios += 1
                if servicio.get("POSITION"):
                    con_posicion += 1
                else:
                    sin_posicion += 1
            if n % 1000 == 0:
                mostrar(f"  {n:,}/{len(facturas):,} facturas procesadas "
                        f"({servicios:,} filas)")

    escritor.finalizar()
    marca = time.strftime("%Y%m%d_%H%M%S")
    salida_xlsx = os.path.join(carpeta, f"ID-RIPS_Resultado_{marca}.xlsx")
    try:
        wb.save(salida_xlsx)
    except PermissionError:
        mostrar("ERROR: no se pudo guardar el Excel de salida. "
                "Cierre el archivo si esta abierto.")
        pausar()
        return 1
    finally:
        try:
            os.remove(tmp_jsonl)
        except OSError:
            pass

    mostrar("")
    mostrar("=" * 66)
    mostrar(" PROCESO TERMINADO")
    mostrar("=" * 66)
    mostrar(f"Facturas consultadas : {len(facturas):,}")
    mostrar(f"Errores de API       : {errores:,}")
    mostrar(f"Servicios escritos   : {servicios:,}")
    mostrar(f"  Con posicion       : {con_posicion:,}")
    mostrar(f"  Sin posicion       : {sin_posicion:,}")
    mostrar(f"Valor total facturado: ${valor_total:,.0f}")
    mostrar(f"Tiempo total         : {(time.time()-inicio)/60:.1f} min")
    mostrar("")
    mostrar(f"Archivo generado: {salida_xlsx}")
    mostrar("")
    pausar()
    return 0


if __name__ == "__main__":
    try:
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass
    try:
        sys.exit(main())
    except KeyboardInterrupt:
        mostrar("\nProceso cancelado por el usuario.")
        pausar()
        sys.exit(130)
    except Exception as exc:
        mostrar(f"\nERROR INESPERADO: {exc}")
        import traceback
        traceback.print_exc()
        pausar()
        sys.exit(1)
