import { useMemo, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import {
  FileDown,
  FileSpreadsheet,
  FolderOpen,
  Loader2,
  Save,
  Trash2,
} from "lucide-react";
import { DataTable } from "../components/ExcelTable";
import { DragOverlay, DropArea, DropHint } from "../components/ExcelDrop";
import {
  FieldLabel,
  Key,
  Lamp,
  Plate,
  Readout,
  StationTitle,
  Toast,
} from "../components/panel";
import { fileName, uid } from "../lib/pdf";
import { openInViewer } from "../lib/viewer";
import { useExcelFileDrop } from "../lib/useExcelFileDrop";
import { listPdfs } from "../lib/nuevaeps";
import {
  buildAdresFileName,
  exportAdresPdfs,
  facturaKey,
  listAdresSheets,
  parseFacturas,
  readAdresSheet,
  type AdresExportSummary,
  type AdresSheetInfo,
  type AdresTable,
  type FacturaNameFormat,
} from "../lib/adres";

type ExcelItem = {
  id: string;
  path: string;
  name: string;
  sheets: AdresSheetInfo[];
  sheetName: string;
};

type PreviewRow = {
  factura: string;
  encontrada: string;
  filas: number;
  found: boolean;
};

const ADRES_FILTERS = [{ name: "Excel", extensions: ["xlsx", "xlsm"] }];

const FORMAT_LABEL: Record<FacturaNameFormat, string> = {
  original: "Tal como está en el Excel",
  digitos: "Solo dígitos",
  ceros: "SJP + 10 dígitos",
};

export function AdresView() {
  const [excel, setExcel] = useState<ExcelItem | null>(null);
  const [table, setTable] = useState<AdresTable | null>(null);
  const [headerRow, setHeaderRow] = useState(1);
  const [invoiceColumn, setInvoiceColumn] = useState<number | null>(null);
  const [facturasText, setFacturasText] = useState("");
  const [namePattern, setNamePattern] = useState("epicrisis-{factura}-81900");
  const [facturaFormat, setFacturaFormat] = useState<FacturaNameFormat>("original");
  const [outputDir, setOutputDir] = useState("");
  const [notaDir, setNotaDir] = useState("");
  const [soportesDir, setSoportesDir] = useState("");
  const [notaCount, setNotaCount] = useState<number | null>(null);
  const [soportesCount, setSoportesCount] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [summary, setSummary] = useState<AdresExportSummary | null>(null);
  const [error, setError] = useState("");

  const facturas = useMemo(() => parseFacturas(facturasText), [facturasText]);

  const preview = useMemo<PreviewRow[]>(() => {
    const byKey = new Map<string, { filas: number; encontrada: string }>();
    if (table && invoiceColumn != null) {
      for (const row of table.rows) {
        const raw = (row[invoiceColumn] ?? "").trim();
        if (!raw) continue;
        const key = facturaKey(raw);
        const current = byKey.get(key);
        if (current) current.filas += 1;
        else byKey.set(key, { filas: 1, encontrada: raw });
      }
    }
    return facturas.map((factura) => {
      const match = byKey.get(facturaKey(factura));
      return {
        factura,
        encontrada: match?.encontrada ?? "",
        filas: match?.filas ?? 0,
        found: Boolean(match),
      };
    });
  }, [facturas, table, invoiceColumn]);

  const totalRows = preview.reduce((sum, row) => sum + row.filas, 0);
  const foundCount = preview.filter((row) => row.found).length;
  const missingCount = preview.length - foundCount;
  const firstInvoice = preview.find((row) => row.found) ?? preview[0];
  const namePreview = firstInvoice
    ? `${buildAdresFileName(
        namePattern,
        firstInvoice.encontrada || firstInvoice.factura,
        facturaFormat,
      )}.pdf`
    : "";

  async function loadSheet(item: ExcelItem, sheetName: string, sheets = item.sheets) {
    setError("");
    try {
      const data = await readAdresSheet(item.path, sheetName);
      const info = sheets.find((sheet) => sheet.name === sheetName);
      setTable(data);
      setHeaderRow(data.headerRow);
      setInvoiceColumn(info?.invoiceColumn ?? data.invoiceColumn);
      setExcel({ ...item, sheets, sheetName });
      setSummary(null);
    } catch (e) {
      setError(String(e));
    }
  }

  async function loadExcel(paths: string[]) {
    setError("");
    const path = paths[0];
    if (!path) return;
    if (!/\.(xlsx|xlsm)$/i.test(path)) {
      setError("ADRES necesita un archivo .xlsx o .xlsm para conservar el formato original.");
      return;
    }
    try {
      const sheets = await listAdresSheets(path);
      if (sheets.length === 0) {
        setError("El archivo no tiene hojas legibles.");
        return;
      }
      const selected = sheets.find((sheet) => sheet.invoiceColumn != null) ?? sheets[0];
      const item: ExcelItem = {
        id: uid(),
        path,
        name: fileName(path),
        sheets,
        sheetName: selected.name,
      };
      setExcel(item);
      setSummary(null);
      await loadSheet(item, selected.name, sheets);
    } catch (e) {
      setError(String(e));
    }
  }

  async function browseExcel() {
    const selected = await open({ multiple: false, filters: ADRES_FILTERS });
    if (!selected || Array.isArray(selected)) return;
    await loadExcel([selected]);
  }

  async function chooseOutputDir() {
    const selected = await open({ directory: true, multiple: false });
    if (!selected || Array.isArray(selected)) return;
    setOutputDir(selected);
  }

  async function chooseAttachmentDir(target: "nota" | "soportes") {
    setError("");
    const selected = await open({ directory: true, multiple: false });
    if (!selected || Array.isArray(selected)) return;
    try {
      const files = await listPdfs(selected);
      if (target === "nota") {
        setNotaDir(selected);
        setNotaCount(files.length);
      } else {
        setSoportesDir(selected);
        setSoportesCount(files.length);
      }
    } catch (e) {
      setError(String(e));
    }
  }

  function clearAttachmentDir(target: "nota" | "soportes") {
    if (target === "nota") {
      setNotaDir("");
      setNotaCount(null);
    } else {
      setSoportesDir("");
      setSoportesCount(null);
    }
  }

  async function exportPdfs() {
    setError("");
    if (!excel || !table) {
      setError("Carga el archivo Excel de ADRES.");
      return;
    }
    if (invoiceColumn == null) {
      setError("Elige la columna «Número Factura».");
      return;
    }
    if (facturas.length === 0) {
      setError("Pega al menos una factura en el listado.");
      return;
    }

    let dir = outputDir;
    if (!dir) {
      const selected = await open({ directory: true, multiple: false });
      if (!selected || Array.isArray(selected)) return;
      dir = selected;
      setOutputDir(dir);
    }

    setBusy(true);
    setSummary(null);
    try {
      const result = await exportAdresPdfs({
        path: excel.path,
        sheet: excel.sheetName,
        headerRow,
        invoiceColumn,
        facturas,
        outputDir: dir,
        namePattern,
        facturaFormat,
        notaCreditoDir: notaDir,
        soportesDir,
      });
      setSummary(result);
      if (result.results.every((item) => !item.ok)) {
        setError("No se pudo generar ningún PDF. Revisa el detalle de los resultados.");
      }
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }

  const { isDragging, activeZone } = useExcelFileDrop((paths) => {
    void loadExcel(paths);
  });

  const lamp = busy
    ? "amber"
    : error
      ? "red"
      : summary
        ? summary.missing.length > 0
          ? "amber"
          : "green"
        : excel
          ? "green"
          : "idle";

  return (
    <div className="flex h-full min-h-0 flex-col">
      <DragOverlay visible={isDragging} />

      <StationTitle
        icon={<FileDown className="h-5 w-5" />}
        name="ADRES"
        description="epicrisis: filtra por factura y exporta cada vista del Excel a PDF"
        lamp={lamp}
      >
        {busy && <Loader2 className="spinner h-4 w-4 text-sky-400" />}
      </StationTitle>

      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
        <section className="panel-flat p-4">
          <div className="mb-3 flex items-start justify-between gap-3">
            <div>
              <Plate>1. Excel de ADRES</Plate>
              <p className="mt-1 text-xs text-slate-400">
                Como el paquete de epicrisis: la app detecta la fila de encabezados y la columna
                «Número Factura». El PDF conserva el formato original con LibreOffice u Office; sin
                ellos se genera una tabla interna.
              </p>
            </div>
            {excel && (
              <Key
                size="sm"
                variant="ghost"
                onClick={() => {
                  setExcel(null);
                  setTable(null);
                  setInvoiceColumn(null);
                  setSummary(null);
                }}
              >
                <Trash2 className="h-3.5 w-3.5" /> Quitar
              </Key>
            )}
          </div>

          <DropArea id="adres-excel" active={activeZone === "adres-excel"} dragging={isDragging}>
            {!excel ? (
              <DropHint
                icon={<FileSpreadsheet className="h-6 w-6" />}
                title="PAQUETE ADRES.xlsx"
                hint="Excel de epicrisis/glosas con la columna «Número Factura»."
                actionLabel="Seleccionar"
                onAction={browseExcel}
              />
            ) : (
              <div className="space-y-3">
                <div className="well flex flex-wrap items-center gap-3 p-3">
                  <FileSpreadsheet className="h-4 w-4 shrink-0 text-sky-300" />
                  <span className="min-w-0 flex-1 truncate text-sm font-semibold text-slate-100">
                    {excel.name}
                  </span>
                  <div className="w-56 shrink-0">
                    <select
                      className="field"
                      value={excel.sheetName}
                      onChange={(e) => void loadSheet(excel, e.target.value)}
                    >
                      {excel.sheets.map((sheet) => (
                        <option key={sheet.name} value={sheet.name}>
                          {sheet.name} ({sheet.rowCount} filas)
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="flex flex-wrap items-end gap-3">
                  <label className="flex min-w-64 flex-1 flex-col">
                    <FieldLabel>Columna de factura</FieldLabel>
                    <select
                      className="field"
                      value={invoiceColumn ?? ""}
                      onChange={(e) => {
                        setInvoiceColumn(e.target.value === "" ? null : Number(e.target.value));
                        setSummary(null);
                      }}
                    >
                      <option value="">— Elegir columna —</option>
                      {(table?.headers ?? excel.sheets.find((s) => s.name === excel.sheetName)?.headers ?? []).map(
                        (header, index) => (
                          <option key={`${header}-${index}`} value={index}>
                            {header}
                          </option>
                        ),
                      )}
                    </select>
                  </label>
                  <Readout value={headerRow} label="fila de encabezado" />
                  {table && <Readout value={table.rowCount} label="filas de datos" />}
                </div>

                {invoiceColumn != null && (
                  <p className="text-[11px] text-slate-500">
                    Se filtrará por la columna{" "}
                    <span className="text-slate-300">
                      «{table?.headers[invoiceColumn] ?? `Columna ${invoiceColumn + 1}`}»
                    </span>
                    . La comparación ignora el prefijo SJP y los ceros a la izquierda.
                  </p>
                )}
              </div>
            )}
          </DropArea>
        </section>

        <div className="grid gap-3 lg:grid-cols-2">
          <section className="panel-flat p-4">
            <div className="mb-3">
              <Plate>2. Listado de facturas</Plate>
              <p className="mt-1 text-xs text-slate-400">
                Una factura por línea. También puedes pegarlas separadas por espacios, comas o
                punto y coma.
              </p>
            </div>
            <div className="relative">
              <textarea
                value={facturasText}
                onChange={(e) => {
                  setFacturasText(e.target.value);
                  setSummary(null);
                }}
                rows={10}
                placeholder={"SJP274425\nSJP373856\nSJP384739"}
                className="field pb-6 font-mono leading-relaxed"
              />
              <span className="pointer-events-none absolute bottom-1.5 right-2 rounded bg-slate-950/80 px-1 text-[10px] tabular-nums text-slate-500">
                {facturas.length} factura(s)
              </span>
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-3">
              <Readout value={foundCount} label="con datos" />
              <Readout value={missingCount} label="sin datos" />
              <Readout value={totalRows} label="filas a exportar" />
            </div>
          </section>

          <section className="panel-flat p-4">
            <div className="mb-3">
              <Plate>3. Nombre y salida</Plate>
              <p className="mt-1 text-xs text-slate-400">
                Usa <code className="text-sky-300">{"{factura}"}</code> donde quieras el número de
                factura.
              </p>
            </div>

            <label className="flex flex-col">
              <FieldLabel>Patrón del archivo</FieldLabel>
              <input
                value={namePattern}
                onChange={(e) => {
                  setNamePattern(e.target.value);
                  setSummary(null);
                }}
                placeholder="epicrisis-{factura}-81900"
                className="field font-mono"
              />
            </label>

            <label className="mt-3 flex flex-col">
              <FieldLabel>Formato de la factura en el nombre</FieldLabel>
              <select
                className="field"
                value={facturaFormat}
                onChange={(e) => {
                  setFacturaFormat(e.target.value as FacturaNameFormat);
                  setSummary(null);
                }}
              >
                {(Object.keys(FORMAT_LABEL) as FacturaNameFormat[]).map((format) => (
                  <option key={format} value={format}>
                    {FORMAT_LABEL[format]}
                  </option>
                ))}
              </select>
            </label>

            <div className="well mt-3 p-3">
              <FieldLabel>Vista previa</FieldLabel>
              <code className="block truncate text-xs text-sky-300" title={namePreview}>
                {namePreview || "—"}
              </code>
            </div>

            <div className="mt-3 flex flex-wrap items-center gap-2">
              <Key onClick={chooseOutputDir}>
                <FolderOpen className="h-3.5 w-3.5" /> Carpeta de salida
              </Key>
              <code
                className="min-w-0 flex-1 truncate rounded bg-slate-950 px-1.5 py-0.5 text-[11px] text-slate-300"
                title={outputDir}
              >
                {outputDir || "Se pedirá al exportar"}
              </code>
            </div>
          </section>
        </div>

        <section className="panel-flat p-4">
          <div className="mb-3">
            <Plate>4. Adjuntos por factura (opcional)</Plate>
            <p className="mt-1 text-xs text-slate-400">
              Orden final de cada PDF:{" "}
              <span className="text-slate-200">exportado → nota crédito → otros soportes</span>. El
              nombre del PDF exportado no cambia. Los adjuntos se buscan por los dígitos de la
              factura en el nombre del archivo.
            </p>
          </div>

          <div className="grid gap-3 lg:grid-cols-2">
            <div className="well p-3">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="text-sm font-semibold text-slate-100">Nota crédito</span>
                  <p className="mt-0.5 text-[11px] text-slate-500">
                    Se anexa después del PDF exportado.
                  </p>
                </div>
                {notaCount != null && <Readout value={notaCount} label="PDF(s)" />}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Key onClick={() => void chooseAttachmentDir("nota")}>
                  <FolderOpen className="h-3.5 w-3.5" /> Elegir carpeta
                </Key>
                {notaDir && (
                  <Key variant="ghost" size="sm" onClick={() => clearAttachmentDir("nota")}>
                    <Trash2 className="h-3.5 w-3.5" /> Quitar
                  </Key>
                )}
                <code
                  className="min-w-0 flex-1 truncate rounded bg-slate-950 px-1.5 py-0.5 text-[11px] text-slate-300"
                  title={notaDir}
                >
                  {notaDir || "Sin carpeta"}
                </code>
              </div>
            </div>

            <div className="well p-3">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="text-sm font-semibold text-slate-100">Otros soportes</span>
                  <p className="mt-0.5 text-[11px] text-slate-500">
                    Solo se lee el nombre: <code>sjp123456</code>,{" "}
                    <code>sjp123456-1</code>, <code>sjp123456-2</code>… Se anexan después de la
                    nota crédito y en orden numérico.
                  </p>
                </div>
                {soportesCount != null && <Readout value={soportesCount} label="PDF(s)" />}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Key onClick={() => void chooseAttachmentDir("soportes")}>
                  <FolderOpen className="h-3.5 w-3.5" /> Elegir carpeta
                </Key>
                {soportesDir && (
                  <Key variant="ghost" size="sm" onClick={() => clearAttachmentDir("soportes")}>
                    <Trash2 className="h-3.5 w-3.5" /> Quitar
                  </Key>
                )}
                <code
                  className="min-w-0 flex-1 truncate rounded bg-slate-950 px-1.5 py-0.5 text-[11px] text-slate-300"
                  title={soportesDir}
                >
                  {soportesDir || "Sin carpeta"}
                </code>
              </div>
            </div>
          </div>
        </section>

        {preview.length > 0 && (
          <section className="panel-flat p-4">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div>
                <Plate>Vista previa del filtro</Plate>
                <p className="mt-1 text-xs text-slate-400">
                  Se generará un PDF por cada factura encontrada.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <Lamp tone="green" size="sm" />
                <Readout value={foundCount} label="listas" />
                <Lamp tone={missingCount > 0 ? "red" : "idle"} size="sm" />
                <Readout value={missingCount} label="sin datos" />
              </div>
            </div>
            <DataTable
              headers={["Factura", "Factura en Excel", "Filas", "Estado"]}
              rows={preview.map((row) => [
                row.factura,
                row.encontrada,
                String(row.filas),
                row.found ? "Lista para exportar" : "Sin filas en el Excel",
              ])}
              emptyText="Pega facturas para ver el filtro."
            />
          </section>
        )}

        {summary && (
          <section className="panel-flat p-4">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div>
                <Plate>Resultado</Plate>
                <p className="mt-1 text-xs text-slate-400">
                  {summary.results.filter((item) => item.ok).length} PDF(s) generado(s)
                  {summary.missing.length > 0
                    ? ` · ${summary.missing.length} factura(s) sin datos`
                    : ""}
                  .
                </p>
              </div>
              <Readout value={summary.results.filter((item) => item.ok).length} label="PDF(s)" />
            </div>
            <DataTable
              headers={["Factura", "Filas", "Nota crédito", "Soportes", "Estado", "Archivo"]}
              rows={summary.results.map((item) => [
                item.facturaEncontrada || item.factura,
                String(item.filas),
                String(item.notas),
                String(item.soportes),
                item.message,
                item.path ? fileName(item.path) : "",
              ])}
              emptyText="No se generaron PDFs."
            />
            {summary.results.some((item) => item.ok && item.path) && (
              <ul className="mt-3 max-h-64 space-y-1.5 overflow-y-auto text-xs">
                {summary.results
                  .filter((item) => item.path)
                  .map((item) => (
                    <li key={`${item.factura}-${item.path}`} className="flex items-center gap-2">
                      <Key variant="ghost" size="sm" onClick={() => revealItemInDir(item.path!)}>
                        Abrir carpeta
                      </Key>
                      <Key variant="ghost" size="sm" onClick={() => openInViewer(item.path!)}>
                        Ver
                      </Key>
                      <span className="font-semibold text-slate-200">
                        {item.facturaEncontrada || item.factura}:
                      </span>
                      <code className="min-w-0 truncate text-slate-400" title={item.path ?? ""}>
                        {item.path}
                      </code>
                    </li>
                  ))}
              </ul>
            )}
            {summary.missing.length > 0 && (
              <div className="mt-3 rounded-lg border border-rose-800/50 bg-rose-950/30 p-3">
                <div className="mb-2 flex items-center gap-2">
                  <Lamp tone="red" size="sm" />
                  <span className="plate text-rose-200">Facturas sin filas en el Excel</span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {summary.missing.map((factura) => (
                    <span
                      key={factura}
                      className="rounded-full border border-rose-800/60 bg-rose-950/50 px-2.5 py-0.5 text-[11px] text-rose-200"
                    >
                      {factura}
                    </span>
                  ))}
                </div>
              </div>
            )}
          </section>
        )}
      </div>

      <footer className="fascia flex items-center justify-between gap-3 px-4 py-3">
        <div className="min-w-0 flex-1">
          {outputDir ? (
            <>
              <FieldLabel>Guardar en</FieldLabel>
              <p className="truncate text-xs font-semibold text-slate-300" title={outputDir}>
                {outputDir}
              </p>
            </>
          ) : (
            <span className="text-xs text-slate-400">
              Se te pedirá la carpeta de salida al exportar.
            </span>
          )}
        </div>
        <Key
          variant="primary"
          onClick={exportPdfs}
          disabled={busy || !excel || facturas.length === 0}
          className="shrink-0 px-4 py-2"
        >
          {busy ? (
            <>
              <Loader2 className="spinner h-3.5 w-3.5" /> Generando PDFs…
            </>
          ) : (
            <>
              <Save className="h-3.5 w-3.5" /> Exportar PDFs ({foundCount})
            </>
          )}
        </Key>
      </footer>

      {error && <Toast tone="red" message={error} onClose={() => setError("")} />}
    </div>
  );
}
