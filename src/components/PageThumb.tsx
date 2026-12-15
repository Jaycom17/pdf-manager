import { useEffect, useRef, useState } from "react";
import type { MouseEvent } from "react";
import { Check } from "lucide-react";
import { useInView } from "../lib/hooks";
import { loadPdf, renderPageToCanvas } from "../lib/pdf";

type PageThumbProps = {
  path: string;
  page: number;
  width?: number;
  order?: number;
  selected?: boolean;
  added?: boolean;
  actionLabel?: string;
  onClick?: (event: MouseEvent<HTMLDivElement>) => void;
  onRemove?: () => void;
  title?: string;
};

export function PageThumb({
  path,
  page,
  width = 132,
  order,
  selected,
  added,
  actionLabel,
  onClick,
  onRemove,
  title,
}: PageThumbProps) {
  const { ref, inView } = useInView<HTMLDivElement>();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    if (!inView) return;
    let cancelled = false;
    loadPdf(path)
      .then((doc) => {
        if (cancelled || !canvasRef.current) return undefined;
        return renderPageToCanvas(doc, page, canvasRef.current, width);
      })
      .catch(() => {
        if (!cancelled) setError(true);
      });
    return () => {
      cancelled = true;
    };
  }, [inView, path, page, width]);

  const clickable = Boolean(onClick);

  return (
    <div
      ref={ref}
      onClick={onClick}
      title={title}
      className={[
        "group relative shrink-0 overflow-hidden rounded-[10px] border bg-white transition",
        clickable ? "cursor-pointer" : "",
        selected
          ? "border-sky-400 shadow-[0_0_0_2px_rgba(245,166,35,0.7)]"
          : added
            ? "border-emerald-600/70"
            : "border-slate-600/70 hover:border-sky-500",
      ].join(" ")}
      style={{ width }}
    >
      <div className="relative flex aspect-[1/1.414] w-full items-center justify-center bg-slate-100">
        {!inView && <div className="absolute inset-2 animate-pulse rounded bg-slate-300/60" />}
        {error ? (
          <span className="px-2 text-center text-[11px] text-rose-600">No se pudo previsualizar</span>
        ) : (
          <canvas ref={canvasRef} className="h-auto max-h-full w-auto max-w-full" />
        )}
      </div>

      <span className="absolute bottom-1 left-1 flex items-center gap-1 rounded bg-slate-950/85 px-1.5 py-0.5 text-[10px] font-bold tabular-nums text-sky-300">
        p. {page}
      </span>

      {added && (
        <span
          className="absolute bottom-1 right-1 flex items-center gap-1 rounded bg-emerald-700/95 px-1.5 py-0.5 text-[10px] font-semibold text-white"
          title="Ya está en el orden de salida"
        >
          <Check className="h-3 w-3" /> añadida
        </span>
      )}

      {order !== undefined && (
        <span className="absolute right-1 top-1 flex h-5 min-w-5 items-center justify-center rounded bg-sky-400 px-1 text-[10px] font-bold tabular-nums text-sky-950 shadow">
          {order}
        </span>
      )}

      {clickable && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-sky-400/0 opacity-0 transition group-hover:bg-sky-400/15 group-hover:opacity-100">
          <span
            className={[
              "rounded-md px-3 py-1 text-xs font-semibold shadow",
              added ? "bg-emerald-600 text-white" : "bg-sky-400 text-sky-950",
            ].join(" ")}
          >
            {actionLabel ?? (added ? "Ya añadida" : "+ Añadir")}
          </span>
        </div>
      )}

      {onRemove && (
        <button
          onClick={(event) => {
            event.stopPropagation();
            onRemove();
          }}
          className="absolute right-1 top-1 flex h-5 w-5 items-center justify-center rounded bg-rose-600 text-xs font-bold text-white opacity-80 transition hover:opacity-100"
          title="Quitar"
        >
          ×
        </button>
      )}
    </div>
  );
}
