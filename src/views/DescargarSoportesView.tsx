import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  CheckSquare,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Columns2,
  Copy,
  ExternalLink,
  FileSpreadsheet,
  FileText,
  FolderOpen,
  Images,
  Link2,
  Loader2,
  Merge,
  Pencil,
  Play,
  RefreshCw,
  RotateCw,
  ScanText,
  ShieldCheck,
  Square,
  Trash2,
  X,
} from "lucide-react";
import { open } from "@tauri-apps/plugin-dialog";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { ApiConfig } from "../components/ApiConfig";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { StatusPill } from "../components/data/StatusPill";
import { PdfPageEditor } from "../components/PdfPageEditor";
import { Key, Lamp, Meter, Plate, Readout } from "../components/panel";
import { EXCEL_FILTERS, listSheets, readSheet, writeClipboard, type SheetSummary } from "../lib/excel";
import {
  buildPdf,
  deleteFiles,
  ensureDir,
  inspectPdf,
  mergePdfs,
  renameFile,
  uniqueOutputPath,
} from "../lib/backend";
import { fileName, forgetPdf, openPdf, renderPageToCanvas } from "../lib/pdf";
import { openInViewer } from "../lib/viewer";
import { facturaDigits, joinPath, listPdfs, padFactura } from "../lib/nuevaeps";
import {
  downloadPdf,
  epsCodeDe,
  fetchFactura,
  fetchPde,
  incomeDe,
  loadApiConfig,
  pdePaths,
  saveApiConfig,
  type ApiConfig as ApiConfigValue,
} from "../lib/facturacion";
import {
  archivoDeFactura,
  archivoOrganizado,
  esArchivoOrganizado,
  extractFacturas,
  type GlosaExtract,
  type GlosaFactura,
  type SoportePageInfo,
} from "../lib/soportes";
import { analyzeSoporteFile } from "../lib/soportes-ocr";
import {
  loadActiveSoporteTemplateId,
  loadSoporteTemplates,
  planSoportePages,
  saveActiveSoporteTemplateId,
  saveSoporteTemplates,
  type SoporteSectionPlan,
  type SoporteTemplate,
} from "../lib/soporte-templates";
import { SoporteTemplatePanel } from "../components/SoporteTemplatePanel";

type LampTone = "green" | "amber" | "red" | "blue" | "idle";

const CONCURRENCY = 4;
const PDF_TYPE = "ING";
/** Ancho máximo de la vista previa incrustada para que quepa cómoda en pantalla. */
const MAX_PREVIEW_WIDTH = 460;
const LAYOUT_KEY = "descargar-soportes.layout.v1";

/** Posición de un archivo dentro de una factura: 0 para `FAC.pdf`, n para `FAC_n.pdf`. */
function suffixNumber(path: string, numero: string): number {
  const name = fileName(path);
  if (name.toLowerCase() === `${numero}.pdf`.toLowerCase()) return 0;
  const match = name.match(/_(\d+)\.pdf$/i);
  return match ? Number(match[1]) : 9999;
}

type Resolution = "merge-all" | "keep-one" | "merge-subset";
type DownloadStatus = "pending" | "downloading" | "ok" | "error";
type Filter = "all" | "ok" | "multi" | "error";

/** Resultado de organizar un soporte con la plantilla OCR activa. */
type OrganizedSoporte = {
  /** PDF ya organizado (en la subcarpeta «organizados»). */
  path: string;
  /** Todas las páginas analizadas. */
  pages: SoportePageInfo[];
  /** Páginas que quedaron en el PDF organizado. */
  kept: SoportePageInfo[];
  /** Detalle por sección de la plantilla. */
  sections: SoporteSectionPlan[];
  /** Avisos de la organización (secciones obligatorias, páginas dudosas...). */
  warnings: string[];
  /** Plantilla con la que se generó (vacío si se cargó del disco). */
  templateId: string;
  templateName: string;
};

type FacturaState = {
  factura: GlosaFactura;
  status: DownloadStatus;
  income: string;
  files: string[];
  error: string | null;
  resolution: Resolution | null;
  /** Rutas marcadas para conservar / unir. */
  selected: string[];
  /** Versión organizada con OCR, si ya se generó. */
  organized: OrganizedSoporte | null;
};

type PdfDim = { w: number; h: number };

const SECTION_TONES = [
  "text-sky-300",
  "text-violet-300",
  "text-emerald-300",
  "text-amber-300",
  "text-rose-300",
  "text-cyan-300",
];

/** Resumen compacto de las secciones que quedaron en el PDF organizado. */
function OrganizedSummary({ organized }: { organized: OrganizedSoporte }) {
  if (organized.pages.length === 0) {
    return <span className="text-[11px] text-slate-500">(cargada del disco)</span>;
  }
  const visible = organized.sections.filter(
    (section) =>
      section.matched > 0 || section.kept.length > 0 || (section.missing && section.required),
  );
  return (
    <>
      {visible.map((section, index) => (
        <span
          key={section.id}
          className={[
            "flex max-w-[260px] min-w-0 items-center gap-1",
            section.missing && section.required
              ? "text-amber-300"
              : SECTION_TONES[index % SECTION_TONES.length],
          ].join(" ")}
          title={
            section.missing && section.required
              ? "Sección obligatoria no encontrada"
              : section.name
          }
        >
          <FileText className="h-3 w-3 shrink-0" />
          <span className="truncate">
            {section.name}: {section.kept.length}
          </span>
        </span>
      ))}
      <span className="text-slate-400">
        · {organized.pages.length - organized.kept.length} descartada(s)
      </span>
    </>
  );
}

function OrganizedWarnings({ organized }: { organized: OrganizedSoporte }) {
  if (organized.warnings.length === 0) return null;
  return (
    <div className="flex items-start gap-1.5 rounded-md border border-amber-800/40 bg-amber-950/20 px-2 py-1.5 text-[10px] leading-relaxed text-amber-300">
      <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />
      <span>{organized.warnings.join(" ")}</span>
    </div>
  );
}

function MiniPdfPage({
  doc,
  dim,
  pageNumber,
  width,
}: {
  doc: PDFDocumentProxy;
  dim: PdfDim;
  pageNumber: number;
  width: number;
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [visible, setVisible] = useState(false);
  const [painted, setPainted] = useState(false);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const height = Math.max(40, Math.round((dim.h / dim.w) * width));

  // El root es la ventana: así solo se pintan las páginas cerca de lo visible,
  // incluso dentro de contenedores que no recortan (galería a ancho completo).
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const observer = new IntersectionObserver(
      (entries) => setVisible(entries[0]?.isIntersecting ?? false),
      { root: null, rootMargin: "600px 0px" },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !visible) return;
    let cancelled = false;
    setFailed(false);
    renderPageToCanvas(doc, pageNumber, canvas, width)
      .then(() => {
        if (!cancelled) setPainted(true);
      })
      .catch(() => {
        if (cancelled) return;
        // Un reintento automático antes de darse por vencido (PDFs grandes).
        if (attempt < 2) {
          window.setTimeout(() => {
            if (!cancelled) setAttempt((value) => value + 1);
          }, 200 * (attempt + 1));
        } else {
          setFailed(true);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [doc, pageNumber, width, visible, attempt]);

  const retry = () => {
    setPainted(false);
    setFailed(false);
    setAttempt(0);
    // Fuerza un nuevo ciclo de render aunque attempt ya fuera 0.
    setVisible(false);
    window.setTimeout(() => setVisible(true), 0);
  };

  return (
    <div ref={ref} style={{ width, height }} className="relative mx-auto shrink-0">
      <canvas
        ref={canvasRef}
        className="block rounded-sm shadow-[0_12px_30px_-16px_rgba(0,0,0,0.9)]"
      />
      {!painted && !failed && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <Loader2 className="spinner h-4 w-4 text-slate-600" />
        </div>
      )}
      {failed && (
        <button
          type="button"
          onClick={retry}
          className="absolute inset-0 flex flex-col items-center justify-center gap-1 rounded-sm bg-slate-900/70 text-[11px] text-slate-300 transition hover:bg-slate-900/90"
          title="Volver a intentar cargar esta página"
        >
          <RefreshCw className="h-4 w-4" />
          Reintentar
        </button>
      )}
    </div>
  );
}

/** Vista previa ligera: todas las páginas apiladas, más pequeñas y con scroll. */
function MiniPdf({
  path,
  version = 0,
  maxWidth = MAX_PREVIEW_WIDTH,
  maxHeight = "58vh",
  scrollable = true,
}: {
  path: string;
  version?: number;
  maxWidth?: number;
  maxHeight?: string;
  /**
   * En la galería el scroll lo maneja la columna padre. Así no se anidan
   * contenedores que puedan atrapar la rueda del mouse cuando el PDF cabe
   * completo y el contenedor interno no tiene nada que desplazar.
   */
  scrollable?: boolean;
}) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const closeRef = useRef<(() => Promise<void>) | null>(null);
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null);
  const [dims, setDims] = useState<PdfDim[]>([]);
  const [width, setWidth] = useState(0);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    setDoc(null);
    setDims([]);
    setError("");
    openPdf(path)
      .then(async (opened) => {
        if (cancelled) {
          void opened.close();
          return;
        }
        closeRef.current = opened.close;
        const total = opened.doc.numPages;
        const list: PdfDim[] = [];
        for (let number = 1; number <= total; number += 1) {
          const page = await opened.doc.getPage(number);
          const view = page.getViewport({ scale: 1 });
          list.push({ w: view.width, h: view.height });
          if (cancelled) return;
        }
        if (cancelled) return;
        setDoc(opened.doc);
        setDims(list);
      })
      .catch((issue) => {
        if (!cancelled) setError(String(issue));
      });
    return () => {
      cancelled = true;
      const close = closeRef.current;
      closeRef.current = null;
      if (close) void close();
    };
  }, [path, version]);

  useEffect(() => {
    const scroll = scrollRef.current;
    if (!scroll) return;
    const measure = () =>
      setWidth(Math.max(120, Math.min(scroll.clientWidth - 24, maxWidth)));
    const observer = new ResizeObserver(measure);
    observer.observe(scroll);
    measure();
    return () => observer.disconnect();
  }, [maxWidth]);

  return (
    <div
      ref={scrollRef}
      style={{ maxHeight: scrollable ? maxHeight : "none" }}
      className={[
        "w-full rounded-lg border border-slate-800 bg-slate-950/80 p-3",
        scrollable ? "overflow-auto" : "",
      ].join(" ")}
    >
      {error ? (
        <p className="px-4 py-8 text-center text-xs text-rose-300">
          No se pudo mostrar el PDF: {error}
        </p>
      ) : dims.length === 0 ? (
        <div className="flex h-40 items-center justify-center">
          <Loader2 className="spinner h-5 w-5 text-slate-600" />
        </div>
      ) : (
        doc && (
          <div className="flex flex-col items-center gap-3">
            {dims.map((dim, index) => (
              <MiniPdfPage
                key={index}
                doc={doc}
                dim={dim}
                pageNumber={index + 1}
                width={width}
              />
            ))}
          </div>
        )
      )}
    </div>
  );
}

