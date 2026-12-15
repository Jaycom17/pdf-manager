import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { ChevronLeft, ChevronRight, Contrast, Loader2, Search, ZoomIn, ZoomOut } from "lucide-react";
import { openPdf, renderPageTextLayer, renderPageToCanvas } from "../lib/pdf";
import { Key, Lamp } from "../components/panel";

type PdfViewerProps = {
  path: string;
  active: boolean;
  /** Página inicial (1-based). Se usa al previsualizar un documento separado. */
  initialPage?: number;
};

type Dim = { w: number; h: number };

function applyHighlight(root: HTMLElement, query: string): number {
  const needle = query.trim().toLowerCase();
  if (!needle) return 0;
  let count = 0;
  const spans = root.querySelectorAll("span");
  spans.forEach((span) => {
    const text = span.textContent ?? "";
    const lower = text.toLowerCase();
    if (!lower.includes(needle)) return;
    const fragment = document.createDocumentFragment();
    let cursor = 0;
    let index = lower.indexOf(needle);
    while (index >= 0) {
      if (index > cursor) fragment.appendChild(document.createTextNode(text.slice(cursor, index)));
      const mark = document.createElement("mark");
      mark.className = "pdf-match";
      mark.textContent = text.slice(index, index + needle.length);
      fragment.appendChild(mark);
      count += 1;
      cursor = index + needle.length;
      index = lower.indexOf(needle, cursor);
    }
    if (cursor < text.length) fragment.appendChild(document.createTextNode(text.slice(cursor)));
    span.replaceChildren(fragment);
  });
  return count;
}

function PdfPage({
  doc,
  pageNumber,
  dim,
  scale,
  invert,
  query,
  register,
}: {
  doc: PDFDocumentProxy;
  pageNumber: number;
  dim: Dim;
  scale: number;
  invert: boolean;
  query: string;
  register: (n: number, el: HTMLDivElement | null) => void;
}) {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const textRef = useRef<HTMLDivElement | null>(null);
  const renderedScale = useRef(-1);
  const visibleRef = useRef(false);
  const controllerRef = useRef<AbortController | null>(null);
  const queryRef = useRef(query);
  queryRef.current = query;
  const [painted, setPainted] = useState(false);

  const width = Math.max(40, Math.round(dim.w * scale));
  const height = Math.max(40, Math.round(dim.h * scale));

  const renderPage = useCallback(
    async (force: boolean) => {
      const canvas = canvasRef.current;
      const text = textRef.current;
      if (!canvas || !visibleRef.current) return;
      if (!force && renderedScale.current === scale) return;
      controllerRef.current?.abort();
      const controller = new AbortController();
      controllerRef.current = controller;
      try {
        await renderPageToCanvas(doc, pageNumber, canvas, width, controller.signal);
        if (controller.signal.aborted) return;
        renderedScale.current = scale;
        if (text) {
          await renderPageTextLayer(doc, pageNumber, text, width, controller.signal);
          if (controller.signal.aborted) return;
          applyHighlight(text, queryRef.current);
        }
        setPainted(true);
      } catch {
        // Render cancelado por zoom/scroll: se reintenta en el siguiente ciclo.
      }
    },
    [doc, pageNumber, scale, width],
  );

  const renderRef = useRef(renderPage);
  renderRef.current = renderPage;

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const observer = new IntersectionObserver(
      (entries) => {
        visibleRef.current = entries[0]?.isIntersecting ?? false;
        if (visibleRef.current) void renderPage(false);
      },
      { root: null, rootMargin: "800px 0px" },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [renderPage]);

  useEffect(() => {
    register(pageNumber, wrapRef.current);
    return () => register(pageNumber, null);
  }, [pageNumber, register]);

  // Cambió la búsqueda: se vuelve a pintar el texto para volver a resaltar.
  useEffect(() => {
    void renderRef.current(true);
  }, [query]);

  useEffect(
    () => () => {
      controllerRef.current?.abort();
    },
    [],
  );

  return (
    <div ref={wrapRef} data-page={pageNumber} className="relative mx-auto" style={{ width, height }}>
      <canvas
        ref={canvasRef}
        className="block rounded-sm shadow-[0_18px_40px_-18px_rgba(0,0,0,0.9)]"
        style={invert ? { filter: "invert(1) hue-rotate(180deg)" } : undefined}
      />
      <div
        ref={textRef}
        className="textLayer"
        style={invert ? { filter: "invert(1) hue-rotate(180deg)" } : undefined}
      />
      {!painted && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <Loader2 className="spinner h-5 w-5 text-slate-600" />
        </div>
      )}
    </div>
  );
}

