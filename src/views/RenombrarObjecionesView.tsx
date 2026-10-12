import { useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import {
  AlertTriangle,
  FilePenLine,
  FolderOpen,
  Loader2,
  Play,
  RefreshCw,
  Trash2,
} from "lucide-react";
import { renameFile } from "../lib/backend";
import { listPdfs } from "../lib/nuevaeps";
import { fileName } from "../lib/pdf";
import {
  isPending,
  planObjeciones,
  type ObjecionPlanItem,
  type ObjecionStatus,
} from "../lib/objeciones";
import { Key, Lamp, Meter, Plate, Readout, StationTitle } from "../components/panel";

type Status =
  | { kind: "idle" }
  | { kind: "working"; message: string }
  | { kind: "ok"; message: string }
  | { kind: "error"; message: string };

const STATUS_META: Record<ObjecionStatus, { label: string; tone: "green" | "amber" | "red" | "blue" | "idle" }> = {
  ok: { label: "Listo", tone: "green" },
  renamed: { label: "Renombrado", tone: "green" },
  already: { label: "Ya tiene el nombre", tone: "blue" },
  conflict: { label: "Conflicto", tone: "amber" },
  not: { label: "No es objeción", tone: "idle" },
  "no-factura": { label: "Sin factura", tone: "amber" },
  multiple: { label: "Varias facturas", tone: "amber" },
  error: { label: "Error", tone: "red" },
};

export function RenombrarObjecionesView() {
  const [dir, setDir] = useState("");
  const [rows, setRows] = useState<ObjecionPlanItem[]>([]);
  const [status, setStatus] = useState<Status>({ kind: "idle" });
  const [busy, setBusy] = useState(false);
  const [analyzing, setAnalyzing] = useState(false);
  const [progress, setProgress] = useState({ done: 0, total: 0 });

  const pending = rows.filter(isPending);
  const renamed = rows.filter((row) => row.status === "renamed");
  const skipped = rows.filter((row) =>
    ["not", "no-factura", "multiple", "conflict", "error", "already"].includes(row.status),
  );
  const objeciones = rows.filter((row) => row.status !== "not");

  async function analyze(folder: string) {
    setAnalyzing(true);
    setStatus({ kind: "working", message: "Analizando PDFs…" });
    setProgress({ done: 0, total: 0 });
    try {
      const files = await listPdfs(folder);
      setProgress({ done: 0, total: files.length });
      const plan = await planObjeciones(files, (done, total) => setProgress({ done, total }));
      setRows(plan);
      const listas = plan.filter(isPending).length;
      setStatus({
        kind: "ok",
        message: `${listas} listo(s) para renombrar de ${plan.length} PDF(s).`,
      });
    } catch (error) {
      setRows([]);
      setStatus({ kind: "error", message: String(error) });
    } finally {
      setAnalyzing(false);
    }
  }

  async function browseDir() {
    const selected = await open({
      directory: true,
      multiple: false,
      title: "Elegir carpeta con los PDFs de objeción",
    });
    if (typeof selected !== "string") return;
    setDir(selected);
    await analyze(selected);
  }

  async function refresh() {
    if (!dir) return;
    await analyze(dir);
  }

  async function renameAll() {
    const queue = rows.filter(isPending);
    if (queue.length === 0) return;
    setBusy(true);
    setProgress({ done: 0, total: queue.length });
    setStatus({ kind: "working", message: `Renombrando ${queue.length} archivo(s)…` });
    let ok = 0;
    let failed = 0;

    for (let index = 0; index < queue.length; index += 1) {
      const item = queue[index];
      if (!item.targetPath) continue;
      try {
        const finalPath = await renameFile(item.path, item.targetPath);
        ok += 1;
        setRows((prev) =>
          prev.map((row) =>
            row.path === item.path
              ? {
                  ...row,
                  path: finalPath,
                  name: fileName(finalPath),
                  status: "renamed",
                  message: "Renombrado",
                }
              : row,
          ),
        );
      } catch (error) {
        failed += 1;
        setRows((prev) =>
          prev.map((row) =>
            row.path === item.path ? { ...row, status: "error", message: String(error) } : row,
          ),
        );
      }
      setProgress({ done: index + 1, total: queue.length });
    }

    setBusy(false);
    setStatus({
      kind: failed > 0 ? "error" : "ok",
      message:
        failed > 0
          ? `${ok} renombrado(s), ${failed} con fallas.`
          : `${ok} archivo(s) renombrado(s) con «-T».`,
    });
  }

  const lamp =
    busy || analyzing
      ? "amber"
      : status.kind === "ok"
        ? "green"
        : status.kind === "error"
          ? "red"
          : "idle";

  return (
    <div className="flex h-full min-h-0 flex-col">
      <StationTitle
        icon={<FilePenLine className="h-5 w-5" />}
        name="Renombrar objeciones"
        description="Detecta el trámite de objeción y lo renombra a factura-T"
        lamp={lamp}
      >
        {dir && (
          <Key onClick={refresh} disabled={busy || analyzing} title="Volver a analizar la carpeta">
            <RefreshCw className="h-3.5 w-3.5" /> Analizar
          </Key>
        )}
      </StationTitle>

      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
        <section className="panel p-4">
          <div className="mb-3 flex items-center gap-2">
            <Lamp tone="blue" size="sm" />
            <Plate>1 · Carpeta con los PDFs descargados</Plate>
          </div>
          <p className="mb-3 text-xs text-slate-400">
            Cada PDF debe ser un único trámite de objeción (contiene «TRAMITE DE OBJECIÓN» y la
            línea «FACTURA:»). Se renombra a <span className="font-mono text-sky-300">
              SJP0000000000-T.pdf
            </span>{" "}
            en la misma carpeta.
          </p>
          <div className="flex flex-wrap items-center gap-3">
            <Key onClick={browseDir} disabled={busy || analyzing}>
              <FolderOpen className="h-3.5 w-3.5" /> Elegir carpeta
            </Key>
            {dir && (
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <Readout value={rows.length} label="PDFs" />
                <span
                  className="well max-w-full truncate px-2 py-1 font-mono text-[11px] text-slate-300"
                  title={dir}
                >
                  {dir}
                </span>
              </div>
            )}
          </div>
        </section>

        {analyzing && (
          <section className="panel fadein px-4 py-3">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <span className="flex items-center gap-2">
                <Lamp tone="amber" size="sm" blink />
                <Plate>
                  Analizando {progress.done}/{progress.total || "…"}
                </Plate>
              </span>
              <span className="text-[11px] text-slate-500">
                Se aplica OCR solo cuando la página no trae texto.
              </span>
            </div>
            <Meter value={progress.done} total={progress.total || 1} tone="amber" />
          </section>
        )}

        {status.kind === "error" && (
          <div className="panel-flat overflow-hidden">
            <div className="hazard h-1.5 w-full" aria-hidden="true" />
            <div className="flex items-start gap-2 px-3.5 py-2.5 text-sm text-rose-200">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{status.message}</span>
            </div>
          </div>
        )}

        {rows.length > 0 && !analyzing && (
          <section className="panel fadein p-4">
            <div className="mb-3 flex flex-wrap items-center gap-3 text-sm">
              <div className="flex items-center gap-2">
                <Lamp tone="blue" size="sm" />
                <h2 className="plate-lg text-slate-100">Vista previa</h2>
              </div>
              <Readout value={objeciones.length} label="objeciones" />
              <Readout value={pending.length} label="por renombrar" />
              {renamed.length > 0 && (
                <span className="flex items-center gap-1.5 rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-xs font-bold text-emerald-300">
                  <Lamp tone="green" size="sm" />
                  {renamed.length} renombrado(s)
                </span>
              )}
              {skipped.length > 0 && (
                <span className="flex items-center gap-1.5 rounded-full bg-amber-500/15 px-2.5 py-0.5 text-xs font-bold text-amber-300">
                  <Lamp tone="amber" size="sm" />
                  {skipped.length} omitido(s)
                </span>
              )}
            </div>

            <div className="well max-h-[520px] overflow-auto">
              <table className="w-full border-collapse text-[13px]">
                <thead>
                  <tr>
                    {["Archivo", "Factura", "Nuevo nombre", "Estado"].map((header) => (
                      <th
                        key={header}
                        className="plate sticky top-0 z-[1] whitespace-nowrap border-b border-slate-800 bg-slate-900/95 px-3 py-2 text-left text-[10px] text-slate-400"
                      >
                        {header}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => {
                    const meta = STATUS_META[row.status];
                    return (
                      <tr
                        key={row.path}
                        className="border-b border-slate-800/60 transition hover:bg-slate-800/40"
                      >
                        <td
                          className="max-w-[280px] truncate px-3 py-2 font-mono text-slate-200"
                          title={row.path}
                        >
                          {row.name}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2 font-mono text-sky-300">
                          {row.factura ?? "—"}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2 font-mono text-slate-400">
                          {row.targetName ?? "—"}
                        </td>
                        <td className="px-3 py-2">
                          <span
                            className="flex items-center gap-1.5 whitespace-nowrap text-xs"
                            title={row.message}
                          >
                            <Lamp tone={meta.tone} size="sm" />
                            <span className="text-slate-300">{meta.label}</span>
                            {row.usedOcr && (
                              <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-400">
                                OCR
                              </span>
                            )}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {skipped.length > 0 && (
              <div className="panel-flat mt-3 overflow-hidden">
                <div className="hazard h-1.5 w-full" aria-hidden="true" />
                <div className="p-3">
                  <p className="mb-2 flex items-center gap-2 text-[11px] font-semibold text-amber-300">
                    <Lamp tone="amber" size="sm" />
                    Archivos que no se renombrarán:
                  </p>
                  <ul className="space-y-1 text-[11px] text-amber-100/80">
                    {skipped.map((row) => (
                      <li key={row.path} className="flex items-start gap-2">
                        <span className="font-mono text-amber-200">{row.name}</span>
                        <span className="text-slate-400">— {row.message}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            )}
          </section>
        )}
      </div>

      <footer className="panel-flat mt-3 shrink-0 px-4 py-3">
        <div className="flex items-center justify-between gap-3">
          <div className="flex min-h-[20px] items-center gap-2 text-xs">
            <Lamp tone={lamp} size="sm" blink={busy || analyzing} />
            {status.kind === "working" && <span className="text-slate-400">{status.message}</span>}
            {status.kind === "error" && <span className="text-rose-300">{status.message}</span>}
            {status.kind === "ok" && (
              <>
                <span className="text-emerald-300">{status.message}</span>
                {dir && (
                  <Key variant="ghost" size="sm" onClick={() => revealItemInDir(dir)}>
                    Abrir carpeta
                  </Key>
                )}
              </>
            )}
            {status.kind === "idle" && (
              <span className="text-slate-500">
                {rows.length > 0
                  ? `${pending.length} archivo(s) listos para renombrar.`
                  : dir
                    ? "Carpeta lista. Pulsa Analizar."
                    : "Elige la carpeta con los PDFs descargados."}
              </span>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {rows.length > 0 && !busy && (
              <Key
                variant="ghost"
                onClick={() => {
                  setRows([]);
                  setStatus({ kind: "idle" });
                }}
              >
                <Trash2 className="h-3.5 w-3.5" /> Limpiar
              </Key>
            )}
            <Key
              variant="primary"
              onClick={renameAll}
              disabled={busy || analyzing || pending.length === 0}
            >
              {busy ? <Loader2 className="spinner h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
              {busy ? "Renombrando…" : `Renombrar ${pending.length || ""}`.trim()}
            </Key>
          </div>
        </div>
      </footer>
    </div>
  );
}
