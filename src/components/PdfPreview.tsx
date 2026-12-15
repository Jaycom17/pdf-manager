import { useEffect, useRef, useState } from "react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { FileText, Loader2, RefreshCw } from "lucide-react";
import { openPdf, renderPageToCanvas } from "../lib/pdf";

export const MAX_PREVIEW_WIDTH = 460;

type PdfDim = { w: number; h: number };

export function MiniPdfPage({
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

  // El root es la ventana: así solo se pintan las páginas cerca de lo visible.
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

/** Vista previa ligera: todas las páginas apiladas, con scroll. */
export function MiniPdf({
  path,
  version = 0,
  maxWidth = MAX_PREVIEW_WIDTH,
  maxHeight = "58vh",
}: {
  path: string;
  version?: number;
  maxWidth?: number;
  maxHeight?: string;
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
      style={{ maxHeight }}
      className="w-full overflow-auto rounded-lg border border-slate-800 bg-slate-950/80 p-3"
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

/** Miniatura de la primera página, para las tarjetas de archivo. */
export function PdfFirstPageThumb({
  path,
  width = 132,
  className,
  version = 0,
}: {
  path: string;
  width?: number;
  className?: string;
  version?: number;
}) {
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const closeRef = useRef<(() => Promise<void>) | null>(null);
  const [visible, setVisible] = useState(false);
  const [dim, setDim] = useState<PdfDim | null>(null);
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const el = wrapperRef.current;
    if (!el) return;
    const observer = new IntersectionObserver(
      (entries) => setVisible(entries[0]?.isIntersecting ?? false),
      { root: null, rootMargin: "400px 0px" },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!visible) return;
    let cancelled = false;
    setFailed(false);
    openPdf(path)
      .then(async (opened) => {
        if (cancelled) {
          void opened.close();
          return;
        }
        closeRef.current = opened.close;
        const page = await opened.doc.getPage(1);
        const view = page.getViewport({ scale: 1 });
        if (cancelled) return;
        setDoc(opened.doc);
        setDim({ w: view.width, h: view.height });
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
      const close = closeRef.current;
      closeRef.current = null;
      if (close) void close();
    };
  }, [path, visible, version]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !doc || !dim) return;
    let cancelled = false;
    renderPageToCanvas(doc, 1, canvas, width)
      .then(() => {
        if (cancelled) return;
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [doc, dim, width]);

  const height = dim ? Math.round((dim.h / dim.w) * width) : Math.round(width * 1.3);

  return (
    <div
      ref={wrapperRef}
      style={{ width, height }}
      className={[
        "relative shrink-0 overflow-hidden rounded-md border border-slate-800 bg-slate-950/80",
        className,
      ]
        .filter(Boolean)
        .join(" ")}
    >
      <canvas ref={canvasRef} className="block" />
      {!doc && !failed && (
        <div className="absolute inset-0 flex items-center justify-center">
          <Loader2 className="spinner h-4 w-4 text-slate-600" />
        </div>
      )}
      {failed && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-1 text-slate-500">
          <FileText className="h-5 w-5" />
          <span className="plate text-[9px]">PDF</span>
        </div>
      )}
    </div>
  );
}
