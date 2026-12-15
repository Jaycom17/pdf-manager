import { useMemo } from "react";
import { CheckSquare, ExternalLink, FileText, Square, X } from "lucide-react";
import { PdfFirstPageThumb } from "./PdfPreview";
import { PdfViewer } from "../workspace/PdfViewer";
import { formatBytes, type StagedFile } from "../lib/soportes-staging";
import { openInViewer } from "../lib/viewer";
import { Key, Lamp, Plate } from "./panel";

type Props = {
  files: StagedFile[];
  selected: Set<string>;
  onToggle: (path: string) => void;
  onSelectAll: (selected: boolean) => void;
  activePath: string | null;
  onActive: (path: string) => void;
  /** Sube cuando se vuelven a copiar los PDFs (para refrescar miniaturas). */
  version?: number;
};

export function SoportesFiles({
  files,
  selected,
  onToggle,
  onSelectAll,
  activePath,
  onActive,
  version = 0,
}: Props) {
  const active = useMemo(
    () => files.find((file) => file.path === activePath) ?? files[0] ?? null,
    [files, activePath],
  );
  const allSelected = files.length > 0 && files.every((file) => selected.has(file.path));

  if (files.length === 0) {
    return (
      <div className="well flex min-h-[220px] flex-col items-center justify-center gap-2 p-6 text-center">
        <FileText className="h-7 w-7 text-slate-600" />
        <Plate>Sin PDFs para mostrar</Plate>
        <p className="max-w-md text-xs text-slate-500">
          No hay soportes para esta factura en la carpeta de Venus. La factura
          electrónica, si existe, aparece arriba.
        </p>
      </div>
    );
  }

  return (
    <div className="grid min-h-0 gap-3 xl:h-[600px] xl:max-h-[70vh] xl:grid-cols-[minmax(260px,0.55fr)_minmax(0,1fr)]">
      <div className="flex min-h-0 flex-col gap-2">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] text-slate-400">
            {selected.size} de {files.length} archivo(s) marcados
          </span>
          <Key
            variant="ghost"
            size="sm"
            onClick={() => onSelectAll(!allSelected)}
          >
            {allSelected ? <X className="h-3.5 w-3.5" /> : <CheckSquare className="h-3.5 w-3.5" />}
            {allSelected ? "Ninguno" : "Todos"}
          </Key>
        </div>
        <div className="well max-h-[320px] min-h-0 space-y-2 overflow-y-auto p-2 xl:max-h-none xl:flex-1">
          {files.map((file) => {
            const marked = selected.has(file.path);
            const isActive = active?.path === file.path;
            return (
              <div
                key={file.path}
                className={[
                  "flex items-start gap-2.5 rounded-lg border p-2 transition",
                  isActive
                    ? "border-info-500/70 bg-info-950/30"
                    : "border-slate-800 bg-slate-900/40 hover:border-slate-700",
                ].join(" ")}
              >
                <button
                  type="button"
                  onClick={() => onToggle(file.path)}
                  className={[
                    "mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded border transition",
                    marked
                      ? "border-info-400 bg-info-500/20 text-info-200"
                      : "border-slate-600 text-transparent hover:border-slate-400",
                  ].join(" ")}
                  aria-label={marked ? "Quitar de la selección" : "Marcar archivo"}
                  title={marked ? "Quitar de la selección" : "Marcar archivo"}
                >
                  {marked ? <CheckSquare className="h-3.5 w-3.5" /> : <Square className="h-3.5 w-3.5" />}
                </button>
                <button
                  type="button"
                  onClick={() => onActive(file.path)}
                  className="min-w-0 flex-1 text-left"
                >
                  <div className="flex items-start gap-2">
                    <PdfFirstPageThumb
                      key={`${file.path}-${version}`}
                      path={file.path}
                      width={64}
                      version={version}
                    />
                    <div className="min-w-0">
                      <div className="truncate text-xs font-semibold text-slate-200" title={file.name}>
                        {file.name}
                      </div>
                      <div className="mt-1 text-[10px] text-slate-500">
                        {formatBytes(file.size)}
                      </div>
                      {file.source && (
                        <div
                          className="mt-1 line-clamp-2 break-all text-[9px] leading-relaxed text-slate-600"
                          title={file.source}
                        >
                          {file.source}
                        </div>
                      )}
                    </div>
                  </div>
                </button>
              </div>
            );
          })}
        </div>
      </div>

      <div className="flex h-[520px] min-h-0 flex-col overflow-hidden rounded-lg border border-slate-800 bg-slate-950/60 xl:h-auto">
        <div className="flex items-center gap-2 border-b border-slate-800 bg-slate-900/50 px-3 py-2">
          <Lamp tone={active ? "blue" : "idle"} size="sm" />
          <span className="min-w-0 flex-1 truncate plate text-slate-300" title={active?.name}>
            {active?.name ?? "Vista previa"}
          </span>
          {active && (
            <Key
              variant="ghost"
              size="sm"
              onClick={() => openInViewer([active.path])}
              title="Abrir en el visor de documentos"
            >
              <ExternalLink className="h-3.5 w-3.5" /> Visor
            </Key>
          )}
        </div>
        <div className="min-h-0 flex-1">
          {active ? (
            <PdfViewer
              key={`${active.path}-${version}`}
              path={active.path}
              active
              initialPage={1}
            />
          ) : (
            <div className="flex h-full items-center justify-center text-xs text-slate-500">
              Elige un archivo para verlo.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
