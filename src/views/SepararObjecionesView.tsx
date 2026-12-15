import { useMemo, useRef, useState } from "react";
import { open, save } from "@tauri-apps/plugin-dialog";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Download,
  FileSearch,
  FileText,
  FolderOpen,
  Layers,
  Loader2,
  Play,
  Scissors,
  Search,
  Trash2,
  X,
} from "lucide-react";
import { PdfViewer } from "../workspace/PdfViewer";
import { Key, Lamp, Meter, Plate, Readout, StationTitle } from "../components/panel";
import { inspectPdf, readFile, uniqueOutputPath } from "../lib/backend";
import { listPdfs } from "../lib/nuevaeps";
import { fileName } from "../lib/pdf";
import {
  clearStaging,
  getSessionRunId,
  resetSessionRunId,
  stagePaths,
} from "../lib/soportes-staging";
import {
  buildReport,
  compareWithReference,
  exportObjeciones,
  groupDocuments,
  indexPdf,
  loadReferenceExcel,
  loadReferenceText,
  normalizarFactura,
  writeReport,
  type ObjecionAnalysis,
  type ObjecionDoc,
} from "../lib/separar-objeciones";

type Filter = "all" | "complete" | "incomplete" | "tramite" | "recepcion";
type ExportMode = "tipo" | "factura";

const FILTERS: Array<{ id: Filter; label: string }> = [
  { id: "all", label: "Todas" },
  { id: "complete", label: "Completas" },
  { id: "incomplete", label: "Incompletas" },
  { id: "tramite", label: "Con trámite" },
  { id: "recepcion", label: "Con recepción" },
];

function stamp(): string {
  const now = new Date();
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}_${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
}

function DocAssign({
  doc,
  onAssign,
}: {
  doc: ObjecionDoc;
  onAssign: (value: string) => void;
}) {
  const [value, setValue] = useState(doc.factura ?? doc.facturas[0] ?? "");
  return (
    <div className="flex items-center gap-1">
      <input
        value={value}
        onChange={(event) => setValue(event.target.value)}
        placeholder="SJP…"
        className="field h-7 w-40 py-1 font-mono text-[10px]"
        spellCheck={false}
      />
      <Key
        variant="ghost"
        size="sm"
        onClick={() => onAssign(value)}
        disabled={!value.trim()}
      >
        Asignar
      </Key>
    </div>
  );
}

