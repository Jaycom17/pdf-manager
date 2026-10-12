import { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  Check,
  FileSpreadsheet,
  FolderOpen,
  Loader2,
  Trash2,
} from "lucide-react";
import { open } from "@tauri-apps/plugin-dialog";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { EXCEL_FILTERS, listSheets, readSheet, type SheetSummary, type TableData } from "../lib/excel";
import { defaultOutputDir, uniqueOutputPath } from "../lib/backend";
import { useExcelFileDrop } from "../lib/useExcelFileDrop";
import { Key, Lamp, Readout, StationTitle } from "../components/panel";
import {
  buildTramites,
  buildTramitesSheet,
  loadTramiteConcepto,
  loadTramiteObservaciones,
  saveTramiteConcepto,
  saveTramiteObservaciones,
  TRAMITES_CODIGOS,
  writeTypedXlsx,
  type TramitesBuild,
} from "../lib/dinamica";

type LampTone = "green" | "amber" | "red" | "blue" | "idle";

const PREVIEW_LIMIT = 400;

function formatValor(value: number): string {
  return new Intl.NumberFormat("es-CO").format(value);
}

export function CargueTramitesView() {
  const [filePath, setFilePath] = useState("");
  const [sheets, setSheets] = useState<SheetSummary[]>([]);
  const [sheetName, setSheetName] = useState("");
  const [build, setBuild] = useState<TramitesBuild | null>(null);
  const [concepto, setConcepto] = useState(() => loadTramiteConcepto());
  const [observaciones, setObservaciones] = useState(() => loadTramiteObservaciones());
  const [loading, setLoading] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [savedPath, setSavedPath] = useState<string | null>(null);
  const [error, setError] = useState("");

  useEffect(() => saveTramiteConcepto(concepto), [concepto]);
  useEffect(() => saveTramiteObservaciones(observaciones), [observaciones]);

  async function loadFile(path: string, sheet?: string) {
    setLoading(true);
    setError("");
    setSavedPath(null);
    try {
      const list = await listSheets(path);
      setSheets(list);
      const chosen = sheet ?? list[0]?.name ?? "";
      const data: TableData = await readSheet(path, chosen);
      setBuild(buildTramites(data));
      setFilePath(path);
      setSheetName(chosen);
    } catch (e) {
      setError(String(e));
      setBuild(null);
    } finally {
      setLoading(false);
    }
  }

  async function browse() {
    const selected = await open({ multiple: false, filters: EXCEL_FILTERS });
    if (!selected || Array.isArray(selected)) return;
    await loadFile(selected);
  }

  const { isDragging, activeZone } = useExcelFileDrop((paths, zone) => {
    if (zone === null || zone === "tramites") {
      const first = paths[0];
      if (first) void loadFile(first);
    }
  });

  async function generate() {
    if (!filePath || !build || build.included.length === 0) return;
    setError("");
    setGenerating(true);
    try {
      let dir = await defaultOutputDir([filePath]);
      if (!dir) {
        const chosen = await open({ directory: true, multiple: false });
        if (!chosen || Array.isArray(chosen)) return;
        dir = chosen;
      }
      const output = await uniqueOutputPath(dir, "TRAMITES.xlsx");
      await writeTypedXlsx(output, [
        buildTramitesSheet(build, { concepto, observaciones }),
      ]);
      setSavedPath(output);
    } catch (e) {
      setError(String(e));
    } finally {
      setGenerating(false);
    }
  }

  function reset() {
    setFilePath("");
    setSheets([]);
    setSheetName("");
    setBuild(null);
    setSavedPath(null);
    setError("");
  }

  const preview = useMemo(
    () => (build ? build.included.slice(0, PREVIEW_LIMIT) : []),
    [build],
  );

  const lamp: LampTone = loading || generating
    ? "amber"
    : error
      ? "red"
      : build && build.included.length > 0
        ? "green"
        : "idle";

  const missingCritical =
    build?.missing.includes("Numero_Factura") || build?.missing.includes("Codigo_Glosa_Dev");

  return (
    <div className="flex h-full min-h-0 flex-col">
      <StationTitle
        icon={<FileSpreadsheet className="h-5 w-5" />}
        name="Cargue trámites"
        description="Arma el archivo TRAMITES para Dinámica Gerencial desde el Excel de glosas"
        lamp={lamp}
      >
        {loading && <Loader2 className="spinner h-4 w-4 text-sky-400" />}
      </StationTitle>

      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
        <section
          data-drop-zone="tramites"
          className={[
            "panel-flat p-4 transition",
            activeZone === "tramites" || isDragging ? "ring-1 ring-amber-500/60" : "",
          ].join(" ")}
        >
          <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="plate flex items-center gap-1.5 text-slate-200">
                <FileSpreadsheet className="h-3.5 w-3.5 text-sky-400" /> Excel de glosas / devoluciones
              </h2>
              <p className="mt-1 text-xs text-slate-400">
                Solo se toman las devoluciones{" "}
                <span className="font-mono">{TRAMITES_CODIGOS.join(" y ")}</span>; las demás se omiten
                y se avisan.
              </p>
            </div>
            <Key onClick={browse} disabled={loading || generating}>
              <FolderOpen className="h-3.5 w-3.5" /> Cargar Excel
            </Key>
          </div>
          {filePath && (
            <div className="flex min-w-0 flex-wrap items-center gap-3">
              <span
                className="well min-w-0 max-w-full flex-1 truncate px-2 py-1 font-mono text-[11px] text-slate-300"
                title={filePath}
              >
                {filePath}
              </span>
              {sheets.length > 1 && (
                <select
                  value={sheetName}
                  onChange={(event) => loadFile(filePath, event.target.value)}
                  className="field text-xs"
                  disabled={generating}
                >
                  {sheets.map((sheet) => (
                    <option key={sheet.name} value={sheet.name}>
                      {sheet.name}
                    </option>
                  ))}
                </select>
              )}
            </div>
          )}
          {build && build.missing.length > 0 && (
            <p className="mt-2 flex items-center gap-2 text-xs text-amber-300">
              <AlertTriangle className="h-3.5 w-3.5" /> No se encontraron columnas:{" "}
              {build.missing.join(", ")}
            </p>
          )}
        </section>

        <section className="panel-flat p-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="flex flex-col gap-1.5">
              <span className="plate text-slate-400">Concepto de trámite (código respuesta)</span>
              <input
                value={concepto}
                onChange={(event) => setConcepto(event.target.value)}
                placeholder="RE9901"
                className="field font-mono text-sm"
              />
              <span className="text-[11px] text-slate-500">
                Va en <span className="font-mono">CRNCONOBJ</span> y se recuerda para la próxima.
              </span>
            </label>

            <label className="flex flex-col gap-1.5">
              <span className="plate text-slate-400">Observaciones (CTOOBSERV / CTDOBSERV)</span>
              <textarea
                value={observaciones}
                onChange={(event) => setObservaciones(event.target.value)}
                placeholder="Texto que se repite en todas las filas…"
                rows={3}
                className="field min-h-[4.5rem] resize-y text-xs"
              />
              <span className="text-[11px] text-slate-500">
                Se escribe igual en <span className="font-mono">CTOOBSERV</span> y{" "}
                <span className="font-mono">CTDOBSERV</span>.
              </span>
            </label>
          </div>
          <p className="mt-3 flex items-center gap-2 text-[11px] text-amber-300/90">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
            <span className="font-mono">CRNRECOBJC</span> y <span className="font-mono">CRNRECOBJD</span>{" "}
            (OIDs internos de DG) se generan en blanco: hay que completarlos antes de importar.
          </p>
        </section>

        {error && (
          <div className="relay flex items-start gap-2 rounded-xl border border-rose-700/60 bg-rose-950/60 px-3.5 py-2.5 text-sm text-rose-200">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {savedPath && (
          <div className="relay flex items-center gap-2 rounded-xl border border-emerald-700/60 bg-emerald-950/50 px-3.5 py-2.5 text-sm text-emerald-200">
            <Check className="h-4 w-4 shrink-0" />
            <span className="min-w-0 flex-1 truncate">Excel generado: {savedPath}</span>
            <Key variant="ghost" size="sm" onClick={() => revealItemInDir(savedPath)}>
              Abrir carpeta
            </Key>
          </div>
        )}

        {build && (
          <>
            <section className="panel-flat p-4">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                <Readout value={build.included.length} label="trámites" />
                <span className="flex items-center gap-1.5 text-xs text-sky-300">
                  <Lamp tone="blue" size="sm" /> {formatValor(build.totalAceptado)} aceptado
                </span>
                {build.omitted.length > 0 && (
                  <span className="flex items-center gap-1.5 text-xs text-amber-300">
                    <Lamp tone="amber" size="sm" /> {build.omitted.length} omitidas
                  </span>
                )}
              </div>
            </section>

            {preview.length > 0 && (
              <section className="panel fadein p-4">
                <div className="well max-h-[560px] overflow-auto">
                  <table className="w-full border-collapse text-[13px]">
                    <thead>
                      <tr>
                        {["CDCONSEC", "Factura", "Código", "CTDVALACE", "GENTERCER"].map((header) => (
                          <th
                            key={header}
                            className="plate sticky top-0 z-[1] whitespace-nowrap border-b border-slate-800 bg-slate-900/95 px-3 py-2 text-left text-[10px] text-slate-400"
                          >
                            {header}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {preview.map((row, index) => (
                        <tr key={row.rowIndex} className="border-b border-slate-800/60 hover:bg-slate-800/40">
                          <td className="whitespace-nowrap px-3 py-2 font-mono text-slate-400">
                            {index + 1}
                          </td>
                          <td className="whitespace-nowrap px-3 py-2 font-mono text-slate-200">
                            {row.factura}
                          </td>
                          <td className="whitespace-nowrap px-3 py-2 font-mono text-sky-300">
                            {row.codigo || "—"}
                          </td>
                          <td className="whitespace-nowrap px-3 py-2 font-mono text-slate-300">
                            {formatValor(row.valorAceptado)}
                          </td>
                          <td className="whitespace-nowrap px-3 py-2 font-mono text-slate-400">
                            {row.nit || "—"}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {build.included.length > preview.length && (
                  <p className="mt-2 text-[11px] text-slate-500">
                    Mostrando {preview.length} de {build.included.length}. El Excel lleva todas.
                  </p>
                )}
              </section>
            )}

            {build.omitted.length > 0 && (
              <section className="panel-flat p-4">
                <h2 className="plate mb-2 flex items-center gap-1.5 text-slate-300">
                  <AlertTriangle className="h-3.5 w-3.5 text-amber-400" /> Omitidas (no llevan trámite)
                </h2>
                <div className="well max-h-40 overflow-auto">
                  <table className="w-full border-collapse text-[12px]">
                    <thead>
                      <tr>
                        {["Fila", "Factura", "Código"].map((header) => (
                          <th
                            key={header}
                            className="plate sticky top-0 border-b border-slate-800 bg-slate-900/95 px-3 py-1.5 text-left text-[10px] text-slate-400"
                          >
                            {header}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {build.omitted.map((row) => (
                        <tr key={row.rowIndex} className="border-b border-slate-800/40">
                          <td className="px-3 py-1.5 font-mono text-slate-500">{row.rowIndex}</td>
                          <td className="px-3 py-1.5 font-mono text-slate-300">{row.factura}</td>
                          <td className="px-3 py-1.5 font-mono text-amber-300">{row.codigo || "—"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            )}
          </>
        )}
      </div>

      <footer className="panel-flat mt-3 shrink-0 px-4 py-3">
        <div className="flex flex-wrap items-center gap-3">
          <Lamp tone={lamp} size="sm" blink={loading || generating} />
          <span className="min-w-0 flex-1 text-xs text-slate-500">
            {loading
              ? "Cargando…"
              : !build
                ? "Carga el Excel de glosas para empezar."
                : `${build.included.length} trámites listos · se guardará TRAMITES.xlsx junto al Excel de glosas.`}
          </span>
          {build && (
            <Key variant="ghost" onClick={reset} disabled={generating}>
              <Trash2 className="h-3.5 w-3.5" /> Limpiar
            </Key>
          )}
          <Key
            variant="primary"
            onClick={generate}
            disabled={generating || loading || missingCritical || !build || build.included.length === 0}
            className="px-5 py-2.5 text-sm"
            title={
              missingCritical
                ? "Faltan columnas obligatorias en el Excel"
                : build && build.included.length === 0
                  ? "No hay trámites para cargar"
                  : "Generar TRAMITES.xlsx"
            }
          >
            {generating ? (
              <Loader2 className="spinner h-3.5 w-3.5" />
            ) : (
              <FileSpreadsheet className="h-3.5 w-3.5" />
            )}
            {generating ? "Generando…" : "Generar TRAMITES"}
          </Key>
        </div>
      </footer>
    </div>
  );
}
