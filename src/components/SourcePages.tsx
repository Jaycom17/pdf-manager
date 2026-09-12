import { useState } from "react";
import { CheckSquare, ChevronDown, FileText, X } from "lucide-react";
import type { SourceDoc } from "../lib/types";
import { PageThumb } from "./PageThumb";

type SourcePagesProps = {
  source: SourceDoc;
  onAddPage: (page: number) => void;
  onAddAll: () => void;
  onRemove?: () => void;
  defaultOpen?: boolean;
};

export function SourcePages({
  source,
  onAddPage,
  onAddAll,
  onRemove,
  defaultOpen = true,
}: SourcePagesProps) {
  const [open, setOpen] = useState(defaultOpen);
  const pages = Array.from({ length: source.numPages }, (_, index) => index + 1);

  return (
    <section className="overflow-hidden rounded-lg border border-slate-800 bg-slate-900/40">
      <div className="flex items-center gap-3 border-b border-slate-800 bg-slate-900/80 px-3 py-2.5">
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
              {source.numPages} {source.numPages === 1 ? "página" : "páginas"} · clic para añadir
            </p>
          </div>
        </button>

        <button
          onClick={onAddAll}
          className="flex shrink-0 items-center gap-1.5 rounded-md bg-sky-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-sky-500"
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

      {open && (
        <div className="flex flex-wrap gap-3 p-3 fadein">
          {pages.map((page) => (
            <PageThumb
              key={page}
              path={source.path}
              page={page}
              onClick={() => onAddPage(page)}
              title={`Añadir página ${page}`}
            />
          ))}
        </div>
      )}
    </section>
  );
}