/**
 * Revisión tipo galería: original y versión organizada lado a lado, con
 * navegación anterior/siguiente y decisión rápida.
 */
function ReviewGallery({
  list,
  pos,
  states,
  busy,
  version,
  onClose,
  onNavigate,
  onDecide,
  onEdit,
  onReload,
  onOrganize,
  organizing,
  organizingIndex,
}: {
  list: number[];
  pos: number;
  states: FacturaState[];
  busy: boolean;
  version: number;
  onClose: () => void;
  onNavigate: (pos: number) => void;
  onDecide: (index: number, choice: "original" | "organized") => void;
  onEdit: (path: string) => void;
  onReload: () => void;
  onOrganize: (index: number) => void;
  organizing: boolean;
  organizingIndex: number | null;
}) {
  const index = list.length > 0 ? list[Math.min(pos, list.length - 1)] : undefined;
  const state = index !== undefined ? states[index] : undefined;
  const [copied, setCopied] = useState(false);
  const leftScrollRef = useRef<HTMLDivElement | null>(null);
  const rightScrollRef = useRef<HTMLDivElement | null>(null);

  // Al cambiar de factura, vuelve al inicio para que las páginas se pinten de nuevo.
  useEffect(() => {
    if (leftScrollRef.current) leftScrollRef.current.scrollTop = 0;
    if (rightScrollRef.current) rightScrollRef.current.scrollTop = 0;
  }, [index]);

  const copyNumero = () => {
    if (!state) return;
    void writeClipboard(state.factura.numero)
      .then(() => {
        setCopied(true);
        window.setTimeout(() => setCopied(false), 1500);
      })
      .catch(() => undefined);
  };

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
      else if (event.key === "ArrowRight") onNavigate(Math.min(pos + 1, list.length - 1));
      else if (event.key === "ArrowLeft") onNavigate(Math.max(pos - 1, 0));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [list.length, onClose, onNavigate, pos]);

  if (!state) return null;
  const organized = state.organized;
  const files = state.files;

  return (
    <div
      className="fixed inset-0 z-[78] flex items-center justify-center bg-slate-950/85 p-3"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Revisar soportes"
    >
      <div
        className="panel relay flex h-[94vh] w-full max-w-[1400px] flex-col overflow-hidden"
        onClick={(event) => event.stopPropagation()}
      >
        <header className="flex flex-wrap items-center gap-3 border-b border-slate-800 px-4 py-3">
          <Images className="h-4 w-4 shrink-0 text-sky-400" />
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <p
                className="cursor-pointer truncate font-mono text-sm text-slate-100"
                title="Clic para copiar el número de factura"
                onClick={copyNumero}
              >
                {state.factura.numero}
              </p>
              <Key
                size="sm"
                variant="ghost"
                onClick={copyNumero}
                title="Copiar el número de factura"
                aria-label="Copiar el número de factura"
              >
                {copied ? (
                  <Check className="h-3.5 w-3.5 text-emerald-400" />
                ) : (
                  <Copy className="h-3.5 w-3.5" />
                )}
              </Key>
              {copied && <span className="text-[11px] text-emerald-300">copiado</span>}
            </div>
            <p className="text-xs text-slate-500">
              {pos + 1} de {list.length} ·{" "}
              {organized ? "elige con cuál te quedas" : "puedes editar las páginas"}
            </p>
          </div>
          <Key
            size="sm"
            variant="ghost"
            onClick={() => onNavigate(Math.max(pos - 1, 0))}
            disabled={pos <= 0}
            title="Anterior (←)"
          >
            <ChevronLeft className="h-4 w-4" />
          </Key>
          <Key
            size="sm"
            variant="ghost"
            onClick={() => onNavigate(Math.min(pos + 1, list.length - 1))}
            disabled={pos >= list.length - 1}
            title="Siguiente (→)"
          >
            <ChevronRight className="h-4 w-4" />
          </Key>
          <Key
            size="sm"
            variant="ghost"
            onClick={onReload}
            title="Recargar los PDFs de esta factura"
          >
            <RefreshCw className="h-4 w-4" />
          </Key>
          {files.length > 0 && (
            <Key
              size="sm"
              variant="ghost"
              onClick={() => onOrganize(index as number)}
              disabled={busy || organizing}
              title="Volver a aplicar OCR y organizar esta factura"
            >
              {organizing && organizingIndex === index ? (
                <Loader2 className="spinner h-4 w-4" />
              ) : (
                <ScanText className="h-4 w-4" />
              )}
            </Key>
          )}
          <Key variant="ghost" size="sm" onClick={onClose} aria-label="Cerrar (Esc)">
            <X className="h-4 w-4" />
          </Key>
        </header>

        <div
          className={[
            "grid min-h-0 flex-1 grid-cols-1",
            organized ? "md:grid-cols-2" : "",
          ].join(" ")}
        >
          <section
            className={[
              "flex min-h-0 flex-col",
              organized ? "border-b border-slate-800 md:border-b-0 md:border-r" : "",
            ].join(" ")}
          >
            <div className="flex shrink-0 items-center gap-2 border-b border-slate-800 bg-slate-900/60 px-4 py-2">
              <FileText className="h-3.5 w-3.5 text-rose-400" />
              <span className="plate text-slate-200">{organized ? "Original" : "Soporte"}</span>
              <span className="text-[11px] text-slate-500">
                {files.length} {files.length === 1 ? "archivo" : "archivos"}
              </span>
              <div className="ml-auto flex items-center gap-1">
                {files.length === 1 && (
                  <Key
                    variant="ghost"
                    size="sm"
                    onClick={() => onEdit(files[0])}
                    title="Editar páginas del original: quitar o reordenar"
                  >
                    <Pencil className="h-3.5 w-3.5" /> Editar
                  </Key>
                )}
                <Key
                  variant="ghost"
                  size="sm"
                  onClick={() => openInViewer(files)}
                  title="Abrir el original en el visor"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                </Key>
              </div>
            </div>
            <div ref={leftScrollRef} className="min-h-0 flex-1 overflow-auto overscroll-contain p-3">
              <div className="flex flex-col items-center gap-4">
                {files.map((file) => (
                  <MiniPdf
                    key={file}
                    path={file}
                    version={version}
                    maxWidth={1600}
                    scrollable={false}
                  />
                ))}
              </div>
            </div>
          </section>

          {organized && (
          <section className="flex min-h-0 flex-col">
            <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-slate-800 bg-emerald-950/40 px-4 py-2">
              <ScanText className="h-3.5 w-3.5 text-emerald-400" />
              <span className="plate text-emerald-100">Organizado</span>
              {organized && (
                <>
                  <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-slate-400">
                    <OrganizedSummary organized={organized} />
                  </span>
                  <div className="ml-auto flex items-center gap-1">
                    <Key
                      variant="ghost"
                      size="sm"
                      onClick={() => onEdit(organized.path)}
                      title="Editar páginas del organizado: quitar o reordenar"
                    >
                      <Pencil className="h-3.5 w-3.5" /> Editar
                    </Key>
                    <Key
                      variant="ghost"
                      size="sm"
                      onClick={() => openInViewer(organized.path)}
                      title="Abrir el organizado en el visor"
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                    </Key>
                  </div>
                </>
              )}
            </div>
            {organized && organized.warnings.length > 0 && (
              <div className="shrink-0 border-b border-amber-900/40 bg-amber-950/20 px-4 py-1.5">
                <OrganizedWarnings organized={organized} />
              </div>
            )}
            <div ref={rightScrollRef} className="min-h-0 flex-1 overflow-auto overscroll-contain p-3">
              {organized ? (
                <div className="flex flex-col items-center">
                  <MiniPdf
                    path={organized.path}
                    version={version}
                    maxWidth={1600}
                    scrollable={false}
                  />
                </div>
              ) : (
                <p className="px-4 py-10 text-center text-xs text-slate-500">
                  Esta factura ya no tiene versión organizada pendiente.
                </p>
              )}
            </div>
          </section>
          )}
        </div>

        <footer className="flex flex-wrap items-center gap-3 border-t border-slate-800 bg-slate-900/60 px-4 py-3">
          <div className="flex min-w-0 flex-1 items-center gap-2 text-xs text-slate-400">
            <Columns2 className="h-3.5 w-3.5 shrink-0" />
            <span>Usa ← → para navegar y Esc para cerrar.</span>
          </div>
          {organized ? (
            <>
              <Key
                variant="danger"
                onClick={() => onDecide(index as number, "organized")}
                disabled={busy}
              >
                {busy ? (
                  <Loader2 className="spinner h-3.5 w-3.5" />
                ) : (
                  <Check className="h-3.5 w-3.5" />
                )}
                Quedarme con la organizada
              </Key>
              <Key onClick={() => onDecide(index as number, "original")} disabled={busy}>
                Conservar la original
              </Key>
            </>
          ) : (
            <Key
              onClick={() => onNavigate(Math.min(pos + 1, list.length - 1))}
              disabled={pos >= list.length - 1}
            >
              <ChevronRight className="h-3.5 w-3.5" /> Siguiente
            </Key>
          )}
        </footer>
      </div>
    </div>
  );
}

/** Marca una factura fallida para copiar su número o reintentarla aparte. */
function PickFailureButton({
  picked,
  onToggle,
}: {
  picked: boolean;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onToggle}
      className={[
        "flex h-5 w-5 shrink-0 items-center justify-center rounded border transition",
        picked
          ? "border-rose-400 bg-rose-500/20 text-rose-200"
          : "border-slate-600 text-slate-500 hover:border-slate-400 hover:text-slate-300",
      ].join(" ")}
      title={
        picked
          ? "Quitar de las fallidas seleccionadas"
          : "Marcar esta fallida para copiar el número o reintentarla"
      }
      aria-pressed={picked}
      aria-label={
        picked
          ? "Quitar de las fallidas seleccionadas"
          : "Marcar esta factura fallida"
      }
    >
      {picked ? (
        <CheckSquare className="h-3.5 w-3.5" />
      ) : (
        <Square className="h-3.5 w-3.5" />
      )}
    </button>
  );
}

