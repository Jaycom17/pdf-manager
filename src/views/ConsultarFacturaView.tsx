import { useEffect, useState } from "react";
import { open, save as saveDialog } from "@tauri-apps/plugin-dialog";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  Download,
  ExternalLink,
  FileSearch,
  FolderOpen,
  Link2,
  Loader2,
  Search,
  Trash2,
  X,
} from "lucide-react";
import { ApiConfig } from "../components/ApiConfig";
import { PdfFirstPageThumb } from "../components/PdfPreview";
import { ShareRootConfig } from "../components/ShareRootConfig";
import { SoportesFiles } from "../components/SoportesFiles";
import {
  SoportesSavePanel,
  type SaveMode,
} from "../components/SoportesSavePanel";
import { FieldLabel, Key, Lamp, Meter, Plate, Readout, StationTitle } from "../components/panel";
import { StatusPill } from "../components/data/StatusPill";
import {
  DEFAULT_INVOICE_SHARE_ROOT,
  DEFAULT_SUPPORT_SHARE_ROOT,
  loadApiConfig,
  loadInvoiceShareRoot,
  loadSupportShareRoot,
  saveApiConfig,
  saveInvoiceShareRoot,
  saveSupportShareRoot,
  type ApiConfig as ApiConfigValue,
} from "../lib/facturacion";
import {
  invoiceFromManual,
  resolveInvoice,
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
import { fileName } from "../lib/pdf";
import { openInViewer } from "../lib/viewer";
import { readFile, writeFile } from "../lib/backend";

const HISTORY_KEY = "traer-soportes.history.v1";

function loadHistory(): string[] {
  try {
    const raw = localStorage.getItem(HISTORY_KEY);
    const parsed = raw ? (JSON.parse(raw) as unknown) : [];
    return Array.isArray(parsed)
      ? parsed.filter((value): value is string => typeof value === "string").slice(0, 8)
      : [];
  } catch {
    return [];
  }
}

function saveHistory(values: string[]): void {
  try {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(values.slice(0, 8)));
  } catch {
    // Sin persistencia disponible; no es crítico.
  }
}

