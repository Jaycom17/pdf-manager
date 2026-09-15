import { useCallback, useEffect, useMemo, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import {
  AlertTriangle,
  CheckCircle2,
  FilePlus2,
  FolderOpen,
  Layers,
  Loader2,
  Scissors,
  X,
  Zap,
} from "lucide-react";
import {
  buildPdf,
  defaultOutputDir,
  inspectPdf,
  uniqueOutputPath,
  type BuildItem,
} from "../lib/backend";
import { useNativeDragDrop } from "../lib/hooks";
import { extension, fileName, fileStem, uid } from "../lib/pdf";
import type { OutputItem, SourceDoc } from "../lib/types";
import { DropZone } from "../components/DropZone";
import { OutputPanel } from "../components/OutputPanel";
import { SourcePages } from "../components/SourcePages";

type Mode = "merge" | "split";

type Status =
  | { kind: "idle" }
  | { kind: "working"; message: string }
  | { kind: "ok"; message: string; output: string }
  | { kind: "error"; message: string };

export function BuilderView({ mode }: { mode: Mode }) {
  const [sources, setSources] = useState<SourceDoc[]>([]);
  const [output, setOutput] = useState<OutputItem[]>([]);
  const [detectedDir, setDetectedDir] = useState<string | null>(null);
  const [manualDir, setManualDir] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [nameTouched, setNameTouched] = useState(false);
  const [status, setStatus] = useState<Status>({ kind: "idle" });
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const defaultName = useMemo(() => {
    if (mode === "split") {
      const base = sources[0] ? fileStem(sources[0].name) : "seleccion";
      return `${base} (selección)`;
    }
    return "documento-unido";
  }, [mode, sources]);

  const addedBySource = useMemo(() => {
    const map = new Map<string, Set<number>>();
    for (const item of output) {
      let set = map.get(item.path);
      if (!set) {
        set = new Set<number>();
        map.set(item.path, set);
      }
      set.add(item.page);
    }
    return map;
  }, [output]);

  useEffect(() => {
    if (!nameTouched) setName(defaultName);
  }, [defaultName, nameTouched]);

  useEffect(() => {
    let cancelled = false;
    if (!sources.length) {
      setDetectedDir(null);
      return;
    }
    defaultOutputDir(sources.map((source) => source.path))
      .then((dir) => {
        if (!cancelled) setDetectedDir(dir);
      })
      .catch(() => {
        if (!cancelled) setDetectedDir(null);
      });
    return () => {
      cancelled = true;
    };
  }, [sources]);

  const addPaths = useCallback(
    async (paths: string[]) => {
      const pdfs = paths.filter((path) => extension(path) === "pdf");
      if (pdfs.length !== paths.length) {
        setNotice(`${paths.length - pdfs.length} archivo(s) ignorado(s) por no ser PDF.`);
      }
      if (!pdfs.length) return;
      setBusy(true);
      setStatus({ kind: "idle" });

      const loaded: SourceDoc[] = [];
      for (const path of pdfs) {
        try {
          const info = await inspectPdf(path);
          loaded.push({
            id: uid(),
            path,
            name: fileName(path),
            numPages: info.num_pages,
            title: info.title,
          });
        } catch (error) {
          setNotice(`No se pudo abrir «${fileName(path)}»: ${String(error)}`);
        }
      }
      setBusy(false);
      if (!loaded.length) return;

      if (mode === "split") {
        setSources([loaded[0]]);
        setOutput([]);
        return;
      }

      const existing = new Set(sources.map((source) => source.path));
      const fresh = loaded.filter((source) => !existing.has(source.path));
      if (!fresh.length) {
        setNotice("Ese PDF ya está añadido.");
        return;
      }
      setSources([...sources, ...fresh]);
    },
    [mode, sources],
  );

  const isOver = useNativeDragDrop(addPaths);

  const pickFiles = async () => {
    const selected = await open({
      multiple: mode === "merge",
      title: "Seleccionar PDF",
      filters: [{ name: "PDF", extensions: ["pdf"] }],
    });
    if (!selected) return;
    await addPaths(Array.isArray(selected) ? selected : [selected]);
  };

  const addPages = (source: SourceDoc, pages: number[]) => {
    const existing = new Set(output.map((item) => `${item.path}#${item.page}`));
    const fresh: OutputItem[] = [];
    for (const page of pages) {
      const key = `${source.path}#${page}`;
      if (existing.has(key)) continue;
      existing.add(key);
      fresh.push({ uid: uid(), path: source.path, page, sourceName: source.name });
    }
    const duplicates = pages.length - fresh.length;
    if (fresh.length > 0) {
      setOutput((prev) => [...prev, ...fresh]);
      setStatus({ kind: "idle" });
    }
    if (duplicates > 0) {
      setNotice(
        duplicates === 1
          ? "Esa página ya estaba añadida."
          : `${duplicates} páginas ya estaban añadidas.`,
      );
    }
  };

  const addAll = (source: SourceDoc) =>
    addPages(
      source,
      Array.from({ length: source.numPages }, (_, index) => index + 1),
    );

  const quickMerge = async () => {
    const existing = new Set(output.map((item) => `${item.path}#${item.page}`));
    const fresh: OutputItem[] = [];
    for (const source of sources) {
      for (let page = 1; page <= source.numPages; page += 1) {
        const key = `${source.path}#${page}`;
        if (existing.has(key)) continue;
        existing.add(key);
        fresh.push({ uid: uid(), path: source.path, page, sourceName: source.name });
      }
    }
    const all = fresh.length > 0 ? [...output, ...fresh] : output;
    if (fresh.length > 0) setOutput(all);
    if (all.length === 0) return;

    const dir = manualDir ?? detectedDir;
    if (!dir) {
      setStatus({ kind: "idle" });
      setNotice("Elige una carpeta de destino para unir todo de una vez.");
      return;
    }

    setStatus({ kind: "working", message: "Uniendo todo…" });
    try {
      const clean = name.trim().replace(/\.pdf$/i, "") || defaultName;
      const fullPath = await uniqueOutputPath(dir, `${clean}.pdf`);
      const items: BuildItem[] = all.map((item) => ({ path: item.path, page: item.page }));
      await buildPdf(items, fullPath);
      setStatus({ kind: "ok", message: "PDF creado correctamente.", output: fullPath });
    } catch (error) {
      setStatus({ kind: "error", message: String(error) });
    }
  };

  const removeSource = (id: string) => {
    const source = sources.find((item) => item.id === id);
    if (!source) return;
    setSources(sources.filter((item) => item.id !== id));
    setOutput((prev) => prev.filter((item) => item.path !== source.path));
  };

  const chooseDir = async () => {
    const selected = await open({
      directory: true,
      multiple: false,
      title: "Elegir carpeta de destino",
    });
    if (typeof selected === "string") {
      setManualDir(selected);
      setStatus({ kind: "idle" });
    }
  };

  const handleSave = async () => {
    if (!output.length) {
      setStatus({ kind: "error", message: "Añade al menos una página." });
      return;
    }
    const dir = manualDir ?? detectedDir;
    if (!dir) {
      setStatus({ kind: "error", message: "Elige una carpeta de destino." });
      return;
    }
    setStatus({ kind: "working", message: "Generando PDF…" });
    try {
      const clean = name.trim().replace(/\.pdf$/i, "") || defaultName;
      const fullPath = await uniqueOutputPath(dir, `${clean}.pdf`);
      const items: BuildItem[] = output.map((item) => ({ path: item.path, page: item.page }));
      await buildPdf(items, fullPath);
      setStatus({ kind: "ok", message: "PDF creado correctamente.", output: fullPath });
    } catch (error) {
      setStatus({ kind: "error", message: String(error) });
    }
  };

  const outputDir = manualDir ?? detectedDir;

  return (
    <div
      className={[
        "flex h-full min-h-0 flex-col rounded-xl transition",
        isOver ? "ring-2 ring-sky-400/80" : "",
      ].join(" ")}
    >
      <div className="flex items-center justify-between gap-2 border-b border-slate-800 px-4 py-2">
        <div className="flex items-center gap-2 text-sm text-slate-300">
          {mode === "merge" ? (
            <Layers className="h-4 w-4 text-sky-400" />
          ) : (
            <Scissors className="h-4 w-4 text-sky-400" />
          )}
          <span className="font-medium">
            {mode === "merge" ? "Unir PDFs" : "Separar / extraer páginas"}
          </span>
          {mode === "merge" && sources.length > 0 && (
            <span className="text-xs text-slate-500">
              · {sources.length} archivo(s) abiertos en orden
            </span>
          )}
        </div>
        <div className="flex items-center gap-2">
          {busy && <Loader2 className="h-4 w-4 animate-spin text-sky-400" />}
          {mode === "merge" && sources.length > 0 && (
            <button
              onClick={quickMerge}
              disabled={busy}
              title="Añade todas las páginas de todos los PDFs en el orden actual y genera el PDF"
              className="flex items-center gap-1.5 rounded-md bg-sky-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-sky-500 disabled:cursor-not-allowed disabled:bg-slate-700 disabled:text-slate-400"
            >
              <Zap className="h-3.5 w-3.5" /> Unir todo rápido
            </button>
          )}
          <button
            onClick={pickFiles}
            className="flex items-center gap-1.5 rounded-md border border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:border-sky-500 hover:text-white"
          >
            <FilePlus2 className="h-3.5 w-3.5" />
            {mode === "merge" ? "Añadir PDFs" : "Abrir PDF"}
          </button>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-hidden p-3">
        {sources.length === 0 ? (
          <DropZone
            active={isOver}
            onClick={pickFiles}
            title="Arrastra aquí tus PDFs"
            subtitle={
              mode === "merge"
                ? "Suelta uno o varios PDFs: aparecerán desplegados uno debajo de otro. Haz clic en la página de inicio y en la de fin para seleccionar el rango y añadirlo de una vez."
                : "Suelta un PDF para elegir qué páginas formarán el nuevo documento."
            }
          />
        ) : (
          <div className="flex h-full min-h-0 gap-3">
            <main className="min-h-0 flex-1 space-y-3 overflow-y-auto pr-1">
              {sources.map((source) => (
                <SourcePages
                  key={source.id}
                  source={source}
                  onAddPages={(pages) => addPages(source, pages)}
                  onAddAll={() => addAll(source)}
                  addedPages={addedBySource.get(source.path)}
                  onRemove={mode === "merge" ? () => removeSource(source.id) : undefined}
                />
              ))}
            </main>

            <aside className="flex w-80 shrink-0 overflow-hidden rounded-lg border border-slate-800 bg-slate-900/60">
              <OutputPanel items={output} onChange={setOutput} />
            </aside>
          </div>
        )}
      </div>

      <footer className="border-t border-slate-800 bg-slate-900/70 px-4 py-3">
        <div className="flex flex-wrap items-end gap-3">
          <div className="w-52">
            <label className="mb-1 block text-[11px] font-medium text-slate-400">
              Nombre del archivo
            </label>
            <input
              value={name}
              onChange={(event) => {
                setName(event.target.value);
                setNameTouched(true);
              }}
              className="w-full rounded-md border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-sm text-slate-100 outline-none focus:border-sky-500"
            />
          </div>
          <div className="min-w-0 flex-1">
            <label className="mb-1 block text-[11px] font-medium text-slate-400">
              Carpeta de destino
            </label>
            <div className="flex items-center gap-2">
              <span
                className="min-w-0 flex-1 truncate rounded-md border border-slate-800 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-400"
                title={outputDir ?? undefined}
              >
                {outputDir ?? "Selecciona una carpeta (los archivos están en carpetas distintas)"}
              </span>
              <button
                onClick={chooseDir}
                className="flex items-center gap-1.5 rounded-md border border-slate-700 px-2.5 py-1.5 text-xs text-slate-200 transition hover:border-sky-500"
              >
                <FolderOpen className="h-3.5 w-3.5" /> Cambiar
              </button>
            </div>
          </div>
          <button
            onClick={handleSave}
            disabled={!output.length}
            className="flex items-center gap-2 rounded-md bg-sky-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-sky-500 disabled:cursor-not-allowed disabled:bg-slate-700 disabled:text-slate-400"
          >
            {mode === "merge" ? "Unir y guardar" : "Guardar selección"}
          </button>
        </div>

        <div className="mt-2 flex min-h-[20px] items-center gap-2 text-xs">
          {status.kind === "working" && (
            <>
              <Loader2 className="h-3.5 w-3.5 animate-spin text-sky-400" />
              <span className="text-slate-400">{status.message}</span>
            </>
          )}
          {status.kind === "error" && (
            <>
              <AlertTriangle className="h-3.5 w-3.5 text-rose-400" />
              <span className="text-rose-300">{status.message}</span>
            </>
          )}
          {status.kind === "ok" && (
            <>
              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
              <span className="text-emerald-300">{status.message}</span>
              <button
                onClick={() => revealItemInDir(status.output)}
                className="rounded border border-emerald-700 px-2 py-0.5 text-emerald-300 transition hover:bg-emerald-900/40"
              >
                Abrir carpeta
              </button>
            </>
          )}
        </div>
      </footer>

      {notice && (
        <div className="fadein fixed bottom-4 right-4 z-50 flex max-w-sm items-start gap-2 rounded-lg border border-amber-700/60 bg-amber-950/90 px-3 py-2 text-xs text-amber-200 shadow-xl">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span className="flex-1">{notice}</span>
          <button onClick={() => setNotice(null)} className="text-amber-300 hover:text-white">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}
    </div>
  );
}