function FacturaCard({
  state,
  index,
  picked,
  applying,
  retrying,
  choosing,
  organizing,
  organizingIndex,
  busy,
  version,
  onPick,
  onResolution,
  onToggle,
  onApply,
  onRetry,
  onChoice,
  onEdit,
  onOrganize,
}: {
  state: FacturaState;
  index: number;
  picked: boolean;
  applying: number | null;
  retrying: number | null;
  choosing: number | null;
  organizing: boolean;
  organizingIndex: number | null;
  busy: boolean;
  version: number;
  onPick: (key: string) => void;
  onResolution: (index: number, resolution: Resolution) => void;
  onToggle: (index: number, path: string, single: boolean) => void;
  onApply: (index: number) => void;
  onRetry: (index: number) => void;
  onChoice: (index: number, choice: "original" | "organized") => void;
  onEdit: (index: number, path: string) => void;
  onOrganize: (index: number) => void;
}) {
  const [open, setOpen] = useState(false);
  const [previewIndex, setPreviewIndex] = useState(0);
  const files = state.files;
  const organized = state.organized;
  const selectedFile =
    files.length > 0 ? files[Math.min(previewIndex, files.length - 1)] : undefined;
  const editTarget =
    files.length === 1 ? files[0] : files.length === 0 && organized ? organized.path : null;

  return (
    <article
      className={[
        "panel-flat flex flex-col gap-2.5 p-3",
        files.length > 1 ? "ring-1 ring-amber-600/50" : "",
      ].join(" ")}
    >
      <header className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 items-start gap-2">
          {state.status === "error" && (
            <PickFailureButton
              picked={picked}
              onToggle={() => onPick(state.factura.key)}
            />
          )}
        <div className="min-w-0">
          <div className="truncate font-mono text-sm text-slate-100">{state.factura.numero}</div>
          <div className="mt-1 flex min-w-0 items-center gap-2 text-[11px]">
            {state.status === "pending" && (
              <>
                <Lamp tone="idle" size="sm" />
                <span className="text-slate-500">En espera</span>
              </>
            )}
            {state.status === "downloading" && (
              <>
                <Lamp tone="amber" size="sm" blink />
                <span className="text-slate-400">Descargando…</span>
              </>
            )}
            {state.status === "ok" &&
              (files.length > 1 ? (
                <>
                  <Lamp tone="amber" size="sm" />
                  <span className="text-amber-300">Revisar · {files.length} archivos</span>
                </>
              ) : (
                <>
                  <Lamp tone="green" size="sm" />
                  <span className="text-emerald-300">Listo</span>
                </>
              ))}
            {state.status === "error" && (
              <>
                <Lamp tone="red" size="sm" />
                <span className="truncate text-rose-300" title={state.error ?? ""}>
                  {state.error}
                </span>
              </>
            )}
            {organized && (
              <>
                <Lamp tone="green" size="sm" />
                <span className="text-emerald-300">Organizado</span>
              </>
            )}
          </div>
        </div>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {(files.length > 0 || organized) && (
            <>
              <Key size="sm" variant={open ? "primary" : "default"} onClick={() => setOpen((value) => !value)}>
                {open ? "Ocultar" : "Ver"}
              </Key>
              {files.length > 0 && (
                <Key
                  size="sm"
                  variant="ghost"
                  onClick={() => openInViewer(files)}
                  title="Abrir en el visor a pantalla completa"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                </Key>
              )}
              {editTarget && (
                <Key
                  size="sm"
                  variant="ghost"
                  onClick={() => onEdit(index, editTarget)}
                  title="Editar páginas: quitar o reordenar"
                >
                  <Pencil className="h-3.5 w-3.5" />
                </Key>
              )}
            </>
          )}
          {files.length > 0 && (
            <Key
              size="sm"
              variant="ghost"
              disabled={busy || organizing}
              onClick={() => onOrganize(index)}
              title="Aplicar OCR y organizar esta factura"
            >
              {organizing && organizingIndex === index ? (
                <Loader2 className="spinner h-3.5 w-3.5" />
              ) : (
                <ScanText className="h-3.5 w-3.5" />
              )}
            </Key>
          )}
          <Key
            size="sm"
            variant="ghost"
            disabled={busy || retrying !== null || state.status === "downloading"}
            onClick={() => onRetry(index)}
            title="Volver a descargar esta factura desde la API"
          >
            {retrying === index ? (
              <Loader2 className="spinner h-3.5 w-3.5" />
            ) : (
              <RotateCw className="h-3.5 w-3.5" />
            )}
          </Key>
        </div>
      </header>

      {state.income && (
        <div className="text-[11px] text-slate-500">
          Ingreso <span className="font-mono text-sky-300">{state.income}</span>
        </div>
      )}

      {open && (files.length > 0 || organized) && (
        <div className="flex flex-col gap-2">
          {files.length > 1 && (
            <div className="flex flex-wrap items-center gap-2">
              {files.map((path, fileIndex) => (
                <Key
                  key={path}
                  size="sm"
                  variant={previewIndex === fileIndex ? "primary" : "default"}
                  onClick={() => setPreviewIndex(fileIndex)}
                >
                  <FileText className="h-3.5 w-3.5" /> {fileName(path)}
                </Key>
              ))}
            </div>
          )}

          {files.length > 1 && (
            <div className="rounded-lg border border-amber-800/50 bg-amber-950/20 p-2.5">
              <div className="mb-2 flex flex-wrap items-center gap-2 text-xs text-amber-200">
                <Merge className="h-3.5 w-3.5" />
                <span>Elige qué hacer con los {files.length} archivos:</span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {(
                  [
                    { id: "merge-all", label: "Unir todos en uno" },
                    { id: "keep-one", label: "Quedarse con uno" },
                    { id: "merge-subset", label: "Elegir varios y unir" },
                  ] as Array<{ id: Resolution; label: string }>
                ).map((option) => (
                  <Key
                    key={option.id}
                    size="sm"
                    variant={state.resolution === option.id ? "primary" : "default"}
                    onClick={() => onResolution(index, option.id)}
                  >
                    {option.id === "keep-one" ? (
                      <CheckCircle2 className="h-3.5 w-3.5" />
                    ) : (
                      <Merge className="h-3.5 w-3.5" />
                    )}
                    {option.label}
                  </Key>
                ))}
              </div>

              {(state.resolution === "keep-one" || state.resolution === "merge-subset") && (
                <div className="mt-2.5 flex flex-col gap-1.5">
                  {files.map((path) => (
                    <label
                      key={path}
                      className="flex cursor-pointer items-center gap-2 text-xs text-slate-300"
                    >
                      <input
                        type={state.resolution === "keep-one" ? "radio" : "checkbox"}
                        name={`card-res-${index}`}
                        checked={state.selected.includes(path)}
                        onChange={() =>
                          onToggle(index, path, state.resolution === "keep-one")
                        }
                        className="h-4 w-4 accent-info-500"
                      />
                      <span className="font-mono">{fileName(path)}</span>
                    </label>
                  ))}
                </div>
              )}

              <div className="mt-2.5 flex flex-wrap items-center gap-2">
                <Key
                  variant="danger"
                  size="sm"
                  disabled={applying === index}
                  onClick={() => onApply(index)}
                >
                  {applying === index ? (
                    <Loader2 className="spinner h-3.5 w-3.5" />
                  ) : (
                    <Check className="h-3.5 w-3.5" />
                  )}
                  Aplicar y borrar
                </Key>
                <span className="text-[11px] text-slate-500">
                  Resultado: {state.factura.numero}.pdf
                </span>
              </div>
            </div>
          )}

          {organized && (
            <div className="rounded-lg border border-emerald-800/50 bg-emerald-950/20 p-2.5">
              <div className="mb-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-emerald-200">
                <ScanText className="h-3.5 w-3.5" />
                <span>
                  Versión organizada
                  {organized.pages.length === 0
                    ? " (cargada del disco)"
                    : organized.templateName
                      ? ` con «${organized.templateName}»`
                      : " con OCR"}
                  :
                </span>
                <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-slate-400">
                  <OrganizedSummary organized={organized} />
                </span>
              </div>
              <OrganizedWarnings organized={organized} />
              <div className="mt-2">
                <MiniPdf path={organized.path} version={version} />
              </div>
              <div className="mt-2.5 flex flex-wrap items-center gap-2">
                <Key
                  variant="danger"
                  size="sm"
                  disabled={choosing === index}
                  onClick={() => onChoice(index, "organized")}
                >
                  {choosing === index ? (
                    <Loader2 className="spinner h-3.5 w-3.5" />
                  ) : (
                    <Check className="h-3.5 w-3.5" />
                  )}
                  Quedarme con la organizada
                </Key>
                <Key
                  size="sm"
                  disabled={choosing === index}
                  onClick={() => onChoice(index, "original")}
                >
                  Conservar la original
                </Key>
                <Key
                  variant="ghost"
                  size="sm"
                  onClick={() => openInViewer(organized.path)}
                  title="Abrirla en el visor a pantalla completa"
                >
                  <ExternalLink className="h-3.5 w-3.5" /> Abrir
                </Key>
              </div>
              <p className="mt-1.5 text-[11px] leading-relaxed text-slate-500">
                Al elegir la organizada se mueve a esta carpeta como{" "}
                <span className="font-mono">{state.factura.numero}.pdf</span> y se borran los originales.
              </p>
            </div>
          )}

          {selectedFile && <MiniPdf path={selectedFile} version={version} />}
        </div>
      )}
    </article>
  );
}

