import { useEffect, useMemo, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { listen } from "@tauri-apps/api/event";
import {
  AlertTriangle,
  Check,
  ClipboardCopy,
  FileSpreadsheet,
  Loader2,
  Trash2,
} from "lucide-react";
import { DataTable } from "../components/ExcelTable";
import { DragOverlay, DropArea, DropHint } from "../components/ExcelDrop";
import {
  EXCEL_FILTERS,
  configureClipboardWatch,
  listSheets,
  readSheet,
  writeClipboard,
  type ClipboardMapped,
  type ClipboardMapping,
  type SheetSummary,
  type TableData,
} from "../lib/excel";
import { fileName } from "../lib/pdf";
import { useExcelFileDrop } from "../lib/useExcelFileDrop";

const MAX_PREVIEW_ROWS = 500;

type FileItem = {
  path: string;
  name: string;
  sheets: SheetSummary[];
  sheetName: string;
};

export function ExcelFilterView() {
  const [file, setFile] = useState<FileItem | null>(null);
  const [data, setData] = useState<TableData | null>(null);
  const [filterColumn, setFilterColumn] = useState(-1);
  const [copyColumn, setCopyColumn] = useState(-1);
  const [maxButtons, setMaxButtons] = useState(30);
  const [autoCopy, setAutoCopy] = useState(true);
  const [selectedValue, setSelectedValue] = useState<string | null>(null);
  const [selectedRowIndex, setSelectedRowIndex] = useState<number | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const uniqueValues = useMemo(() => {
    if (!data || filterColumn < 0) return [];
    const counts = new Map<string, number>();
    for (const row of data.rows) {
      const value = (row[filterColumn] ?? "").trim();
      if (value === "") continue;
      counts.set(value, (counts.get(value) ?? 0) + 1);
    }
    return Array.from(counts.entries())
      .map(([value, count]) => ({ value, count }))
      .sort((a, b) =>
        a.value.localeCompare(b.value, undefined, { numeric: true, sensitivity: "base" }),
      );
  }, [data, filterColumn]);

  const exceedsLimit = uniqueValues.length > maxButtons;

  const view = useMemo(() => {
    if (!data) return { rows: [] as string[][], indices: [] as number[], total: 0 };
    if (selectedValue == null) {
      return {
        rows: data.rows.slice(0, MAX_PREVIEW_ROWS),
        indices: data.rows.slice(0, MAX_PREVIEW_ROWS).map((_, index) => index),
        total: data.rowCount,
      };
    }
    const rows: string[][] = [];
    const indices: number[] = [];
    data.rows.forEach((row, index) => {
      if ((row[filterColumn] ?? "").trim() === selectedValue) {
        rows.push(row);
        indices.push(index);
      }
    });
    return {
      rows: rows.slice(0, MAX_PREVIEW_ROWS),
      indices: indices.slice(0, MAX_PREVIEW_ROWS),
      total: rows.length,
    };
  }, [data, filterColumn, selectedValue]);

  const autoMappings = useMemo<ClipboardMapping[]>(() => {
    if (!data || filterColumn < 0 || copyColumn < 0) return [];
    const seen = new Set<string>();
    const list: ClipboardMapping[] = [];
    for (const row of data.rows) {
      const filterValue = (row[filterColumn] ?? "").trim();
      if (!filterValue) continue;
      const value = (row[copyColumn] ?? "").trim();
      if (!value) continue;
      const key = filterValue.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      list.push({ filterValue, value: row[copyColumn] ?? "" });
    }
    return list;
  }, [data, filterColumn, copyColumn]);

  const autoActive = autoCopy && autoMappings.length > 0;

  useEffect(() => {
    void configureClipboardWatch(autoActive, autoMappings).catch((e) => setError(String(e)));
  }, [autoActive, autoMappings]);

  useEffect(
    () => () => {
      void configureClipboardWatch(false, []);
    },
    [],
  );

  useEffect(() => {
    const pending = listen<ClipboardMapped>("clipboard-mapped", (event) => {
      const { filterValue, output } = event.payload;
      setError("");
      setCopied(output);
      setSelectedValue(filterValue);
      if (!data || filterColumn < 0) {
        setSelectedRowIndex(null);
        return;
      }
      const key = filterValue.trim().toLowerCase();
      const index = data.rows.findIndex(
        (row) => (row[filterColumn] ?? "").trim().toLowerCase() === key,
      );
      setSelectedRowIndex(index >= 0 ? index : null);
    });
    return () => {
      void pending.then((unlisten) => unlisten());
    };
  }, [data, filterColumn]);

  async function loadFile(path: string) {
    setError("");
    setLoading(true);
    try {
      const sheets = await listSheets(path);
      const next: FileItem = {
        path,
        name: fileName(path),
        sheets,
        sheetName: sheets[0]?.name ?? "",
      };
      setFile(next);
      await loadSheet(next, next.sheetName);
    } catch (e) {
      setError(String(e));
      setLoading(false);
    }
  }

  async function loadSheet(target: FileItem, sheetName: string) {
    setLoading(true);
    setError("");
    setSelectedValue(null);
    setSelectedRowIndex(null);
    setCopied(null);
    setFilterColumn(-1);
    setCopyColumn(-1);
    try {
      const table = await readSheet(target.path, sheetName);
      setData(table);
    } catch (e) {
      setError(String(e));
      setData(null);
    } finally {
      setLoading(false);
    }
  }

  async function pickFile() {
    const selected = await open({ multiple: false, filters: EXCEL_FILTERS });
    if (!selected || Array.isArray(selected)) return;
    void loadFile(selected);
  }

  const { isDragging, activeZone } = useExcelFileDrop((paths) => {
    void loadFile(paths[0]);
  });

  function clearFile() {
    setFile(null);
    setData(null);
    setSelectedValue(null);
    setSelectedRowIndex(null);
    setCopied(null);
    setFilterColumn(-1);
    setCopyColumn(-1);
    setError("");
  }

  async function copyRow(index: number) {
    if (!data || copyColumn < 0) return;
    const value = data.rows[index]?.[copyColumn] ?? "";
    setSelectedRowIndex(index);
    setCopied(value);
    setError("");
    try {
      await writeClipboard(value);
    } catch (e) {
      setError(String(e));
    }
  }

  function handleFilterClick(value: string) {
    setSelectedValue(value);
    setError("");
    if (!data || copyColumn < 0) {
      setSelectedRowIndex(null);
      return;
    }
    const index = data.rows.findIndex((row) => (row[filterColumn] ?? "").trim() === value);
    if (index >= 0) void copyRow(index);
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <DragOverlay visible={isDragging} />

      <div className="flex items-center justify-between gap-2 border-b border-slate-800 px-4 py-2">
        <div className="flex items-center gap-2 text-sm text-slate-300">
          <ClipboardCopy className="h-4 w-4 text-sky-400" />
          <span className="font-medium">Filtros + Portapapeles</span>
          <span className="text-xs text-slate-500">
            · genera botones por valor y copia datos al instante
          </span>
        </div>
        <div className="flex items-center gap-2">
          {loading && <Loader2 className="h-4 w-4 animate-spin text-sky-400" />}
          <button
            onClick={pickFile}
            className="flex items-center gap-1.5 rounded-md border border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:border-sky-500 hover:text-white"
          >
            <FileSpreadsheet className="h-3.5 w-3.5" /> {file ? "Cambiar archivo" : "Abrir Excel"}
          </button>
        </div>
      </div>

      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
        <section className="rounded-xl border border-slate-800 bg-slate-900/40 p-4">
          <div className="mb-3 flex items-start justify-between gap-4">
            <div>
              <h2 className="text-sm font-semibold text-slate-100">Archivo con la tabla</h2>
              <p className="text-xs text-slate-400">
                Sube un Excel y elige la hoja que contiene los datos.
              </p>
            </div>
            {file && (
              <button
                onClick={clearFile}
                className="flex shrink-0 items-center gap-1.5 rounded-md border border-slate-700 px-2.5 py-1 text-xs text-slate-300 transition hover:border-rose-500 hover:text-rose-400"
              >
                <Trash2 className="h-3.5 w-3.5" /> Vaciar
              </button>
            )}
          </div>

          <DropArea id="file" active={activeZone === "file"} dragging={isDragging}>
            {!file ? (
              <DropHint
                icon={<FileSpreadsheet className="h-6 w-6" />}
                title="Arrastra tu Excel aquí"
                hint="Formatos .xlsx, .xls, .xlsm, .xlsb y .ods"
                actionLabel="Seleccionar archivo"
                onAction={pickFile}
              />
            ) : (
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="flex flex-col gap-1.5 text-[11px] font-semibold text-slate-400">
                  <span>Archivo</span>
                  <input
                    value={file.name}
                    readOnly
                    className="rounded-md border border-slate-700 bg-slate-950 px-2.5 py-2 text-sm text-slate-400 outline-none"
                  />
                </label>
                <label className="flex flex-col gap-1.5 text-[11px] font-semibold text-slate-400">
                  <span>Hoja</span>
                  <select
                    className="rounded-md border border-slate-700 bg-slate-900 px-2.5 py-2 text-sm text-slate-100 outline-none focus:border-sky-500"
                    value={file.sheetName}
                    onChange={(e) => {
                      const next = { ...file, sheetName: e.target.value };
                      setFile(next);
                      void loadSheet(next, e.target.value);
                    }}
                  >
                    {file.sheets.map((sheet) => (
                      <option key={sheet.name} value={sheet.name}>
                        {sheet.name} ({sheet.rowCount} filas)
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            )}
          </DropArea>
          {loading && <div className="mt-2 text-xs text-slate-400">Cargando datos…</div>}
        </section>

        {data && (
          <>
            <section className="rounded-xl border border-slate-800 bg-slate-900/40 p-4">
              <div className="mb-3">
                <h2 className="text-sm font-semibold text-slate-100">Columnas</h2>
                <p className="text-xs text-slate-400">
                  Elige la columna que genera los botones y la columna cuyo valor se copiará.
                </p>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="flex flex-col gap-1.5 text-[11px] font-semibold text-slate-400">
                  <span>Columna para los botones (filtrar)</span>
                  <select
                    className="rounded-md border border-slate-700 bg-slate-900 px-2.5 py-2 text-sm text-slate-100 outline-none focus:border-sky-500"
                    value={filterColumn}
                    onChange={(e) => {
                      setFilterColumn(Number(e.target.value));
                      setSelectedValue(null);
                      setSelectedRowIndex(null);
                      setCopied(null);
                    }}
                  >
                    <option value={-1}>— Elegir columna —</option>
                    {data.headers.map((header, index) => (
                      <option key={index} value={index}>
                        {header}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="flex flex-col gap-1.5 text-[11px] font-semibold text-slate-400">
                  <span>Columna a copiar al portapapeles</span>
                  <select
                    className="rounded-md border border-slate-700 bg-slate-900 px-2.5 py-2 text-sm text-slate-100 outline-none focus:border-sky-500"
                    value={copyColumn}
                    onChange={(e) => setCopyColumn(Number(e.target.value))}
                  >
                    <option value={-1}>— Elegir columna —</option>
                    {data.headers.map((header, index) => (
                      <option key={index} value={index}>
                        {header}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <div className="mt-4 flex flex-wrap items-end gap-4">
                <label className="flex max-w-[190px] flex-col gap-1.5 text-[11px] font-semibold text-slate-400">
                  <span>Máximo de botones</span>
                  <input
                    type="number"
                    min={1}
                    value={maxButtons}
                    onChange={(e) => setMaxButtons(Math.max(1, Number(e.target.value) || 1))}
                    className="rounded-md border border-slate-700 bg-slate-900 px-2.5 py-2 text-sm text-slate-100 outline-none focus:border-sky-500"
                  />
                </label>
                {filterColumn >= 0 && (
                  <span
                    className={[
                      "rounded-full border px-3 py-1 text-xs font-bold",
                      exceedsLimit
                        ? "border-rose-700 bg-rose-950/50 text-rose-300"
                        : "border-slate-800 bg-slate-950/60 text-slate-400",
                    ].join(" ")}
                  >
                    {uniqueValues.length} valores únicos
                  </span>
                )}
                {copyColumn < 0 && filterColumn >= 0 && (
                  <span className="text-xs text-slate-400">
                    Elige la columna a copiar para activar el copiado.
                  </span>
                )}
              </div>

              <div className="mt-4 flex flex-wrap items-center gap-3 border-t border-slate-800 pt-4">
                <label className="flex cursor-pointer select-none items-center gap-3">
                  <input
                    type="checkbox"
                    checked={autoCopy}
                    disabled={filterColumn < 0 || copyColumn < 0}
                    onChange={(e) => setAutoCopy(e.target.checked)}
                    className="h-4 w-4 accent-sky-500"
                  />
                  <span className="flex flex-col gap-0.5">
                    <strong className="text-sm font-semibold text-slate-100">
                      Copiado automático
                    </strong>
                    <small className="max-w-2xl text-xs font-normal text-slate-400">
                      Mientras esta sección esté abierta, al copiar en otra app un valor de la
                      columna de filtros se reemplaza por el valor a copiar. Desactívalo para volver
                      al copiado manual.
                    </small>
                  </span>
                </label>
                {autoActive && (
                  <span className="flex items-center gap-1 rounded-full bg-emerald-500/15 px-3 py-1 text-xs font-bold text-emerald-300">
                    <Check className="h-3.5 w-3.5" /> Activo
                  </span>
                )}
                {autoCopy && !autoActive && (
                  <span className="text-xs text-slate-400">
                    Configura y elige ambas columnas para activarlo.
                  </span>
                )}
              </div>
            </section>

            {filterColumn >= 0 && (
              <section className="rounded-xl border border-slate-800 bg-slate-900/40 p-4">
                <div className="mb-3 flex items-start justify-between gap-4">
                  <div>
                    <h2 className="text-sm font-semibold text-slate-100">Filtros</h2>
                    <p className="text-xs text-slate-400">
                      Al hacer clic se filtra la tabla y se copia el primer valor encontrado. Luego
                      puedes elegir otra fila en la tabla.
                    </p>
                  </div>
                  {copied != null && (
                    <span
                      className="flex max-w-[320px] shrink-0 items-center gap-1 truncate rounded-full bg-emerald-500/15 px-3 py-1 text-xs font-bold text-emerald-300"
                      title={copied}
                    >
                      <Check className="h-3.5 w-3.5" /> Copiado: {copied || "(vacío)"}
                    </span>
                  )}
                </div>

                {exceedsLimit ? (
                  <div className="rounded-lg border border-amber-700 bg-amber-950/50 px-3.5 py-2.5 text-sm text-amber-200">
                    Esta columna tiene {uniqueValues.length} valores únicos y supera el límite de{" "}
                    {maxButtons}. Elige otra columna o aumenta el límite si realmente lo necesitas.
                  </div>
                ) : uniqueValues.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-slate-700 bg-slate-900/40 p-5 text-center text-sm text-slate-400">
                    La columna no tiene valores para mostrar.
                  </div>
                ) : (
                  <div className="flex flex-wrap gap-2">
                    {uniqueValues.map(({ value, count }) => (
                      <button
                        key={value}
                        onClick={() => handleFilterClick(value)}
                        className={[
                          "flex max-w-[300px] items-center gap-2 rounded-lg border px-3 py-2 text-[13px] transition",
                          selectedValue === value
                            ? "border-sky-500 bg-sky-600 text-white shadow"
                            : "border-slate-700 bg-slate-950/50 text-slate-200 hover:border-sky-500 hover:bg-sky-500/10",
                        ].join(" ")}
                      >
                        <span className="truncate font-semibold">{value}</span>
                        <span className="rounded-full bg-white/10 px-1.5 py-0.5 text-[10px] opacity-80">
                          {count}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </section>
            )}

            <section className="rounded-xl border border-slate-800 bg-slate-900/40 p-4">
              <div className="mb-3 flex items-start justify-between gap-4">
                <div>
                  <h2 className="text-sm font-semibold text-slate-100">Datos</h2>
                  <p className="text-xs text-slate-400">
                    {selectedValue == null
                      ? `${view.total} filas. Mostrando hasta ${MAX_PREVIEW_ROWS}.`
                      : `${view.total} filas con ${data.headers[filterColumn] ?? ""} = "${selectedValue}".`}
                    {copyColumn >= 0 && " Haz clic en una fila para copiar ese valor."}
                  </p>
                </div>
                <span className="flex shrink-0 items-center gap-1 rounded-full bg-slate-950/60 px-3 py-1 text-xs font-medium text-slate-300">
                  <ClipboardCopy className="h-3.5 w-3.5" />{" "}
                  {data.headers[copyColumn] ?? "Sin columna"}
                </span>
              </div>
              <DataTable
                headers={data.headers}
                rows={view.rows}
                rowIndices={view.indices}
                highlightColumn={selectedValue == null ? undefined : filterColumn}
                highlightValue={selectedValue}
                selectedRow={selectedRowIndex}
                onRowClick={copyColumn >= 0 ? (index) => void copyRow(index) : undefined}
              />
            </section>
          </>
        )}

        {error && (
          <div className="flex items-start gap-2 rounded-xl border border-rose-700 bg-rose-950/50 px-3.5 py-2.5 text-sm text-rose-200">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}
      </div>
    </div>
  );
}
