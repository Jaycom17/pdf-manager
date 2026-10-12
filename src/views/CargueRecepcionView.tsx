import { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  Check,
  FileSpreadsheet,
  FolderOpen,
  Loader2,
  Trash2,
  Upload,
} from "lucide-react";
import { open } from "@tauri-apps/plugin-dialog";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { EXCEL_FILTERS, listSheets, readSheet, type SheetSummary, type TableData } from "../lib/excel";
import { defaultOutputDir, uniqueOutputPath } from "../lib/backend";
import { useExcelFileDrop } from "../lib/useExcelFileDrop";
import { Key, Lamp, Readout, StationTitle } from "../components/panel";
import {
  buildObjeciones,
  buildObjecionesSheet,
  loadCtnCencos,
  loadObsConCodigo,
  loadUsuario,
  saveCtnCencos,
  saveObsConCodigo,
  saveUsuario,
  writeTypedXlsx,
  type ObjecionesBuild,
} from "../lib/dinamica";

type LampTone = "green" | "amber" | "red" | "blue" | "idle";

const PREVIEW_LIMIT = 400;

function formatValor(value: number): string {
  return new Intl.NumberFormat("es-CO").format(value);
}

export function CargueRecepcionView() {
  const [filePath, setFilePath] = useState("");
  const [sheets, setSheets] = useState<SheetSummary[]>([]);
  const [sheetName, setSheetName] = useState("");
  const [build, setBuild] = useState<ObjecionesBuild | null>(null);
  const [usuario, setUsuario] = useState(() => loadUsuario());
  const [ctnCencos, setCtnCencos] = useState(() => loadCtnCencos());
  const [obsConCodigo, setObsConCodigo] = useState(() => loadObsConCodigo());
  const [loading, setLoading] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [savedPath, setSavedPath] = useState<string | null>(null);
  const [error, setError] = useState("");

  useEffect(() => saveUsuario(usuario), [usuario]);
  useEffect(() => saveCtnCencos(ctnCencos), [ctnCencos]);
  useEffect(() => saveObsConCodigo(obsConCodigo), [obsConCodigo]);

  async function loadFile(path: string, sheet?: string) {
    setLoading(true);
    setError("");
    setSavedPath(null);
    try {
      const list = await listSheets(path);
      setSheets(list);
      const chosen = sheet ?? list[0]?.name ?? "";
      const data: TableData = await readSheet(path, chosen);
      setBuild(buildObjeciones(data));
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
    if (zone === null || zone === "objeciones") {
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
      const output = await uniqueOutputPath(dir, "OBJECIONES.xlsx");
      await writeTypedXlsx(output, [
        buildObjecionesSheet(build, { usuario, ctnCencos, obsConCodigo }),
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
        icon={<Upload className="h-5 w-5" />}
        name="Cargue recepción"
        description="Arma el archivo OBJECIONES para Dinámica Gerencial desde el Excel de glosas"
        lamp={lamp}
      >
        {loading && <Loader2 className="spinner h-4 w-4 text-sky-400" />}
      </StationTitle>

      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
        <section
          data-drop-zone="objeciones"
          className={[
            "panel-flat p-4 transition",
            activeZone === "objeciones" || isDragging ? "ring-1 ring-amber-500/60" : "",
          ].join(" ")}
        >
          <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="plate flex items-center gap-1.5 text-slate-200">
                <FileSpreadsheet className="h-3.5 w-3.5 text-sky-400" /> Excel de glosas / devoluciones
              </h2>
              <p className="mt-1 text-xs text-slate-400">
                Suelta el archivo aquí o cárgalo. Solo se toman los códigos de devolución{" "}
                <span className="font-mono">DE…</span>; los demás se omiten y se avisan.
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
              <span className="plate text-slate-400">Usuario que carga (cédula)</span>
              <input
                value={usuario}
                onChange={(event) => setUsuario(event.target.value)}
                placeholder="Ej. 1002957517"
                inputMode="numeric"
                className="field font-mono text-sm"
              />
              <span className="text-[11px] text-slate-500">
                Va en <span className="font-mono">GENUSUARIO4</span> y se recuerda para la próxima.
              </span>
            </label>

            <label className="flex flex-col gap-1.5">
              <span className="plate text-slate-400">Centro de costos (opcional)</span>
              <input
                value={ctnCencos}
                onChange={(event) => setCtnCencos(event.target.value)}
                placeholder="Ej. 115 (déjalo vacío para no enviarlo)"
                className="field font-mono text-sm"
              />
              <span className="text-[11px] text-slate-500">
                Va en <span className="font-mono">CTNCENCOS</span>. Vacío = columna en blanco; se
                recuerda para la próxima.
              </span>
            </label>

            <div className="flex flex-col gap-1.5">
              <span className="plate text-slate-400">Texto de observaciones</span>
              <div className="flex flex-wrap items-center gap-2">
                <Key
                  size="sm"
                  variant={obsConCodigo ? "primary" : "default"}
                  onClick={() => setObsConCodigo(true)}
                >
                  Código + descripción
                </Key>
                <Key
                  size="sm"
                  variant={!obsConCodigo ? "primary" : "default"}
                  onClick={() => setObsConCodigo(false)}
                >
                  Solo descripción
                </Key>
              </div>
              <span className="text-[11px] text-slate-500">
                Se escribe igual en <span className="font-mono">CROOBSERV</span> y{" "}
                <span className="font-mono">CRDOBSERV</span>.
              </span>
            </div>
          </div>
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
                <Readout value={build.included.length} label="recepciones" />
                <span className="flex items-center gap-1.5 text-xs text-sky-300">
                  <Lamp tone="blue" size="sm" /> {formatValor(build.totalValor)} en objeciones
                </span>
                {build.omitted.length > 0 && (
                  <span className="flex items-center gap-1.5 text-xs text-amber-300">
                    <Lamp tone="amber" size="sm" /> {build.omitted.length} omitidas
                  </span>
                )}
                {build.sinFecha > 0 && (
                  <span className="flex items-center gap-1.5 text-xs text-rose-300">
                    <Lamp tone="red" size="sm" /> {build.sinFecha} sin fecha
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
                        {["CDCONSEC", "Fecha obj", "Factura", "Código", "CROVALOBJ", "Observación"].map(
                          (header) => (
                            <th
                              key={header}
                              className="plate sticky top-0 z-[1] whitespace-nowrap border-b border-slate-800 bg-slate-900/95 px-3 py-2 text-left text-[10px] text-slate-400"
                            >
                              {header}
                            </th>
                          ),
                        )}
                      </tr>
                    </thead>
                    <tbody>
                      {preview.map((row) => (
                        <tr key={row.rowIndex} className="border-b border-slate-800/60 hover:bg-slate-800/40">
                          <td className="whitespace-nowrap px-3 py-2 font-mono text-slate-400">
                            {row.consec}
                          </td>
                          <td className="whitespace-nowrap px-3 py-2 font-mono text-slate-400">
                            {row.fechaObj
                              ? row.fechaObj.split("-").reverse().join("/")
                              : "—"}
                          </td>
                          <td className="whitespace-nowrap px-3 py-2 font-mono text-slate-200">
                            {row.factura}
                          </td>
                          <td className="whitespace-nowrap px-3 py-2 font-mono text-sky-300">
                            {row.codigo || "—"}
                          </td>
                          <td className="whitespace-nowrap px-3 py-2 font-mono text-slate-300">
                            {formatValor(row.valorTotal)}
                          </td>
                          <td className="px-3 py-2 text-slate-400">
                            <span
                              className="block max-w-[520px] truncate"
                              title={row.descripcion}
                            >
                              {row.descripcion || "—"}
                            </span>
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
                  <AlertTriangle className="h-3.5 w-3.5 text-amber-400" /> Omitidas (no son
                  devolución)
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
                : `${build.included.length} recepciones listas · se guardará OBJECIONES.xlsx junto al Excel de glosas.`}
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
                  ? "No hay devoluciones para cargar"
                  : "Generar OBJECIONES.xlsx"
            }
          >
            {generating ? (
              <Loader2 className="spinner h-3.5 w-3.5" />
            ) : (
              <Upload className="h-3.5 w-3.5" />
            )}
            {generating ? "Generando…" : "Generar OBJECIONES"}
          </Key>
        </div>
      </footer>
    </div>
  );
}