export function DescargarSoportesView() {
  const [config, setConfig] = useState<ApiConfigValue>(() => loadApiConfig());
  const [filePath, setFilePath] = useState("");
  const [sheets, setSheets] = useState<SheetSummary[]>([]);
  const [sheetName, setSheetName] = useState("");
  const [extract, setExtract] = useState<GlosaExtract | null>(null);
  const [states, setStates] = useState<FacturaState[]>([]);
  const [outputDir, setOutputDir] = useState("");
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [applying, setApplying] = useState<number | null>(null);
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [expanded, setExpanded] = useState<number | null>(null);
  const [previewFile, setPreviewFile] = useState(0);
  const [filter, setFilter] = useState<Filter>("all");
  /** Facturas fallidas marcadas para copiar sus números o reintentarlas aparte. */
  const [pickedErrors, setPickedErrors] = useState<Set<string>>(new Set());
  const [retrying, setRetrying] = useState<number | null>(null);
  const [organizing, setOrganizing] = useState(false);
  const [organizingTemplate, setOrganizingTemplate] = useState("");
  const [organizingIndex, setOrganizingIndex] = useState<number | null>(null);
  const [ocrProgress, setOcrProgress] = useState({ done: 0, total: 0, file: "" });
  const [choosing, setChoosing] = useState<number | null>(null);
  const [batch, setBatch] = useState<{ kind: "merge" | "replace"; done: number; total: number } | null>(
    null,
  );
  const [reviewOpen, setReviewOpen] = useState(false);
  const [reviewPos, setReviewPos] = useState(0);
  const [editorPath, setEditorPath] = useState<string | null>(null);
  const [pdfVersion, setPdfVersion] = useState(0);
  const [setupOpen, setSetupOpen] = useState(true);
  const [pendingConfirm, setPendingConfirm] = useState<null | {
    title: string;
    message: string;
    confirmLabel: string;
    onConfirm: () => void;
  }>(null);
  const [layout, setLayout] = useState<"grid" | "table">(() => {
    try {
      return localStorage.getItem(LAYOUT_KEY) === "table" ? "table" : "grid";
    } catch {
      return "grid";
    }
  });
  const [templates, setTemplates] = useState<SoporteTemplate[]>(() => loadSoporteTemplates());
  const [activeTemplateId, setActiveTemplateId] = useState<string>(() =>
    loadActiveSoporteTemplateId(),
  );
  const activeTemplate =
    templates.find((template) => template.id === activeTemplateId) ?? templates[0];

  useEffect(() => {
    try {
      localStorage.setItem(LAYOUT_KEY, layout);
    } catch {
      // Sin persistencia disponible; no es crítico.
    }
  }, [layout]);

  useEffect(() => {
    saveSoporteTemplates(templates);
  }, [templates]);

  useEffect(() => {
    if (activeTemplate) saveActiveSoporteTemplateId(activeTemplate.id);
  }, [activeTemplate]);

  // Cuando ya hay facturas, la configuración deja de ocupar el camino principal.
  useEffect(() => {
    if (states.length > 0) setSetupOpen(false);
  }, [states.length]);

  useEffect(() => {
    saveApiConfig(config);
  }, [config]);

  /** Facturas revisables en la galería: con organizada o ya resueltas a un solo archivo. */
  const reviewList = useMemo(
    () =>
      states
        .map((state, index) => ({ state, index }))
        .filter((entry) => entry.state.organized || entry.state.files.length === 1)
        .map((entry) => entry.index),
    [states],
  );

  const organizedCount = states.filter((state) => state.organized).length;

  useEffect(() => {
    if (!reviewOpen) return;
    if (reviewList.length === 0) {
      setReviewOpen(false);
      return;
    }
    if (reviewPos > reviewList.length - 1) setReviewPos(reviewList.length - 1);
  }, [reviewOpen, reviewList.length, reviewPos]);

  useEffect(() => {
    setPreviewFile(0);
  }, [expanded]);

  async function loadFile(path: string, sheet?: string) {
    setLoading(true);
    setError("");
    setNotice("");
    setExpanded(null);
    try {
      const list = await listSheets(path);
      setSheets(list);
      const chosen = sheet ?? list[0]?.name ?? "";
      const data = await readSheet(path, chosen);
      const built = extractFacturas(data);
      if (built.missingColumn) {
        throw new Error("No se encontró la columna «Numero_Factura» en el Excel de glosas.");
      }
      setExtract(built);
      setStates(
        built.facturas.map((factura) => ({
          factura,
          status: "pending",
          income: "",
          files: [],
          error: null,
          resolution: null,
          selected: [],
          organized: null,
        })),
      );
      setPickedErrors(new Set());
      setProgress({ done: 0, total: built.facturas.length });
      setFilePath(path);
      setSheetName(chosen);
    } catch (e) {
      setError(String(e));
      setExtract(null);
      setStates([]);
      setPickedErrors(new Set());
    } finally {
      setLoading(false);
    }
  }

  async function browseGlosas() {
    const selected = await open({ multiple: false, filters: EXCEL_FILTERS });
    if (!selected || Array.isArray(selected)) return;
    await loadFile(selected);
  }

  async function browseOutput() {
    const selected = await open({
      directory: true,
      multiple: false,
      title: "Elegir carpeta donde guardar los soportes",
    });
    if (typeof selected === "string") setOutputDir(selected);
  }

  async function loadFolder(dir: string) {
    setLoading(true);
    setError("");
    setNotice("");
    setExpanded(null);
    try {
      const observed = await listPdfs(dir);
      // También los organizados de la subcarpeta «organizados», si existe.
      let inSubfolder: string[] = [];
      try {
        inSubfolder = await listPdfs(joinPath(dir, "organizados"));
      } catch {
        // No hay subcarpeta de organizados: no es un problema.
      }

      const originals = new Map<string, string[]>();
      const organizedByKey = new Map<string, string>();
      for (const path of [...observed, ...inSubfolder]) {
        const name = fileName(path);
        const key = facturaDigits(name);
        if (!key) continue;
        if (esArchivoOrganizado(name)) {
          organizedByKey.set(key, path);
          continue;
        }
        const list = originals.get(key) ?? [];
        list.push(path);
        originals.set(key, list);
      }

      const keys = [...new Set([...originals.keys(), ...organizedByKey.keys()])];
      if (keys.length === 0) {
        throw new Error("No se encontraron PDFs con nombre de factura en la carpeta.");
      }

      const next: FacturaState[] = keys
        .sort((a, b) => a.localeCompare(b))
        .map((key) => {
          const files = originals.get(key) ?? [];
          const organizedPath = organizedByKey.get(key);
          const reference = files[0] ?? organizedPath ?? "";
          const numero = padFactura(fileName(reference));
          const sorted = [...files].sort(
            (a, b) => suffixNumber(a, numero) - suffixNumber(b, numero),
          );
          const variantName = fileName(sorted[0] ?? reference);
          return {
            factura: {
              numero,
              key,
              raw: variantName,
              variants: [variantName],
              rowIndices: [],
            },
            status: "ok" as DownloadStatus,
            income: "",
            files: sorted,
            error: null,
            resolution: null,
            selected: [],
            organized: organizedPath
              ? {
                  path: organizedPath,
                  pages: [],
                  kept: [],
                  sections: [],
                  warnings: [],
                  templateId: "",
                  templateName: "",
                }
              : null,
          };
        });
      setOutputDir(dir);
      setStates(next);
      setPickedErrors(new Set());
      setExtract(null);
      setFilePath("");
      setSheets([]);
      setSheetName("");
      setProgress({ done: next.length, total: next.length });
    } catch (e) {
      setError(String(e));
    } finally {
      setLoading(false);
    }
  }

  async function browseFolder() {
    const selected = await open({
      directory: true,
      multiple: false,
      title: "Elegir carpeta con PDFs ya generados",
    });
    if (typeof selected === "string") await loadFolder(selected);
  }

  async function downloadOne(cfg: ApiConfigValue, factura: GlosaFactura, current: number) {
    const dir = outputDir;
    setStates((prev) => {
      const next = [...prev];
      if (!next[current]) return prev;
      next[current] = { ...next[current], status: "downloading", error: null };
      return next;
    });
    try {
      const info = await fetchFactura(cfg, factura.key);
      const income = incomeDe(info);
      const planCode = epsCodeDe(info);
      if (!income) throw new Error("La API no devolvió el ingreso");
      if (!planCode) throw new Error("La API no devolvió el plan (epsCode)");
      const pde = await fetchPde(cfg, income, planCode);
      const paths = pdePaths(pde);
      if (paths.length === 0) throw new Error("No hay PDF adjunto para esta factura");

      const files: string[] = [];
      for (let n = 0; n < paths.length; n += 1) {
        const out = joinPath(dir, archivoDeFactura(factura.numero, n));
        await downloadPdf(cfg, paths[n], PDF_TYPE, out);
        forgetPdf(out);
        files.push(out);
      }
      setStates((prev) => {
        const next = [...prev];
        if (!next[current]) return prev;
        next[current] = { ...next[current], status: "ok", income, files, error: null };
        return next;
      });
      setPickedErrors((prev) => {
        if (!prev.has(factura.key)) return prev;
        const next = new Set(prev);
        next.delete(factura.key);
        return next;
      });
    } catch (e) {
      setStates((prev) => {
        const next = [...prev];
        if (!next[current]) return prev;
        next[current] = { ...next[current], status: "error", error: String(e) };
        return next;
      });
    }
  }

  async function run() {
    if (!extract || extract.facturas.length === 0) {
      setError("Carga el Excel de glosas primero.");
      return;
    }
    if (!outputDir) {
      setError("Elige la carpeta donde guardar los soportes.");
      return;
    }
    const cfg = config;
    const items = extract.facturas;
    setError("");
    setNotice("");
    setExpanded(null);
    setFilter("all");
    setBusy(true);
    setStates(
      items.map((factura) => ({
        factura,
        status: "pending" as DownloadStatus,
        income: "",
        files: [],
        error: null,
        resolution: null,
        selected: [],
        organized: null,
      })),
    );
    setPickedErrors(new Set());
    setProgress({ done: 0, total: items.length });

    let index = 0;
    let done = 0;
    const worker = async () => {
      while (index < items.length) {
        const current = index;
        index += 1;
        await downloadOne(cfg, items[current], current);
        done += 1;
        setProgress({ done, total: items.length });
      }
    };

    await Promise.all(
      Array.from({ length: Math.min(CONCURRENCY, items.length) }, () => worker()),
    );
    setBusy(false);
  }

  async function retryOne(index: number) {
    const state = states[index];
    if (!state || !outputDir) return;
    setError("");
    setNotice("");
    setRetrying(index);
    try {
      if (state.files.length > 0) {
        try {
          await deleteFiles(state.files);
        } catch {
          // Si algún archivo ya no existe, seguimos con el reintento.
        }
      }
      setStates((prev) => {
        const next = [...prev];
        if (!next[index]) return prev;
        next[index] = { ...next[index], files: [], resolution: null, selected: [], organized: null };
        return next;
      });
      await downloadOne(config, state.factura, index);
      setPdfVersion((value) => value + 1);
    } finally {
      setRetrying(null);
    }
  }

  async function retryMany(targets: Array<{ state: FacturaState; index: number }>) {
    if (!outputDir || targets.length === 0) return;
    setError("");
    setNotice("");
    setBusy(true);
    setProgress({ done: 0, total: targets.length });
    let cursor = 0;
    let done = 0;
    const worker = async () => {
      while (cursor < targets.length) {
        const current = cursor;
        cursor += 1;
        const { state, index } = targets[current];
        await downloadOne(config, state.factura, index);
        done += 1;
        setProgress({ done, total: targets.length });
      }
    };
    await Promise.all(
      Array.from({ length: Math.min(CONCURRENCY, targets.length) }, () => worker()),
    );
    setPdfVersion((value) => value + 1);
    setBusy(false);
  }

  function retryErrors() {
    return retryMany(
      states
        .map((state, index) => ({ state, index }))
        .filter((entry) => entry.state.status === "error"),
    );
  }

  function retryPickedErrors() {
    return retryMany(
      states
        .map((state, index) => ({ state, index }))
        .filter(
          (entry) =>
            entry.state.status === "error" &&
            pickedErrors.has(entry.state.factura.key),
        ),
    );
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
    const keys = states
      .filter((state) => state.status === "error")
      .map((state) => state.factura.key);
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
    const numbers = states
      .filter(
        (state) =>
          state.status === "error" && pickedErrors.has(state.factura.key),
      )
      .map((state) => state.factura.numero);
    if (numbers.length === 0) return;
    try {
      await writeClipboard(numbers.join("\n"));
      setError("");
      setNotice(
        `${numbers.length} número(s) de factura copiados. Pégalos en «Traer soportes» o en el buscador que prefieras.`,
      );
    } catch (issue) {
      setError(String(issue));
    }
  }

  function setResolution(index: number, resolution: Resolution) {
    setStates((prev) => {
      const next = [...prev];
      const item = next[index];
      let selected = item.selected;
      if (resolution === "keep-one") {
        selected = item.selected.length > 0 ? [item.selected[0]] : [item.files[0]];
      } else if (resolution === "merge-all") {
        selected = item.files;
      }
      next[index] = { ...item, resolution, selected };
      return next;
    });
  }

  function toggleSelected(index: number, path: string, single: boolean) {
    setStates((prev) => {
      const next = [...prev];
      const item = next[index];
      let selected: string[];
      if (single) {
        selected = [path];
      } else if (item.selected.includes(path)) {
        selected = item.selected.filter((value) => value !== path);
      } else {
        selected = [...item.selected, path];
      }
      next[index] = { ...item, selected };
      return next;
    });
  }

  function askApply(index: number) {
    const state = states[index];
    if (!state || !state.resolution) return;
    const remove =
      state.resolution === "keep-one"
        ? Math.max(0, state.files.length - 1)
        : state.files.length;
    const result =
      state.resolution === "keep-one"
        ? "se conservará un solo archivo"
        : state.resolution === "merge-all"
          ? `se unirán los ${state.files.length} archivos en uno`
          : "se unirán los archivos marcados en uno";
    setPendingConfirm({
      title: "Aplicar y borrar sobrantes",
      message: `Para ${state.factura.numero}: ${result} y se borrarán ${remove} archivo(s) original(es) de forma permanente. Esta acción no se puede deshacer.`,
      confirmLabel: "Aplicar y borrar",
      onConfirm: () => void apply(index),
    });
  }

  function askChoice(index: number) {
    const state = states[index];
    if (!state?.organized) return;
    setPendingConfirm({
      title: "Quedarme con la organizada",
      message: `Se conservará «${fileName(state.organized.path)}» y se borrarán ${state.files.length} archivo(s) original(es) de ${state.factura.numero}. Esta acción no se puede deshacer.`,
      confirmLabel: "Conservar organizada",
      onConfirm: () => void applyChoice(index, "organized"),
    });
  }

  function askReplaceAll() {
    const count = states.filter((state) => state.organized).length;
    if (count === 0) return;
    setPendingConfirm({
      title: "Reemplazar por organizados",
      message: `Se reemplazarán ${count} factura(s): se conservará la versión organizada y se borrarán los archivos originales de cada una. Esta acción no se puede deshacer.`,
      confirmLabel: `Reemplazar ${count}`,
      onConfirm: () => void replaceAllOrganized(),
    });
  }

  async function apply(index: number) {
    const state = states[index];
    if (!state || state.files.length < 2 || !state.resolution) return;
    const finalPath = joinPath(outputDir, `${state.factura.numero}.pdf`);
    const ordered = state.files.filter((path) => state.selected.includes(path));
    if (state.resolution === "merge-all" && ordered.length < 2) {
      setError("Marca al menos dos archivos para unir.");
      return;
    }
    if (state.resolution !== "merge-all" && ordered.length === 0) {
      setError("Selecciona al menos un archivo.");
      return;
    }
    setApplying(index);
    setError("");
    setNotice("");
    try {
      if (state.resolution === "keep-one") {
        const chosen = ordered[0];
        await deleteFiles(state.files.filter((path) => path !== chosen));
        if (chosen !== finalPath) await renameFile(chosen, finalPath);
      } else {
        const temp = await uniqueOutputPath(outputDir, `${state.factura.numero}.unido.pdf`);
        await mergePdfs(ordered, temp);
        await deleteFiles(state.files);
        await renameFile(temp, finalPath);
      }
      setStates((prev) => {
        const next = [...prev];
        next[index] = { ...next[index], files: [finalPath], resolution: null, selected: [] };
        return next;
      });
      forgetPdf(finalPath);
      setPdfVersion((value) => value + 1);
    } catch (e) {
      setError(String(e));
    } finally {
      setApplying(null);
    }
  }

  /** Organiza (OCR + orden) una o varias facturas. */
  async function organizeFacturas(targets: number[]) {
    if (!outputDir) {
      setError("Elige la carpeta destino antes de organizar.");
      return;
    }
    if (!activeTemplate) {
      setError("No hay una plantilla OCR activa. Crea o elige una en «Plantilla OCR».");
      return;
    }
    if (targets.length === 0) {
      setError("No hay PDFs para organizar. Descarga los soportes o carga una carpeta primero.");
      return;
    }
    const template = activeTemplate;
    setError("");
    setNotice("");
    setOrganizing(true);
    setOrganizingTemplate(template.name);
    setOrganizingIndex(targets.length === 1 ? targets[0] : null);
    setOcrProgress({ done: 0, total: 0, file: "" });
    try {
      const organizedDir = await ensureDir(joinPath(outputDir, "organizados"));

      // Total de páginas, para la barra de avance.
      let totalPages = 0;
      for (const index of targets) {
        for (const file of states[index]?.files ?? []) {
          try {
            const info = await inspectPdf(file);
            totalPages += info.num_pages;
          } catch {
            // Si no se puede inspeccionar, el OCR lo reportará igual.
          }
        }
      }

      let donePages = 0;
      let sinReconocer = 0;
      let conAvisos = 0;
      const primerosAvisos: string[] = [];
      for (const index of targets) {
        const state = states[index];
        if (!state) continue;
        const pages: SoportePageInfo[] = [];
        for (const file of state.files) {
          const before = donePages;
          const filePages = await analyzeSoporteFile(file, (progress) => {
            setOcrProgress({
              done: before + progress.page,
              total: Math.max(totalPages, before + progress.page),
              file: fileName(progress.file),
            });
          });
          pages.push(...filePages);
          donePages += filePages.length;
        }

        const plan = planSoportePages(pages, template);
        if (plan.kept.length === 0) {
          sinReconocer += 1;
          setStates((prev) => {
            const next = [...prev];
            if (!next[index]) return prev;
            next[index] = { ...next[index], organized: null };
            return next;
          });
          continue;
        }

        const outPath = joinPath(organizedDir, archivoOrganizado(state.factura.numero));
        await buildPdf(
          plan.kept.map((page) => ({ path: page.path, page: page.page })),
          outPath,
        );
        forgetPdf(outPath);
        setStates((prev) => {
          const next = [...prev];
          if (!next[index]) return prev;
          next[index] = {
            ...next[index],
            organized: {
              path: outPath,
              pages,
              kept: plan.kept,
              sections: plan.sections,
              warnings: plan.warnings,
              templateId: template.id,
              templateName: template.name,
            },
          };
          return next;
        });
        if (plan.warnings.length > 0) {
          conAvisos += 1;
          if (primerosAvisos.length < 2) {
            primerosAvisos.push(`${state.factura.numero}: ${plan.warnings[0]}`);
          }
        }
        setPdfVersion((value) => value + 1);
      }

      const mensajes: string[] = [];
      if (sinReconocer > 0) {
        mensajes.push(
          `${sinReconocer} factura(s) no tuvieron páginas reconocibles con la plantilla «${template.name}». Revisa esos casos a mano.`,
        );
      }
      if (conAvisos > 0) {
        mensajes.push(
          `${conAvisos} factura(s) quedaron con avisos (${primerosAvisos.join(" · ")}).`,
        );
      }
      if (mensajes.length > 0) setNotice(mensajes.join(" "));
    } catch (e) {
      setError(String(e));
    } finally {
      setOrganizing(false);
      setOrganizingTemplate("");
      setOrganizingIndex(null);
      setOcrProgress({ done: 0, total: 0, file: "" });
    }
  }

  function organizeAll() {
    const targets = states
      .map((state, index) => ({ state, index }))
      .filter((entry) => entry.state.files.length > 0)
      .map((entry) => entry.index);
    return organizeFacturas(targets);
  }

  function organizeOne(index: number) {
    return organizeFacturas([index]);
  }

  /** Une en lote todas las facturas que traen más de un archivo. */
  async function mergeAllMulti() {
    if (!outputDir) {
      setError("Elige la carpeta destino antes de unir.");
      return;
    }
    const targets = states
      .map((state, index) => ({ state, index }))
      .filter((entry) => entry.state.files.length > 1)
      .map((entry) => entry.index);
    if (targets.length === 0) {
      setError("No hay facturas con varios archivos para unir.");
      return;
    }
    setError("");
    setNotice("");
    setBatch({ kind: "merge", done: 0, total: targets.length });
    try {
      let done = 0;
      for (const index of targets) {
        const state = states[index];
        if (!state || state.files.length < 2) continue;
        const finalPath = joinPath(outputDir, `${state.factura.numero}.pdf`);
        const temp = await uniqueOutputPath(outputDir, `${state.factura.numero}.unido.pdf`);
        await mergePdfs(state.files, temp);
        await deleteFiles(state.files);
        await renameFile(temp, finalPath);
        forgetPdf(finalPath);
        setStates((prev) => {
          const next = [...prev];
          if (!next[index]) return prev;
          next[index] = {
            ...next[index],
            files: [finalPath],
            resolution: null,
            selected: [],
          };
          return next;
        });
        setPdfVersion((value) => value + 1);
        done += 1;
        setBatch({ kind: "merge", done, total: targets.length });
      }
    } catch (e) {
      setError(String(e));
    } finally {
      setBatch(null);
    }
  }

  /** Reemplaza en lote todos los originales por su versión organizada. */
  async function replaceAllOrganized() {
    if (!outputDir) {
      setError("Elige la carpeta destino antes de reemplazar.");
      return;
    }
    const targets = states
      .map((state, index) => ({ state, index }))
      .filter((entry) => entry.state.organized)
      .map((entry) => entry.index);
    if (targets.length === 0) {
      setError("No hay versiones organizadas para reemplazar.");
      return;
    }
    setError("");
    setNotice("");
    setBatch({ kind: "replace", done: 0, total: targets.length });
    try {
      let done = 0;
      for (const index of targets) {
        await applyChoice(index, "organized");
        done += 1;
        setBatch({ kind: "replace", done, total: targets.length });
      }
    } catch (e) {
      setError(String(e));
    } finally {
      setBatch(null);
    }
  }

  async function applyChoice(index: number, choice: "original" | "organized") {
    const state = states[index];
    if (!state || !state.organized) return;
    setChoosing(index);
    setError("");
    setNotice("");
    try {
      if (choice === "organized") {
        const organizedPath = state.organized.path;
        await deleteFiles(state.files.filter((file) => file !== organizedPath));
        const finalPath = await uniqueOutputPath(outputDir, `${state.factura.numero}.pdf`);
        await renameFile(organizedPath, finalPath);
        forgetPdf(finalPath);
        setStates((prev) => {
          const next = [...prev];
          if (!next[index]) return prev;
          next[index] = { ...next[index], files: [finalPath], organized: null };
          return next;
        });
      } else {
        await deleteFiles([state.organized.path]);
        setStates((prev) => {
          const next = [...prev];
          if (!next[index]) return prev;
          next[index] = { ...next[index], organized: null };
          return next;
        });
      }
      setPdfVersion((value) => value + 1);
    } catch (e) {
      setError(String(e));
    } finally {
      setChoosing(null);
    }
  }

  const total = states.length;
  const okCount = states.filter((state) => state.status === "ok").length;
  const errorCount = states.filter((state) => state.status === "error").length;
  const pickedErrorCount = states.filter(
    (state) => state.status === "error" && pickedErrors.has(state.factura.key),
  ).length;
  const allErrorsPicked =
    errorCount > 0 &&
    states
      .filter((state) => state.status === "error")
      .every((state) => pickedErrors.has(state.factura.key));
  const tableHeaders =
    errorCount > 0
      ? ["", "#", "Factura", "Ingreso", "Archivos", "Estado", "Acciones"]
      : ["#", "Factura", "Ingreso", "Archivos", "Estado", "Acciones"];
  const multiCount = states.filter((state) => state.files.length > 1).length;
  const resolvedCount = states.filter(
    (state) => state.status === "ok" && state.files.length === 1,
  ).length;
  const percentage = progress.total > 0 ? Math.round((progress.done / progress.total) * 100) : 0;
  const ocrPercentage =
    ocrProgress.total > 0 ? Math.round((ocrProgress.done / ocrProgress.total) * 100) : 0;

  const matchesFilter = (state: FacturaState): boolean => {
    switch (filter) {
      case "ok":
        return state.status === "ok" && state.files.length <= 1;
      case "multi":
        return state.files.length > 1;
      case "error":
        return state.status === "error";
      default:
        return true;
    }
  };
  const visibleStates = states
    .map((state, index) => ({ state, index }))
    .filter((entry) => matchesFilter(entry.state));

  const lamp: LampTone = busy
    ? "amber"
    : error
      ? "red"
      : total > 0 && okCount > 0 && errorCount === 0
        ? "green"
        : "idle";

  const duplicadas = useMemo(() => extract?.duplicadas ?? [], [extract]);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
        <div className="space-y-3">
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
                  <span className="plate text-slate-200">Configuración de la descarga</span>
                  <StatusPill tone={config.baseUrl.trim() && config.token.trim() ? "green" : "red"}>
                    {config.baseUrl.trim() && config.token.trim() ? "API lista" : "Falta API"}
                  </StatusPill>
                  <StatusPill tone={filePath ? "green" : "idle"}>
                    {filePath ? "Excel cargado" : "Sin Excel"}
                  </StatusPill>
                  <StatusPill tone={activeTemplate ? "green" : "idle"}>
                    {activeTemplate ? "Plantilla lista" : "Sin plantilla"}
                  </StatusPill>
                  <StatusPill tone={outputDir ? "green" : "idle"}>
                    {outputDir ? "Destino listo" : "Sin destino"}
                  </StatusPill>
                  {duplicadas.length > 0 && (
                    <StatusPill tone="amber">{duplicadas.length} duplicadas</StatusPill>
                  )}
                </div>
                <div className="mt-0.5 truncate text-[11px] text-slate-500">
                  {filePath ? fileName(filePath) : "Sin Excel"} ·{" "}
                  {activeTemplate?.name ?? "Sin plantilla"} · {outputDir || "Sin carpeta destino"}
                </div>
              </div>
              <ChevronDown
                className={[
                  "h-4 w-4 shrink-0 text-slate-500 transition-transform",
                  setupOpen ? "rotate-180" : "",
                ].join(" ")}
              />
            </button>
          </section>

          <div className={setupOpen ? "space-y-3" : "hidden"}>
        <ApiConfig value={config} onChange={setConfig} />

        <section className="panel-flat p-4">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="plate flex items-center gap-1.5 text-slate-200">
                <FileSpreadsheet className="h-3.5 w-3.5 text-sky-400" /> Excel de glosas / devoluciones
              </h2>
              <p className="mt-1 text-xs text-slate-400">
                Se toman las facturas de <span className="font-mono">Numero_Factura</span>, se quitan
                los duplicados y se normalizan a <span className="font-mono">SJP</span> + 10 dígitos.
              </p>
            </div>
            <Key onClick={browseGlosas} disabled={loading || busy}>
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
                  disabled={busy}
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
        </section>

        <section className="panel-flat p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="plate flex items-center gap-1.5 text-slate-200">
                <FileText className="h-3.5 w-3.5 text-sky-400" /> ¿Ya tienes los PDFs?
              </h2>
              <p className="mt-1 text-xs text-slate-400">
                Carga una carpeta con soportes ya generados para revisarlos con scroll, sin volver a
                consultar la API. Se agrupan por factura y los <span className="font-mono">_2</span>,{" "}
                <span className="font-mono">_3</span> se tratan como varios archivos. También detecta
                las versiones organizadas, ya sea en la subcarpeta{" "}
                <span className="font-mono">organizados</span> o como archivos{" "}
                <span className="font-mono">-organizado.pdf</span>.
              </p>
            </div>
            <Key onClick={browseFolder} disabled={loading || busy}>
              <FolderOpen className="h-3.5 w-3.5" /> Cargar carpeta
            </Key>
          </div>
        </section>

        <SoporteTemplatePanel
          templates={templates}
          activeId={activeTemplateId}
          onActiveChange={setActiveTemplateId}
          onTemplatesChange={setTemplates}
        />

        {duplicadas.length > 0 && (
          <section className="relay rounded-xl border border-amber-700/60 bg-amber-950/40 p-3.5">
            <div className="flex items-center gap-2 text-sm text-amber-200">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span>
                {duplicadas.length} factura{duplicadas.length === 1 ? "" : "s"} estaba(n) duplicada(s)
                en el Excel y se procesa(n) una sola vez.
              </span>
            </div>
            <div className="mt-2 max-h-40 overflow-auto rounded-lg border border-amber-900/50 bg-slate-950/40">
              <table className="w-full border-collapse text-[12px]">
                <thead>
                  <tr>
                    <th className="plate sticky top-0 border-b border-amber-900/50 bg-slate-900/95 px-3 py-1.5 text-left text-[10px] text-amber-300/80">
                      Factura
                    </th>
                    <th className="plate sticky top-0 border-b border-amber-900/50 bg-slate-900/95 px-3 py-1.5 text-left text-[10px] text-amber-300/80">
                      Valores repetidos
                    </th>
                    <th className="plate sticky top-0 border-b border-amber-900/50 bg-slate-900/95 px-3 py-1.5 text-left text-[10px] text-amber-300/80">
                      Filas
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {duplicadas.map((factura) => (
                    <tr key={factura.key} className="border-b border-amber-900/30">
                      <td className="px-3 py-1.5 font-mono text-slate-200">{factura.numero}</td>
                      <td className="px-3 py-1.5 font-mono text-slate-400">
                        {factura.variants.join(" · ")}
                      </td>
                      <td className="px-3 py-1.5 font-mono text-slate-500">
                        {factura.rowIndices.join(", ")}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}

        <section className="panel-flat p-4">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="plate flex items-center gap-1.5 text-slate-200">
                <FolderOpen className="h-3.5 w-3.5 text-sky-400" /> Carpeta destino
              </h2>
              <p className="mt-1 text-xs text-slate-400">
                Ahí quedan los PDFs con el nombre de cada factura. Si una factura trae varios, se
                guardan como <span className="font-mono">..._2</span>, <span className="font-mono">..._3</span>.
              </p>
            </div>
            <Key onClick={browseOutput} disabled={busy}>
              <FolderOpen className="h-3.5 w-3.5" /> Elegir carpeta
            </Key>
          </div>
          {outputDir ? (
            <div className="flex min-w-0 items-center gap-2">
              <span
                className="well min-w-0 flex-1 truncate px-2 py-1 font-mono text-[11px] text-slate-300"
                title={outputDir}
              >
                {outputDir}
              </span>
              <Key variant="ghost" size="sm" onClick={() => revealItemInDir(outputDir)}>
                <ExternalLink className="h-3.5 w-3.5" /> Abrir
              </Key>
            </div>
          ) : (
            <p className="text-xs text-slate-500">Sin carpeta elegida todavía.</p>
          )}
        </section>
          </div>
        </div>

        {busy && (
          <section className="panel fadein px-4 py-3">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <span className="flex items-center gap-2">
                <Lamp tone="amber" size="sm" blink />
                <Plate>
                  Descargando {progress.done}/{progress.total}
                </Plate>
              </span>
              <Readout value={`${percentage}%`} label="avance" />
            </div>
            <Meter value={progress.done} total={progress.total} tone="amber" />
          </section>
        )}

        {organizing && (
          <section className="panel fadein px-4 py-3">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <span className="flex min-w-0 items-center gap-2">
                <Lamp tone="blue" size="sm" blink />
                <Plate>
                  Organizando con «{organizingTemplate || activeTemplate?.name || "OCR"}»{" "}
                  {ocrProgress.done}/{ocrProgress.total}
                </Plate>
                {ocrProgress.file && (
                  <span className="truncate text-xs text-slate-400">{ocrProgress.file}</span>
                )}
              </span>
              <Readout value={`${ocrPercentage}%`} label="avance" />
            </div>
            <Meter value={ocrProgress.done} total={ocrProgress.total} tone="amber" />
          </section>
        )}

        {batch && (
          <section className="panel fadein px-4 py-3">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <span className="flex items-center gap-2">
                <Lamp tone="amber" size="sm" blink />
                <Plate>
                  {batch.kind === "merge" ? "Uniendo archivos" : "Reemplazando por organizados"}{" "}
                  {batch.done}/{batch.total}
                </Plate>
              </span>
              <Readout
                value={`${batch.total > 0 ? Math.round((batch.done / batch.total) * 100) : 0}%`}
                label="avance"
              />
            </div>
            <Meter value={batch.done} total={batch.total} tone="amber" />
          </section>
        )}

        {notice && (
          <div className="relay flex items-start gap-2 rounded-xl border border-amber-700/60 bg-amber-950/40 px-3.5 py-2.5 text-sm text-amber-200">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{notice}</span>
          </div>
        )}

        {error && (
          <div className="relay flex items-start gap-2 rounded-xl border border-rose-700/60 bg-rose-950/60 px-3.5 py-2.5 text-sm text-rose-200">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {states.length > 0 && (
          <section className="panel fadein p-4">
            <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs">
              <Readout value={total} label={total === 1 ? "factura" : "facturas"} />
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="plate text-slate-500">Filtrar</span>
                <Key
                  size="sm"
                  variant={filter === "all" ? "selected" : "default"}
                  onClick={() => setFilter("all")}
                  title="Ver todas las facturas"
                >
                  Todas · {total}
                </Key>
                <Key
                  size="sm"
                  variant={filter === "ok" ? "selected" : "default"}
                  onClick={() => setFilter("ok")}
                  title="Facturas con un solo soporte listo"
                >
                  <Lamp tone="green" size="sm" /> Con soporte · {okCount}
                </Key>
                <Key
                  size="sm"
                  variant={filter === "multi" ? "selected" : "default"}
                  onClick={() => setFilter("multi")}
                  title="Facturas con más de un archivo"
                >
                  <Lamp tone="amber" size="sm" /> Varios · {multiCount}
                </Key>
                <Key
                  size="sm"
                  variant={filter === "error" ? "selected" : "default"}
                  onClick={() => setFilter("error")}
                  title="Facturas con fallas"
                >
                  <Lamp tone="red" size="sm" /> Fallas · {errorCount}
                </Key>
              </div>
              {errorCount > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 rounded-lg border border-rose-900/50 bg-rose-950/20 px-2 py-1">
                  <Key
                    size="sm"
                    variant={allErrorsPicked ? "selected" : "default"}
                    onClick={pickAllErrors}
                    title={
                      allErrorsPicked
                        ? "Quitar la selección de todas las fallidas"
                        : "Seleccionar todas las facturas con fallas"
                    }
                  >
                    {allErrorsPicked ? (
                      <CheckSquare className="h-3.5 w-3.5" />
                    ) : (
                      <Square className="h-3.5 w-3.5" />
                    )}
                    {allErrorsPicked ? "Quitar selección" : "Seleccionar fallidas"}
                  </Key>
                  <span className="px-1 text-[11px] text-rose-200/80">
                    {pickedErrorCount} de {errorCount}
                  </span>
                  <Key
                    size="sm"
                    variant="ghost"
                    onClick={() => void copyPickedErrors()}
                    disabled={pickedErrorCount === 0}
                    title="Copiar los números seleccionados para buscarlos por otra vía"
                  >
                    <Copy className="h-3.5 w-3.5" /> Copiar números
                  </Key>
                  <Key
                    size="sm"
                    variant="ghost"
                    onClick={() => void retryPickedErrors()}
                    disabled={busy || retrying !== null || pickedErrorCount === 0}
                    title="Reintentar solo las fallidas seleccionadas"
                  >
                    <RotateCw className="h-3.5 w-3.5" /> Reintentar seleccionadas
                  </Key>
                  <Key
                    size="sm"
                    variant="ghost"
                    onClick={() => void retryErrors()}
                    disabled={busy || retrying !== null}
                    title="Reintentar todas las facturas con fallas"
                  >
                    <RotateCw className="h-3.5 w-3.5" /> Reintentar todas
                  </Key>
                </div>
              )}
              <div className="ml-auto flex items-center gap-1.5">
                <Key
                  size="sm"
                  variant="ghost"
                  onClick={() => setSetupOpen(true)}
                  title="Cambiar Excel, carpeta, plantilla o destino"
                >
                  <Link2 className="h-3.5 w-3.5" /> Configuración
                </Key>
                <Key
                  size="sm"
                  variant="ghost"
                  onClick={() => setPdfVersion((value) => value + 1)}
                  title="Recargar las vistas previas de los PDFs"
                >
                  <RefreshCw className="h-3.5 w-3.5" /> Recargar
                </Key>
                <span className="plate text-slate-500">Vista</span>
                <Key
                  size="sm"
                  variant={layout === "grid" ? "selected" : "default"}
                  onClick={() => setLayout("grid")}
                  title="Cuadrícula de 2 columnas"
                >
                  Cuadrícula
                </Key>
                <Key
                  size="sm"
                  variant={layout === "table" ? "selected" : "default"}
                  onClick={() => setLayout("table")}
                  title="Lista en tabla"
                >
                  Tabla
                </Key>
              </div>
            </div>

            {visibleStates.length === 0 && (
              <p className="well px-4 py-6 text-center text-xs text-slate-500">
                Ninguna factura coincide con el filtro «{filter === "all" ? "todas" : filter}».
              </p>
            )}

            {layout === "grid" && (
              <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
                {visibleStates.map(({ state, index }) => (
                  <FacturaCard
                    key={state.factura.key}
                    state={state}
                    index={index}
                    picked={pickedErrors.has(state.factura.key)}
                    applying={applying}
                    retrying={retrying}
                    choosing={choosing}
                    organizing={organizing}
                    organizingIndex={organizingIndex}
                    busy={busy}
                    version={pdfVersion}
                    onPick={togglePickedError}
                    onResolution={setResolution}
                    onToggle={toggleSelected}
                    onApply={askApply}
                    onRetry={(target) => void retryOne(target)}
                    onChoice={(target, choice) => {
                      if (choice === "organized") askChoice(target);
                      else void applyChoice(target, "original");
                    }}
                    onEdit={(_target, path) => setEditorPath(path)}
                    onOrganize={(target) => void organizeOne(target)}
                  />
                ))}
              </div>
            )}

            {layout === "table" && (
            <div className="well max-h-[620px] overflow-auto">
              <table className="w-full border-collapse text-[13px]">
                <thead>
                  <tr>
                    {tableHeaders.map((header, headerIndex) => (
                      <th
                        key={header || `pick-${headerIndex}`}
                        className="plate sticky top-0 z-[1] whitespace-nowrap border-b border-slate-800 bg-slate-900/95 px-3 py-2 text-left text-[10px] text-slate-400"
                      >
                        {header}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {visibleStates.map(({ state, index }) => {
                    const isExpanded = expanded === index;
                    const files = state.files;
                    const organized = state.organized;
                    const selectedFile = files[Math.min(previewFile, files.length - 1)];
                    const editTarget =
                      files.length === 1
                        ? files[0]
                        : files.length === 0 && organized
                          ? organized.path
                          : null;
                    return (
                      <Fragment key={state.factura.key}>
                        <tr
                          className={[
                            "border-b border-slate-800/60 transition",
                            state.status === "error"
                              ? "bg-rose-500/5"
                              : state.status === "ok"
                                ? "hover:bg-slate-800/40"
                                : "hover:bg-slate-800/40",
                          ].join(" ")}
                        >
                          {errorCount > 0 && (
                            <td className="px-3 py-2">
                              {state.status === "error" && (
                                <PickFailureButton
                                  picked={pickedErrors.has(state.factura.key)}
                                  onToggle={() => togglePickedError(state.factura.key)}
                                />
                              )}
                            </td>
                          )}
                          <td className="px-3 py-2 text-slate-500">{index + 1}</td>
                          <td className="px-3 py-2 font-mono text-slate-200">
                            {state.factura.numero}
                          </td>
                          <td className="px-3 py-2 font-mono text-sky-300">
                            {state.income || "—"}
                          </td>
                          <td className="px-3 py-2">
                            {files.length > 1 ? (
                              <span className="flex items-center gap-1.5 text-amber-300">
                                <Lamp tone="amber" size="sm" /> {files.length}
                              </span>
                            ) : (
                              <span className="text-slate-400">{files.length || "—"}</span>
                            )}
                          </td>
                          <td className="px-3 py-2">
                            {state.status === "pending" && (
                              <span className="flex items-center gap-1.5 text-slate-500">
                                <Lamp tone="idle" size="sm" /> En espera
                              </span>
                            )}
                            {state.status === "downloading" && (
                              <span className="flex items-center gap-1.5 text-slate-400">
                                <Lamp tone="amber" size="sm" blink /> Descargando…
                              </span>
                            )}
                            {state.status === "ok" && files.length > 1 && (
                              <span className="flex items-center gap-1.5 text-amber-300">
                                <Lamp tone="amber" size="sm" /> Revisar
                              </span>
                            )}
                            {state.status === "ok" && files.length <= 1 && (
                              <span className="flex items-center gap-1.5 text-emerald-300">
                                <Lamp tone="green" size="sm" /> OK
                              </span>
                            )}
                            {state.status === "error" && (
                              <span
                                className="flex items-center gap-1.5 text-rose-300"
                                title={state.error ?? ""}
                              >
                                <Lamp tone="red" size="sm" /> {state.error}
                              </span>
                            )}
                            {organized && (
                              <span className="flex items-center gap-1.5 text-emerald-300">
                                <Lamp tone="green" size="sm" /> Organizado
                              </span>
                            )}
                          </td>
                          <td className="px-3 py-2">
                            <div className="flex items-center justify-end gap-2">
                              {(files.length > 0 || organized) && (
                                <>
                                  <Key
                                    variant={isExpanded ? "primary" : "ghost"}
                                    size="sm"
                                    onClick={() => setExpanded(isExpanded ? null : index)}
                                    title="Ver el PDF aquí mismo"
                                  >
                                    {isExpanded ? "Ocultar" : "Ver"}
                                  </Key>
                                  {files.length > 0 && (
                                    <Key
                                      variant="ghost"
                                      size="sm"
                                      onClick={() => openInViewer(files)}
                                      title="Abrir en el visor a pantalla completa"
                                    >
                                      <ExternalLink className="h-3.5 w-3.5" /> Abrir
                                    </Key>
                                  )}
                                  {editTarget && (
                                    <Key
                                      variant="ghost"
                                      size="sm"
                                      onClick={() => setEditorPath(editTarget)}
                                      title="Editar páginas: quitar o reordenar"
                                    >
                                      <Pencil className="h-3.5 w-3.5" /> Editar
                                    </Key>
                                  )}
                                  {files.length > 0 && (
                                    <Key
                                      variant="ghost"
                                      size="sm"
                                      disabled={busy || organizing}
                                      onClick={() => void organizeOne(index)}
                                      title="Aplicar OCR y organizar esta factura"
                                    >
                                      {organizing && organizingIndex === index ? (
                                        <Loader2 className="spinner h-3.5 w-3.5" />
                                      ) : (
                                        <ScanText className="h-3.5 w-3.5" />
                                      )}
                                    </Key>
                                  )}
                                </>
                              )}
                              <Key
                                variant="ghost"
                                size="sm"
                                disabled={busy || retrying !== null || state.status === "downloading"}
                                onClick={() => void retryOne(index)}
                                title="Volver a descargar esta factura desde la API"
                              >
                                {retrying === index ? (
                                  <Loader2 className="spinner h-3.5 w-3.5" />
                                ) : (
                                  <RotateCw className="h-3.5 w-3.5" />
                                )}
                              </Key>
                            </div>
                          </td>
                        </tr>
                        {isExpanded && (files.length > 0 || organized) && (
                          <tr className="border-b border-slate-800/60 bg-slate-950/60">
                            <td colSpan={errorCount > 0 ? 7 : 6} className="px-3 py-3">
                              {files.length > 1 && (
                                <div className="mb-3 flex flex-wrap items-center gap-2">
                                  {files.map((path, fileIndex) => (
                                    <Key
                                      key={path}
                                      size="sm"
                                      variant={previewFile === fileIndex ? "primary" : "default"}
                                      onClick={() => setPreviewFile(fileIndex)}
                                    >
                                      <FileText className="h-3.5 w-3.5" /> {fileName(path)}
                                    </Key>
                                  ))}
                                </div>
                              )}

                              {files.length > 1 && (
                                <div className="mb-3 rounded-lg border border-amber-800/50 bg-amber-950/20 p-3">
                                  <div className="mb-2 flex flex-wrap items-center gap-2 text-xs text-amber-200">
                                    <Merge className="h-3.5 w-3.5" />
                                    <span>
                                      Esta factura trae {files.length} archivos. Elige qué hacer:
                                    </span>
                                  </div>
                                  <div className="flex flex-wrap items-center gap-2">
                                    {(
                                      [
                                        { id: "merge-all", label: "Unir todos en uno" },
                                        { id: "keep-one", label: "Quedarse con uno" },
                                        { id: "merge-subset", label: "Elegir varios y unir" },
                                      ] as Array<{ id: Resolution; label: string }>
                                    ).map((option) => (
                                      <Key
                                        key={option.id}
                                        size="sm"
                                        variant={state.resolution === option.id ? "primary" : "default"}
                                        onClick={() => setResolution(index, option.id)}
                                      >
                                        {option.id === "keep-one" ? (
                                          <CheckCircle2 className="h-3.5 w-3.5" />
                                        ) : (
                                          <Merge className="h-3.5 w-3.5" />
                                        )}
                                        {option.label}
                                      </Key>
                                    ))}
                                  </div>

                                  {(state.resolution === "keep-one" ||
                                    state.resolution === "merge-subset") && (
                                    <div className="mt-3 flex flex-col gap-1.5">
                                      {files.map((path) => {
                                        const checked = state.selected.includes(path);
                                        return (
                                          <label
                                            key={path}
                                            className="flex cursor-pointer items-center gap-2 text-xs text-slate-300"
                                          >
                                            <input
                                              type={state.resolution === "keep-one" ? "radio" : "checkbox"}
                                              name={`res-${index}`}
                                              checked={checked}
                                              onChange={() =>
                                                toggleSelected(
                                                  index,
                                                  path,
                                                  state.resolution === "keep-one",
                                                )
                                              }
                                              className="h-4 w-4 accent-info-500"
                                            />
                                            <span className="font-mono">{fileName(path)}</span>
                                          </label>
                                        );
                                      })}
                                    </div>
                                  )}

                                  <div className="mt-3 flex items-center gap-2">
                                    <Key
                                      variant="danger"
                                      size="sm"
                                      disabled={applying === index}
                                      onClick={() => askApply(index)}
                                    >
                                      {applying === index ? (
                                        <Loader2 className="spinner h-3.5 w-3.5" />
                                      ) : (
                                        <Check className="h-3.5 w-3.5" />
                                      )}
                                      Aplicar y borrar
                                    </Key>
                                    <span className="text-[11px] text-slate-500">
                                      Resultado: {state.factura.numero}.pdf
                                    </span>
                                  </div>
                                </div>
                              )}

                              {organized ? (
                                <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
                                  <div className="min-w-0">
                                    <p className="mb-1.5 flex items-center gap-1.5 text-xs text-slate-300">
                                      <FileText className="h-3.5 w-3.5 text-rose-400" /> Original
                                    </p>
                                    {selectedFile ? (
                                      <MiniPdf path={selectedFile} version={pdfVersion} />
                                    ) : (
                                      <p className="well px-3 py-6 text-center text-xs text-slate-500">
                                        No hay original en esta carpeta.
                                      </p>
                                    )}
                                  </div>
                                  <div className="min-w-0">
                                    <p className="mb-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-emerald-200">
                                      <ScanText className="h-3.5 w-3.5" />
                                      <span>
                                        Organizado
                                        {organized.pages.length === 0
                                          ? " (cargado del disco)"
                                          : organized.templateName
                                            ? ` con «${organized.templateName}»`
                                            : ""}
                                      </span>
                                      <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-slate-400">
                                        <OrganizedSummary organized={organized} />
                                      </span>
                                    </p>
                                    <OrganizedWarnings organized={organized} />
                                    <div className="mt-2">
                                      <MiniPdf path={organized.path} version={pdfVersion} />
                                    </div>
                                    <div className="mt-2.5 flex flex-wrap items-center gap-2">
                                      <Key
                                        variant="danger"
                                        size="sm"
                                        disabled={choosing === index}
                                        onClick={() => askChoice(index)}
                                      >
                                        {choosing === index ? (
                                          <Loader2 className="spinner h-3.5 w-3.5" />
                                        ) : (
                                          <Check className="h-3.5 w-3.5" />
                                        )}
                                        Quedarme con la organizada
                                      </Key>
                                      <Key
                                        size="sm"
                                        disabled={choosing === index}
                                        onClick={() => void applyChoice(index, "original")}
                                      >
                                        Conservar la original
                                      </Key>
                                      <Key
                                        variant="ghost"
                                        size="sm"
                                        onClick={() => openInViewer(organized.path)}
                                      >
                                        <ExternalLink className="h-3.5 w-3.5" /> Abrir
                                      </Key>
                                    </div>
                                  </div>
                                </div>
                              ) : (
                                selectedFile && <MiniPdf path={selectedFile} version={pdfVersion} />
                              )}
                            </td>
                          </tr>
                        )}
                      </Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
            )}
          </section>
        )}
      </div>

      <footer className="panel-flat mt-3 shrink-0 px-4 py-3">
        <div className="flex flex-wrap items-center gap-3">
          <Lamp tone={lamp} size="sm" blink={busy || loading} />
          <span className="min-w-0 flex-1 text-xs text-slate-500">
            {busy
              ? `Descargando ${progress.done}/${progress.total}…`
              : loading
                ? "Cargando…"
                : total === 0
                  ? "Carga el Excel de glosas o una carpeta de PDFs para empezar."
                  : `${okCount} de ${total} ${extract ? "descargadas" : "cargadas"} · ${resolvedCount} resueltas${multiCount > 0 ? ` · ${multiCount} por resolver` : ""}.`}
          </span>
          {states.some((state) => state.files.length > 0) && (
            <Key
              variant="selected"
              onClick={() => void organizeAll()}
              disabled={organizing || busy || loading}
              title={`Aplica OCR y organiza cada soporte con la plantilla «${activeTemplate?.name ?? "sin plantilla"}»`}
            >
              {organizing ? (
                <Loader2 className="spinner h-3.5 w-3.5" />
              ) : (
                <ScanText className="h-3.5 w-3.5" />
              )}
              {organizing ? "Organizando…" : "Organizar con OCR"}
            </Key>
          )}
          {states.some((state) => state.files.length > 1) && (
            <Key
              variant="ghost"
              onClick={() => void mergeAllMulti()}
              disabled={busy || organizing || batch !== null}
              title="Unir en uno solo todas las facturas que traen varios archivos"
            >
              <Merge className="h-3.5 w-3.5" /> Unir los de varios
            </Key>
          )}
          {reviewList.length > 0 && (
            <Key
              variant="ghost"
              onClick={() => {
                setReviewPos(0);
                setReviewOpen(true);
              }}
              disabled={busy || organizing || batch !== null}
              title="Abrir la galería: original y organizado lado a lado, y editar páginas"
            >
              <Images className="h-3.5 w-3.5" /> Galería ({reviewList.length})
            </Key>
          )}
          {organizedCount > 0 && (
            <Key
              variant="ghost"
              onClick={() => askReplaceAll()}
              disabled={busy || organizing || batch !== null}
              title="Reemplazar todas las originales por sus versiones organizadas"
            >
              <ShieldCheck className="h-3.5 w-3.5" /> Reemplazar por organizados
            </Key>
          )}
          {states.length > 0 && (
            <Key
              variant="ghost"
              onClick={() => {
                setExtract(null);
                setStates([]);
                setFilePath("");
                setSheets([]);
                setSheetName("");
                setExpanded(null);
                setPickedErrors(new Set());
                setError("");
                setNotice("");
              }}
              disabled={busy || organizing || batch !== null}
            >
              <Trash2 className="h-3.5 w-3.5" /> Limpiar
            </Key>
          )}
          <Key
            variant="primary"
            onClick={run}
            disabled={busy || loading || organizing || batch !== null || !extract || total === 0 || !outputDir}
            className="px-5 py-2.5 text-sm"
            title={
              !extract
                ? "Carga el Excel de glosas para descargar"
                : !outputDir
                  ? "Elige la carpeta destino"
                  : "Descargar los soportes"
            }
          >
            {busy ? <Loader2 className="spinner h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
            {busy ? "Descargando…" : "Descargar soportes"}
          </Key>
        </div>
      </footer>

      {editorPath && (
        <PdfPageEditor
          path={editorPath}
          onClose={() => setEditorPath(null)}
          onSaved={() => setPdfVersion((value) => value + 1)}
        />
      )}

      {reviewOpen && (
        <ReviewGallery
          list={reviewList}
          pos={reviewPos}
          states={states}
          busy={choosing !== null || batch !== null || organizing}
          version={pdfVersion}
          onClose={() => setReviewOpen(false)}
          onNavigate={setReviewPos}
          onEdit={(path) => setEditorPath(path)}
          onReload={() => setPdfVersion((value) => value + 1)}
          onOrganize={(target) => void organizeOne(target)}
          organizing={organizing}
          organizingIndex={organizingIndex}
          onDecide={(target, choice) => {
            if (choice === "organized") askChoice(target);
            else void applyChoice(target, "original");
          }}
        />
      )}

      {pendingConfirm && (
        <ConfirmDialog
          title={pendingConfirm.title}
          message={pendingConfirm.message}
          tone="red"
          choices={[
            {
              value: "confirm",
              label: pendingConfirm.confirmLabel,
              variant: "danger",
            },
            { value: "cancel", label: "Cancelar", variant: "ghost", autoFocus: true },
          ]}
          onPick={(value) => {
            if (!pendingConfirm) return;
            const pending = pendingConfirm;
            setPendingConfirm(null);
            if (value === "confirm") pending.onConfirm();
          }}
          onDismiss={() => setPendingConfirm(null)}
        />
      )}
    </div>
  );
}
