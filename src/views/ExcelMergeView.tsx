import { useEffect, useMemo, useState } from "react";
import { open, save } from "@tauri-apps/plugin-dialog";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import {
  AlertTriangle,
  CheckCircle2,
  Combine,
  FileSpreadsheet,
  Loader2,
  Plus,
  Trash2,
} from "lucide-react";
import { DataTable } from "../components/ExcelTable";
import { DragOverlay, DropArea, DropHint } from "../components/ExcelDrop";
import { EXCEL_FILTERS, listSheets, mergeFiles, type MergeResult, type SheetSummary } from "../lib/excel";
import { fileName, uid } from "../lib/pdf";
import { useExcelFileDrop } from "../lib/useExcelFileDrop";

type SourceItem = {
  id: string;
  path: string;
  name: string;
  sheets: SheetSummary[];
  sheetName: string;
  keyColumn: number;
};

type TemplateItem = {
  path: string;
  name: string;
  sheets: SheetSummary[];
  sheetName: string;
};

function normalize(value: string): string {
  return value.trim().toLowerCase();
}

export function ExcelMergeView() {
  const [sources, setSources] = useState<SourceItem[]>([]);
  const [template, setTemplate] = useState<TemplateItem | null>(null);
  const [mappings, setMappings] = useState<Record<number, string>>({});
  const [joinType, setJoinType] = useState<"left" | "inner">("left");
  const [outputPath, setOutputPath] = useState("");
  const [result, setResult] = useState<MergeResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const outputHeaders = useMemo(() => {
    if (!template) return [];
    const sheet = template.sheets.find((s) => s.name === template.sheetName);
    return sheet?.headers ?? [];
  }, [template]);

  const sourceSheet = (source: SourceItem): SheetSummary | undefined =>
    source.sheets.find((s) => s.name === source.sheetName);

  useEffect(() => {
    if (outputHeaders.length === 0) return;
    setMappings((prev) => {
      const next = { ...prev };
      outputHeaders.forEach((header, outputIndex) => {
        if (next[outputIndex]) return;
        const target = normalize(header);
        for (let sourceIndex = 0; sourceIndex < sources.length; sourceIndex += 1) {
          const sheet = sourceSheet(sources[sourceIndex]);
          const column = sheet?.headers.findIndex((h) => normalize(h) === target) ?? -1;
          if (column >= 0) {
            next[outputIndex] = `${sourceIndex}:${column}`;
            break;
          }
        }
      });
      return next;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sources, template]);

  async function addSourcePaths(paths: string[]) {
    setError("");
    const items: SourceItem[] = [];
    for (const path of paths) {
      try {
        const sheets = await listSheets(path);
        items.push({
          id: uid(),
          path,
          name: fileName(path),
          sheets,
          sheetName: sheets[0]?.name ?? "",
          keyColumn: -1,
        });
      } catch (e) {
        setError(String(e));
      }
    }
    if (items.length) {
      setSources((prev) => [...prev, ...items]);
      setResult(null);
    }
  }

  async function setTemplateFromPath(path: string) {
    setError("");
    try {
      const sheets = await listSheets(path);
      setTemplate({
        path,
        name: fileName(path),
        sheets,
        sheetName: sheets[0]?.name ?? "",
      });
      setMappings({});
      setResult(null);
    } catch (e) {
      setError(String(e));
    }
  }

  const { isDragging, activeZone } = useExcelFileDrop((paths, zone) => {
    if (zone === "template") {
      void setTemplateFromPath(paths[0]);
    } else {
      void addSourcePaths(paths);
    }
  });

  async function browseSources() {
    const selected = await open({ multiple: true, filters: EXCEL_FILTERS });
    if (!selected) return;
    void addSourcePaths(Array.isArray(selected) ? selected : [selected]);
  }

  async function browseTemplate() {
    const selected = await open({ multiple: false, filters: EXCEL_FILTERS });
    if (!selected || Array.isArray(selected)) return;
    void setTemplateFromPath(selected);
  }

  function updateSource(id: string, patch: Partial<SourceItem>) {
    setSources((prev) =>
      prev.map((source) => (source.id === id ? { ...source, ...patch } : source)),
    );
    setResult(null);
  }

  function removeSource(id: string) {
    setSources((prev) => prev.filter((source) => source.id !== id));
    setMappings({});
    setResult(null);
  }

  function clearSources() {
    setSources([]);
    setMappings({});
    setResult(null);
    setError("");
  }

  async function generate() {
    setError("");
    setResult(null);
    if (!template) {
      setError("Selecciona la plantilla de salida (el Excel vacío con las columnas).");
      return;
    }
    if (sources.length === 0) {
      setError("Agrega al menos un archivo de origen.");
      return;
    }
    if (sources.length > 1 && sources.some((source) => source.keyColumn < 0)) {
      setError("Cuando hay varios archivos debes elegir la columna que los relaciona en cada uno.");
      return;
    }

    let target = outputPath;
    if (!target) {
      const chosen = await save({ defaultPath: "resultado.xlsx", filters: EXCEL_FILTERS });
      if (!chosen) return;
      target = chosen;
      setOutputPath(chosen);
    }

    const mappingList = outputHeaders
      .map((header, outputIndex) => {
        const value = mappings[outputIndex];
        if (!value) return null;
        const [sourceIndex, sourceColumn] = value.split(":").map(Number);
        return { outputIndex, outputHeader: header, sourceIndex, sourceColumn };
      })
      .filter((m): m is NonNullable<typeof m> => m !== null);

    setBusy(true);
    try {
      const res = await mergeFiles({
        templatePath: template.path,
        templateSheet: template.sheetName,
        sources: sources.map((source) => ({
          path: source.path,
          sheet: source.sheetName,
          keyColumn: source.keyColumn < 0 ? null : source.keyColumn,
        })),
        mappings: mappingList,
        joinType,
        outputPath: target,
        outputSheetName: "Resultado",
      });
      setResult(res);
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <DragOverlay visible={isDragging} />

      <div className="flex items-center justify-between gap-2 border-b border-slate-800 px-4 py-2">
        <div className="flex items-center gap-2 text-sm text-slate-300">
          <Combine className="h-4 w-4 text-sky-400" />
          <span className="font-medium">Unir Excel</span>
          <span className="text-xs text-slate-500">
            · combina varios archivos sobre una plantilla de salida
          </span>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={browseSources}
            className="flex items-center gap-1.5 rounded-md border border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:border-sky-500 hover:text-white"
          >
            <Plus className="h-3.5 w-3.5" /> Agregar origen
          </button>
          <button
            onClick={generate}
            disabled={busy}
            className="flex items-center gap-1.5 rounded-md bg-sky-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-sky-500 disabled:cursor-not-allowed disabled:bg-slate-700 disabled:text-slate-400"
          >
            {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
            {busy ? "Generando…" : "Generar Excel"}
          </button>
        </div>
      </div>

      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
        <section className="rounded-xl border border-slate-800 bg-slate-900/40 p-4">
          <div className="mb-3 flex items-start justify-between gap-4">
            <div>
              <h2 className="text-sm font-semibold text-slate-100">Archivos de origen</h2>
              <p className="text-xs text-slate-400">
                Uno o varios Excel con los datos. Si son varios, se unen por la columna que los
                relaciona.
              </p>
            </div>
            {sources.length > 0 && (
              <div className="flex shrink-0 gap-2">
                <button
                  onClick={browseSources}
                  className="flex items-center gap-1.5 rounded-md border border-slate-700 px-2.5 py-1 text-xs text-slate-200 transition hover:border-sky-500"
                >
                  <Plus className="h-3.5 w-3.5" /> Agregar
                </button>
                <button
                  onClick={clearSources}
                  className="flex items-center gap-1.5 rounded-md border border-slate-700 px-2.5 py-1 text-xs text-slate-300 transition hover:border-rose-500 hover:text-rose-400"
                >
                  <Trash2 className="h-3.5 w-3.5" /> Vaciar
                </button>
              </div>
            )}
          </div>

          <DropArea id="sources" active={activeZone === "sources"} dragging={isDragging}>
            {sources.length === 0 ? (
              <DropHint
                icon={<FileSpreadsheet className="h-6 w-6" />}
                title="Arrastra tus Excel aquí"
                hint="Formatos .xlsx, .xls, .xlsm, .xlsb y .ods"
                actionLabel="Seleccionar archivos"
                onAction={browseSources}
              />
            ) : (
              <div className="space-y-3">
                {sources.map((source, index) => {
                  const sheet = sourceSheet(source);
                  return (
                    <div
                      key={source.id}
                      className="rounded-xl border border-slate-800 bg-slate-950/60 p-3.5"
                    >
                      <div className="mb-3 flex items-center gap-3">
                        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-slate-800 text-slate-400">
                          <FileSpreadsheet className="h-4 w-4" />
                        </span>
                        <div className="flex min-w-0 flex-1 flex-col">
                          <span className="text-[10px] font-bold uppercase tracking-wide text-sky-400">
                            Origen {index + 1}
                          </span>
                          <span className="truncate text-sm font-semibold text-slate-100">
                            {source.name}
                          </span>
                        </div>
                        <button
                          className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 transition hover:bg-rose-500/15 hover:text-rose-400"
                          title="Quitar archivo"
                          onClick={() => removeSource(source.id)}
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                      <div className={sources.length > 1 ? "grid gap-3 sm:grid-cols-2" : "grid gap-3"}>
                        <label className="flex flex-col gap-1.5 text-[11px] font-semibold text-slate-400">
                          <span>Hoja</span>
                          <select
                            className="rounded-md border border-slate-700 bg-slate-900 px-2.5 py-2 text-sm text-slate-100 outline-none focus:border-sky-500"
                            value={source.sheetName}
                            onChange={(e) =>
                              updateSource(source.id, { sheetName: e.target.value, keyColumn: -1 })
                            }
                          >
                            {source.sheets.map((s) => (
                              <option key={s.name} value={s.name}>
                                {s.name} ({s.rowCount} filas)
                              </option>
                            ))}
                          </select>
                        </label>
                        {sources.length > 1 && (
                          <label className="flex flex-col gap-1.5 text-[11px] font-semibold text-slate-400">
                            <span>Columna que relaciona (clave)</span>
                            <select
                              className="rounded-md border border-slate-700 bg-slate-900 px-2.5 py-2 text-sm text-slate-100 outline-none focus:border-sky-500"
                              value={source.keyColumn}
                              onChange={(e) =>
                                updateSource(source.id, { keyColumn: Number(e.target.value) })
                              }
                            >
                              <option value={-1}>— Elegir columna —</option>
                              {(sheet?.headers ?? []).map((header, column) => (
                                <option key={column} value={column}>
                                  {header}
                                </option>
                              ))}
                            </select>
                          </label>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </DropArea>
        </section>

        <section className="rounded-xl border border-slate-800 bg-slate-900/40 p-4">
          <div className="mb-3 flex items-start justify-between gap-4">
            <div>
              <h2 className="text-sm font-semibold text-slate-100">Plantilla de salida</h2>
              <p className="text-xs text-slate-400">
                El Excel vacío que ya tiene las columnas del resultado final.
              </p>
            </div>
            {template && (
              <div className="flex shrink-0 gap-2">
                <button
                  onClick={browseTemplate}
                  className="rounded-md border border-slate-700 px-2.5 py-1 text-xs text-slate-200 transition hover:border-sky-500"
                >
                  Cambiar
                </button>
                <button
                  onClick={() => {
                    setTemplate(null);
                    setMappings({});
                    setResult(null);
                  }}
                  className="flex items-center gap-1.5 rounded-md border border-slate-700 px-2.5 py-1 text-xs text-slate-300 transition hover:border-rose-500 hover:text-rose-400"
                >
                  <Trash2 className="h-3.5 w-3.5" /> Vaciar
                </button>
              </div>
            )}
          </div>

          <DropArea id="template" active={activeZone === "template"} dragging={isDragging}>
            {!template ? (
              <DropHint
                icon={<Combine className="h-6 w-6" />}
                title="Arrastra la plantilla aquí"
                hint="Un Excel con solo los encabezados de salida"
                actionLabel="Seleccionar plantilla"
                onAction={browseTemplate}
              />
            ) : (
              <div className="flex items-center gap-3 rounded-xl border border-slate-800 bg-slate-950/60 p-3.5">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-sky-500/15 text-sky-300">
                  <FileSpreadsheet className="h-4 w-4" />
                </span>
                <div className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate text-sm font-semibold text-slate-100">
                    {template.name}
                  </span>
                  <span className="text-xs text-slate-400">
                    {template.sheets.find((s) => s.name === template.sheetName)?.headers.length ?? 0}{" "}
                    columnas
                  </span>
                </div>
                <label className="flex items-center gap-2 text-[11px] font-semibold text-slate-400">
                  <span>Hoja</span>
                  <select
                    className="min-w-[150px] rounded-md border border-slate-700 bg-slate-900 px-2.5 py-2 text-sm text-slate-100 outline-none focus:border-sky-500"
                    value={template.sheetName}
                    onChange={(e) => {
                      setTemplate({ ...template, sheetName: e.target.value });
                      setMappings({});
                    }}
                  >
                    {template.sheets.map((s) => (
                      <option key={s.name} value={s.name}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            )}
          </DropArea>

          {template && outputHeaders.length > 0 && (
            <div className="mt-3 flex flex-wrap gap-2">
              {outputHeaders.map((header, index) => (
                <span
                  key={index}
                  className="rounded-full border border-slate-800 bg-slate-950/60 px-3 py-1 text-xs font-medium text-slate-300"
                >
                  {header}
                </span>
              ))}
            </div>
          )}
        </section>

        {template && sources.length > 0 && (
          <section className="rounded-xl border border-slate-800 bg-slate-900/40 p-4">
            <div className="mb-3">
              <h2 className="text-sm font-semibold text-slate-100">Mapeo de columnas</h2>
              <p className="text-xs text-slate-400">
                Elige de qué columna de los orígenes se llena cada columna del resultado.
              </p>
            </div>

            <div className="overflow-hidden rounded-xl border border-slate-800">
              <div className="hidden grid-cols-[1fr_1.5fr] gap-3 border-b border-slate-800 bg-slate-900/70 px-3.5 py-2 text-[10px] font-bold uppercase tracking-wide text-slate-400 sm:grid">
                <span>Columna del resultado</span>
                <span>Dato de origen</span>
              </div>
              {outputHeaders.map((header, outputIndex) => (
                <div
                  key={outputIndex}
                  className="grid gap-2 border-b border-slate-800/60 px-3.5 py-2 last:border-b-0 sm:grid-cols-[1fr_1.5fr] sm:items-center sm:gap-3"
                >
                  <span className="text-sm font-semibold text-slate-200">{header}</span>
                  <select
                    className="rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-sm text-slate-100 outline-none focus:border-sky-500"
                    value={mappings[outputIndex] ?? ""}
                    onChange={(e) =>
                      setMappings((prev) => ({ ...prev, [outputIndex]: e.target.value }))
                    }
                  >
                    <option value="">— Vacío —</option>
                    {sources.map((source, sourceIndex) =>
                      (sourceSheet(source)?.headers ?? []).map((h, column) => (
                        <option key={`${sourceIndex}:${column}`} value={`${sourceIndex}:${column}`}>
                          {source.name} · {h}
                        </option>
                      )),
                    )}
                  </select>
                </div>
              ))}
            </div>

            {sources.length > 1 && (
              <div className="mt-4 flex flex-col gap-2">
                <span className="text-[11px] font-semibold text-slate-400">Tipo de unión</span>
                <div className="grid gap-2.5 sm:grid-cols-2">
                  <button
                    onClick={() => setJoinType("left")}
                    className={[
                      "flex flex-col items-start gap-0.5 rounded-xl border px-3.5 py-2.5 text-left text-sm font-bold transition",
                      joinType === "left"
                        ? "border-sky-500 bg-sky-500/10 text-slate-100 ring-1 ring-inset ring-sky-500"
                        : "border-slate-700 bg-slate-950/40 text-slate-200 hover:border-sky-500",
                    ].join(" ")}
                  >
                    Left join
                    <small className="text-xs font-medium text-slate-400">
                      Conserva todo el primer archivo
                    </small>
                  </button>
                  <button
                    onClick={() => setJoinType("inner")}
                    className={[
                      "flex flex-col items-start gap-0.5 rounded-xl border px-3.5 py-2.5 text-left text-sm font-bold transition",
                      joinType === "inner"
                        ? "border-sky-500 bg-sky-500/10 text-slate-100 ring-1 ring-inset ring-sky-500"
                        : "border-slate-700 bg-slate-950/40 text-slate-200 hover:border-sky-500",
                    ].join(" ")}
                  >
                    Inner join
                    <small className="text-xs font-medium text-slate-400">
                      Solo filas que coinciden
                    </small>
                  </button>
                </div>
              </div>
            )}
          </section>
        )}

        {error && (
          <div className="flex items-start gap-2 rounded-xl border border-rose-700 bg-rose-950/50 px-3.5 py-2.5 text-sm text-rose-200">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {result && (
          <section className="rounded-xl border border-slate-800 bg-slate-900/40 p-4">
            <div className="mb-3 flex items-start justify-between gap-4">
              <div>
                <h2 className="text-sm font-semibold text-slate-100">Resultado</h2>
                <p className="text-xs text-slate-400">
                  {result.totalRows} filas escritas
                  {result.skippedRows > 0
                    ? ` · ${result.skippedRows} descartadas por inner join`
                    : ""}
                  {" · "}
                  <code className="rounded bg-slate-800 px-1.5 py-0.5 text-[11px] text-slate-300">
                    {result.outputPath}
                  </code>
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <button
                  onClick={() => revealItemInDir(result.outputPath)}
                  className="rounded border border-emerald-700 px-2 py-0.5 text-[11px] text-emerald-300 transition hover:bg-emerald-900/40"
                >
                  Abrir carpeta
                </button>
                <span className="flex items-center gap-1 rounded-full bg-emerald-500/15 px-3 py-1 text-xs font-bold text-emerald-300">
                  <CheckCircle2 className="h-3.5 w-3.5" /> Listo
                </span>
              </div>
            </div>
            <DataTable headers={result.headers} rows={result.preview} />
          </section>
        )}
      </div>

      <footer className="border-t border-slate-800 bg-slate-900/70 px-4 py-3">
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0 flex-1">
            {outputPath ? (
              <>
                <span className="text-[11px] text-slate-400">Guardar en</span>
                <p className="truncate text-xs font-semibold text-slate-300" title={outputPath}>
                  {outputPath}
                </p>
              </>
            ) : (
              <span className="text-xs text-slate-400">
                Se te pedirá dónde guardar el archivo al generar.
              </span>
            )}
          </div>
          <button
            onClick={generate}
            disabled={busy}
            className="shrink-0 rounded-md bg-sky-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-sky-500 disabled:cursor-not-allowed disabled:bg-slate-700 disabled:text-slate-400"
          >
            {busy ? "Generando…" : "Generar Excel"}
          </button>
        </div>
      </footer>
    </div>
  );
}
