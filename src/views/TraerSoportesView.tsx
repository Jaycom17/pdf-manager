import { useEffect, useMemo, useRef, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import {
  AlertTriangle,
  CheckCircle2,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  FileSpreadsheet,
  FileText,
  FolderOpen,
  Link2,
  Loader2,
  Play,
  RefreshCw,
  Search,
  Square,
  Trash2,
  X,
} from "lucide-react";
import { ApiConfig } from "../components/ApiConfig";
import { DragOverlay, DropArea, DropHint } from "../components/ExcelDrop";
import { ShareRootConfig } from "../components/ShareRootConfig";
import { SoportesFiles } from "../components/SoportesFiles";
import {
  SoportesSavePanel,
  type SaveMode,
} from "../components/SoportesSavePanel";
import { FieldLabel, Key, Lamp, Meter, Plate, Readout, StationTitle } from "../components/panel";
import { StatusPill, type StatusTone } from "../components/data/StatusPill";
import { readFile } from "../lib/backend";
import {
  DEFAULT_SUPPORT_SHARE_ROOT,
  loadApiConfig,
  loadSupportShareRoot,
  saveApiConfig,
  saveSupportShareRoot,
  type ApiConfig as ApiConfigValue,
} from "../lib/facturacion";
import {
  extractFacturasFromExcel,
  invoicesFromExcelExtract,
  mergeInvoiceInputs,
  parseInvoiceText,
  resolveInvoice,
  type InvoiceInput,
  type ResolvedInvoice,
} from "../lib/traer-soportes";
import {
  clearStaging,
  formatBytes,
  getSessionRunId,
  resetSessionRunId,
  stagingRoot,
} from "../lib/soportes-staging";
import { saveSoportes, type SaveFile } from "../lib/soportes-save";
import {
  loadActiveSoporteTemplateId,
  loadSoporteTemplates,
  saveActiveSoporteTemplateId,
  saveSoporteTemplates,
  type SoporteTemplate,
} from "../lib/soporte-templates";
import { SoporteTemplatePanel } from "../components/SoporteTemplatePanel";
import { useExcelFileDrop } from "../lib/useExcelFileDrop";
import { writeClipboard } from "../lib/excel";
import { fileName } from "../lib/pdf";

type RowState = "pending" | "resolving" | "ok" | "empty" | "error";

type InvoiceRow = {
  input: InvoiceInput;
  state: RowState;
  resolved: ResolvedInvoice | null;
  error: string | null;
};

type Filter = "all" | "ready" | "empty" | "error";

const CONCURRENCY = 4;
const ROW_GRID = "grid-cols-[auto_minmax(0,1.5fr)_minmax(0,1fr)_112px_104px]";
const ACCEPT = (path: string) => /\.(xlsx|xlsm|xlsb|xls|ods|csv|txt)$/i.test(path);
const FILTERS: Array<{ id: Filter; label: string }> = [
  { id: "all", label: "Todas" },
  { id: "ready", label: "Con soportes" },
  { id: "empty", label: "Sin PDFs" },
  { id: "error", label: "Errores" },
];

function rowTone(state: RowState): StatusTone {
  if (state === "resolving") return "blue";
  if (state === "ok") return "green";
  if (state === "empty") return "amber";
  if (state === "error") return "red";
  return "idle";
}

function rowLabel(state: RowState): string {
  if (state === "resolving") return "Trayendo…";
  if (state === "ok") return "Listo";
  if (state === "empty") return "Sin PDFs";
  if (state === "error") return "Error";
  return "En espera";
}

export function TraerSoportesView() {
  const [config, setConfig] = useState<ApiConfigValue>(() => loadApiConfig());
  const [supportRoot, setSupportRoot] = useState(() => loadSupportShareRoot());
  const [runId, setRunId] = useState(() => getSessionRunId());
  const [filePath, setFilePath] = useState("");
  const [rows, setRows] = useState<InvoiceRow[]>([]);
  const [setupOpen, setSetupOpen] = useState(true);
  const [pasteText, setPasteText] = useState("");
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [cancelled, setCancelled] = useState(false);
  const cancelRef = useRef(false);
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [warnings, setWarnings] = useState<string[]>([]);
  const [selectedFiles, setSelectedFiles] = useState<Set<string>>(new Set());
  const [activeFile, setActiveFile] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>("all");
  /** Facturas que fallaron y se marcan para copiar su número o reintentarlas. */
  const [pickedErrors, setPickedErrors] = useState<Set<string>>(new Set());
  const [retryingPicked, setRetryingPicked] = useState(false);
  const [query, setQuery] = useState("");
  const [saveMode, setSaveMode] = useState<SaveMode>("originales");
  const [keepOriginals, setKeepOriginals] = useState(false);
  const [destination, setDestination] = useState("");
  const [saving, setSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState<string | null>(null);
  const [savedPaths, setSavedPaths] = useState<string[]>([]);
  const [templatesOpen, setTemplatesOpen] = useState(false);
  const [templates, setTemplates] = useState<SoporteTemplate[]>(() => loadSoporteTemplates());
  const [activeTemplateId, setActiveTemplateId] = useState(() => loadActiveSoporteTemplateId());
  const [tempRoot, setTempRoot] = useState("");
  const [pdfVersion, setPdfVersion] = useState(0);
  const [ocrProgress, setOcrProgress] = useState({ done: 0, total: 0, file: "" });

  const activeTemplate =
    templates.find((template) => template.id === activeTemplateId) ?? templates[0];

  useEffect(() => saveApiConfig(config), [config]);
  useEffect(() => saveSupportShareRoot(supportRoot), [supportRoot]);
  useEffect(() => saveSoporteTemplates(templates), [templates]);
  useEffect(() => {
    if (activeTemplate) saveActiveSoporteTemplateId(activeTemplate.id);
  }, [activeTemplate]);
  useEffect(() => {
    stagingRoot().then(setTempRoot).catch(() => undefined);
  }, []);

  // Cuando la lista ya tiene facturas, la configuración deja de ocupar el
  // camino principal. Se puede reabrir con «Cambiar facturas».
  useEffect(() => {
    if (rows.length > 0) setSetupOpen(false);
  }, [rows.length]);

  const { isDragging, activeZone } = useExcelFileDrop((paths) => {
    const first = paths[0];
    if (first) void loadFile(first);
  }, ACCEPT);

  const tempCount = rows.reduce(
    (sum, row) => sum + (row.resolved?.files.length ?? 0),
    0,
  );
  const readyCount = rows.filter((row) => row.state === "ok").length;
  const errorCount = rows.filter((row) => row.state === "error").length;
  const emptyCount = rows.filter((row) => row.state === "empty").length;
  const pickedErrorCount = rows.filter(
    (row) => row.state === "error" && pickedErrors.has(row.input.key),
  ).length;
  const allErrorsPicked =
    errorCount > 0 &&
    rows
      .filter((row) => row.state === "error")
      .every((row) => pickedErrors.has(row.input.key));
  const filterCounts: Record<Filter, number> = {
    all: rows.length,
    ready: readyCount,
    empty: emptyCount,
    error: errorCount,
  };
  const selectedInvoices = rows.filter(
    (row) =>
      row.resolved?.files.some((file) => selectedFiles.has(file.path)) ?? false,
  ).length;

  const filtered = useMemo(() => {
    const term = query.trim().toLowerCase();
    return rows
      .map((row, index) => ({ row, index }))
      .filter(({ row }) => {
        if (filter === "ready" && row.state !== "ok") return false;
        if (filter === "empty" && row.state !== "empty") return false;
        if (filter === "error" && row.state !== "error") return false;
        if (!term) return true;
        const info = row.resolved?.info;
        return [
          row.input.numero,
          row.input.raw,
          info?.patient ?? "",
          info?.eps ?? "",
        ]
          .join(" ")
          .toLowerCase()
          .includes(term);
      });
  }, [rows, filter, query]);

  const canSave =
    !busy &&
    !saving &&
    selectedFiles.size > 0 &&
    destination.trim() !== "" &&
    (saveMode !== "organizado" || Boolean(activeTemplate));

  const lamp = busy
    ? "amber"
    : error || errorCount > 0
      ? "red"
      : readyCount > 0
        ? "green"
        : "idle";

  function updateRow(index: number, patch: Partial<InvoiceRow>) {
    setRows((prev) =>
      prev.map((row, position) => (position === index ? { ...row, ...patch } : row)),
    );
  }

  function removeFromSelection(paths: string[]) {
    setSelectedFiles((prev) => {
      const next = new Set(prev);
      for (const path of paths) next.delete(path);
      return next;
    });
  }

  function addToSelection(paths: string[]) {
    setSelectedFiles((prev) => {
      const next = new Set(prev);
      for (const path of paths) next.add(path);
      return next;
    });
  }

  async function loadFile(path: string) {
    if (busy || saving) return;
    setLoading(true);
    setError("");
    setWarnings([]);
    setNotice("");
    try {
      let inputs: InvoiceInput[] = [];
      if (/\.(txt|csv)$/i.test(path)) {
        const buffer = await readFile(path);
        const text = new TextDecoder("utf-8").decode(new Uint8Array(buffer));
        inputs = parseInvoiceText(text);
      } else {
        const extract = await extractFacturasFromExcel(path);
        inputs = invoicesFromExcelExtract(extract);
        setWarnings(extract.warnings);
      }
      if (inputs.length === 0) {
        throw new Error("No se encontraron facturas en el archivo.");
      }
      setFilePath(path);
      setPasteText("");
      setRows(
        inputs.map((input) => ({
          input,
          state: "pending",
          resolved: null,
          error: null,
        })),
      );
      setSelectedFiles(new Set());
      setPickedErrors(new Set());
      setExpanded(null);
      setActiveFile(null);
      setFilter("all");
      setNotice(`${inputs.length} factura(s) cargadas desde «${fileName(path)}».`);
    } catch (issue) {
      setRows([]);
      setFilePath("");
      setError(String(issue));
    } finally {
      setLoading(false);
    }
  }

  async function browseFile() {
    const selected = await open({
      multiple: false,
      title: "Elegir Excel o TXT de facturas",
      filters: [
        { name: "Excel y texto", extensions: ["xlsx", "xlsm", "xlsb", "xls", "ods", "csv", "txt"] },
      ],
    });
    if (typeof selected === "string") await loadFile(selected);
  }

  function addPasted() {
    if (busy || saving) return;
    const inputs = parseInvoiceText(pasteText);
    if (inputs.length === 0) {
      setError("No se encontraron facturas en el texto pegado.");
      return;
    }
    setError("");
    setRows((prev) => {
      const existing = new Map(prev.map((row) => [row.input.key, row]));
      const merged = mergeInvoiceInputs(
        prev.map((row) => row.input),
        inputs,
      );
      return merged.map(
        (input) =>
          existing.get(input.key) ?? {
            input,
            state: "pending",
            resolved: null,
            error: null,
          },
      );
    });
    setPasteText("");
    setNotice(`${inputs.length} factura(s) agregadas.`);
  }

  async function clearList() {
    if (busy || saving) return;
    try {
      await clearStaging(runId);
      const nextRun = resetSessionRunId();
      setRunId(nextRun);
    } catch {
      // Si no se puede borrar, el cierre de la app igual limpia la sesión.
    }
    setRows([]);
    setSelectedFiles(new Set());
    setPickedErrors(new Set());
    setExpanded(null);
    setActiveFile(null);
    setFilePath("");
    setSavedPaths([]);
    setSaveMessage(null);
    setNotice("");
    setError("");
    setWarnings([]);
  }

  async function run() {
    if (saving) return;
    if (!config.baseUrl.trim() || !config.token.trim()) {
      setError("Completa la URL y el token de la API antes de traer soportes.");
      return;
    }
    if (!supportRoot.trim()) {
      setError("Configura la carpeta de soportes (Venus) antes de traer soportes.");
      return;
    }
    if (rows.length === 0) {
      setError("Carga un Excel/TXT o pega facturas primero.");
      return;
    }
    const snapshot = rows.map((row) => row.input);
    setBusy(true);
    setCancelled(false);
    cancelRef.current = false;
    setError("");
    setNotice("");
    setWarnings([]);
    setSavedPaths([]);
    setSaveMessage(null);
    setProgress({ done: 0, total: snapshot.length });
    setRows(
      snapshot.map((input) => ({
        input,
        state: "pending",
        resolved: null,
        error: null,
      })),
    );
    setSelectedFiles(new Set());
    setPickedErrors(new Set());
    setExpanded(null);
    setActiveFile(null);

    let cursor = 0;
    let done = 0;
    const worker = async () => {
      while (cursor < snapshot.length && !cancelRef.current) {
        const index = cursor;
        cursor += 1;
        const input = snapshot[index];
        updateRow(index, { state: "resolving", error: null });
        try {
          const resolved = await resolveInvoice(
            config,
            { invoice: "", support: supportRoot },
            runId,
            input,
          );
          if (resolved.files.length === 0) {
            updateRow(index, {
              state: "empty",
              resolved,
              error:
                resolved.errors.join(" · ") ||
                "No se encontraron PDFs en la carpeta de soportes (Venus).",
            });
            if (resolved.errors.length > 0) {
              setWarnings((prev) => [...prev, ...resolved.errors]);
            }
          } else {
            updateRow(index, { state: "ok", resolved, error: null });
            addToSelection(resolved.files.map((file) => file.path));
            if (resolved.errors.length > 0) {
              setWarnings((prev) => [...prev, ...resolved.errors]);
            }
          }
        } catch (issue) {
          updateRow(index, {
            state: "error",
            resolved: null,
            error: String(issue),
          });
        }
        done += 1;
        setProgress({ done, total: snapshot.length });
      }
    };
    await Promise.all(
      Array.from({ length: Math.min(CONCURRENCY, snapshot.length) }, () => worker()),
    );
    const wasCancelled = cancelRef.current;
    cancelRef.current = false;
    setCancelled(false);
    setBusy(false);
    setPdfVersion((value) => value + 1);
    setNotice(
      wasCancelled
        ? "Traída cancelada. Se conservan las facturas que ya alcanzaron a llegar."
        : "Traída terminada. Revisa los soportes y marca lo que quieras guardar.",
    );
  }

  async function retryRow(index: number) {
    const row = rows[index];
    if (!row || busy || saving) return;
    const oldPaths = row.resolved?.files.map((file) => file.path) ?? [];
    removeFromSelection(oldPaths);
    updateRow(index, { state: "resolving", error: null, resolved: null });
    try {
      const resolved = await resolveInvoice(
        config,
        { invoice: "", support: supportRoot },
        runId,
        row.input,
      );
      if (resolved.files.length === 0) {
        updateRow(index, {
          state: "empty",
          resolved,
          error: resolved.errors.join(" · ") || "No se encontraron PDFs.",
        });
      } else {
        updateRow(index, { state: "ok", resolved, error: null });
        addToSelection(resolved.files.map((file) => file.path));
        if (expanded === row.input.key) {
          setActiveFile(resolved.files[0]?.path ?? null);
        }
      }
      setPickedErrors((prev) => {
        if (!prev.has(row.input.key)) return prev;
        const next = new Set(prev);
        next.delete(row.input.key);
        return next;
      });
    } catch (issue) {
      updateRow(index, { state: "error", resolved: null, error: String(issue) });
    }
    setPdfVersion((value) => value + 1);
  }

  function togglePickedError(key: string) {
    setPickedErrors((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  function pickAllErrors() {
    const keys = rows
      .filter((row) => row.state === "error")
      .map((row) => row.input.key);
    if (keys.length === 0) return;
    setPickedErrors((prev) => {
      const allPicked = keys.every((key) => prev.has(key));
      if (allPicked) {
        const next = new Set(prev);
        for (const key of keys) next.delete(key);
        return next;
      }
      return new Set([...prev, ...keys]);
    });
  }

  async function copyPickedErrors() {
    const numbers = rows
      .filter((row) => row.state === "error" && pickedErrors.has(row.input.key))
      .map((row) => row.input.numero);
    if (numbers.length === 0) return;
    try {
      await writeClipboard(numbers.join("\n"));
      setError("");
      setNotice(
        `${numbers.length} número(s) de factura copiados. Pégalos en «Consultar factura», «Descargar soportes» o en el buscador que prefieras.`,
      );
    } catch (issue) {
      setError(String(issue));
    }
  }

  async function retryPickedErrors() {
    if (busy || saving || retryingPicked) return;
    const targets = rows
      .map((row, index) => ({ row, index }))
      .filter(
        ({ row }) => row.state === "error" && pickedErrors.has(row.input.key),
      )
      .map(({ index }) => index);
    if (targets.length === 0) return;
    setError("");
    setNotice("");
    setRetryingPicked(true);
    try {
      for (const index of targets) await retryRow(index);
    } finally {
      setRetryingPicked(false);
    }
  }

  function toggleFile(path: string) {
    setSelectedFiles((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  }

  function toggleInvoice(index: number) {
    const row = rows[index];
    const files = row?.resolved?.files ?? [];
    if (files.length === 0) return;
    const paths = files.map((file) => file.path);
    const all = paths.every((path) => selectedFiles.has(path));
    if (all) removeFromSelection(paths);
    else addToSelection(paths);
  }

  function toggleExpanded(index: number) {
    const row = rows[index];
    if (!row) return;
    if (expanded === row.input.key) {
      setExpanded(null);
      setActiveFile(null);
      return;
    }
    setExpanded(row.input.key);
    setActiveFile(row.resolved?.files[0]?.path ?? null);
  }

  async function clearTemps() {
    if (busy || saving) return;
    const confirmed = window.confirm(
      "Se borrarán las copias temporales de esta sesión. Los archivos que ya guardaste en una carpeta no se tocan. ¿Continuar?",
    );
    if (!confirmed) return;
    try {
      await clearStaging(runId);
      const nextRun = resetSessionRunId();
      setRunId(nextRun);
      setRows((prev) =>
        prev.map((row) => ({
          ...row,
          state: "pending",
          resolved: null,
          error: null,
        })),
      );
      setSelectedFiles(new Set());
      setPickedErrors(new Set());
      setExpanded(null);
      setActiveFile(null);
      setSavedPaths([]);
      setSaveMessage(null);
      setNotice("Copias temporales eliminadas.");
    } catch (issue) {
      setError(String(issue));
    }
  }

  async function chooseDestination() {
    const selected = await open({
      directory: true,
      multiple: false,
      title: "Elegir carpeta donde guardar los soportes",
    });
    if (typeof selected === "string") setDestination(selected);
  }

  async function save() {
    if (!destination.trim()) {
      setError("Elige la carpeta destino.");
      return;
    }
    const files: SaveFile[] = [];
    for (const row of rows) {
      if (!row.resolved) continue;
      for (const file of row.resolved.files) {
        if (selectedFiles.has(file.path)) {
          files.push({ file, factura: row.resolved.numero });
        }
      }
    }
    if (files.length === 0) {
      setError("Marca al menos un archivo para guardar.");
      return;
    }
    setSaving(true);
    setError("");
    setNotice("");
    setSavedPaths([]);
    setSaveMessage("Preparando guardado…");
    setOcrProgress({ done: 0, total: 0, file: "" });
    try {
      const result = await saveSoportes({
        mode: saveMode,
        files,
        destination,
        keepOriginals,
        template: activeTemplate ?? null,
        onProgress: (value) => setSaveMessage(value.message),
        onOcrProgress: (value) => setOcrProgress(value),
      });
      setSavedPaths(result.saved);
      setSaveMessage(
        result.saved.length > 0
          ? `${result.saved.length} archivo(s) guardados.`
          : "No se generó ningún archivo.",
      );
      if (result.warnings.length > 0) {
        setWarnings((prev) => [...prev, ...result.warnings]);
      }
      setNotice("Guardado terminado.");
    } catch (issue) {
      setError(String(issue));
      setSaveMessage(null);
    } finally {
      setSaving(false);
      setOcrProgress({ done: 0, total: 0, file: "" });
    }
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <StationTitle
        icon={<Download className="h-5 w-5" />}
        name="Traer soportes"
        description="Copia los PDFs de una o varias facturas desde Venus, revísalos y guarda solo lo que necesites"
        lamp={lamp}
      >
        <Readout value={rows.length} label="facturas" />
        {tempCount > 0 && <Readout value={tempCount} label="PDFs temporales" />}
        <Key
          variant="ghost"
          size="sm"
          onClick={clearList}
          disabled={busy || saving || retryingPicked || rows.length === 0}
        >
          <Trash2 className="h-3.5 w-3.5" /> Limpiar lista
        </Key>
      </StationTitle>

      <DragOverlay visible={isDragging && activeZone === "traer-soportes"} />

      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
        <section className="panel-flat overflow-hidden">
          <button
            type="button"
            onClick={() => setSetupOpen((value) => !value)}
            className="flex w-full items-center gap-3 px-4 py-3 text-left transition hover:bg-white/[0.02]"
            aria-expanded={setupOpen}
          >
            <Link2 className="h-4 w-4 shrink-0 text-sky-400" />
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="plate text-slate-200">Conexión y facturas</span>
                <StatusPill
                  tone={config.baseUrl.trim() && config.token.trim() ? "green" : "red"}
                >
                  {config.baseUrl.trim() && config.token.trim() ? "API lista" : "Falta API"}
                </StatusPill>
                <StatusPill tone={supportRoot.trim() ? "green" : "red"}>
                  {supportRoot.trim() ? "Venus listo" : "Falta Venus"}
                </StatusPill>
              </div>
              <div className="mt-0.5 truncate text-[11px] text-slate-500">
                {rows.length} factura(s)
                {filePath ? ` · ${fileName(filePath)}` : " · sin archivo"}
                {config.baseUrl ? ` · ${config.baseUrl}` : " · sin URL"}
              </div>
            </div>
            <ChevronDown
              className={[
                "h-4 w-4 shrink-0 text-slate-500 transition-transform",
                setupOpen ? "rotate-180" : "",
              ].join(" ")}
            />
          </button>

          {setupOpen && (
            <div className="space-y-3 border-t border-slate-800 p-3">
              <div className="grid gap-3 xl:grid-cols-2">
                <ApiConfig
                  value={config}
                  onChange={setConfig}
                  description="Servidor del tablero de facturación. Solo se usa para resolver los datos y las rutas; los soportes se copian desde Venus."
                />
                <ShareRootConfig
                  value={supportRoot}
                  onChange={setSupportRoot}
                  title="Carpeta de soportes (Venus)"
                  description="Aquí se buscan todos los PDFs de soportes. La factura electrónica se consulta aparte, en Vulcano."
                  defaultRoot={DEFAULT_SUPPORT_SHARE_ROOT}
                />
              </div>

              <DropArea id="traer-soportes" active dragging={isDragging}>
                <section className="rounded-lg border border-slate-800 bg-slate-950/30 p-3">
                  <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <h2 className="plate flex items-center gap-1.5 text-slate-200">
                        <FileSpreadsheet className="h-3.5 w-3.5 text-sky-400" /> Facturas de entrada
                      </h2>
                      <p className="mt-1 text-xs text-slate-400">
                        Excel, TXT o pega la lista. Se detectan los valores SJP en
                        cualquier hoja y también una columna «Factura».
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {filePath && (
                        <span
                          className="well max-w-[420px] truncate px-2 py-1 font-mono text-[11px] text-slate-300"
                          title={filePath}
                        >
                          {fileName(filePath)}
                        </span>
                      )}
                      <Key
                        variant="ghost"
                        size="sm"
                        onClick={browseFile}
                        disabled={loading || busy || saving}
                      >
                        <FolderOpen className="h-3.5 w-3.5" /> Elegir archivo
                      </Key>
                    </div>
                  </div>

                  <div className="grid gap-3 lg:grid-cols-2">
                    <div className="min-h-[140px]">
                      <DropHint
                        title="Suelta el Excel o TXT aquí"
                        hint="Una factura por fila o la columna de facturas del Excel."
                        actionLabel="Elegir Excel/TXT"
                        onAction={browseFile}
                        icon={<FileText className="h-6 w-6" />}
                      />
                    </div>
                    <div className="flex flex-col gap-2">
                      <FieldLabel>O pega las facturas</FieldLabel>
                      <textarea
                        value={pasteText}
                        onChange={(event) => setPasteText(event.target.value)}
                        placeholder={"SJP0000782504\nSJP796912\n782504"}
                        className="field min-h-[92px] flex-1 resize-y font-mono text-xs"
                        spellCheck={false}
                      />
                      <div className="flex items-center gap-2">
                        <Key
                          variant="ghost"
                          size="sm"
                          onClick={addPasted}
                          disabled={busy || saving || !pasteText.trim()}
                        >
                          <Play className="h-3.5 w-3.5" /> Agregar a la lista
                        </Key>
                        <span className="text-[11px] text-slate-500">
                          {rows.length} factura(s) en la lista
                        </span>
                      </div>
                    </div>
                  </div>

                  {loading && (
                    <p className="mt-3 flex items-center gap-2 text-xs text-slate-400">
                      <Loader2 className="spinner h-4 w-4 text-sky-400" /> Leyendo el archivo…
                    </p>
                  )}
                </section>
              </DropArea>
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

        {warnings.length > 0 && (
          <div className="panel-flat px-3.5 py-2.5 text-[11px] text-amber-200">
            <div className="flex items-center gap-2">
              <AlertTriangle className="h-3.5 w-3.5 text-amber-400" />
              <span className="font-semibold">Avisos</span>
              <span className="text-slate-500">({warnings.length})</span>
            </div>
            <ul className="mt-1.5 space-y-0.5 pl-5 text-amber-200/80">
              {warnings.slice(0, 4).map((warning, index) => (
                <li key={index} className="break-all">
                  {warning}
                </li>
              ))}
              {warnings.length > 4 && <li>… y {warnings.length - 4} más.</li>}
            </ul>
          </div>
        )}

        {rows.length > 0 && (
          <section className="panel p-4">
            <div className="mb-3 flex flex-wrap items-center gap-2">
              <div className="flex min-w-0 flex-1 items-center gap-2">
                <div className="relative min-w-[180px] max-w-sm flex-1">
                  <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
                  <input
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                    placeholder="Buscar factura o paciente…"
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
                        "inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[10px] font-semibold transition",
                        filter === item.id
                          ? "border-info-500/60 bg-info-950/40 text-info-200"
                          : "border-slate-800 bg-slate-900/40 text-slate-500 hover:text-slate-300",
                      ].join(" ")}
                    >
                      {item.label}
                      <span className="font-condensed opacity-70">{filterCounts[item.id]}</span>
                    </button>
                  ))}
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {errorCount > 0 && (
                  <div className="flex flex-wrap items-center gap-1 rounded-lg border border-rose-900/50 bg-rose-950/20 px-2 py-1">
                    <Key
                      variant={allErrorsPicked ? "selected" : "default"}
                      size="sm"
                      onClick={pickAllErrors}
                      title={
                        allErrorsPicked
                          ? "Quitar la selección de todos los errores"
                          : "Seleccionar todas las facturas con error"
                      }
                    >
                      {allErrorsPicked ? (
                        <CheckSquare className="h-3.5 w-3.5" />
                      ) : (
                        <Square className="h-3.5 w-3.5" />
                      )}
                      {allErrorsPicked ? "Quitar selección" : "Seleccionar errores"}
                    </Key>
                    <span className="px-1 text-[11px] text-rose-200/80">
                      {pickedErrorCount} de {errorCount}
                    </span>
                    <Key
                      variant="ghost"
                      size="sm"
                      onClick={() => void copyPickedErrors()}
                      disabled={pickedErrorCount === 0}
                      title="Copiar los números seleccionados para buscarlos por otra vía"
                    >
                      <Copy className="h-3.5 w-3.5" /> Copiar números
                    </Key>
                    <Key
                      variant="ghost"
                      size="sm"
                      onClick={() => void retryPickedErrors()}
                      disabled={
                        busy || saving || retryingPicked || pickedErrorCount === 0
                      }
                      title="Volver a intentar solo los errores seleccionados"
                    >
                      {retryingPicked ? (
                        <Loader2 className="spinner h-3.5 w-3.5" />
                      ) : (
                        <RefreshCw className="h-3.5 w-3.5" />
                      )}
                      Reintentar seleccionadas
                    </Key>
                  </div>
                )}
                <Readout value={readyCount} label="listas" />
                {emptyCount > 0 && <Readout value={emptyCount} label="sin PDFs" />}
                {errorCount > 0 && <Readout value={errorCount} label="errores" />}
                <Key
                  variant="ghost"
                  size="sm"
                  onClick={() => setSetupOpen(true)}
                  title="Cambiar archivo, API o carpeta de Venus"
                >
                  <Link2 className="h-3.5 w-3.5" /> Cambiar facturas
                </Key>
                <Key
                  onClick={run}
                  disabled={busy || saving || retryingPicked || rows.length === 0}
                  variant="primary"
                  size="sm"
                >
                  {busy ? <Loader2 className="spinner h-3.5 w-3.5" /> : <Download className="h-3.5 w-3.5" />}
                  {busy ? "Trayendo…" : "Traer soportes"}
                </Key>
              </div>
            </div>

            {busy && (
              <div className="mb-3">
                <div className="mb-1 flex items-center justify-between gap-2 text-[11px] text-slate-400">
                  <span className="flex items-center gap-2">
                    <Lamp tone="amber" size="sm" blink />
                    Resolviendo facturas {progress.done}/{progress.total}
                  </span>
                  <span className="flex items-center gap-2">
                    <span className="hidden text-slate-500 sm:inline">
                      Los soportes se copian siempre desde Venus.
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

            <div className={["grid gap-2 px-3 py-1 text-[9px] font-semibold uppercase tracking-wider text-slate-500", ROW_GRID].join(" ")}>
              <span />
              <span>Factura / Paciente</span>
              <span>Archivos</span>
              <span>Estado</span>
              <span />
            </div>
            <div className="well divide-y divide-slate-800 overflow-hidden">
              {filtered.length === 0 ? (
                <p className="px-3 py-6 text-center text-xs text-slate-500">
                  No hay facturas que coincidan con el filtro.
                </p>
              ) : (
                filtered.map(({ row, index }) => {
                  const files = row.resolved?.files ?? [];
                  const selectedInRow = files.filter((file) => selectedFiles.has(file.path)).length;
                  const allSelected = files.length > 0 && selectedInRow === files.length;
                  const isExpanded = expanded === row.input.key;
                  const isError = row.state === "error";
                  const pickedError = isError && pickedErrors.has(row.input.key);
                  return (
                    <div key={row.input.key}>
                      <div className={["grid items-center gap-2 px-3 py-2 text-xs", ROW_GRID].join(" ")}>
                        <button
                          type="button"
                          onClick={() => {
                            if (isError) togglePickedError(row.input.key);
                            else toggleInvoice(index);
                          }}
                          disabled={!isError && files.length === 0}
                          className={[
                            "flex h-5 w-5 items-center justify-center rounded border transition",
                            pickedError
                              ? "border-rose-400 bg-rose-500/20 text-rose-200"
                              : allSelected
                                ? "border-info-400 bg-info-500/20 text-info-200"
                                : selectedInRow > 0
                                  ? "border-amber-500/70 bg-amber-500/10 text-amber-300"
                                  : "border-slate-700 text-transparent hover:border-slate-500",
                            !isError && files.length === 0 ? "opacity-40" : "",
                          ].join(" ")}
                          title={
                            isError
                              ? pickedError
                                ? "Quitar de los errores seleccionados"
                                : "Marcar este error para copiar el número o reintentarlo"
                              : allSelected
                                ? "Quitar todos los archivos de la factura"
                                : "Marcar todos los archivos de la factura"
                          }
                          aria-pressed={isError ? pickedError : undefined}
                          aria-label={
                            isError
                              ? pickedError
                                ? "Quitar de los errores seleccionados"
                                : "Marcar esta factura con error"
                              : undefined
                          }
                        >
                          {pickedError || allSelected
                            ? "✓"
                            : selectedInRow > 0
                              ? "–"
                              : ""}
                        </button>

                        <button
                          type="button"
                          onClick={() => toggleExpanded(index)}
                          className="min-w-0 text-left"
                        >
                          <div className="flex items-center gap-1.5">
                            <span className="truncate font-mono text-[12px] font-semibold text-slate-200">
                              {row.resolved?.numero ?? row.input.numero}
                            </span>
                            {row.input.variants.length > 1 && (
                              <span className="truncate text-[10px] text-slate-500" title={row.input.variants.join(", ")}>
                                {row.input.variants.length} variantes
                              </span>
                            )}
                          </div>
                          <div className="mt-0.5 truncate text-[10px] text-slate-500">
                            {row.resolved?.info?.patient || row.input.raw}
                            {row.resolved?.info?.eps ? ` · ${row.resolved.info.eps}` : ""}
                          </div>
                        </button>

                        <div className="min-w-0">
                          <div className="truncate text-[11px] text-slate-300">
                            {files.length > 0
                              ? `${files.length} archivo(s) · ${formatBytes(files.reduce((sum, file) => sum + file.size, 0))}`
                              : row.state === "empty"
                                ? "Sin PDFs"
                                : "—"}
                          </div>
                          {row.error && (
                            <div className="mt-0.5 line-clamp-2 break-all text-[10px] text-rose-300" title={row.error}>
                              {row.error}
                            </div>
                          )}
                        </div>

                        <StatusPill tone={rowTone(row.state)}>{rowLabel(row.state)}</StatusPill>

                        <div className="flex items-center justify-end gap-1">
                          {row.state === "error" && (
                            <Key
                              variant="ghost"
                              size="sm"
                              onClick={() => retryRow(index)}
                              title="Volver a intentar esta factura"
                              disabled={busy || saving || retryingPicked}
                            >
                              <RefreshCw className="h-3.5 w-3.5" />
                            </Key>
                          )}
                          <Key variant="ghost" size="sm" onClick={() => toggleExpanded(index)} title={isExpanded ? "Cerrar" : "Ver soportes"}>
                            {isExpanded ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                          </Key>
                        </div>
                      </div>

                      {isExpanded && (
                        <div className="border-t border-slate-800 bg-slate-950/40 p-2.5">
                          {files.length > 0 ? (
                            <SoportesFiles
                              files={files}
                              selected={selectedFiles}
                              onToggle={toggleFile}
                              onSelectAll={(value) => {
                                if (value) addToSelection(files.map((file) => file.path));
                                else removeFromSelection(files.map((file) => file.path));
                              }}
                              activePath={activeFile}
                              onActive={setActiveFile}
                              version={pdfVersion}
                            />
                          ) : row.state === "resolving" ? (
                            <div className="flex items-center gap-2 px-2 py-6 text-xs text-slate-400">
                              <Loader2 className="spinner h-4 w-4 text-sky-400" /> Trayendo soportes…
                            </div>
                          ) : (
                            <div className="flex items-start gap-2 px-2 py-4 text-xs text-amber-200">
                              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                              <span className="break-all">
                                {row.error || "No se encontraron PDFs para esta factura."}
                              </span>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </section>
        )}

        {tempCount > 0 && (
          <SoportesSavePanel
            mode={saveMode}
            onModeChange={setSaveMode}
            keepOriginals={keepOriginals}
            onKeepOriginalsChange={setKeepOriginals}
            destination={destination}
            onChooseDestination={chooseDestination}
            onSave={save}
            canSave={canSave}
            busy={saving}
            saving={saveMessage}
            selectedFiles={selectedFiles.size}
            selectedInvoices={selectedInvoices}
            templateName={activeTemplate?.name ?? "Sin plantilla"}
            onOpenTemplates={() => setTemplatesOpen(true)}
            onClearTemps={clearTemps}
            tempCount={tempCount}
          />
        )}

        {saving && ocrProgress.total > 0 && (
          <section className="panel-flat px-3.5 py-2.5">
            <div className="mb-1 flex items-center justify-between text-[11px] text-slate-400">
              <span className="flex items-center gap-2">
                <Lamp tone="amber" size="sm" blink /> Organizando {ocrProgress.done}/{ocrProgress.total}
              </span>
              <span className="truncate text-slate-500">{fileName(ocrProgress.file)}</span>
            </div>
            <Meter value={ocrProgress.done} total={ocrProgress.total || 1} />
          </section>
        )}

        {savedPaths.length > 0 && (
          <section className="panel-flat px-3.5 py-2.5">
            <div className="flex flex-wrap items-center gap-2">
              <Lamp tone="green" size="sm" />
              <span className="text-xs text-emerald-200">
                {savedPaths.length} archivo(s) guardados en el destino.
              </span>
              <Key variant="ghost" size="sm" onClick={() => revealItemInDir(savedPaths[0])}>
                <FolderOpen className="h-3.5 w-3.5" /> Abrir carpeta
              </Key>
            </div>
            <div className="mt-1.5 max-h-28 space-y-0.5 overflow-y-auto">
              {savedPaths.map((path) => (
                <div key={path} className="truncate font-mono text-[10px] text-slate-500" title={path}>
                  {path}
                </div>
              ))}
            </div>
          </section>
        )}

        {tempRoot && (
          <p className="px-1 text-[10px] leading-relaxed text-slate-600">
            Temporales de esta sesión: <span className="font-mono">{tempRoot}</span>. Se
            eliminan automáticamente al cerrar la app. Solo las copias que guardes en una
            carpeta quedan permanentes.
          </p>
        )}

        {rows.length === 0 && !loading && (
          <div className="panel-flat flex items-center gap-2 px-3.5 py-2.5 text-[11px] text-slate-500">
            <Lamp tone="blue" size="sm" />
            Carga un Excel/TXT o pega las facturas. Después pulsa «Traer soportes».
          </div>
        )}
      </div>

      {templatesOpen && (
        <div className="fixed inset-0 z-[80] flex items-start justify-center overflow-y-auto bg-black/75 p-4">
          <div className="panel w-full max-w-6xl p-4">
            <div className="mb-3 flex items-center gap-2">
              <Plate>Plantillas de soportes</Plate>
              <span className="text-xs text-slate-400">
                Se comparten con «Descargar soportes».
              </span>
              <Key variant="ghost" size="sm" className="ml-auto" onClick={() => setTemplatesOpen(false)}>
                <X className="h-3.5 w-3.5" /> Cerrar
              </Key>
            </div>
            <div className="max-h-[78vh] overflow-y-auto">
              <SoporteTemplatePanel
                templates={templates}
                activeId={activeTemplateId}
                onActiveChange={setActiveTemplateId}
                onTemplatesChange={setTemplates}
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