export function ConsultarFacturaView() {
  const [config, setConfig] = useState<ApiConfigValue>(() => loadApiConfig());
  const [invoiceRoot, setInvoiceRoot] = useState(() => loadInvoiceShareRoot());
  const [supportRoot, setSupportRoot] = useState(() => loadSupportShareRoot());
  const [runId, setRunId] = useState(() => getSessionRunId());
  const [input, setInput] = useState("");
  const [resolved, setResolved] = useState<ResolvedInvoice | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [warnings, setWarnings] = useState<string[]>([]);
  const [selectedFiles, setSelectedFiles] = useState<Set<string>>(new Set());
  const [activeFile, setActiveFile] = useState<string | null>(null);
  const [saveMode, setSaveMode] = useState<SaveMode>("originales");
  const [keepOriginals, setKeepOriginals] = useState(false);
  const [destination, setDestination] = useState("");
  const [saving, setSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState<string | null>(null);
  const [savedPaths, setSavedPaths] = useState<string[]>([]);
  const [templatesOpen, setTemplatesOpen] = useState(false);
  const [templates, setTemplates] = useState<SoporteTemplate[]>(() => loadSoporteTemplates());
  const [activeTemplateId, setActiveTemplateId] = useState(() => loadActiveSoporteTemplateId());
  const [history, setHistory] = useState<string[]>(() => loadHistory());
  const [tempRoot, setTempRoot] = useState("");
  const [pdfVersion, setPdfVersion] = useState(0);
  const [ocrProgress, setOcrProgress] = useState({ done: 0, total: 0, file: "" });
  const [setupOpen, setSetupOpen] = useState(true);

  const activeTemplate =
    templates.find((template) => template.id === activeTemplateId) ?? templates[0];

  useEffect(() => saveApiConfig(config), [config]);
  useEffect(() => saveInvoiceShareRoot(invoiceRoot), [invoiceRoot]);
  useEffect(() => saveSupportShareRoot(supportRoot), [supportRoot]);
  useEffect(() => saveSoporteTemplates(templates), [templates]);
  useEffect(() => {
    if (activeTemplate) saveActiveSoporteTemplateId(activeTemplate.id);
  }, [activeTemplate]);
  useEffect(() => {
    stagingRoot().then(setTempRoot).catch(() => undefined);
  }, []);

  // Al resolver la factura, la configuración se retira del camino principal.
  useEffect(() => {
    if (resolved) setSetupOpen(false);
  }, [resolved]);

  const files = resolved?.files ?? [];
  const selectedInvoices = files.some((file) => selectedFiles.has(file.path)) ? 1 : 0;
  const canSave =
    !busy &&
    !saving &&
    selectedFiles.size > 0 &&
    destination.trim() !== "" &&
    (saveMode !== "organizado" || Boolean(activeTemplate));

  const lamp = busy
    ? "amber"
    : error
      ? "red"
      : files.length > 0
        ? "green"
        : "idle";

  async function search(valueOverride?: string) {
    if (saving) return;
    const value = (valueOverride ?? input).trim();
    if (!value) {
      setError("Escribe el número de la factura.");
      return;
    }
    if (!config.baseUrl.trim() || !config.token.trim()) {
      setError("Completa la URL y el token de la API.");
      return;
    }
    if (!invoiceRoot.trim() || !supportRoot.trim()) {
      setError(
        "Configura la carpeta de facturas (Vulcano) y la de soportes (Venus).",
      );
      return;
    }
    const invoice = invoiceFromManual(value);
    if (!invoice) {
      setError(`«${value}» no parece un número de factura válido.`);
      return;
    }
    setBusy(true);
    setError("");
    setNotice("");
    setWarnings([]);
    setResolved(null);
    setSelectedFiles(new Set());
    setActiveFile(null);
    setSavedPaths([]);
    setSaveMessage(null);
    try {
      const result = await resolveInvoice(
        config,
        { invoice: invoiceRoot, support: supportRoot },
        runId,
        invoice,
        { withInvoice: true },
      );
      setResolved(result);
      setSelectedFiles(new Set(result.files.map((file) => file.path)));
      setActiveFile(result.files[0]?.path ?? null);
      if (result.files.length === 0 && !result.invoice) {
        setError(
          result.errors.join(" · ") ||
            "No se encontraron soportes ni la factura para este número.",
        );
      } else {
        const found: string[] = [];
        if (result.files.length > 0) found.push(`${result.files.length} soporte(s)`);
        if (result.invoice) found.push("la factura electrónica");
        setNotice(`${found.join(" y ")} de ${result.numero}.`);
        const next = [result.numero, ...history.filter((item) => item !== result.numero)].slice(0, 8);
        setHistory(next);
        saveHistory(next);
      }
      if (result.errors.length > 0) {
        setWarnings((prev) => [...prev, ...result.errors]);
      }
    } catch (issue) {
      setError(String(issue));
    } finally {
      setBusy(false);
      setPdfVersion((value) => value + 1);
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

  async function clearTemps() {
    if (busy || saving) return;
    const confirmed = window.confirm(
      "Se borrarán las copias temporales de esta sesión. Los archivos que ya guardaste no se tocan. ¿Continuar?",
    );
    if (!confirmed) return;
    try {
      await clearStaging(runId);
      const nextRun = resetSessionRunId();
      setRunId(nextRun);
      setResolved(null);
      setSelectedFiles(new Set());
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

  async function saveInvoiceCopy() {
    const invoicePdf = resolved?.invoice;
    if (!invoicePdf) return;
    const chosen = await saveDialog({
      title: "Guardar copia de la factura",
      defaultPath: invoicePdf.name,
      filters: [{ name: "PDF", extensions: ["pdf"] }],
    });
    if (!chosen) return;
    const target = /\.pdf$/i.test(chosen) ? chosen : `${chosen}.pdf`;
    try {
      const bytes = new Uint8Array(await readFile(invoicePdf.path));
      await writeFile(target, bytes);
      setNotice(`Factura guardada en ${target}`);
    } catch (issue) {
      setError(String(issue));
    }
  }

  async function save() {
    if (!resolved || !destination.trim()) {
      setError("Elige la carpeta destino.");
      return;
    }
    const selected: SaveFile[] = resolved.files
      .filter((file) => selectedFiles.has(file.path))
      .map((file) => ({ file, factura: resolved.numero }));
    if (selected.length === 0) {
      setError("Marca al menos un archivo.");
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
        files: selected,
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

  const info = resolved?.info;
  const invoicePdf = resolved?.invoice ?? null;
  const sourceLabel =
    files.length > 0 && invoicePdf
      ? "Vulcano + Venus"
      : files.length > 0
        ? "Venus"
        : invoicePdf
          ? "Vulcano"
          : "sin archivos";
  const totalFactura = Number(info?.totFac ?? 0);
  const valorFactura = Number.isFinite(totalFactura) && totalFactura > 0
    ? `$${totalFactura.toLocaleString("es-CO")}`
    : "—";

  return (
    <div className="flex h-full min-h-0 flex-col">
      <StationTitle
        icon={<FileSearch className="h-5 w-5" />}
        name="Consultar factura"
        description="Trae la factura desde Vulcano y los soportes desde Venus"
        lamp={lamp}
      >
        {resolved && <Readout value={files.length} label="PDFs" />}
        <Key variant="ghost" size="sm" onClick={() => setSetupOpen(true)}>
          <Link2 className="h-3.5 w-3.5" /> Conexión
        </Key>
      </StationTitle>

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
                <span className="plate text-slate-200">Conexión y carpetas</span>
                <StatusPill tone={config.baseUrl.trim() && config.token.trim() ? "green" : "red"}>
                  {config.baseUrl.trim() && config.token.trim() ? "API lista" : "Falta API"}
                </StatusPill>
                <StatusPill tone={invoiceRoot.trim() ? "green" : "red"}>Vulcano</StatusPill>
                <StatusPill tone={supportRoot.trim() ? "green" : "red"}>Venus</StatusPill>
              </div>
              <div className="mt-0.5 truncate text-[11px] text-slate-500">
                {config.baseUrl || "sin URL"} · {invoiceRoot || "sin Vulcano"} · {supportRoot || "sin Venus"}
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
            <div className="grid gap-3 border-t border-slate-800 p-3 xl:grid-cols-2">
              <ApiConfig
                value={config}
                onChange={setConfig}
                description="Servidor del tablero de facturación. Solo se usa para resolver los datos y las rutas; los PDFs se copian desde las carpetas compartidas."
              />
              <div className="grid gap-3">
                <ShareRootConfig
                  value={invoiceRoot}
                  onChange={setInvoiceRoot}
                  title="Carpeta de facturas (Vulcano)"
                  description="Aquí se busca el PDF de la factura electrónica usando pathElec, sin la subcarpeta RIPS."
                  defaultRoot={DEFAULT_INVOICE_SHARE_ROOT}
                />
                <ShareRootConfig
                  value={supportRoot}
                  onChange={setSupportRoot}
                  title="Carpeta de soportes (Venus)"
                  description="Aquí se buscan todos los PDFs de soportes. No mezclar esta ruta con la de facturas."
                  defaultRoot={DEFAULT_SUPPORT_SHARE_ROOT}
                />
              </div>
            </div>
          )}
        </section>

        <section className="panel p-4">
          <div className="mb-3 flex flex-wrap items-end gap-3">
            <label className="flex min-w-[240px] flex-1 flex-col">
              <FieldLabel>Número de factura</FieldLabel>
              <div className="relative">
                <Search className="pointer-events-none absolute left-2 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
                <input
                  value={input}
                  onChange={(event) => setInput(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") void search();
                  }}
                  placeholder="SJP0000782504, 782504…"
                  className="field field--icon-left w-full font-mono text-sm"
                  spellCheck={false}
                  autoFocus
                />
              </div>
            </label>
            <Key
              variant="primary"
              onClick={() => search()}
              disabled={busy || saving || !input.trim()}
              className="min-w-[170px] justify-center"
            >
              {busy ? <Loader2 className="spinner h-4 w-4" /> : <Search className="h-4 w-4" />}
              {busy ? "Buscando…" : "Buscar soportes"}
            </Key>
          </div>

          {history.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[10px] uppercase tracking-wider text-slate-500">Recientes:</span>
              {history.map((item) => (
                <button
                  key={item}
                  type="button"
                  onClick={() => {
                    setInput(item);
                    void search(item);
                  }}
                  disabled={busy || saving}
                  className="rounded-full border border-slate-800 bg-slate-900/40 px-2.5 py-1 font-mono text-[10px] text-slate-400 transition hover:border-slate-700 hover:text-slate-200"
                >
                  {item}
                </button>
              ))}
              <Key
                variant="ghost"
                size="sm"
                onClick={() => {
                  setHistory([]);
                  saveHistory([]);
                }}
                title="Borrar historial"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </Key>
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
            <ul className="mt-1.5 space-y-0.5 pl-5 text-amber-200/80">
              {warnings.slice(0, 4).map((warning, index) => (
                <li key={index} className="break-all">
                  {warning}
                </li>
              ))}
            </ul>
          </div>
        )}

        {busy && (
          <section className="panel-flat px-3.5 py-3">
            <div className="flex items-center gap-2 text-xs text-slate-400">
              <Lamp tone="amber" size="sm" blink />
              Consultando la API y copiando la factura desde Vulcano y los soportes desde Venus…
            </div>
          </section>
        )}

        {resolved && (
          <>
            <section className="panel p-4">
              <div className="mb-3 flex flex-wrap items-center gap-2">
                <Lamp tone={files.length > 0 ? "green" : "amber"} size="sm" />
                <span className="font-mono text-sm font-semibold text-slate-100">
                  {resolved.numero}
                </span>
                <Plate>{sourceLabel}</Plate>
                {files.length > 0 && (
                  <span className="text-[11px] text-slate-500">
                    {files.length} archivo(s) · {formatBytes(files.reduce((sum, file) => sum + file.size, 0))}
                  </span>
                )}
                <Key variant="ghost" size="sm" className="ml-auto" onClick={clearTemps} disabled={busy || saving || (files.length === 0 && !invoicePdf)}>
                  <Trash2 className="h-3.5 w-3.5" /> Vaciar temporales
                </Key>
              </div>

              <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
                {[
                  ["Paciente", info?.patient ?? "—"],
                  ["EPS", info?.eps ?? "—"],
                  ["Ingreso", resolved.income || "—"],
                  ["Contrato", (info?.infoXML?.contrato ?? info?.contrato ?? "—").toString()],
                  ["Valor", valorFactura],
                ].map(([label, value]) => (
                  <div key={label} className="well px-2.5 py-2">
                    <div className="plate text-[9px] text-slate-500">{label}</div>
                    <div className="mt-0.5 truncate text-xs text-slate-200" title={String(value)}>
                      {value}
                    </div>
                  </div>
                ))}
              </div>
            </section>

            {invoicePdf && (
              <section className="panel p-4">
                <div className="mb-3 flex flex-wrap items-center gap-2">
                  <Plate>Factura electrónica</Plate>
                  <span className="text-[11px] text-slate-500">
                    PDF de la factura listo para revisar, guardar una copia o enviar.
                  </span>
                  <div className="ml-auto flex flex-wrap items-center gap-1.5">
                    <Key
                      variant="ghost"
                      size="sm"
                      onClick={() => revealItemInDir(invoicePdf.path)}
                    >
                      <FolderOpen className="h-3.5 w-3.5" /> Abrir carpeta
                    </Key>
                    <Key
                      variant="ghost"
                      size="sm"
                      onClick={() => openInViewer([invoicePdf.path])}
                    >
                      <ExternalLink className="h-3.5 w-3.5" /> Ver
                    </Key>
                    <Key
                      variant="primary"
                      size="sm"
                      onClick={() => void saveInvoiceCopy()}
                    >
                      <Download className="h-3.5 w-3.5" /> Guardar copia
                    </Key>
                  </div>
                </div>
                <div className="flex items-start gap-3">
                  <button
                    type="button"
                    onClick={() => openInViewer([invoicePdf.path])}
                    className="shrink-0 transition hover:opacity-80"
                    title="Abrir la factura en el visor"
                  >
                    <PdfFirstPageThumb
                      key={`${invoicePdf.path}-${pdfVersion}`}
                      path={invoicePdf.path}
                      width={92}
                      version={pdfVersion}
                    />
                  </button>
                  <div className="min-w-0">
                    <div
                      className="truncate text-xs font-semibold text-slate-200"
                      title={invoicePdf.name}
                    >
                      {invoicePdf.name}
                    </div>
                    <div className="mt-1 text-[10px] text-slate-500">
                      {formatBytes(invoicePdf.size)}
                    </div>
                    {invoicePdf.source && (
                      <div
                        className="mt-1 break-all font-mono text-[9px] leading-relaxed text-slate-600"
                        title={invoicePdf.source}
                      >
                        {invoicePdf.source}
                      </div>
                    )}
                    <p className="mt-2 text-[10px] leading-relaxed text-slate-500">
                      Se copió desde la carpeta de facturas (Vulcano). Usa
                      «Guardar copia» para adjuntarla donde la necesites.
                    </p>
                  </div>
                </div>
              </section>
            )}

            <section className="panel p-4">
              <div className="mb-3 flex items-center gap-2">
                <Plate>Soportes de la factura</Plate>
                <span className="text-[11px] text-slate-500">
                  Marca los archivos que quieras guardar.
                </span>
              </div>
              <SoportesFiles
                files={files}
                selected={selectedFiles}
                onToggle={toggleFile}
                onSelectAll={(value) => {
                  setSelectedFiles(
                    value ? new Set(files.map((file) => file.path)) : new Set(),
                  );
                }}
                activePath={activeFile}
                onActive={setActiveFile}
                version={pdfVersion}
              />
            </section>

            {files.length > 0 && (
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
                tempCount={files.length}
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
                    {savedPaths.length} archivo(s) guardados.
                  </span>
                  <Key variant="ghost" size="sm" onClick={() => revealItemInDir(savedPaths[0])}>
                    <FolderOpen className="h-3.5 w-3.5" /> Abrir carpeta
                  </Key>
                </div>
                <div className="mt-1.5 max-h-24 space-y-0.5 overflow-y-auto">
                  {savedPaths.map((path) => (
                    <div key={path} className="truncate font-mono text-[10px] text-slate-500" title={path}>
                      {path}
                    </div>
                  ))}
                </div>
              </section>
            )}

            {tempRoot && (
              <p className="px-1 text-[10px] text-slate-600">
                Temporales: <span className="font-mono">{tempRoot}</span>. Se borran al cerrar la app.
              </p>
            )}
          </>
        )}
      </div>

      {templatesOpen && (
        <div className="fixed inset-0 z-[80] flex items-start justify-center overflow-y-auto bg-black/75 p-4">
          <div className="panel w-full max-w-6xl p-4">
            <div className="mb-3 flex items-center gap-2">
              <Plate>Plantillas de soportes</Plate>
              <span className="text-xs text-slate-400">Se comparten con «Descargar soportes».</span>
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
