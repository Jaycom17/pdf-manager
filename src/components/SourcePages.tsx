import { useState } from "react";
import type { MouseEvent } from "react";
import { CheckSquare, ChevronDown, FileText, MousePointerClick, X } from "lucide-react";
import type { SourceDoc } from "../lib/types";
import { PageThumb } from "./PageThumb";

type SourcePagesProps = {
  source: SourceDoc;
  onAddPages: (pages: number[]) => void;
  onAddAll: () => void;
  onRemove?: () => void;
  addedPages?: Set<number>;
  defaultOpen?: boolean;
};

function range(from: number, to: number): number[] {
  const start = Math.min(from, to);
  const end = Math.max(from, to);
  return Array.from({ length: end - start + 1 }, (_, index) => start + index);
}

export function SourcePages({
  source,
  onAddPages,
  onAddAll,
  onRemove,
  addedPages,
  defaultOpen = true,
}: SourcePagesProps) {
  const [open, setOpen] = useState(defaultOpen);
  const [selected, setSelected] = useState<number[]>([]);
  const [anchor, setAnchor] = useState<number | null>(null);
  const pages = Array.from({ length: source.numPages }, (_, index) => index + 1);

  const handlePageClick = (page: number, event: MouseEvent<HTMLDivElement>) => {
    // Ctrl/Cmd permite marcar páginas sueltas; el clic normal hace rango.
    if (event.ctrlKey || event.metaKey) {
      setSelected((prev) =>
        prev.includes(page)
          ? prev.filter((item) => item !== page)
          : [...prev, page].sort((a, b) => a - b),
      );
      setAnchor(page);
      return;
    }
    if (anchor === null) {
      setAnchor(page);
      setSelected([page]);
    } else {
      setSelected(range(anchor, page));
    }
  };

  const addSelected = () => {
    if (selected.length === 0) return;
    onAddPages(selected);
    setSelected([]);
    setAnchor(null);
  };

  const clearSelection = () => {
    setSelected([]);
    setAnchor(null);
  };

  return (
    <section className="overflow-hidden rounded-lg border border-slate-800 bg-slate-900/40">
      <div className="flex flex-wrap items-center gap-3 border-b border-slate-800 bg-slate-900/80 px-3 py-2.5">
        <button
          onClick={() => setOpen((value) => !value)}
          className="flex min-w-0 flex-1 items-center gap-2 text-left"
          title={open ? "Contraer" : "Expandir"}
        >
          <ChevronDown
            className={[
              "h-4 w-4 shrink-0 text-slate-400 transition",
              open ? "rotate-0" : "-rotate-90",
            ].join(" ")}
          />
          <FileText className="h-4 w-4 shrink-0 text-rose-400" />
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold text-slate-100" title={source.path}>
              {source.name}
            </p>
            <p className="text-xs text-slate-400">
              {source.numPages} {source.numPages === 1 ? "página" : "páginas"} · clic en la primera
              y clic en la última para seleccionar el rango
            </p>
          </div>
        </button>

        <button
          onClick={onAddAll}
          className="flex shrink-0 items-center gap-1.5 rounded-md border border-sky-600 px-3 py-1.5 text-xs font-semibold text-sky-200 transition hover:bg-sky-600 hover:text-white"
        >
          <CheckSquare className="h-3.5 w-3.5" /> Añadir todo
        </button>

        {onRemove && (
          <button
            onClick={onRemove}
            className="shrink-0 rounded-md border border-slate-700 p-1.5 text-slate-400 transition hover:border-rose-500 hover:text-rose-400"
            title="Quitar archivo"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        )}
      </div>

      {selected.length > 0 && (
        <div className="flex items-center gap-2 border-b border-slate-800 bg-sky-500/10 px-3 py-2 text-xs">
          <MousePointerClick className="h-3.5 w-3.5 shrink-0 text-sky-300" />
          <span className="min-w-0 flex-1 truncate text-sky-200">
            {selected.length} {selected.length === 1 ? "página" : "páginas"} seleccionada(s):{" "}
            <span className="font-semibold text-white">
              {selected.length > 12
                ? `${selected[0]}–${selected[selected.length - 1]}`
                : selected.join(", ")}
            </span>
          </span>
          <button
            onClick={addSelected}
            className="shrink-0 rounded-md bg-sky-600 px-3 py-1 text-xs font-semibold text-white transition hover:bg-sky-500"
          >
            Añadir seleccionadas
          </button>
          <button
            onClick={clearSelection}
            className="shrink-0 rounded-md border border-slate-600 px-2 py-1 text-xs text-slate-300 transition hover:border-rose-500 hover:text-rose-400"
          >
            Limpiar
          </button>
        </div>
      )}

      {open && (
        <div className="flex flex-wrap gap-3 p-3 fadein">
          {selected.length === 0 && source.numPages > 1 && (
            <p className="w-full text-[11px] text-slate-500">
              Clic en la página de inicio y clic en la de fin: las del medio se seleccionan solas.
              Usa Ctrl+clic para páginas sueltas.
            </p>
          )}
          {pages.map((page) => (
            <PageThumb
              key={page}
              path={source.path}
              page={page}
              width={200}
              added={addedPages?.has(page)}
              selected={selected.includes(page)}
              onClick={(event) => handlePageClick(page, event)}
              title={`Página ${page} · clic para seleccionar rango`}
            />
          ))}
        </div>
      )}
    </section>
  );
}