export function PdfViewer({ path, active, initialPage }: PdfViewerProps) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const docRef = useRef<PDFDocumentProxy | null>(null);
  const closeRef = useRef<(() => Promise<void>) | null>(null);
  const pageEls = useRef(new Map<number, HTMLDivElement>());
  const rafRef = useRef(0);

  const [pages, setPages] = useState(0);
  const [dims, setDims] = useState<Dim[]>([]);
  const [ready, setReady] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [fit, setFit] = useState(true);
  const [invert, setInvert] = useState(false);
  const [wrapWidth, setWrapWidth] = useState(0);
  const [error, setError] = useState("");
  const [current, setCurrent] = useState(1);
  const [term, setTerm] = useState("");
  const [query, setQuery] = useState("");
  const [matches, setMatches] = useState<number[]>([]);
  const [matchIndex, setMatchIndex] = useState(0);
  const [searching, setSearching] = useState(false);

  const register = useCallback((n: number, el: HTMLDivElement | null) => {
    if (el) pageEls.current.set(n, el);
    else pageEls.current.delete(n);
  }, []);

  useEffect(() => {
    let cancelled = false;
    setError("");
    setDims([]);
    setPages(0);
    setReady(false);
    setCurrent(1);
    setQuery("");
    setMatches([]);
    openPdf(path)
      .then(async (opened) => {
        if (cancelled) {
          void opened.close();
          return;
        }
        docRef.current = opened.doc;
        closeRef.current = opened.close;
        const total = opened.doc.numPages;
        setPages(total);
        const list: Dim[] = [];
        for (let number = 1; number <= total; number += 1) {
          const page = await opened.doc.getPage(number);
          const view = page.getViewport({ scale: 1 });
          list.push({ w: view.width, h: view.height });
          if (cancelled) return;
        }
        if (cancelled) return;
        setDims(list);
        setReady(true);
      })
      .catch((issue) => {
        if (!cancelled) setError(String(issue));
      });
    return () => {
      cancelled = true;
      docRef.current = null;
      const close = closeRef.current;
      closeRef.current = null;
      if (close) void close();
    };
  }, [path]);

  useEffect(() => {
    const wrap = scrollRef.current;
    if (!wrap) return;
    const observer = new ResizeObserver(() => setWrapWidth(wrap.clientWidth));
    observer.observe(wrap);
    setWrapWidth(wrap.clientWidth);
    return () => observer.disconnect();
  }, []);

  const maxBase = useMemo(() => dims.reduce((max, dim) => Math.max(max, dim.w), 0) || 1, [dims]);
  const scale = fit ? (wrapWidth > 0 ? Math.max(0.15, (wrapWidth - 64) / maxBase) : 1) : zoom;

  const goToPage = useCallback(
    (number: number) => {
      const target = Math.max(1, Math.min(number, pages || 1));
      const container = scrollRef.current;
      const el = pageEls.current.get(target);
      if (container && el) {
        const top =
          container.scrollTop +
          el.getBoundingClientRect().top -
          container.getBoundingClientRect().top;
        // Scroll solo dentro del visor: nunca mueve la página completa.
        container.scrollTo({ top: Math.max(0, top - 8), behavior: "smooth" });
      }
      setCurrent(target);
    },
    [pages],
  );

  useEffect(() => {
    if (!ready || !initialPage) return;
    const timer = window.setTimeout(() => goToPage(initialPage), 120);
    return () => window.clearTimeout(timer);
  }, [ready, initialPage, pages, path, goToPage]);

  const handleScroll = useCallback(() => {
    if (rafRef.current) return;
    rafRef.current = window.requestAnimationFrame(() => {
      rafRef.current = 0;
      const container = scrollRef.current;
      if (!container) return;
      const probe = container.getBoundingClientRect().top + container.clientHeight * 0.35;
      let best = 1;
      for (let number = 1; number <= pages; number += 1) {
        const el = pageEls.current.get(number);
        if (!el) continue;
        if (el.getBoundingClientRect().top <= probe) best = number;
        else break;
      }
      setCurrent(best);
    });
  }, [pages]);

  useEffect(
    () => () => {
      if (rafRef.current) window.cancelAnimationFrame(rafRef.current);
    },
    [],
  );

  const runSearch = async () => {
    const doc = docRef.current;
    const needle = term.trim().toLowerCase();
    if (!doc || !needle) {
      setQuery("");
      setMatches([]);
      return;
    }
    setSearching(true);
    const found: number[] = [];
    for (let number = 1; number <= doc.numPages; number += 1) {
      const page = await doc.getPage(number);
      const content = await page.getTextContent();
      const text = content.items
        .map((item) => (item as { str?: string }).str ?? "")
        .join(" ")
        .toLowerCase();
      if (text.includes(needle)) found.push(number);
    }
    setQuery(term.trim());
    setMatches(found);
    setMatchIndex(0);
    setSearching(false);
    if (found.length > 0) goToPage(found[0]);
  };

  const goMatch = (direction: 1 | -1) => {
    if (matches.length === 0) return;
    const next = (matchIndex + direction + matches.length) % matches.length;
    setMatchIndex(next);
    goToPage(matches[next]);
  };

  return (
    <div className={["flex h-full w-full flex-col", active ? "" : "pointer-events-none invisible"].join(" ")}>
      <div className="panel-flat m-2 flex flex-wrap items-center gap-x-2 gap-y-2 px-3 py-2">
        <div className="flex items-center gap-1">
          <span className="plate text-slate-500">Página</span>
          <input
            value={current}
            onChange={(event) => {
              const value = Number(event.target.value.replace(/\D/g, ""));
              if (value >= 1 && value <= pages) goToPage(value);
            }}
            className="field w-14 text-center text-xs"
            aria-label="Página"
          />
          <span className="plate text-slate-500">/ {pages || "—"}</span>
        </div>

        <div className="mx-1 h-5 w-px bg-slate-800" />

        <div className="flex items-center gap-1">
          <Key
            size="sm"
            variant="ghost"
            onClick={() => {
              setFit(false);
              setZoom((value) => Math.max(0.25, value - 0.15));
            }}
            aria-label="Alejar"
          >
            <ZoomOut className="h-3.5 w-3.5" />
          </Key>
          <span className="plate w-12 text-center text-slate-400">
            {fit ? "Ajustar" : `${Math.round(zoom * 100)}%`}
          </span>
          <Key
            size="sm"
            variant="ghost"
            onClick={() => {
              setFit(false);
              setZoom((value) => Math.min(4, value + 0.15));
            }}
            aria-label="Acercar"
          >
            <ZoomIn className="h-3.5 w-3.5" />
          </Key>
          <Key size="sm" variant={fit ? "primary" : "default"} onClick={() => setFit(true)} aria-pressed={fit}>
            Ajustar
          </Key>
        </div>

        <div className="mx-1 h-5 w-px bg-slate-800" />

        <Key
          size="sm"
          variant={invert ? "primary" : "default"}
          onClick={() => setInvert((value) => !value)}
          aria-pressed={invert}
          title="Invertir los colores de la página"
        >
          <Contrast className="h-3.5 w-3.5" /> Invertir
        </Key>

        <div className="ml-auto flex items-center gap-1.5">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
            <input
              value={term}
              onChange={(event) => setTerm(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") void runSearch();
              }}
              placeholder="Buscar en el PDF…"
              className="field field--icon-left w-48 text-xs"
              aria-label="Buscar en el PDF"
            />
          </div>
          <Key size="sm" onClick={() => void runSearch()}>
            {searching ? <Loader2 className="spinner h-3.5 w-3.5" /> : "Buscar"}
          </Key>
          {matches.length > 0 && (
            <div className="flex items-center gap-1">
              <span className="plate text-slate-400">
                {matchIndex + 1}/{matches.length}
              </span>
              <Key size="sm" variant="ghost" onClick={() => goMatch(-1)} aria-label="Coincidencia anterior">
                <ChevronLeft className="h-3.5 w-3.5" />
              </Key>
              <Key size="sm" variant="ghost" onClick={() => goMatch(1)} aria-label="Coincidencia siguiente">
                <ChevronRight className="h-3.5 w-3.5" />
              </Key>
            </div>
          )}
          {!searching && term.trim() !== "" && matches.length === 0 && (
            <span className="plate text-slate-500">sin coincidencias</span>
          )}
        </div>
      </div>

      <div
        ref={scrollRef}
        onScroll={handleScroll}
        className="min-h-0 flex-1 overflow-auto bg-slate-975 px-6 py-5"
        style={{ backgroundImage: "radial-gradient(120% 120% at 50% 0%, #14181d 0%, #0d1014 100%)" }}
      >
        {error ? (
          <div className="mx-auto mt-16 max-w-md rounded-lg border border-rose-700/60 bg-rose-950/50 px-4 py-3 text-center text-sm text-rose-200">
            No se pudo abrir el PDF: {error}
          </div>
        ) : !ready ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 text-slate-400">
            <Lamp tone="amber" size="lg" blink />
            <span className="plate">Cargando PDF…</span>
          </div>
        ) : (
          <div className="flex flex-col items-center gap-5">
            {dims.map((dim, index) => (
              <PdfPage
                key={index + 1}
                doc={docRef.current as PDFDocumentProxy}
                pageNumber={index + 1}
                dim={dim}
                scale={scale}
                invert={invert}
                query={query}
                register={register}
              />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
