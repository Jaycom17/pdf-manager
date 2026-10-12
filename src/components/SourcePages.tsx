import { useState } from "react";
import type { MouseEvent } from "react";
import { CheckSquare, ChevronDown, FileText, MousePointerClick, X } from "lucide-react";
import type { SourceDoc } from "../lib/types";
import { PageThumb } from "./PageThumb";
import { Key, Lamp, Readout } from "./panel";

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

  const addedCount = addedPages?.size ?? 0;

  return (
    <section className="panel-flat overflow-hidden">
      <div className="flex flex-wrap items-center gap-3 border-b border-slate-800 bg-slate-900/60 px-3 py-2.5">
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
            <p className="text-xs text-slate-500">
              {source.numPages} {source.numPages === 1 ? "página" : "páginas"}
            </p>
          </div>
        </button>

        <Readout
          value={`${addedCount}/${source.numPages}`}
          label="en salida"
          className={addedCount > 0 ? "text-emerald-300" : undefined}
        />

        <Key variant="ghost" size="sm" onClick={onAddAll} title="Añadir todas las páginas de este archivo">
          <CheckSquare className="h-3.5 w-3.5" /> Añadir todo
        </Key>

        {onRemove && (
          <Key variant="ghost" size="sm" onClick={onRemove} title="Quitar archivo">
            <X className="h-3.5 w-3.5" />
          </Key>
        )}
      </div>

      {open && source.numPages > 1 && selected.length === 0 && (
        <div className="flex items-center gap-2 border-b border-slate-800/70 bg-slate-950/40 px-3 py-2">
          <Lamp tone="blue" size="sm" />
          <p className="text-[11px] text-slate-400">
            <span className="plate mr-1 text-slate-500">Paso 1</span> clic en la página de inicio.{" "}
            <span className="plate mr-1 text-slate-500">Paso 2</span> clic en la de fin: las del
            medio se seleccionan solas. Usa Ctrl+clic para páginas sueltas.
          </p>
        </div>
      )}

      {selected.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 border-b border-slate-800 bg-sky-900/30 px-3 py-2 text-xs">
          <MousePointerClick className="h-3.5 w-3.5 shrink-0 text-sky-300" />
          <span className="min-w-0 flex-1 truncate text-sky-100">
            {selected.length} {selected.length === 1 ? "página seleccionada" : "páginas seleccionadas"}:{" "}
            <span className="font-semibold text-white">
              {selected.length > 12
                ? `${selected[0]}–${selected[selected.length - 1]}`
                : selected.join(", ")}
            </span>
          </span>
          <Key size="sm" onClick={addSelected}>
            Añadir seleccionadas
          </Key>
          <Key variant="ghost" size="sm" onClick={clearSelection}>
            Limpiar
          </Key>
        </div>
      )}

      {open && (
        <div className="fadein flex flex-wrap gap-3 p-3">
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