export function SepararObjecionesView() {
  const [runId, setRunId] = useState(() => getSessionRunId());
  const [pdfPaths, setPdfPaths] = useState<string[]>([]);
  const [referencePath, setReferencePath] = useState("");
  const [reference, setReference] = useState<string[]>([]);
  const [referenceText, setReferenceText] = useState("");
  const [referencePaste, setReferencePaste] = useState(false);
  const [outputDir, setOutputDir] = useState("");
  const [useOcr, setUseOcr] = useState(true);
  const [analysis, setAnalysis] = useState<ObjecionAnalysis | null>(null);
  const [tempCount, setTempCount] = useState(0);
  const [busy, setBusy] = useState(false);
  const [stageMessage, setStageMessage] = useState("");
  const [progress, setProgress] = useState({ done: 0, total: 0, file: "", ocr: false });
  const [cancelled, setCancelled] = useState(false);
  const cancelRef = useRef(false);
  const [separating, setSeparating] = useState(false);
  const [exportProgress, setExportProgress] = useState({ done: 0, total: 0, name: "" });
  const [generated, setGenerated] = useState<string[]>([]);
  const [reportPath, setReportPath] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [expanded, setExpanded] = useState<string | null>(null);
  const [preview, setPreview] = useState<{ path: string; page: number; label: string } | null>(null);
  const [exportMode, setExportMode] = useState<ExportMode>("tipo");

  const comparison = useMemo(
    () =>
      analysis && reference.length > 0
        ? compareWithReference(analysis.groups, reference)
        : null,
    [analysis, reference],
  );

  const groups = analysis?.groups ?? [];
  const filteredGroups = useMemo(() => {
    const term = query.trim().toLowerCase();
    return groups.filter((group) => {
      if (filter === "complete" && !(group.hasTramite && group.hasRecepcion)) return false;
      if (filter === "incomplete" && group.hasTramite && group.hasRecepcion) return false;
      if (filter === "tramite" && !group.hasTramite) return false;
      if (filter === "recepcion" && !group.hasRecepcion) return false;
      if (!term) return true;
      return `${group.factura} ${group.docs.map((doc) => doc.pdfName).join(" ")}`
        .toLowerCase()
        .includes(term);
    });
  }, [groups, filter, query]);

  const selectedGroups = groups.filter((group) => selected.has(group.factura));
  const docCount = analysis?.docs.length ?? 0;
  const tramites = analysis?.docs.filter((doc) => doc.tipo === "TRAMITE").length ?? 0;
  const recepciones = analysis?.docs.filter((doc) => doc.tipo === "RECEPCION").length ?? 0;

  const lamp = busy || separating
    ? "amber"
    : error
      ? "red"
      : analysis
        ? "green"
        : "idle";

  async function browsePdfs() {
    const selectedFiles = await open({
      multiple: true,
      title: "Elegir PDFs de objeción",
      filters: [{ name: "PDF", extensions: ["pdf"] }],
    });
    if (!selectedFiles) return;
    const list = Array.isArray(selectedFiles) ? selectedFiles : [selectedFiles];
    addPdfs(list);
  }

  async function browseFolder() {
    const folder = await open({
      directory: true,
      multiple: false,
      title: "Elegir carpeta con PDFs de objeción",
    });
    if (typeof folder !== "string") return;
    try {
      const files = await listPdfs(folder);
      if (files.length === 0) {
        setError("La carpeta no tiene PDFs.");
        return;
      }
      addPdfs(files);
    } catch (issue) {
      setError(String(issue));
    }
  }

  function addPdfs(paths: string[]) {
    setPdfPaths((prev) => {
      const known = new Set(prev.map((path) => path.toLowerCase()));
      const next = [...prev];
      for (const path of paths) {
        if (known.has(path.toLowerCase())) continue;
        known.add(path.toLowerCase());
        next.push(path);
      }
      return next;
    });
    setAnalysis(null);
    setSelected(new Set());
    setGenerated([]);
    setReportPath("");
  }

  function removePdf(path: string) {
    setPdfPaths((prev) => prev.filter((item) => item !== path));
    setAnalysis(null);
    setSelected(new Set());
  }

  async function browseReference() {
    const selectedFile = await open({
      multiple: false,
      title: "Elegir Excel o TXT de facturas (opcional)",
      filters: [
        { name: "Excel y texto", extensions: ["xlsx", "xlsm", "xlsb", "xls", "ods", "csv", "txt"] },
      ],
    });
    if (typeof selectedFile !== "string") return;
    try {
      let list: string[] = [];
      if (/\.(txt|csv)$/i.test(selectedFile)) {
        const buffer = await readFile(selectedFile);
        const text = new TextDecoder("utf-8").decode(new Uint8Array(buffer));
        list = loadReferenceText(text);
      } else {
        list = await loadReferenceExcel(selectedFile);
      }
      if (list.length === 0) {
        setError("No se encontraron facturas en la lista.");
        return;
      }
      setReference(list);
      setReferencePath(selectedFile);
      setReferencePaste(false);
      if (analysis) {
        const wanted = new Set(list);
        setSelected(
          new Set(
            analysis.groups
              .filter((group) => wanted.has(group.factura))
              .map((group) => group.factura),
          ),
        );
      }
      setNotice(`Lista de referencia: ${list.length} factura(s).`);
      setError("");
    } catch (issue) {
      setError(String(issue));
    }
  }

  function applyReferenceText() {
    const list = loadReferenceText(referenceText);
    if (list.length === 0) {
      setError("No se encontraron facturas en el texto.");
      return;
    }
    setReference(list);
    setReferencePath("");
    setReferencePaste(false);
    if (analysis) {
      const wanted = new Set(list);
      setSelected(
        new Set(
          analysis.groups
            .filter((group) => wanted.has(group.factura))
            .map((group) => group.factura),
        ),
      );
    }
    setNotice(`Lista de referencia: ${list.length} factura(s).`);
    setError("");
  }

  function clearReference() {
    setReference([]);
    setReferencePath("");
    setReferenceText("");
  }

  async function chooseOutput() {
    const folder = await open({
      directory: true,
      multiple: false,
      title: "Elegir carpeta de salida",
    });
    if (typeof folder === "string") setOutputDir(folder);
  }

  async function analyze() {
    if (pdfPaths.length === 0) {
      setError("Elige al menos un PDF consolidado.");
      return;
    }
    setBusy(true);
    setError("");
    setNotice("");
    setAnalysis(null);
    setGenerated([]);
    setReportPath("");
    setSelected(new Set());
    setExpanded(null);
    setCancelled(false);
    cancelRef.current = false;
    setProgress({ done: 0, total: 0, file: "", ocr: false });
    try {
      setStageMessage("Copiando los PDFs a la zona temporal…");
      const group = `objeciones-${Date.now().toString(36)}`;
      const staged = await stagePaths(runId, group, pdfPaths);
      if (staged.files.length === 0) {
        throw new Error(
          staged.errors.join(" · ") || "No se pudieron copiar los PDFs.",
        );
      }
      setTempCount(staged.files.length);

      let totalPages = 0;
      for (const file of staged.files) {
        try {
          totalPages += (await inspectPdf(file.path)).num_pages;
        } catch {
          // Si no se puede inspeccionar, el análisis lo reportará.
        }
      }

      const docs: ObjecionDoc[] = [];
      const warnings: string[] = [...staged.errors];
      let pages = 0;
      let ocrPages = 0;
      let offset = 0;
      let wasCancelled = false;
      for (const file of staged.files) {
        if (cancelRef.current) {
          wasCancelled = true;
          break;
        }
        setStageMessage(`Analizando ${file.name}…`);
        const result = await indexPdf(file.path, {
          useOcr,
          totalPages,
          offset,
          shouldCancel: () => cancelRef.current,
          onProgress: (value) =>
            setProgress({
              done: offset + value.page,
              total: totalPages || offset + value.page,
              file: value.file,
              ocr: value.ocr,
            }),
        });
        docs.push(...result.docs);
        warnings.push(...result.warnings);
        pages += result.pages;
        ocrPages += result.ocrPages;
        offset += result.pages;
        if (result.cancelled || cancelRef.current) {
          wasCancelled = true;
          break;
        }
      }

      if (wasCancelled) {
        warnings.push(
          "Análisis cancelado: la lista de faltantes puede estar incompleta.",
        );
      }
      const grouped = groupDocuments(docs);
      const next: ObjecionAnalysis = {
        docs,
        groups: grouped.groups,
        sinFactura: grouped.sinFactura,
        warnings,
        pages,
        ocrPages,
      };
      setAnalysis(next);
      const wanted = reference.length > 0 ? new Set(reference) : null;
      setSelected(
        new Set(
          grouped.groups
            .filter((group) => !wanted || wanted.has(group.factura))
            .map((group) => group.factura),
        ),
      );
      setFilter("all");
      setNotice(
        wasCancelled
          ? `Análisis cancelado. Se conservan ${docs.length} documento(s) de ${grouped.groups.length} factura(s).`
          : `${docs.length} documento(s) detectados en ${grouped.groups.length} factura(s).`,
      );
    } catch (issue) {
      setError(String(issue));
      setAnalysis(null);
    } finally {
      setBusy(false);
      setStageMessage("");
    }
  }

  function toggleGroup(factura: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(factura)) next.delete(factura);
      else next.add(factura);
      return next;
    });
  }

  function selectAll(value: boolean) {
    setSelected(
      value ? new Set(filteredGroups.map((group) => group.factura)) : new Set(),
    );
  }

  function assignFactura(docId: string, value: string) {
    const factura = normalizarFactura(value);
    if (!factura) {
      setError(`«${value}» no parece una factura válida.`);
      return;
    }
    setError("");
    setAnalysis((prev) => {
      if (!prev) return prev;
      const docs = prev.docs.map((doc) =>
        doc.id === docId ? { ...doc, factura, facturas: [factura] } : doc,
      );
      const grouped = groupDocuments(docs);
      return {
        ...prev,
        docs,
        groups: grouped.groups,
        sinFactura: grouped.sinFactura,
      };
    });
    setSelected((prev) => new Set([...prev, factura]));
    setNotice(`Factura ${factura} asignada.`);
  }

  function previewDoc(doc: ObjecionDoc) {
    setPreview({
      path: doc.pdf,
      page: doc.start + 1,
      label: `${doc.pdfName} · ${doc.tipo === "TRAMITE" ? "Trámite" : "Recepción"} · pág. ${doc.start + 1}-${doc.end}`,
    });
  }

  async function separate() {
    if (!analysis) return;
    if (!outputDir.trim()) {
      setError("Elige la carpeta de salida para separar.");
      return;
    }
    if (selectedGroups.length === 0) {
      setError("Marca al menos una factura.");
      return;
    }
    setSeparating(true);
    setError("");
    setNotice("");
    setGenerated([]);
    setReportPath("");
    setExportProgress({ done: 0, total: selectedGroups.length, name: "" });
    try {
      const saved = await exportObjeciones(
        selectedGroups,
        outputDir,
        exportMode,
        (value) =>
          setExportProgress({
            done: value.done,
            total: value.total,
            name: value.name,
          }),
      );
      setGenerated(saved);
      const report = buildReport({
        referenceName: referencePath
          ? fileName(referencePath)
          : reference.length > 0
            ? "Lista pegada"
            : "",
        pdfNames: pdfPaths.map(fileName),
        analysis,
        comparison,
        generated: saved,
      });
      const reportTarget = await uniqueOutputPath(outputDir, "_REPORTE.txt");
      await writeReport(reportTarget, report);
      setReportPath(reportTarget);
      setNotice(`${saved.length} PDF(s) generados en la carpeta de salida.`);
    } catch (issue) {
      setError(String(issue));
    } finally {
      setSeparating(false);
    }
  }

  async function downloadReport() {
    if (!analysis) return;
    const target = await save({
      title: "Guardar reporte de objeciones",
      defaultPath: `REPORTE_OBJECIONES_${stamp()}.txt`,
      filters: [{ name: "Texto", extensions: ["txt"] }],
    });
    if (!target) return;
    const report = buildReport({
      referenceName: referencePath
        ? fileName(referencePath)
        : reference.length > 0
          ? "Lista pegada"
          : "",
      pdfNames: pdfPaths.map(fileName),
      analysis,
      comparison,
      generated,
    });
    try {
      const path = /\.txt$/i.test(target) ? target : `${target}.txt`;
      await writeReport(path, report);
      setReportPath(path);
      setNotice("Reporte guardado.");
    } catch (issue) {
      setError(String(issue));
    }
  }

  async function clearTemps() {
    if (busy || separating) return;
    const confirmed = window.confirm(
      "Se borrarán las copias temporales y el análisis actual. Los PDFs generados no se tocan. ¿Continuar?",
    );
    if (!confirmed) return;
    try {
      await clearStaging(runId);
      const nextRun = resetSessionRunId();
      setRunId(nextRun);
      setAnalysis(null);
      setTempCount(0);
      setSelected(new Set());
      setExpanded(null);
      setGenerated([]);
      setReportPath("");
      setNotice("Copias temporales eliminadas.");
    } catch (issue) {
      setError(String(issue));
    }
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <StationTitle
        icon={<Scissors className="h-5 w-5" />}
        name="Separar objeciones"
        description="Detecta trámites y recepciones, verifica faltantes y separa solo lo que elijas"
        lamp={lamp}
      >
        <Readout value={docCount} label="documentos" />
        {analysis && <Readout value={groups.length} label="facturas" />}
      </StationTitle>

      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
        <section className="panel p-4">
          <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
            <div>
              <h2 className="plate flex items-center gap-1.5 text-slate-200">
                <FileText className="h-3.5 w-3.5 text-sky-400" /> Archivos de entrada
              </h2>
              <p className="mt-1 max-w-3xl text-xs leading-relaxed text-slate-400">
                Elige los PDFs consolidados y, si quieres comparar, el Excel o TXT
                con las facturas. Los PDFs se copian a una zona temporal antes de
                leerlos.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <label className="flex items-center gap-1.5 text-[11px] text-slate-400">
                <input
                  type="checkbox"
                  checked={useOcr}
                  onChange={(event) => setUseOcr(event.target.checked)}
                  className="h-3.5 w-3.5 accent-sky-500"
                />
                OCR en páginas sin texto
              </label>
              <Key variant="primary" size="sm" onClick={analyze} disabled={busy || pdfPaths.length === 0}>
                {busy ? <Loader2 className="spinner h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                {busy ? "Analizando…" : "Analizar PDFs"}
              </Key>
            </div>
          </div>

          <div className="grid gap-3 lg:grid-cols-2">
            <div>
              <div className="mb-2 flex items-center gap-2">
                <Plate>PDFs de objeción</Plate>
                <span className="text-[10px] text-slate-500">{pdfPaths.length} archivo(s)</span>
                <Key variant="ghost" size="sm" className="ml-auto" onClick={browsePdfs} disabled={busy}>
                  <FolderOpen className="h-3.5 w-3.5" /> Elegir PDFs
                </Key>
                <Key variant="ghost" size="sm" onClick={browseFolder} disabled={busy}>
                  <FolderOpen className="h-3.5 w-3.5" /> Carpeta
                </Key>
              </div>
              <div className="well max-h-[190px] space-y-1 overflow-y-auto p-2">
                {pdfPaths.length === 0 ? (
                  <p className="px-2 py-6 text-center text-xs text-slate-500">
                    No has elegido PDFs.
                  </p>
                ) : (
                  pdfPaths.map((path) => (
                    <div key={path} className="flex items-center gap-2 rounded border border-slate-800 bg-slate-900/40 px-2 py-1.5">
                      <FileText className="h-3.5 w-3.5 shrink-0 text-slate-500" />
                      <span className="min-w-0 flex-1 truncate font-mono text-[10px] text-slate-300" title={path}>
                        {path}
                      </span>
                      <Key variant="ghost" size="sm" onClick={() => removePdf(path)} disabled={busy} title="Quitar">
                        <X className="h-3.5 w-3.5" />
                      </Key>
                    </div>
                  ))
                )}
              </div>
            </div>

            <div>
              <div className="mb-2 flex items-center gap-2">
                <Plate>Lista de facturas (opcional)</Plate>
                <span className="text-[10px] text-slate-500">{reference.length} factura(s)</span>
                <Key variant="ghost" size="sm" className="ml-auto" onClick={browseReference} disabled={busy}>
                  <FolderOpen className="h-3.5 w-3.5" /> Excel/TXT
                </Key>
                <Key variant="ghost" size="sm" onClick={() => setReferencePaste((value) => !value)} disabled={busy}>
                  <FileSearch className="h-3.5 w-3.5" /> Pegar
                </Key>
                {reference.length > 0 && (
                  <Key variant="ghost" size="sm" onClick={clearReference} disabled={busy} title="Quitar lista">
                    <Trash2 className="h-3.5 w-3.5" />
                  </Key>
                )}
              </div>
              <div className="well p-2">
                {reference.length > 0 ? (
                  <div className="max-h-[120px] overflow-y-auto">
                    <div className="mb-1 truncate font-mono text-[10px] text-slate-500" title={referencePath}>
                      {referencePath ? `Origen: ${fileName(referencePath)}` : "Origen: lista pegada"}
                    </div>
                    <div className="flex flex-wrap gap-1">
                      {reference.map((factura) => (
                        <span key={factura} className="rounded border border-slate-800 bg-slate-900/50 px-1.5 py-0.5 font-mono text-[10px] text-slate-300">
                          {factura}
                        </span>
                      ))}
                    </div>
                  </div>
                ) : referencePaste ? (
                  <div className="space-y-2">
                    <textarea
                      value={referenceText}
                      onChange={(event) => setReferenceText(event.target.value)}
                      placeholder={"SJP0000782504\nSJP796912"}
                      className="field min-h-[96px] w-full resize-y font-mono text-xs"
                      spellCheck={false}
                    />
                    <Key variant="ghost" size="sm" onClick={applyReferenceText} disabled={!referenceText.trim()}>
                      <Play className="h-3.5 w-3.5" /> Usar esta lista
                    </Key>
                  </div>
                ) : (
                  <p className="px-2 py-6 text-center text-xs text-slate-500">
                    Sin lista: se muestran todas las facturas detectadas en los PDFs.
                  </p>
                )}
              </div>
            </div>
          </div>

          {busy && (
            <div className="mt-3">
              <div className="mb-1 flex items-center justify-between gap-2 text-[11px] text-slate-400">
                <span className="flex items-center gap-2">
                  <Lamp tone="amber" size="sm" blink /> {stageMessage || "Analizando…"}
                </span>
                <span className="flex min-w-0 items-center gap-2">
                  <span className="truncate text-slate-500">
                    {progress.file ? `${fileName(progress.file)} · pág. ${progress.done}/${progress.total}` : ""}
                    {progress.ocr ? " · OCR" : ""}
                  </span>
                  <Key
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      cancelRef.current = true;
                      setCancelled(true);
                    }}
                    disabled={cancelled}
                  >
                    <X className="h-3.5 w-3.5" /> Cancelar
                  </Key>
                </span>
              </div>
              <Meter value={progress.done} total={progress.total || 1} />
            </div>
          )}
        </section>

        {error && (
          <div className="panel-flat overflow-hidden">
            <div className="hazard h-1.5 w-full" aria-hidden="true" />
            <div className="flex items-start gap-2 px-3.5 py-2.5 text-sm text-rose-200">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <span className="break-all">{error}</span>
              <button type="button" onClick={() => setError("")} className="ml-auto opacity-70 hover:opacity-100" title="Cerrar">
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>
        )}

        {notice && (
          <div className="panel-flat flex items-center gap-2 px-3.5 py-2 text-xs text-emerald-200">
            <CheckCircle2 className="h-4 w-4 text-emerald-400" /> {notice}
          </div>
        )}

        {analysis && (
          <>
            <section className="panel p-4">
              <div className="mb-3 flex flex-wrap items-center gap-2">
                <Plate>Resumen del análisis</Plate>
                <span className="text-[10px] text-slate-500">
                  {analysis.pages} página(s) · {analysis.ocrPages} con OCR
                </span>
                <Key variant="ghost" size="sm" className="ml-auto" onClick={clearTemps} disabled={busy || separating}>
                  <Trash2 className="h-3.5 w-3.5" /> Vaciar temporales ({tempCount})
                </Key>
              </div>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 xl:grid-cols-7">
                {[
                  ["PDFs", pdfPaths.length, "idle"],
                  ["Documentos", docCount, "blue"],
                  ["Trámites", tramites, "blue"],
                  ["Recepciones", recepciones, "blue"],
                  ["Facturas", groups.length, "green"],
                  ["Sin factura", analysis.sinFactura.length, analysis.sinFactura.length > 0 ? "amber" : "idle"],
                  ["Faltantes", comparison?.faltantes.length ?? 0, comparison && comparison.faltantes.length > 0 ? "red" : "idle"],
                ].map(([label, value, tone]) => (
                  <div key={String(label)} className="well flex items-center gap-2 px-2.5 py-2">
                    <Lamp tone={tone as "idle" | "green" | "amber" | "red" | "blue"} size="sm" />
                    <div>
                      <div className="plate text-[9px] text-slate-500">{label}</div>
                      <div className="text-base font-bold leading-none text-slate-200">{value}</div>
                    </div>
                  </div>
                ))}
              </div>

              {comparison ? (
                <div className="mt-3 grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
                  {[
                    ["Faltantes (sin documento)", comparison.faltantes, "text-rose-300"],
                    ["Sin trámite", comparison.sinTramite, "text-amber-300"],
                    ["Sin recepción", comparison.sinRecepcion, "text-amber-300"],
                    ["Sobrantes (no en la lista)", comparison.sobrantes.map((group) => group.factura), "text-sky-300"],
                  ].map(([label, list, color]) => {
                    const values = list as string[];
                    return (
                      <div key={String(label)} className="well p-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="plate text-[9px] text-slate-500">{label}</span>
                          <span className="text-sm font-bold text-slate-200">{values.length}</span>
                        </div>
                        <div className={`mt-1 max-h-24 overflow-y-auto font-mono text-[10px] ${color}`}>
                          {values.length === 0 ? (
                            <span className="text-slate-600">Ninguna</span>
                          ) : (
                            values.map((value) => (
                              <div key={value} className="truncate">
                                {value}
                              </div>
                            ))
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <p className="mt-3 rounded-lg border border-slate-800 bg-slate-900/30 px-3 py-2 text-[11px] text-slate-500">
                  Carga una lista de facturas para comparar faltantes, trámites y recepciones.
                </p>
              )}

              {analysis.warnings.length > 0 && (
                <div className="mt-3 rounded-lg border border-amber-800/40 bg-amber-950/20 px-3 py-2 text-[11px] text-amber-200">
                  <div className="flex items-center gap-1.5">
                    <AlertTriangle className="h-3.5 w-3.5" /> Avisos
                  </div>
                  <ul className="mt-1 space-y-0.5 pl-4">
                    {analysis.warnings.slice(0, 6).map((warning, index) => (
                      <li key={index} className="break-all">
                        {warning}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </section>

            <section className="panel p-4">
              <div className="mb-3 flex flex-wrap items-center gap-2">
                <div className="flex min-w-0 flex-1 items-center gap-2">
                  <div className="relative min-w-[180px] max-w-sm flex-1">
                    <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
                    <input
                      value={query}
                      onChange={(event) => setQuery(event.target.value)}
                      placeholder="Buscar factura o PDF…"
                      className="field field--icon-left w-full text-xs"
                    />
                  </div>
                  <div className="flex flex-wrap items-center gap-1">
                    {FILTERS.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => setFilter(item.id)}
                        className={[
                          "rounded-full border px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider transition",
                          filter === item.id
                            ? "border-sky-500/60 bg-sky-950/40 text-sky-200"
                            : "border-slate-800 bg-slate-900/40 text-slate-500 hover:text-slate-300",
                        ].join(" ")}
                      >
                        {item.label}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <Key variant="ghost" size="sm" onClick={() => selectAll(true)}>
                    Marcar todas
                  </Key>
                  <Key variant="ghost" size="sm" onClick={() => selectAll(false)}>
                    Ninguna
                  </Key>
                  <Readout value={selectedGroups.length} label="marcadas" />
                </div>
              </div>

              <div className="well overflow-hidden">
                <div className="max-h-[560px] overflow-auto">
                  <table className="w-full min-w-[900px] border-collapse text-left text-xs">
                    <thead className="sticky top-0 z-10 bg-slate-900/95 text-[10px] uppercase tracking-wider text-slate-500">
                      <tr>
                        <th className="w-8 px-2 py-2" />
                        <th className="px-3 py-2 font-semibold">Factura</th>
                        <th className="px-3 py-2 font-semibold">Trámite</th>
                        <th className="px-3 py-2 font-semibold">Recepción</th>
                        <th className="px-3 py-2 text-right font-semibold">Docs</th>
                        <th className="px-3 py-2 text-right font-semibold">Páginas</th>
                        <th className="px-3 py-2 font-semibold">Estado</th>
                        <th className="px-3 py-2" />
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800">
                      {filteredGroups.length === 0 ? (
                        <tr>
                          <td colSpan={8} className="px-3 py-6 text-center text-slate-500">
                            No hay facturas que coincidan con el filtro.
                          </td>
                        </tr>
                      ) : (
                        filteredGroups.map((group) => {
                          const pageTotal = group.docs.reduce(
                            (sum, doc) => sum + (doc.end - doc.start),
                            0,
                          );
                          const isExpanded = expanded === group.factura;
                          const inReference =
                            reference.length === 0 || reference.includes(group.factura);
                          return (
                            <tr key={group.factura} className="hover:bg-slate-900/40">
                              <td className="px-2 py-2">
                                <button
                                  type="button"
                                  onClick={() => toggleGroup(group.factura)}
                                  className={[
                                    "flex h-5 w-5 items-center justify-center rounded border transition",
                                    selected.has(group.factura)
                                      ? "border-sky-400 bg-sky-500/20 text-sky-300"
                                      : "border-slate-700 text-transparent hover:border-slate-500",
                                  ].join(" ")}
                                  title={selected.has(group.factura) ? "Quitar factura" : "Marcar factura"}
                                >
                                  ✓
                                </button>
                              </td>
                              <td className="px-3 py-2 font-mono font-semibold text-slate-200">
                                {group.factura}
                                {!inReference && (
                                  <span className="ml-1.5 rounded border border-sky-800/50 bg-sky-950/30 px-1 py-0.5 text-[9px] font-normal text-sky-300">
                                    sobrante
                                  </span>
                                )}
                              </td>
                              <td className="px-3 py-2">
                                <span className="flex items-center gap-1.5 text-[11px] text-slate-300">
                                  <Lamp tone={group.hasTramite ? "green" : "idle"} size="sm" />
                                  {group.docs.filter((doc) => doc.tipo === "TRAMITE").length}
                                </span>
                              </td>
                              <td className="px-3 py-2">
                                <span className="flex items-center gap-1.5 text-[11px] text-slate-300">
                                  <Lamp tone={group.hasRecepcion ? "green" : "idle"} size="sm" />
                                  {group.docs.filter((doc) => doc.tipo === "RECEPCION").length}
                                </span>
                              </td>
                              <td className="px-3 py-2 text-right tabular-nums text-slate-300">
                                {group.docs.length}
                              </td>
                              <td className="px-3 py-2 text-right tabular-nums text-slate-300">
                                {pageTotal}
                              </td>
                              <td className="px-3 py-2">
                                <span
                                  className={[
                                    "inline-flex rounded-full border px-2 py-0.5 text-[10px] font-semibold",
                                    group.hasTramite && group.hasRecepcion
                                      ? "border-emerald-700/50 bg-emerald-950/30 text-emerald-200"
                                      : "border-amber-700/50 bg-amber-950/30 text-amber-200",
                                  ].join(" ")}
                                >
                                  {group.hasTramite && group.hasRecepcion ? "Completa" : "Incompleta"}
                                </span>
                              </td>
                              <td className="px-3 py-2 text-right">
                                <Key
                                  variant="ghost"
                                  size="sm"
                                  onClick={() => setExpanded(isExpanded ? null : group.factura)}
                                >
                                  {isExpanded ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                                </Key>
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>

                {expanded && groups.find((group) => group.factura === expanded) && (
                  <div className="border-t border-slate-800 bg-slate-950/40 p-2.5">
                    {groups
                      .find((group) => group.factura === expanded)!
                      .docs.map((doc) => (
                        <div
                          key={doc.id}
                          className="mb-1.5 flex flex-wrap items-center gap-2 rounded border border-slate-800 bg-slate-900/40 px-2.5 py-1.5 last:mb-0"
                        >
                          <span
                            className={[
                              "rounded border px-1.5 py-0.5 text-[9px] font-semibold",
                              doc.tipo === "TRAMITE"
                                ? "border-sky-800/50 bg-sky-950/30 text-sky-300"
                                : "border-violet-800/50 bg-violet-950/30 text-violet-300",
                            ].join(" ")}
                          >
                            {doc.tipo === "TRAMITE" ? "TRÁMITE" : "RECEPCIÓN"}
                          </span>
                          <span className="min-w-0 flex-1 truncate font-mono text-[10px] text-slate-400" title={doc.pdfName}>
                            {doc.pdfName} · pág. {doc.start + 1}-{doc.end}
                          </span>
                          {doc.usedOcr && <Plate>OCR</Plate>}
                          <Key variant="ghost" size="sm" onClick={() => previewDoc(doc)}>
                            Ver
                          </Key>
                          <DocAssign
                            key={`${doc.id}-${doc.factura ?? ""}`}
                            doc={doc}
                            onAssign={(value) => assignFactura(doc.id, value)}
                          />
                        </div>
                      ))}
                  </div>
                )}
              </div>

              {analysis.sinFactura.length > 0 && (
                <div className="mt-3 rounded-lg border border-amber-800/40 bg-amber-950/20 p-2.5">
                  <div className="mb-2 flex items-center gap-2 text-[11px] text-amber-200">
                    <AlertTriangle className="h-3.5 w-3.5" /> Documentos sin factura
                    <span className="text-slate-500">({analysis.sinFactura.length})</span>
                  </div>
                  {analysis.sinFactura.map((doc) => (
                    <div
                      key={doc.id}
                      className="mb-1.5 flex flex-wrap items-center gap-2 rounded border border-amber-900/30 bg-slate-950/40 px-2.5 py-1.5 last:mb-0"
                    >
                      <span className="rounded border border-amber-800/50 bg-amber-950/30 px-1.5 py-0.5 text-[9px] text-amber-300">
                        {doc.tipo === "TRAMITE" ? "TRÁMITE" : "RECEPCIÓN"}
                      </span>
                      <span className="min-w-0 flex-1 truncate font-mono text-[10px] text-slate-400" title={doc.pdfName}>
                        {doc.pdfName} · pág. {doc.start + 1}-{doc.end}
                        {doc.facturas.length > 1 && (
                          <span className="ml-2 text-amber-300">
                            Varias: {doc.facturas.join(", ")}
                          </span>
                        )}
                      </span>
                      <Key variant="ghost" size="sm" onClick={() => previewDoc(doc)}>
                        Ver
                      </Key>
                      <DocAssign
                        key={`${doc.id}-${doc.factura ?? ""}`}
                        doc={doc}
                        onAssign={(value) => assignFactura(doc.id, value)}
                      />
                    </div>
                  ))}
                </div>
              )}
            </section>

            <section className="panel p-4">
              <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
                <div>
                  <h2 className="plate text-slate-200">Separar seleccionadas</h2>
                  <p className="mt-1 text-xs text-slate-400">
                    Solo se generan las facturas marcadas. Si solo quieres
                    verificar, no elijas carpeta de salida: el análisis ya te
                    muestra los faltantes.
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <Readout value={selectedGroups.length} label="facturas" />
                  {generated.length > 0 && <Readout value={generated.length} label="PDFs" />}
                </div>
              </div>

              <div className="grid gap-2 sm:grid-cols-2">
                {[
                  {
                    id: "tipo" as ExportMode,
                    title: "Un archivo por tipo",
                    help: "SJP..._TRAMITE.pdf y SJP..._RECEPCION.pdf, como el script.",
                    icon: FileText,
                  },
                  {
                    id: "factura" as ExportMode,
                    title: "Un PDF por factura",
                    help: "Une trámite y recepción en un solo PDF por factura.",
                    icon: Layers,
                  },
                ].map((item) => {
                  const Icon = item.icon;
                  const active = exportMode === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setExportMode(item.id)}
                      className={[
                        "rounded-lg border p-3 text-left transition",
                        active
                          ? "border-sky-500/70 bg-sky-950/20"
                          : "border-slate-800 bg-slate-900/40 hover:border-slate-700",
                      ].join(" ")}
                    >
                      <span className="flex items-center gap-2">
                        <Icon className={active ? "h-4 w-4 text-sky-300" : "h-4 w-4 text-slate-400"} />
                        <span className="text-xs font-semibold text-slate-200">{item.title}</span>
                        {active && <CheckCircle2 className="ml-auto h-3.5 w-3.5 text-sky-300" />}
                      </span>
                      <span className="mt-1.5 block text-[10px] text-slate-500">{item.help}</span>
                    </button>
                  );
                })}
              </div>

              <div className="mt-3 grid gap-3 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-end">
                <label className="flex min-w-0 flex-col">
                  <span className="plate mb-1.5 text-slate-400">Carpeta de salida</span>
                  <div className="flex min-w-0 gap-2">
                    <input
                      value={outputDir}
                      readOnly
                      placeholder="Elige la carpeta de salida"
                      className="field min-w-0 flex-1 truncate font-mono text-xs"
                      title={outputDir}
                    />
                    <Key variant="ghost" size="sm" onClick={chooseOutput}>
                      <FolderOpen className="h-3.5 w-3.5" /> Elegir
                    </Key>
                  </div>
                </label>
                <div className="flex flex-wrap items-center gap-2">
                  <Key variant="ghost" size="sm" onClick={downloadReport} disabled={separating}>
                    <Download className="h-3.5 w-3.5" /> Descargar reporte
                  </Key>
                  <button
                    type="button"
                    onClick={separate}
                    disabled={
                      separating ||
                      busy ||
                      !analysis ||
                      selectedGroups.length === 0 ||
                      !outputDir.trim()
                    }
                    className="key key--primary min-w-[190px] justify-center"
                  >
                    {separating ? <Loader2 className="spinner h-3.5 w-3.5" /> : <Scissors className="h-3.5 w-3.5" />}
                    {separating ? "Separando…" : "Separar seleccionadas"}
                  </button>
                </div>
              </div>

              {separating && (
                <div className="mt-3">
                  <div className="mb-1 flex items-center justify-between text-[11px] text-slate-400">
                    <span className="flex items-center gap-2">
                      <Lamp tone="amber" size="sm" blink /> Generando PDFs {exportProgress.done}/{exportProgress.total}
                    </span>
                    <span className="truncate text-slate-500">{exportProgress.name}</span>
                  </div>
                  <Meter value={exportProgress.done} total={exportProgress.total || 1} />
                </div>
              )}

              {(generated.length > 0 || reportPath) && (
                <div className="mt-3 rounded-lg border border-emerald-800/40 bg-emerald-950/20 p-2.5">
                  <div className="flex flex-wrap items-center gap-2 text-[11px] text-emerald-200">
                    <Lamp tone="green" size="sm" />
                    <span>{generated.length} PDF(s) generados.</span>
                    {reportPath && (
                      <Key variant="ghost" size="sm" onClick={() => revealItemInDir(reportPath)}>
                        <FolderOpen className="h-3.5 w-3.5" /> Abrir reporte
                      </Key>
                    )}
                    {outputDir && (
                      <Key variant="ghost" size="sm" onClick={() => revealItemInDir(outputDir)}>
                        <FolderOpen className="h-3.5 w-3.5" /> Abrir carpeta
                      </Key>
                    )}
                  </div>
                  <div className="mt-1.5 max-h-28 overflow-y-auto">
                    {generated.map((path) => (
                      <div key={path} className="truncate font-mono text-[10px] text-slate-500" title={path}>
                        {fileName(path)}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </section>
          </>
        )}

        {!analysis && !busy && (
          <div className="panel-flat flex items-center gap-2 px-3.5 py-2.5 text-[11px] text-slate-500">
            <Lamp tone="blue" size="sm" />
            Elige los PDFs consolidados y pulsa «Analizar PDFs». Después podrás
            verificar faltantes o separar las facturas que marques.
          </div>
        )}
      </div>

      {preview && (
        <div className="fixed inset-0 z-[80] flex flex-col bg-black/80 p-3">
          <div className="mb-2 flex items-center gap-2 rounded-lg border border-slate-800 bg-slate-900 px-3 py-2">
            <FileText className="h-4 w-4 text-sky-400" />
            <span className="min-w-0 flex-1 truncate text-xs text-slate-200">{preview.label}</span>
            <Key variant="ghost" size="sm" onClick={() => setPreview(null)}>
              <X className="h-3.5 w-3.5" /> Cerrar
            </Key>
          </div>
          <div className="min-h-0 flex-1 overflow-hidden rounded-lg border border-slate-800 bg-slate-950">
            <PdfViewer path={preview.path} active initialPage={preview.page} />
          </div>
        </div>
      )}
    </div>
  );
}
