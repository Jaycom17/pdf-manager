import { useEffect, useState } from "react";
import { FileText, Loader2, Save, X } from "lucide-react";
import { buildPdf, inspectPdf, type BuildItem } from "../lib/backend";
import { fileName, forgetPdf, uid } from "../lib/pdf";
import type { OutputItem } from "../lib/types";
import { OutputPanel } from "./OutputPanel";
import { Key, Lamp, Readout } from "./panel";

/**
 * Editor de páginas de un PDF: permite quitar páginas y reordenarlas
 * arrastrándolas. Al guardar se sobrescribe el archivo original.
 */
export function PdfPageEditor({
  path,
  title,
  onClose,
  onSaved,
}: {
  path: string;
  title?: string;
  onClose: () => void;
  onSaved?: (path: string, pages: number) => void;
}) {
  const [items, setItems] = useState<OutputItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [totalPages, setTotalPages] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError("");
    setItems([]);
    inspectPdf(path)
      .then((info) => {
        if (cancelled) return;
        setTotalPages(info.num_pages);
        setItems(
          Array.from({ length: info.num_pages }, (_, index) => ({
            uid: uid(),
            path,
            page: index + 1,
            sourceName: fileName(path),
          })),
        );
      })
      .catch((issue) => {
        if (!cancelled) setError(String(issue));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [path]);

  const save = async () => {
    if (items.length === 0) {
      setError("Debe quedar al menos una página.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const build: BuildItem[] = items.map((item) => ({ path: item.path, page: item.page }));
      await buildPdf(build, path);
      forgetPdf(path);
      onSaved?.(path, items.length);
      onClose();
    } catch (issue) {
      setError(String(issue));
      setBusy(false);
    }
  };

  const removed = totalPages - items.length;

  return (
    <div
      className="fixed inset-0 z-[88] flex items-center justify-center bg-slate-950/75 p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Editar páginas del PDF"
    >
      <div
        className="panel relay flex h-[88vh] w-full max-w-5xl flex-col overflow-hidden"
        onClick={(event) => event.stopPropagation()}
      >
        <header className="flex flex-wrap items-center gap-3 border-b border-slate-800 px-4 py-3">
          <FileText className="h-4 w-4 shrink-0 text-rose-400" />
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-semibold text-slate-100" title={path}>
              {title ?? fileName(path)}
            </p>
            <p className="text-xs text-slate-500">
              Arrastra las páginas para cambiar el orden y usa la × para quitarlas.
            </p>
          </div>
          <Readout
            value={items.length}
            label={items.length === 1 ? "página" : "páginas"}
            className={removed > 0 ? "text-amber-300" : undefined}
          />
          {removed > 0 && (
            <span className="text-[11px] text-amber-300">se quitarán {removed}</span>
          )}
          <Key variant="ghost" size="sm" onClick={onClose} aria-label="Cerrar">
            <X className="h-4 w-4" />
          </Key>
        </header>

        <div className="min-h-0 flex-1 overflow-hidden">
          {loading ? (
            <div className="flex h-full items-center justify-center gap-2 text-slate-400">
              <Loader2 className="spinner h-5 w-5 text-slate-600" />
              <span className="plate">Leyendo páginas…</span>
            </div>
          ) : error && items.length === 0 ? (
            <div className="flex h-full items-center justify-center px-6 text-center text-sm text-rose-300">
              {error}
            </div>
          ) : (
            <OutputPanel items={items} onChange={setItems} thumbWidth={150} />
          )}
        </div>

        <footer className="flex flex-wrap items-center gap-3 border-t border-slate-800 bg-slate-900/60 px-4 py-3">
          <div className="flex min-w-0 flex-1 items-center gap-2 text-xs">
            {error ? (
              <>
                <Lamp tone="red" size="sm" />
                <span className="text-rose-300">{error}</span>
              </>
            ) : (
              <>
                <Lamp tone={items.length ? "green" : "idle"} size="sm" />
                <span className="text-slate-400">
                  Original: {totalPages || "—"} {totalPages === 1 ? "página" : "páginas"}
                  {items.length !== totalPages ? ` · quedarán ${items.length}` : ""}.
                </span>
              </>
            )}
          </div>
          <Key variant="ghost" onClick={onClose} disabled={busy}>
            Cancelar
          </Key>
          <Key variant="primary" onClick={save} disabled={busy || loading || items.length === 0}>
            {busy ? <Loader2 className="spinner h-3.5 w-3.5" /> : <Save className="h-3.5 w-3.5" />}
            Guardar y reemplazar
          </Key>
        </footer>
      </div>
    </div>
  );
}
