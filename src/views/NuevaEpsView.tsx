import { useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import {
  AlertTriangle,
  CheckCircle2,
  FileSearch,
  FileSpreadsheet,
  FolderOpen,
  Loader2,
  Play,
  Save,
  Trash2,
} from "lucide-react";
import { DataTable } from "../components/ExcelTable";
import { EXCEL_FILTERS, listSheets, readSheet, type SheetSummary, type TableData } from "../lib/excel";
import { fileName, uid } from "../lib/pdf";
import {
  buildGlosasSheet,
  buildPlantillaSheet,
  buildReportSheet,
  DEFAULT_CODIGO_RESPUESTA,
  defaultTemplates,
  DOC_TYPES,
  DOC_TYPE_LABEL,
  listPdfs,
  processDevoluciones,
  writeXlsx,
  type DocType,
  type ExtractionSource,
  type ProcessSummary,
  type TemplateSet,
} from "../lib/nuevaeps";
import { uniqueOutputPath } from "../lib/backend";

type ExcelItem = {
  id: string;
  path: string;
  name: string;
  sheets: SheetSummary[];
  sheetName: string;
  headers: string[];
};

type SavedFiles = {
  glosas: string;
  plantilla: string;
  report: string;
};

const SOURCE_LABEL: Record<ExtractionSource, string> = {
  texto: "Texto del PDF",
  "windows-ocr": "OCR Windows",
  tesseract: "OCR Tesseract",
  ninguno: "—",
};

type TemplateEditorProps = {
  title: string;
  templates: TemplateSet;
  activeType: DocType;
  onSelectType: (type: DocType) => void;
  onChange: (value: string) => void;
};

function TemplateEditor({
  title,
  templates,
  activeType,
  onSelectType,
  onChange,
}: TemplateEditorProps) {
  return (
    <div className="flex flex-col gap-2">
      <span className="text-[11px] font-semibold text-slate-400">{title}</span>
      <div className="flex flex-wrap gap-1">
        {DOC_TYPES.map((type) => (
          <button
            key={type}
            type="button"
            onClick={() => onSelectType(type)}
            title={DOC_TYPE_LABEL[type]}
            className={[
              "rounded-md border px-2.5 py-1 text-[11px] font-bold transition",
              activeType === type
                ? "border-sky-500 bg-sky-500/15 text-sky-200"
                : "border-slate-700 text-slate-400 hover:border-sky-500 hover:text-slate-200",
            ].join(" ")}
          >
            {type}
          </button>
        ))}
      </div>
      <textarea
        value={templates[activeType]}
        onChange={(e) => onChange(e.target.value)}
        rows={6}
        className="rounded-md border border-slate-700 bg-slate-950 px-2.5 py-2 text-xs leading-relaxed text-slate-100 outline-none focus:border-sky-500"
      />
      <span className="text-[10px] text-slate-500">{DOC_TYPE_LABEL[activeType]}</span>
    </div>
  );
}

export function NuevaEpsView() {
  const [glosas, setGlosas] = useState<ExcelItem | null>(null);
  const [glosasData, setGlosasData] = useState<TableData | null>(null);
  const [plantilla, setPlantilla] = useState<ExcelItem | null>(null);
  const [pdfDir, setPdfDir] = useState("");
  const [pdfCount, setPdfCount] = useState<number | null>(null);
  const [outputDir, setOutputDir] = useState("");
  const [templates, setTemplates] = useState<TemplateSet>(() => defaultTemplates());
  const [activeType, setActiveType] = useState<DocType>("CC");
  const [padFactura, setPadFactura] = useState(true);
  const [autoCodigo, setAutoCodigo] = useState(true);

  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [progress, setProgress] = useState({ done: 0, total: 0, factura: "" });
  const [summary, setSummary] = useState<ProcessSummary | null>(null);
  const [saved, setSaved] = useState<SavedFiles | null>(null);
  const [error, setError] = useState("");

  async function loadExcel(paths: string[], target: "glosas" | "plantilla") {
    setError("");
    const path = paths[0];
    try {
      const sheets = await listSheets(path);
      const first = sheets[0];
      const item: ExcelItem = {
        id: uid(),
        path,
        name: fileName(path),
        sheets,
        sheetName: first?.name ?? "",
        headers: first?.headers ?? [],
      };
      if (target === "glosas") {
        setGlosas(item);
        if (first) setGlosasData(await readSheet(path, first.name));
        setSummary(null);
        setSaved(null);
      } else {
        setPlantilla(item);
      }
    } catch (e) {
      setError(String(e));
    }
  }

  async function changeGlosasSheet(item: ExcelItem, sheetName: string) {
    setError("");
    const sheet = item.sheets.find((s) => s.name === sheetName);
    const next = { ...item, sheetName, headers: sheet?.headers ?? [] };
    setGlosas(next);
    setSummary(null);
    setSaved(null);
    try {
      setGlosasData(await readSheet(item.path, sheetName));
    } catch (e) {
      setError(String(e));
    }
  }

  async function changePlantillaSheet(item: ExcelItem, sheetName: string) {
    const sheet = item.sheets.find((s) => s.name === sheetName);
    setPlantilla({ ...item, sheetName, headers: sheet?.headers ?? [] });
  }

  async function browseExcel(target: "glosas" | "plantilla") {
    const selected = await open({ multiple: false, filters: EXCEL_FILTERS });
    if (!selected || Array.isArray(selected)) return;
    await loadExcel([selected], target);
  }

  async function browsePdfDir() {
    setError("");
    const selected = await open({ directory: true, multiple: false });
    if (!selected || Array.isArray(selected)) return;
    try {
      const files = await listPdfs(selected);
      setPdfDir(selected);
      setPdfCount(files.length);
      setSummary(null);
      setSaved(null);
    } catch (e) {
      setError(String(e));
    }
  }

  async function process() {
    setError("");
    if (!glosasData || !glosas) {
      setError("Carga el archivo de glosas de devoluciones.");
      return;
    }
    if (!pdfDir) {
      setError("Selecciona la carpeta con los PDFs de facturas.");
      return;
    }
    setBusy(true);
    setSummary(null);
    setSaved(null);
    setProgress({ done: 0, total: glosasData.rows.length, factura: "" });
    try {
      const result = await processDevoluciones(
        {
          glosas: glosasData,
          plantillaHeaders: plantilla?.headers ?? [],
          pdfDir,
          padFactura,
          templates,
        },
        (done, total, factura) => setProgress({ done, total, factura }),
      );
      setSummary(result);
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }

  async function save() {
    if (!summary || !glosasData) return;
    setError("");
    let dir = outputDir;
    if (!dir) {
      const chosen = await open({ directory: true, multiple: false });
      if (!chosen || Array.isArray(chosen)) return;
      dir = chosen;
      setOutputDir(dir);
    }
    setSaving(true);
    try {
      const glosasPath = await uniqueOutputPath(dir, "glosas_actualizado.xlsx");
      await writeXlsx(glosasPath, [
        buildGlosasSheet(glosasData, summary.results, glosas?.sheetName ?? "Glosas"),
      ]);
      const plantillaPath = await uniqueOutputPath(dir, "plantilla_cargue.xlsx");
      await writeXlsx(plantillaPath, [
        buildPlantillaSheet(plantilla?.headers ?? [], summary.results, autoCodigo),
      ]);
      const reportPath = await uniqueOutputPath(dir, "reporte_fallas.xlsx");
      await writeXlsx(reportPath, [buildReportSheet(summary.results)]);
      setSaved({ glosas: glosasPath, plantilla: plantillaPath, report: reportPath });
    } catch (e) {
      setError(String(e));
    } finally {
      setSaving(false);
    }
  }

  const okResults = summary?.results.filter((r) => r.error === null) ?? [];
  const failedResults = summary?.results.filter((r) => r.error !== null) ?? [];
  const percentage = progress.total > 0 ? Math.round((progress.done / progress.total) * 100) : 0;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-center justify-between gap-2 border-b border-slate-800 px-4 py-2">
        <div className="flex items-center gap-2 text-sm text-slate-300">
          <FileSearch className="h-4 w-4 text-sky-400" />
          <span className="font-medium">Nueva EPS · Devoluciones</span>
          <span className="text-xs text-slate-500">
            · extrae la autorización (POS) y arma la respuesta
          </span>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={process}
            disabled={busy}
            className="flex items-center gap-1.5 rounded-md bg-sky-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-sky-500 disabled:cursor-not-allowed disabled:bg-slate-700 disabled:text-slate-400"
          >
            {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5" />}
            {busy ? "Procesando…" : "Procesar devoluciones"}
          </button>
        </div>
      </div>

      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
        <div className="grid gap-3 lg:grid-cols-2">
          <section className="rounded-xl border border-slate-800 bg-slate-900/40 p-4">
            <div className="mb-3 flex items-start justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold text-slate-100">1. Glosas de devoluciones</h2>
                <p className="text-xs text-slate-400">
                  Excel con las devoluciones de la Nueva EPS.
                </p>
              </div>
              {glosas && (
                <button
                  onClick={() => {
                    setGlosas(null);
                    setGlosasData(null);
                    setSummary(null);
                    setSaved(null);
                  }}
                  className="flex items-center gap-1.5 rounded-md border border-slate-700 px-2.5 py-1 text-xs text-slate-300 transition hover:border-rose-500 hover:text-rose-400"
                >
                  <Trash2 className="h-3.5 w-3.5" /> Quitar
                </button>
              )}
            </div>
            {!glosas ? (
              <button
                onClick={() => browseExcel("glosas")}
                className="flex w-full flex-col items-center gap-2 rounded-xl border-2 border-dashed border-slate-700 bg-slate-900/40 px-6 py-8 text-center transition hover:border-sky-500"
              >
                <FileSpreadsheet className="h-6 w-6 text-sky-300" />
                <span className="text-sm font-semibold text-slate-100">
                  Seleccionar glosas_devoluciones.xlsx
                </span>
              </button>
            ) : (
              <div className="space-y-3">
                <div className="flex items-center gap-3 rounded-xl border border-slate-800 bg-slate-950/60 p-3">
                  <FileSpreadsheet className="h-4 w-4 shrink-0 text-sky-300" />
                  <span className="min-w-0 flex-1 truncate text-sm font-semibold text-slate-100">
                    {glosas.name}
                  </span>
                  <select
                    className="rounded-md border border-slate-700 bg-slate-900 px-2 py-1.5 text-xs text-slate-100 outline-none focus:border-sky-500"
                    value={glosas.sheetName}
                    onChange={(e) => changeGlosasSheet(glosas, e.target.value)}
                  >
                    {glosas.sheets.map((s) => (
                      <option key={s.name} value={s.name}>
                        {s.name} ({s.rowCount} filas)
                      </option>
                    ))}
                  </select>
                </div>
                {glosasData && (
                  <p className="text-xs text-slate-400">
                    {glosasData.rowCount} filas · {glosasData.headers.length} columnas
                  </p>
                )}
              </div>
            )}
          </section>

          <section className="rounded-xl border border-slate-800 bg-slate-900/40 p-4">
            <div className="mb-3 flex items-start justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold text-slate-100">2. Plantilla de cargue</h2>
                <p className="text-xs text-slate-400">
                  Solo se usan sus encabezados para el archivo de salida. Opcional.
                </p>
              </div>
              {plantilla && (
                <button
                  onClick={() => setPlantilla(null)}
                  className="flex items-center gap-1.5 rounded-md border border-slate-700 px-2.5 py-1 text-xs text-slate-300 transition hover:border-rose-500 hover:text-rose-400"
                >
                  <Trash2 className="h-3.5 w-3.5" /> Quitar
                </button>
              )}
            </div>
            {!plantilla ? (
              <button
                onClick={() => browseExcel("plantilla")}
                className="flex w-full flex-col items-center gap-2 rounded-xl border-2 border-dashed border-slate-700 bg-slate-900/40 px-6 py-8 text-center transition hover:border-sky-500"
              >
                <FileSpreadsheet className="h-6 w-6 text-sky-300" />
                <span className="text-sm font-semibold text-slate-100">
                  Seleccionar PLANTILLA DE CARGUE.xlsx
                </span>
              </button>
            ) : (
              <div className="space-y-3">
                <div className="flex items-center gap-3 rounded-xl border border-slate-800 bg-slate-950/60 p-3">
                  <FileSpreadsheet className="h-4 w-4 shrink-0 text-sky-300" />
                  <span className="min-w-0 flex-1 truncate text-sm font-semibold text-slate-100">
                    {plantilla.name}
                  </span>
                  <select
                    className="rounded-md border border-slate-700 bg-slate-900 px-2 py-1.5 text-xs text-slate-100 outline-none focus:border-sky-500"
                    value={plantilla.sheetName}
                    onChange={(e) => changePlantillaSheet(plantilla, e.target.value)}
                  >
                    {plantilla.sheets.map((s) => (
                      <option key={s.name} value={s.name}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {plantilla.headers.map((header, index) => (
                    <span
                      key={index}
                      className="rounded-full border border-slate-800 bg-slate-950/60 px-2.5 py-0.5 text-[11px] text-slate-300"
                    >
                      {header}
                    </span>
                  ))}
                </div>
              </div>
            )}
          </section>
        </div>

        <section className="rounded-xl border border-slate-800 bg-slate-900/40 p-4">
          <div className="mb-3">
            <h2 className="text-sm font-semibold text-slate-100">3. Carpeta de PDFs</h2>
            <p className="text-xs text-slate-400">
              Los PDFs de las facturas (con o sin ceros: SJP0000749163.pdf o SJP749163.pdf).
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <button
              onClick={browsePdfDir}
              className="flex items-center gap-1.5 rounded-md border border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:border-sky-500 hover:text-white"
            >
              <FolderOpen className="h-3.5 w-3.5" /> Elegir carpeta
            </button>
            {pdfDir && (
              <span className="text-xs text-slate-400">
                {pdfCount ?? 0} PDFs ·{" "}
                <code className="rounded bg-slate-800 px-1.5 py-0.5 text-[11px] text-slate-300">
                  {pdfDir}
                </code>
              </span>
            )}
          </div>
        </section>

        <section className="rounded-xl border border-slate-800 bg-slate-900/40 p-4">
          <div className="mb-3">
            <h2 className="text-sm font-semibold text-slate-100">4. Plantilla de texto y opciones</h2>
            <p className="text-xs text-slate-400">
              Usa <code className="text-sky-300">{"{date}"}</code> para la fecha y{" "}
              <code className="text-sky-300">{"{autorizaciones}"}</code>, que se reemplaza por cada
              autorización rotulada como <code className="text-sky-300">N° (POS) …</code>. La misma
              plantilla se usa para la observación y para la justificación. Cada tipo de documento
              (CC, CN, RC, TI) tiene su propia plantilla.
            </p>
          </div>
          <TemplateEditor
            title="Plantilla de respuesta"
            templates={templates}
            activeType={activeType}
            onSelectType={setActiveType}
            onChange={(value) => setTemplates((prev) => ({ ...prev, [activeType]: value }))}
          />
          <div className="mt-3 flex flex-wrap gap-4">
            <label className="flex items-center gap-2 text-xs text-slate-300">
              <input
                type="checkbox"
                checked={padFactura}
                onChange={(e) => setPadFactura(e.target.checked)}
                className="h-4 w-4 accent-sky-500"
              />
              Rellenar factura a 10 dígitos (SJP + ceros)
            </label>
            <label className="flex items-center gap-2 text-xs text-slate-300">
              <input
                type="checkbox"
                checked={autoCodigo}
                onChange={(e) => setAutoCodigo(e.target.checked)}
                className="h-4 w-4 accent-sky-500"
              />
              Poner Código Respuesta {DEFAULT_CODIGO_RESPUESTA} automáticamente
            </label>
          </div>
        </section>

        {busy && (
          <section className="rounded-xl border border-slate-800 bg-slate-900/40 p-4">
            <div className="mb-2 flex items-center justify-between text-xs text-slate-300">
              <span className="truncate">
                Procesando {progress.done}/{progress.total} · {progress.factura}
              </span>
              <span>{percentage}%</span>
            </div>
            <div className="h-2 overflow-hidden rounded-full bg-slate-800">
              <div
                className="h-full rounded-full bg-sky-500 transition-all"
                style={{ width: `${percentage}%` }}
              />
            </div>
          </section>
        )}

        {error && (
          <div className="flex items-start gap-2 rounded-xl border border-rose-700 bg-rose-950/50 px-3.5 py-2.5 text-sm text-rose-200">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {summary && (
          <>
            <section className="rounded-xl border border-slate-800 bg-slate-900/40 p-4">
              <div className="mb-3 flex items-center justify-between gap-3">
                <div className="flex items-center gap-3 text-sm">
                  <h2 className="font-semibold text-slate-100">Resultado</h2>
                  <span className="flex items-center gap-1 rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-xs font-bold text-emerald-300">
                    <CheckCircle2 className="h-3.5 w-3.5" /> {summary.ok} listas
                  </span>
                  <span className="flex items-center gap-1 rounded-full bg-amber-500/15 px-2.5 py-0.5 text-xs font-bold text-amber-300">
                    <AlertTriangle className="h-3.5 w-3.5" /> {summary.failed} con fallas
                  </span>
                </div>
                <button
                  onClick={save}
                  disabled={saving}
                  className="flex items-center gap-1.5 rounded-md bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-emerald-500 disabled:cursor-not-allowed disabled:bg-slate-700 disabled:text-slate-400"
                >
                  {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
                  {saving ? "Guardando…" : "Guardar Excel"}
                </button>
              </div>
              <DataTable
                headers={[
                  "Factura",
                  "Tipo",
                  "Fecha",
                  "Autorizaciones (POS)",
                  "Fuente",
                  "PDF",
                ]}
                rows={okResults.map((r) => [
                  r.facturaOutput,
                  r.docType,
                  r.fecha ?? "",
                  r.autorizaciones.map((code) => `N° (POS) ${code}`).join(", "),
                  r.sources.map((s) => SOURCE_LABEL[s]).join(" + ") || "—",
                  r.pdfPath ? fileName(r.pdfPath) : "",
                ])}
                emptyText="No hay filas procesadas correctamente."
              />
            </section>

            {saved && (
              <section className="rounded-xl border border-emerald-800 bg-emerald-950/30 p-4">
                <h2 className="mb-2 text-sm font-semibold text-emerald-200">Archivos generados</h2>
                <ul className="space-y-1.5 text-xs text-emerald-100">
                  {[
                    ["Glosas actualizadas", saved.glosas],
                    ["Plantilla de cargue", saved.plantilla],
                    ["Reporte de fallas", saved.report],
                  ].map(([label, path]) => (
                    <li key={path} className="flex items-center gap-2">
                      <button
                        onClick={() => revealItemInDir(path)}
                        className="rounded border border-emerald-700 px-2 py-0.5 text-[11px] transition hover:bg-emerald-900/40"
                      >
                        Abrir carpeta
                      </button>
                      <span className="font-semibold">{label}:</span>
                      <code className="truncate">{path}</code>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            {failedResults.length > 0 && (
              <section className="rounded-xl border border-amber-800/60 bg-amber-950/20 p-4">
                <div className="mb-3">
                  <h2 className="text-sm font-semibold text-amber-200">Reporte de fallas</h2>
                  <p className="text-xs text-amber-200/70">
                    Revisa estos casos antes de subir la plantilla.
                  </p>
                </div>
                <DataTable
                  headers={["Factura", "Qué faltó"]}
                  rows={failedResults.map((r) => [r.facturaOutput || r.factura, r.error ?? ""])}
                  emptyText="Sin fallas."
                />
              </section>
            )}
          </>
        )}
      </div>

      <footer className="border-t border-slate-800 bg-slate-900/70 px-4 py-3">
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0 flex-1">
            {outputDir ? (
              <>
                <span className="text-[11px] text-slate-400">Guardar en</span>
                <p className="truncate text-xs font-semibold text-slate-300" title={outputDir}>
                  {outputDir}
                </p>
              </>
            ) : (
              <span className="text-xs text-slate-400">
                Se te pedirá la carpeta de salida al guardar.
              </span>
            )}
          </div>
          <button
            onClick={process}
            disabled={busy}
            className="shrink-0 rounded-md bg-sky-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-sky-500 disabled:cursor-not-allowed disabled:bg-slate-700 disabled:text-slate-400"
          >
            {busy ? "Procesando…" : "Procesar devoluciones"}
          </button>
        </div>
      </footer>
    </div>
  );
}
