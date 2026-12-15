import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { open, save } from "@tauri-apps/plugin-dialog";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Download,
  FileSearch,
  FileSpreadsheet,
  FileText,
  FolderOpen,
  Link2,
  Loader2,
  Play,
  Search,
  X,
} from "lucide-react";
import { ApiConfig } from "../components/ApiConfig";
import { DragOverlay, DropArea, DropHint } from "../components/ExcelDrop";
import { FieldLabel, Key, Lamp, Readout, StationTitle } from "../components/panel";
import { ActionBar } from "../components/data/ActionBar";
import { RipsCoverage } from "../components/data/RipsCoverage";
import { StatusPill, type StatusTone } from "../components/data/StatusPill";
import { readFile } from "../lib/backend";
import {
  loadApiConfig,
  saveApiConfig,
  type ApiConfig as ApiConfigValue,
} from "../lib/facturacion";
import {
  extractFacturasFromExcel,
  invoicesFromExcelExtract,
  mergeInvoiceInputs,
  parseInvoiceText,
  type InvoiceInput,
} from "../lib/traer-soportes";
import {
  fetchIdRipsResult,
  positionApplied,
  toNumber,
  writeIdRipsExcel,
  type IdRipsResult,
  type IdRipsService,
  type IdRipsStatus,
} from "../lib/idrips";
import { formatDate, formatMoney, formatMoneyShort, formatPercent } from "../lib/format";
import { useExcelFileDrop } from "../lib/useExcelFileDrop";
import { fileName } from "../lib/pdf";

type Filter = "all" | IdRipsStatus;
type DetailFilter = "all" | "problems" | "no-id" | "no-position";
const CONCURRENCY = 6;
const ACCEPT = (path: string) => /\.(xlsx|xlsm|xlsb|xls|ods|csv|txt)$/i.test(path);
const DETAIL_PAGE = 60;
const SUMMARY_PAGE = 200;

function statusMeta(status: IdRipsStatus): { tone: StatusTone; label: string } {
  switch (status) {
    case "correcta":
      return { tone: "green", label: "Correcta" };
    case "parcial":
      return { tone: "amber", label: "Parcial" };
    case "sin-radicar":
      return { tone: "red", label: "Sin radicar" };
    case "sin-id-rips":
      return { tone: "red", label: "Sin ID RIPS" };
    case "sin-contenido":
      return { tone: "amber", label: "Sin contenido" };
    case "no-existe":
      return { tone: "idle", label: "No existe" };
    default:
      return { tone: "red", label: "Error" };
  }
}

function display(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "number") return value.toLocaleString("es-CO");
  return String(value);
}

function serviceId(service: IdRipsService): string {
  return display(service["ID RIPS"]).trim();
}

function serviceApplied(service: IdRipsService): boolean {
  const explicitKey = Object.keys(service).find((key) => /APLIC/i.test(key));
  if (explicitKey) return positionApplied(service[explicitKey]);
  return positionApplied(service.POSITION);
}

function serviceProblem(service: IdRipsService): boolean {
  return !serviceId(service) || !serviceApplied(service);
}

function stamp(): string {
  const now = new Date();
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}_${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
}

