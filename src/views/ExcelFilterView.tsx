import { useEffect, useMemo, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { listen } from "@tauri-apps/api/event";
import {
  AlertTriangle,
  ClipboardCopy,
  ClipboardPaste,
  FileSpreadsheet,
  Loader2,
  Trash2,
} from "lucide-react";
import { DataTable } from "../components/ExcelTable";
import { DragOverlay, DropArea, DropHint } from "../components/ExcelDrop";
import { FieldLabel, Key, Lamp, Plate, Readout, StationTitle, Toast } from "../components/panel";
import {
  EXCEL_FILTERS,
  configureClipboardWatch,
  getPasteStatus,
  listSheets,
  pasteOriginal,
  readSheet,
  writeClipboard,
  type ClipboardMapped,
  type ClipboardMapping,
  type PasteStatus,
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
  const [paste, setPaste] = useState<PasteStatus | null>(null);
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
    let disposed = false;
    let unlistenStatus: (() => void) | undefined;
    void getPasteStatus()
      .then((next) => {
        if (!disposed) setPaste(next);
      })
      .catch(() => {});
    void listen<PasteStatus>("clipboard-armed", (event) => {
      setPaste(event.payload);
    }).then((unlisten) => {
      if (disposed) unlisten();
      else unlistenStatus = unlisten;
    });
    return () => {
      disposed = true;
      unlistenStatus?.();
    };
  }, []);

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
    setPaste(null);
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
    setPaste(null);
    setFilterColumn(-1);
    setCopyColumn(-1);
    setError("");
  }

  async function copyRow(index: number) {
    if (!data || copyColumn < 0) return;
    const row = data.rows[index] ?? [];
    const value = row[copyColumn] ?? "";
    const original = filterColumn >= 0 ? (row[filterColumn] ?? "") : "";
    setSelectedRowIndex(index);
    setCopied(value);
    setError("");
    try {
      setPaste(await writeClipboard(value, original || undefined));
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

  const headerLamp = loading ? "amber" : error ? "red" : data ? "green" : "idle";

  return (
    <div className="flex h-full min-h-0 flex-col">
      <DragOverlay visible={isDragging} />

      <StationTitle
        icon={<ClipboardCopy className="h-5 w-5" />}
        name="Filtros + Portapapeles"
        description="genera botones por valor y copia datos al instante"
        lamp={headerLamp}
      >
        {loading && <Loader2 className="spinner h-4 w-4 text-sky-400" />}
        <Key onClick={pickFile}>
          <FileSpreadsheet className="h-3.5 w-3.5" />
          {file ? "Cambiar archivo" : "Abrir Excel"}
        </Key>
      </StationTitle>

      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
        <section className="panel-flat fadein p-4">
          <div className="mb-3 flex items-start justify-between gap-4">
            <div>
              <Plate>Archivo con la tabla</Plate>
              <p className="mt-0.5 text-xs text-slate-400">
                Sube un Excel y elige la hoja que contiene los datos.
              </p>
            </div>
            {file && (
              <Key variant="ghost" size="sm" onClick={clearFile}>
                <Trash2 className="h-3.5 w-3.5" /> Vaciar
              </Key>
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
              <div className="well grid gap-3 p-3 sm:grid-cols-2">
                <label className="block">
                  <FieldLabel>Archivo</FieldLabel>
                  <input value={file.name} readOnly className="field" />
                </label>
                <label className="block">
                  <FieldLabel>Hoja</FieldLabel>
                  <select
                    className="field"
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
          {loading && (
            <div className="mt-2 flex items-center gap-2 text-xs text-slate-400">
              <Loader2 className="spinner h-3.5 w-3.5 text-sky-400" /> Cargando datos…
            </div>
          )}
        </section>

        {data && (
          <>
            <section className="panel-flat fadein p-4">
              <div className="mb-3">
                <Plate>Columnas</Plate>
                <p className="mt-0.5 text-xs text-slate-400">
                  Elige la columna que genera los botones y la columna cuyo valor se copiará.
                </p>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="block">
                  <FieldLabel>Columna para los botones (filtrar)</FieldLabel>
                  <select
                    className="field"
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
                <label className="block">
                  <FieldLabel>Columna a copiar al portapapeles</FieldLabel>
                  <select
                    className="field"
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
                <label className="block w-[190px]">
                  <FieldLabel>Máximo de botones</FieldLabel>
                  <input
                    type="number"
                    min={1}
                    value={maxButtons}
                    onChange={(e) => setMaxButtons(Math.max(1, Number(e.target.value) || 1))}
                    className="field"
                  />
                </label>
                {filterColumn >= 0 && (
                  <Readout value={uniqueValues.length} label="valores únicos" />
                )}
                {copyColumn < 0 && filterColumn >= 0 && (
                  <span className="text-xs text-slate-400">
                    Elige la columna a copiar para activar el copiado.
                  </span>
                )}
              </div>

              <div className="mt-4 flex flex-wrap items-start gap-3 border-t border-slate-800 pt-4">
                <Key
                  className="key--toggle"
                  aria-pressed={autoCopy}
                  disabled={filterColumn < 0 || copyColumn < 0}
                  onClick={() => setAutoCopy(!autoCopy)}
                >
                  <Lamp tone={autoActive ? "green" : "idle"} size="sm" blink={autoActive} />
                  Copiado automático
                </Key>
                <span className="max-w-2xl flex-1">
                  <small className="text-xs font-normal text-slate-400">
                    Mientras esta sección esté abierta, al copiar en otra app un valor de la
                    columna de filtros se reemplaza por el valor a copiar. Con{" "}
                    <strong className="text-slate-300">Ctrl+V</strong> pegas el valor mapeado y
                    con <strong className="text-slate-300">Ctrl+Shift+V</strong> el valor original
                    que copiaste. Desactívalo para volver al copiado manual.
                  </small>
                </span>
              </div>

              <div className="mt-3 flex flex-wrap items-center gap-3">
                {autoActive ? (
                  <span className="flex items-center gap-1.5 text-xs font-bold text-emerald-300">
                    <Lamp tone="green" size="sm" /> Activo
                  </span>
                ) : autoCopy ? (
                  <span className="text-xs text-slate-400">
                    Configura y elige ambas columnas para activarlo.
                  </span>
                ) : (
                  <span className="flex items-center gap-1.5 text-xs text-slate-400">
                    <Lamp tone="idle" size="sm" /> Inactivo
                  </span>
                )}
                <Readout value={autoMappings.length} label="mapeos" />
              </div>
            </section>

            {filterColumn >= 0 && (
              <section className="panel-flat fadein p-4">
                <div className="mb-3 flex items-start justify-between gap-4">
                  <div>
                    <Plate>Filtros</Plate>
                    <p className="mt-0.5 text-xs text-slate-400">
                      Al hacer clic se filtra la tabla y se copia el primer valor encontrado. Luego
                      puedes elegir otra fila en la tabla.
                    </p>
                  </div>
                  {copied != null && (
                    <span
                      className="well flex max-w-[320px] shrink-0 items-center gap-1.5 truncate px-3 py-1 text-xs font-bold text-emerald-300"
                      title={copied}
                    >
                      <Lamp tone="green" size="sm" />
                      <span className="truncate">Copiado: {copied || "(vacío)"}</span>
                    </span>
                  )}
                </div>

                <div className="well mb-4 grid gap-3 p-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <Lamp
                      tone={paste?.armed ? (paste.hotkey ? "green" : "amber") : "idle"}
                      size="sm"
                      blink={paste?.armed ?? false}
                    />
                    <span className="text-xs font-bold text-slate-200">
                      {paste?.armed
                        ? paste.hotkey
                          ? "Dos valores listos"
                          : "Dos valores listos (sin atajo)"
                        : "Sin valor armado"}
                    </span>
                    <span className="flex-1 text-[11px] font-normal text-slate-400">
                      {paste?.armed
                        ? paste.hotkey
                          ? `Ctrl+V pega el valor mapeado y ${paste.shortcut} pega el valor original.`
                          : `${paste.shortcut} no quedó registrado. Usa el botón Pegar.`
                        : "Copia en otra app un valor de la columna de filtros (o haz clic en una fila) para tener los dos valores a mano."}
                    </span>
                  </div>

                  {paste?.hotkeyError && (
                    <div className="flex items-start gap-2 rounded border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
                      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-300" />
                      <span>{paste.hotkeyError}</span>
                    </div>
                  )}
                  {paste?.pasteError && (
                    <div className="flex items-start gap-2 rounded border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-200">
                      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-red-300" />
                      <span>{paste.pasteError}</span>
                    </div>
                  )}

                  {paste?.armed && paste.original && paste.mapped && (
                    <div className="grid gap-3 sm:grid-cols-2">
                      <label className="block">
                        <FieldLabel>Ctrl+V · valor mapeado</FieldLabel>
                        <input readOnly className="field font-semibold" value={paste.mapped} />
                      </label>
                      <div>
                        <FieldLabel>{paste.shortcut} · valor original</FieldLabel>
                        <div className="flex gap-2">
                          <input readOnly className="field" value={paste.original} />
                          <Key
                            size="sm"
                            onClick={() =>
                              void pasteOriginal()
                                .then((next) => setPaste(next))
                                .catch((e) => setError(String(e)))
                            }
                          >
                            <ClipboardPaste className="h-3.5 w-3.5" /> Pegar
                          </Key>
                        </div>
                      </div>
                    </div>
                  )}
                </div>

                {exceedsLimit ? (
                  <div className="well flex items-start gap-2 px-3.5 py-2.5 text-sm text-amber-200">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" />
                    <span>
                      Esta columna tiene {uniqueValues.length} valores únicos y supera el límite de{" "}
                      {maxButtons}. Elige otra columna o aumenta el límite si realmente lo necesitas.
                    </span>
                  </div>
                ) : uniqueValues.length === 0 ? (
                  <div className="well border-dashed p-5 text-center text-sm text-slate-400">
                    La columna no tiene valores para mostrar.
                  </div>
                ) : (
                  <div className="flex flex-wrap gap-2">
                    {uniqueValues.map(({ value, count }) => {
                      const active = selectedValue === value;
                      return (
                        <Key
                          key={value}
                          size="sm"
                          variant={active ? "primary" : "default"}
                          aria-pressed={active}
                          onClick={() => handleFilterClick(value)}
                          className="max-w-[300px]"
                          title={value}
                        >
                          <Lamp tone={active ? "green" : "idle"} size="sm" />
                          <span className="truncate font-semibold">{value}</span>
                          <span
                            className={[
                              "rounded px-1.5 py-0.5 text-[10px]",
                              active ? "bg-black/20" : "bg-white/10 opacity-80",
                            ].join(" ")}
                          >
                            {count}
                          </span>
                        </Key>
                      );
                    })}
                  </div>
                )}
              </section>
            )}

            <section className="panel-flat fadein p-4">
              <div className="mb-3 flex items-start justify-between gap-4">
                <div>
                  <Plate>Datos</Plate>
                  <p className="mt-0.5 text-xs text-slate-400">
                    {selectedValue == null
                      ? `${view.total} filas. Mostrando hasta ${MAX_PREVIEW_ROWS}.`
                      : `${view.total} filas con ${data.headers[filterColumn] ?? ""} = "${selectedValue}".`}
                    {copyColumn >= 0 && " Haz clic en una fila para copiar ese valor."}
                  </p>
                </div>
                <div className="flex shrink-0 flex-wrap items-center justify-end gap-2">
                  <Readout value={view.total} label="filas" />
                  <span className="well flex items-center gap-1.5 px-3 py-1 text-xs text-slate-300">
                    <ClipboardCopy className="h-3.5 w-3.5 text-sky-400" />{" "}
                    {data.headers[copyColumn] ?? "Sin columna"}
                  </span>
                </div>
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
      </div>

      {error && <Toast tone="red" message={error} onClose={() => setError("")} />}
    </div>
  );
}