export function IdRipsView() {
  const [config, setConfig] = useState<ApiConfigValue>(() => loadApiConfig());
  const [filePath, setFilePath] = useState("");
  const [invoices, setInvoices] = useState<InvoiceInput[]>([]);
  const [pasteText, setPasteText] = useState("");
  const [results, setResults] = useState<Array<IdRipsResult | null>>([]);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [cancelRequested, setCancelRequested] = useState(false);
  const cancelRef = useRef(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [warnings, setWarnings] = useState<string[]>([]);
  const [filter, setFilter] = useState<Filter>("all");
  const [query, setQuery] = useState("");
  const [summaryPage, setSummaryPage] = useState(0);
  const [detail, setDetail] = useState<IdRipsResult | null>(null);
  const [detailQuery, setDetailQuery] = useState("");
  const [detailPage, setDetailPage] = useState(0);
  const [onlyProblems, setOnlyProblems] = useState(false);
  const [savedExcel, setSavedExcel] = useState("");
  const [savingExcel, setSavingExcel] = useState(false);
  const [loading, setLoading] = useState(false);
  const [setupOpen, setSetupOpen] = useState(true);
  const [detailFilter, setDetailFilter] = useState<DetailFilter>("all");
  const [expandedService, setExpandedService] = useState<number | null>(null);

  useEffect(() => saveApiConfig(config), [config]);

  useEffect(() => {
    if (!detail) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setDetail(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [detail]);

  const { isDragging, activeZone } = useExcelFileDrop((paths) => {
    const first = paths[0];
    if (first) void loadFile(first);
  }, ACCEPT);

  const completed = useMemo(
    () => results.filter((result): result is IdRipsResult => result !== null),
    [results],
  );

  // Al llegar los primeros resultados, la configuración deja de ocupar el
  // camino principal. Se puede reabrir con «Cambiar facturas».
  useEffect(() => {
    if (completed.length > 0) setSetupOpen(false);
  }, [completed.length]);

  const counts = useMemo(() => {
    const next: Record<IdRipsStatus, number> = {
      correcta: 0,
      parcial: 0,
      "sin-radicar": 0,
      "sin-id-rips": 0,
      "sin-contenido": 0,
      "no-existe": 0,
      error: 0,
    };
    for (const result of completed) next[result.classification] += 1;
    return next;
  }, [completed]);

  const filtered = useMemo(() => {
    const term = query.trim().toLowerCase();
    return completed.filter((result) => {
      if (onlyProblems && result.classification === "correcta") return false;
      if (filter !== "all") {
        const matchesFilter =
          result.classification === filter ||
          (filter === "error" && result.classification === "no-existe");
        if (!matchesFilter) return false;
      }
      if (!term) return true;
      return [result.factura, result.paciente, result.rads.join(" ")]
        .join(" ")
        .toLowerCase()
        .includes(term);
    });
  }, [completed, filter, query, onlyProblems]);

  const summaryPages = Math.max(1, Math.ceil(filtered.length / SUMMARY_PAGE));
  const summarySlice = filtered.slice(
    summaryPage * SUMMARY_PAGE,
    summaryPage * SUMMARY_PAGE + SUMMARY_PAGE,
  );

  useEffect(() => {
    setSummaryPage(0);
  }, [filter, query, onlyProblems]);

  useEffect(() => {
    if (summaryPage > summaryPages - 1) setSummaryPage(Math.max(0, summaryPages - 1));
  }, [summaryPage, summaryPages]);

  const detailCounts = useMemo(() => {
    if (!detail) return { total: 0, noId: 0, noPosition: 0, problems: 0 };
    let noId = 0;
    let noPosition = 0;
    let problems = 0;
    for (const service of detail.services) {
      const missingId = !serviceId(service);
      const missingPosition = !serviceApplied(service);
      if (missingId) noId += 1;
      if (missingPosition) noPosition += 1;
      if (missingId || missingPosition) problems += 1;
    }
    return { total: detail.services.length, noId, noPosition, problems };
  }, [detail]);

  const detailRows = useMemo(() => {
    if (!detail) return [];
    let rows = detail.services;
    if (detailFilter === "problems") rows = rows.filter(serviceProblem);
    else if (detailFilter === "no-id") rows = rows.filter((service) => !serviceId(service));
    else if (detailFilter === "no-position") rows = rows.filter((service) => !serviceApplied(service));
    const term = detailQuery.trim().toLowerCase();
    if (!term) return rows;
    return rows.filter((service) =>
      Object.values(service).some((value) => String(value ?? "").toLowerCase().includes(term)),
    );
  }, [detail, detailQuery, detailFilter]);

  const detailPages = Math.max(1, Math.ceil(detailRows.length / DETAIL_PAGE));
  const detailSlice = detailRows.slice(
    detailPage * DETAIL_PAGE,
    detailPage * DETAIL_PAGE + DETAIL_PAGE,
  );

  useEffect(() => {
    setDetailPage(0);
    setExpandedService(null);
  }, [detail, detailQuery, detailFilter]);

  const lamp = busy ? "amber" : error ? "red" : completed.length > 0 ? "green" : "idle";
  const problemCount =
    counts["sin-radicar"] +
    counts["sin-id-rips"] +
    counts["sin-contenido"] +
    counts["no-existe"] +
    counts.error;
  const serviceTotal = completed.reduce((sum, result) => sum + result.services.length, 0);
  const appliedTotal = completed.reduce((sum, result) => sum + result.conAmbos, 0);
  const missingIdTotal = completed.reduce((sum, result) => sum + result.sinIdRips, 0);
  const distribution = [
    { label: "Correctas", value: counts.correcta, color: "#43c47a" },
    { label: "Parciales", value: counts.parcial, color: "#dcb13a" },
    { label: "Sin radicar", value: counts["sin-radicar"], color: "#e5484d" },
    { label: "Sin ID RIPS", value: counts["sin-id-rips"], color: "#b32d33" },
    { label: "Sin contenido", value: counts["sin-contenido"], color: "#8a6a13" },
    { label: "No existe", value: counts["no-existe"], color: "#5c656f" },
    { label: "Errores", value: counts.error, color: "#e5484d" },
  ];
  const filters: Array<{ id: Filter; label: string; count: number }> = [
    { id: "all", label: "Todas", count: completed.length },
    { id: "correcta", label: "Correctas", count: counts.correcta },
    { id: "parcial", label: "Parciales", count: counts.parcial },
    { id: "sin-radicar", label: "Sin radicar", count: counts["sin-radicar"] },
    { id: "sin-id-rips", label: "Sin ID RIPS", count: counts["sin-id-rips"] },
    { id: "sin-contenido", label: "Sin contenido", count: counts["sin-contenido"] },
    { id: "error", label: "Errores", count: counts.error + counts["no-existe"] },
  ];
  const detailStatus = detail ? statusMeta(detail.classification) : null;

  async function loadFile(path: string) {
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
      setInvoices(inputs);
      setResults([]);
      setFilter("all");
      setQuery("");
      setSummaryPage(0);
      setSavedExcel("");
      setNotice(`${inputs.length} factura(s) cargadas desde «${fileName(path)}».`);
    } catch (issue) {
      setInvoices([]);
      setFilePath("");
      setResults([]);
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
    const inputs = parseInvoiceText(pasteText);
    if (inputs.length === 0) {
      setError("No se encontraron facturas en el texto pegado.");
      return;
    }
    setError("");
    setInvoices((prev) => mergeInvoiceInputs(prev, inputs));
    setPasteText("");
    setResults([]);
    setNotice(`${inputs.length} factura(s) agregadas.`);
  }

  function clearList() {
    if (busy) return;
    setInvoices([]);
    setResults([]);
    setFilePath("");
    setSavedExcel("");
    setNotice("");
    setError("");
    setWarnings([]);
    setSetupOpen(true);
  }

  function openDetail(result: IdRipsResult) {
    setDetail(result);
    setDetailQuery("");
    setDetailFilter("all");
    setExpandedService(null);
  }

  async function run() {
    if (!config.baseUrl.trim() || !config.token.trim()) {
      setError("Completa la URL y el token de la API.");
      return;
    }
    if (invoices.length === 0) {
      setError("Carga un Excel/TXT o pega facturas primero.");
      return;
    }
    setBusy(true);
    setError("");
    setNotice("");
    setWarnings([]);
    setSavedExcel("");
    setProgress({ done: 0, total: invoices.length });
    setResults(new Array(invoices.length).fill(null));
    setSummaryPage(0);
    setCancelRequested(false);
    cancelRef.current = false;

    let cursor = 0;
    let done = 0;
    const worker = async () => {
      while (cursor < invoices.length && !cancelRef.current) {
        const index = cursor;
        cursor += 1;
        const result = await fetchIdRipsResult(config, invoices[index]);
        setResults((prev) => {
          const next = [...prev];
          next[index] = result;
          return next;
        });
        done += 1;
        setProgress({ done, total: invoices.length });
      }
    };
    await Promise.all(
      Array.from({ length: Math.min(CONCURRENCY, invoices.length) }, () => worker()),
    );
    setBusy(false);
    setCancelRequested(false);
    if (cancelRef.current) {
      setNotice("Consulta cancelada. Se conservan los resultados que ya llegaron.");
    } else {
      setNotice("Consulta terminada.");
    }
    cancelRef.current = false;
  }

  function cancel() {
    cancelRef.current = true;
    setCancelRequested(true);
  }

  async function downloadExcel() {
    // Si hay un filtro, búsqueda o «solo problemas» activos, se exporta ese
    // subconjunto; si no, todo lo consultado.
    const selected =
      filter !== "all" || query.trim() || onlyProblems ? filtered : completed;
    if (selected.length === 0) {
      setError("No hay resultados para exportar.");
      return;
    }
    const path = await save({
      title: "Guardar Excel de ID-RIPS",
      defaultPath: `ID-RIPS_Resultado_${stamp()}.xlsx`,
      filters: [{ name: "Excel", extensions: ["xlsx"] }],
    });
    if (!path) return;
    const target = /\.xlsx$/i.test(path) ? path : `${path}.xlsx`;
    setSavingExcel(true);
    setError("");
    try {
      await writeIdRipsExcel(target, selected);
      setSavedExcel(target);
      setNotice(`Excel guardado con ${selected.length} factura(s).`);
    } catch (issue) {
      setError(String(issue));
    } finally {
      setSavingExcel(false);
    }
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <StationTitle
        icon={<FileSpreadsheet className="h-5 w-5" />}
        name="ID-RIPS"
        description="Consulta el ID-RIPS de cada factura y detecta cuáles están completas"
        lamp={lamp}
      >
        <Readout value={completed.length} label="consultadas" />
        {completed.length > 0 && <StatusPill tone="green">{counts.correcta} correctas</StatusPill>}
        <Key variant="ghost" size="sm" onClick={clearList} disabled={busy || invoices.length === 0}>
          <X className="h-3.5 w-3.5" /> Limpiar
        </Key>
      </StationTitle>

      <DragOverlay visible={isDragging && activeZone === "id-rips"} />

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
                  {config.baseUrl.trim() && config.token.trim() ? "API lista" : "Falta configurar"}
                </StatusPill>
              </div>
              <div className="mt-0.5 truncate text-[11px] text-slate-500">
                {invoices.length} factura(s)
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
              <ApiConfig
                value={config}
                onChange={setConfig}
                description="Mismo servidor y token de facturación. Se consulta /api/radicacion/get-id-rips-factura."
              />

              <DropArea id="id-rips" active dragging={isDragging}>
                <section className="rounded-lg border border-slate-800 bg-slate-950/30 p-3">
                  <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <h2 className="plate flex items-center gap-1.5 text-slate-200">
                        <FileText className="h-3.5 w-3.5 text-sky-400" /> Facturas a consultar
                      </h2>
                      <p className="mt-1 text-xs text-slate-400">
                        Excel, TXT o pega la lista. Cuando esté lista, usa «Consultar
                        ID-RIPS» en la barra inferior.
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
                      <Key variant="ghost" size="sm" onClick={browseFile} disabled={loading || busy}>
                        <FolderOpen className="h-3.5 w-3.5" /> Elegir archivo
                      </Key>
                    </div>
                  </div>

                  <div className="grid gap-3 lg:grid-cols-2">
                    <div className="min-h-[130px]">
                      <DropHint
                        title="Suelta el Excel o TXT aquí"
                        hint="Una factura por fila o la columna de facturas del Excel."
                        actionLabel="Elegir Excel/TXT"
                        onAction={browseFile}
                        icon={<FileSearch className="h-6 w-6" />}
                      />
                    </div>
                    <div className="flex flex-col gap-2">
                      <FieldLabel>O pega las facturas</FieldLabel>
                      <textarea
                        value={pasteText}
                        onChange={(event) => setPasteText(event.target.value)}
                        placeholder={"SJP0000782504\nSJP796912\n782504"}
                        className="field min-h-[86px] flex-1 resize-y font-mono text-xs"
                        spellCheck={false}
                      />
                      <div className="flex items-center gap-2">
                        <Key
                          variant="ghost"
                          size="sm"
                          onClick={addPasted}
                          disabled={busy || !pasteText.trim()}
                        >
                          <Play className="h-3.5 w-3.5" /> Agregar a la lista
                        </Key>
                        <span className="text-[11px] text-slate-500">
                          {invoices.length} factura(s)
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
            </div>
            <ul className="mt-1 space-y-0.5 pl-5 text-amber-200/80">
              {warnings.map((warning, index) => (
                <li key={index} className="break-all">
                  {warning}
                </li>
              ))}
            </ul>
          </div>
        )}

        {completed.length > 0 && (
          <section className="panel overflow-hidden">
            <div className="border-b border-slate-800 p-3">
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative min-w-[180px] max-w-sm flex-1">
                  <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
                  <input
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                    placeholder="Buscar factura, paciente o RAD…"
                    className="field field--icon-left w-full text-xs"
                  />
                </div>
                <div className="flex flex-wrap items-center gap-1">
                  {filters.map((item) => (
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
                      <span className="font-condensed text-[10px] opacity-70">{item.count}</span>
                    </button>
                  ))}
                </div>
                <div className="ml-auto flex flex-wrap items-center gap-2">
                  <label className="flex items-center gap-1.5 text-[10px] text-slate-500">
                    <input
                      type="checkbox"
                      checked={onlyProblems}
                      onChange={(event) => setOnlyProblems(event.target.checked)}
                      className="h-3.5 w-3.5 accent-info-500"
                    />
                    Solo incorrectas
                  </label>
                  <Key variant="ghost" size="sm" onClick={() => setSetupOpen(true)}>
                    <Link2 className="h-3.5 w-3.5" /> Cambiar facturas
                  </Key>
                </div>
              </div>

              <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-5">
                <Metric
                  label="Total"
                  value={completed.length}
                  detail={`${serviceTotal.toLocaleString("es-CO")} servicios`}
                  tone="idle"
                />
                <Metric
                  label="Correctas"
                  value={counts.correcta}
                  detail={`${formatPercent(counts.correcta, completed.length)} del total`}
                  tone="green"
                />
                <Metric
                  label="Parciales"
                  value={counts.parcial}
                  detail={`${counts["sin-radicar"]} sin radicar`}
                  tone="amber"
                />
                <Metric
                  label="Con problema"
                  value={problemCount}
                  detail={`${counts["sin-id-rips"]} sin ID RIPS`}
                  tone="red"
                />
                <Metric
                  label="Cobertura"
                  value={`${appliedTotal}/${serviceTotal}`}
                  detail={`${missingIdTotal} sin ID RIPS`}
                  tone={appliedTotal >= serviceTotal && serviceTotal > 0 ? "green" : "amber"}
                />
              </div>

              <div className="mt-2 flex h-2 overflow-hidden rounded-full bg-slate-800">
                {distribution.map((segment) =>
                  segment.value > 0 ? (
                    <span
                      key={segment.label}
                      title={`${segment.label}: ${segment.value}`}
                      style={{
                        width: `${(segment.value / Math.max(1, completed.length)) * 100}%`,
                        background: segment.color,
                      }}
                    />
                  ) : null,
                )}
              </div>
              <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1 text-[10px] text-slate-500">
                {distribution
                  .filter((segment) => segment.value > 0)
                  .map((segment) => (
                    <span key={segment.label} className="inline-flex items-center gap-1.5">
                      <span
                        className="h-1.5 w-1.5 rounded-full"
                        style={{ background: segment.color }}
                      />
                      {segment.label} {segment.value}
                    </span>
                  ))}
              </div>
            </div>

            <div className="max-h-[530px] overflow-auto">
              <table className="w-full min-w-[920px] border-collapse text-left text-xs">
                <thead className="sticky top-0 z-10 bg-slate-900/95 text-[10px] uppercase tracking-wider text-slate-500">
                  <tr>
                    <th className="w-[178px] px-3 py-2 font-semibold">Factura / RAD</th>
                    <th className="px-3 py-2 font-semibold">Paciente</th>
                    <th className="w-[150px] px-3 py-2 font-semibold">Estado</th>
                    <th className="w-[176px] px-3 py-2 font-semibold">Cobertura</th>
                    <th className="w-[52px] px-3 py-2 text-right font-semibold">Serv.</th>
                    <th className="w-[92px] px-3 py-2 text-right font-semibold">Valor</th>
                    <th className="w-[86px] px-3 py-2 font-semibold">Fecha</th>
                    <th className="w-[44px] px-3 py-2" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800">
                  {filtered.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="px-3 py-8 text-center text-slate-500">
                        No hay facturas que coincidan con el filtro.
                      </td>
                    </tr>
                  ) : (
                    summarySlice.map((result) => {
                      const meta = statusMeta(result.classification);
                      return (
                        <tr
                          key={result.input.key}
                          tabIndex={0}
                          onClick={() => openDetail(result)}
                          onKeyDown={(event) => {
                            if (event.key === "Enter" || event.key === " ") {
                              event.preventDefault();
                              openDetail(result);
                            }
                          }}
                          className={[
                            "cursor-pointer transition hover:bg-slate-900/50 focus-visible:bg-slate-900/60",
                            result.classification === "correcta" ? "" : "bg-rose-500/[0.025]",
                          ].join(" ")}
                        >
                          <td className="px-3 py-2">
                            <div className="font-mono font-semibold text-slate-200">
                              {result.factura}
                            </div>
                            <div className="mt-0.5 text-[10px] text-slate-500">
                              {result.rads.length > 0 ? `RAD ${result.rads.join(", ")}` : "Sin RAD"}
                            </div>
                          </td>
                          <td
                            className="max-w-[210px] truncate px-3 py-2 text-slate-300"
                            title={result.paciente}
                          >
                            {result.paciente || "—"}
                          </td>
                          <td className="px-3 py-2">
                            <StatusPill tone={meta.tone}>{meta.label}</StatusPill>
                            <div
                              className="mt-1 max-w-[190px] truncate text-[10px] text-slate-500"
                              title={result.message || result.error || ""}
                            >
                              {result.message || result.error || "—"}
                            </div>
                          </td>
                          <td className="px-3 py-2">
                            <RipsCoverage
                              applied={result.conAmbos}
                              total={result.services.length}
                              missing={result.sinIdRips}
                            />
                          </td>
                          <td className="px-3 py-2 text-right tabular-nums text-slate-300">
                            {result.services.length}
                          </td>
                          <td className="px-3 py-2 text-right font-condensed text-[13px] font-bold text-slate-200">
                            {formatMoneyShort(result.valorTotal)}
                          </td>
                          <td className="px-3 py-2 text-slate-400">{formatDate(result.fecha)}</td>
                          <td className="px-3 py-2 text-right">
                            <ChevronRight className="ml-auto h-4 w-4 text-slate-600" />
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-800 px-3 py-2 text-[11px] text-slate-500">
              <span>
                {filtered.length} factura(s) · página {summaryPage + 1} de {summaryPages}
              </span>
              <div className="flex items-center gap-1">
                <Key
                  variant="ghost"
                  size="sm"
                  onClick={() => setSummaryPage((value) => Math.max(0, value - 1))}
                  disabled={summaryPage === 0}
                >
                  Anterior
                </Key>
                <Key
                  variant="ghost"
                  size="sm"
                  onClick={() => setSummaryPage((value) => Math.min(summaryPages - 1, value + 1))}
                  disabled={summaryPage >= summaryPages - 1}
                >
                  Siguiente
                </Key>
              </div>
            </div>

            {savedExcel && (
              <div className="flex flex-wrap items-center gap-2 border-t border-emerald-800/40 bg-emerald-950/20 px-3 py-2 text-[11px] text-emerald-200">
                <CheckCircle2 className="h-3.5 w-3.5" />
                <span className="min-w-0 flex-1 truncate font-mono" title={savedExcel}>
                  {savedExcel}
                </span>
                <Key variant="ghost" size="sm" onClick={() => revealItemInDir(savedExcel)}>
                  <FolderOpen className="h-3.5 w-3.5" /> Abrir carpeta
                </Key>
              </div>
            )}
          </section>
        )}

        {invoices.length > 0 && completed.length === 0 && !busy && (
          <div className="panel-flat flex items-center gap-2 px-3.5 py-2.5 text-[11px] text-slate-500">
            <Lamp tone="blue" size="sm" />
            {invoices.length} factura(s) listas. Pulsa «Consultar ID-RIPS» en la barra inferior.
          </div>
        )}
      </div>

      <ActionBar
        tone={busy ? "amber" : error ? "red" : completed.length > 0 ? "green" : "idle"}
        blink={busy}
        message={
          busy
            ? `Consultando ${progress.done}/${progress.total}…`
            : completed.length > 0
              ? `${counts.correcta} correctas · ${counts.parcial} parciales · ${problemCount} con problema`
              : invoices.length > 0
                ? `${invoices.length} facturas listas para consultar`
                : "Carga un Excel/TXT o pega facturas para empezar"
        }
        detail={
          completed.length > 0
            ? `${serviceTotal.toLocaleString("es-CO")} servicios · ${missingIdTotal} sin ID RIPS · cobertura ${formatPercent(appliedTotal, serviceTotal)}`
            : "La configuración está arriba; la tabla aparece al consultar."
        }
        progress={busy ? { value: progress.done, total: progress.total } : undefined}
      >
        {busy ? (
          <Key variant="ghost" size="sm" onClick={cancel} disabled={cancelRequested}>
            <X className="h-3.5 w-3.5" /> {cancelRequested ? "Cancelando…" : "Cancelar"}
          </Key>
        ) : completed.length > 0 ? (
          <Key
            variant="primary"
            size="sm"
            onClick={downloadExcel}
            disabled={savingExcel || filtered.length === 0}
          >
            {savingExcel ? (
              <Loader2 className="spinner h-3.5 w-3.5" />
            ) : (
              <Download className="h-3.5 w-3.5" />
            )}
            {savingExcel ? "Guardando…" : "Descargar Excel"}
          </Key>
        ) : (
          <Key
            variant="primary"
            size="sm"
            onClick={run}
            disabled={loading || invoices.length === 0}
          >
            <Play className="h-3.5 w-3.5" /> Consultar ID-RIPS
          </Key>
        )}
      </ActionBar>

      {detail && (
        <div className="fixed inset-0 z-[80]">
          <div
            className="absolute inset-0 bg-black/60 backdrop-blur-[1px]"
            onClick={() => setDetail(null)}
          />
          <aside
            className="absolute inset-y-0 right-0 flex w-full max-w-[760px] flex-col border-l border-slate-600 bg-slate-950 shadow-2xl"
            aria-label={`Detalle RIPS ${detail.factura}`}
          >
            <header className="shrink-0 border-b border-slate-800 bg-slate-900/70 px-4 py-3">
              <div className="flex items-start gap-2">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-sm font-semibold text-slate-100">
                      {detail.factura}
                    </span>
                    <StatusPill tone={detailStatus?.tone ?? "idle"}>
                      {detailStatus?.label ?? "—"}
                    </StatusPill>
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-slate-500">
                    <span className="text-slate-300">{detail.paciente || "Sin paciente"}</span>
                    {detail.rads.length > 0 && <span>· RAD {detail.rads.join(", ")}</span>}
                    <span>· {formatDate(detail.fecha)}</span>
                    <span>· {formatMoney(detail.valorTotal)}</span>
                  </div>
                  {detail.message && (
                    <p className="mt-1 text-[10px] text-slate-500">{detail.message}</p>
                  )}
                </div>
                <Key variant="ghost" size="sm" onClick={() => setDetail(null)} aria-label="Cerrar detalle">
                  <X className="h-4 w-4" />
                </Key>
              </div>
            </header>

            <div className="grid shrink-0 grid-cols-2 gap-2 border-b border-slate-800 p-3 sm:grid-cols-4">
              <MiniMetric label="Servicios" value={detail.services.length} />
              <MiniMetric label="Aplicados" value={detail.conAmbos} tone="green" />
              <MiniMetric label="Sin ID RIPS" value={detail.sinIdRips} tone="red" />
              <MiniMetric label="Valor" value={formatMoneyShort(detail.valorTotal)} tone="amber" />
            </div>

            <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-slate-800 bg-slate-900/40 px-3 py-2">
              <div className="relative min-w-[150px] flex-1">
                <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
                <input
                  value={detailQuery}
                  onChange={(event) => setDetailQuery(event.target.value)}
                  placeholder="Buscar en servicios…"
                  className="field field--icon-left w-full text-xs"
                />
              </div>
              {[
                { id: "all" as const, label: "Todos", count: detailCounts.total },
                { id: "problems" as const, label: "Solo problemas", count: detailCounts.problems },
                { id: "no-id" as const, label: "Sin ID", count: detailCounts.noId },
                { id: "no-position" as const, label: "No aplicados", count: detailCounts.noPosition },
              ].map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setDetailFilter(item.id)}
                  className={[
                    "inline-flex items-center gap-1 rounded-full border px-2 py-1 text-[10px] font-semibold transition",
                    detailFilter === item.id
                      ? "border-info-500/60 bg-info-950/40 text-info-200"
                      : "border-slate-800 bg-slate-900/40 text-slate-500 hover:text-slate-300",
                  ].join(" ")}
                >
                  {item.label}
                  <span className="font-condensed opacity-70">{item.count}</span>
                </button>
              ))}
            </div>

            <div className="min-h-0 flex-1 overflow-auto">
              <table className="w-full border-collapse text-left text-[11px]">
                <thead className="sticky top-0 z-10 bg-slate-900/95 text-[9px] uppercase tracking-wider text-slate-500">
                  <tr>
                    <th className="min-w-[230px] px-3 py-2 font-semibold">Descripción</th>
                    <th className="w-[82px] px-2 py-2 font-semibold">ID RIPS</th>
                    <th className="w-[94px] px-2 py-2 font-semibold">POSITION</th>
                    <th className="w-[42px] px-2 py-2 text-right font-semibold">Cant</th>
                    <th className="w-[84px] px-2 py-2 text-right font-semibold">Valor</th>
                    <th className="w-[84px] px-2 py-2 text-right font-semibold">Total</th>
                    <th className="w-[24px] px-1 py-2" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800">
                  {detailSlice.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="px-3 py-8 text-center text-slate-500">
                        No hay servicios que coincidan con el filtro.
                      </td>
                    </tr>
                  ) : (
                    detailSlice.map((service, index) => {
                      const key = detailPage * DETAIL_PAGE + index;
                      const id = serviceId(service);
                      const applied = serviceApplied(service);
                      const problem = !id || !applied;
                      const expanded = expandedService === key;
                      return (
                        <Fragment key={key}>
                          <tr
                            tabIndex={0}
                            aria-expanded={expanded}
                            onClick={() => setExpandedService(expanded ? null : key)}
                            onKeyDown={(event) => {
                              if (event.key === "Enter" || event.key === " ") {
                                event.preventDefault();
                                setExpandedService(expanded ? null : key);
                              }
                            }}
                            className={[
                              "cursor-pointer transition hover:bg-slate-900/50",
                              problem ? "border-l-2 border-rose-500/60 bg-rose-500/[0.03]" : "",
                            ].join(" ")}
                          >
                            <td className="px-3 py-2">
                              <div className="line-clamp-2 text-slate-200">
                                {display(service.DESCRIPCION) || "—"}
                              </div>
                              <div className="mt-0.5 font-mono text-[9px] text-slate-500">
                                {[display(service.CODIGO), display(service["CUPS/CUM"])]
                                  .filter(Boolean)
                                  .join(" · ") || "Sin código"}
                              </div>
                            </td>
                            <td className="px-2 py-2">
                              {id ? (
                                <StatusPill tone="green">{id}</StatusPill>
                              ) : (
                                <StatusPill tone="red">Sin ID</StatusPill>
                              )}
                            </td>
                            <td className="px-2 py-2">
                              {applied ? (
                                <StatusPill tone="green">Aplicado</StatusPill>
                              ) : (
                                <StatusPill tone="red">No aplicado</StatusPill>
                              )}
                            </td>
                            <td className="px-2 py-2 text-right tabular-nums text-slate-300">
                              {formatQty(service.CANT)}
                            </td>
                            <td className="px-2 py-2 text-right font-condensed text-[12px] text-slate-300">
                              {formatMoney(toNumber(service.VALOR))}
                            </td>
                            <td className="px-2 py-2 text-right font-condensed text-[12px] font-bold text-slate-200">
                              {formatMoney(toNumber(service.TOTAL))}
                            </td>
                            <td className="px-1 py-2">
                              <ChevronDown
                                className={[
                                  "h-3.5 w-3.5 text-slate-500 transition-transform",
                                  expanded ? "rotate-180" : "",
                                ].join(" ")}
                              />
                            </td>
                          </tr>
                          {expanded && (
                            <tr className="bg-slate-900/40">
                              <td colSpan={7} className="px-3 py-2">
                                <div className="grid grid-cols-2 gap-x-4 gap-y-1.5 text-[10px] sm:grid-cols-4">
                                  {serviceMeta(service).map(([label, value]) => (
                                    <div key={label} className="min-w-0">
                                      <div className="plate text-[8px] text-slate-500">{label}</div>
                                      <div
                                        className="truncate font-mono text-slate-300"
                                        title={value || "—"}
                                      >
                                        {value || "—"}
                                      </div>
                                    </div>
                                  ))}
                                </div>
                              </td>
                            </tr>
                          )}
                        </Fragment>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>

            <footer className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-slate-800 bg-slate-900/60 px-3 py-2 text-[11px] text-slate-500">
              <span>
                {detailRows.length} servicio(s) · página {detailPage + 1} de {detailPages}
              </span>
              <div className="flex items-center gap-1">
                <Key
                  variant="ghost"
                  size="sm"
                  onClick={() => setDetailPage((value) => Math.max(0, value - 1))}
                  disabled={detailPage === 0}
                >
                  Anterior
                </Key>
                <Key
                  variant="ghost"
                  size="sm"
                  onClick={() => setDetailPage((value) => Math.min(detailPages - 1, value + 1))}
                  disabled={detailPage >= detailPages - 1}
                >
                  Siguiente
                </Key>
                <Key variant="ghost" size="sm" onClick={() => setDetail(null)}>
                  Cerrar
                </Key>
              </div>
            </footer>
          </aside>
        </div>
      )}
    </div>
  );
}

function Metric({
  label,
  value,
  detail,
  tone,
}: {
  label: string;
  value: string | number;
  detail?: string;
  tone: StatusTone;
}) {
  const dot: Record<StatusTone, string> = {
    green: "#43c47a",
    amber: "#dcb13a",
    red: "#e5484d",
    blue: "#4aa8e0",
    idle: "#5c656f",
  };
  return (
    <div className="well px-3 py-2">
      <div className="flex items-center gap-1.5">
        <span
          aria-hidden="true"
          className="h-1.5 w-1.5 rounded-full"
          style={{ background: dot[tone], boxShadow: `0 0 5px ${dot[tone]}88` }}
        />
        <span className="plate text-[9px] text-slate-500">{label}</span>
      </div>
      <div className="mt-1 font-condensed text-xl font-bold leading-none text-slate-100">
        {value}
      </div>
      {detail && <div className="mt-0.5 truncate text-[10px] text-slate-500">{detail}</div>}
    </div>
  );
}

function MiniMetric({
  label,
  value,
  tone = "idle",
}: {
  label: string;
  value: string | number;
  tone?: StatusTone;
}) {
  const color: Record<StatusTone, string> = {
    green: "text-emerald-300",
    amber: "text-amber-200",
    red: "text-rose-300",
    blue: "text-info-200",
    idle: "text-slate-200",
  };
  return (
    <div className="well px-2.5 py-2">
      <div className="plate text-[8px] text-slate-500">{label}</div>
      <div className={["mt-1 font-condensed text-lg font-bold leading-none", color[tone]].join(" ")}>
        {value}
      </div>
    </div>
  );
}

function formatQty(value: unknown): string {
  const numeric = toNumber(value);
  if (numeric !== null) return numeric.toLocaleString("es-CO");
  return display(value) || "—";
}

function serviceMeta(service: IdRipsService): Array<[string, string]> {
  return [
    ["RAD", display(service.RAD)],
    ["FECHA FAC", formatDate(service["FECHA FAC"])],
    ["HC", display(service.HC)],
    ["PACIENTE", display(service.PACIENTE)],
    ["CÓDIGO", display(service.CODIGO)],
    ["CUPS/CUM", display(service["CUPS/CUM"])],
    ["OID", display(service.OID)],
    ["FACTURA_CONTENIDO", display(service.FACTURA_CONTENIDO)],
    ["VALOR PAC", formatMoney(toNumber(service["VALOR PAC"]))],
    ["POSITION", display(service.POSITION)],
  ];
}
