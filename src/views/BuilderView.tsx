import { useCallback, useEffect, useMemo, useState } from "react";
import { openInViewer } from "../lib/viewer";
import { open } from "@tauri-apps/plugin-dialog";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import {
  FilePlus2,
  FolderOpen,
  Layers,
  Loader2,
  Scissors,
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
import { FieldLabel, Key, Lamp, StationTitle, Toast } from "../components/panel";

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
  const lamp =
    status.kind === "working"
      ? "amber"
      : status.kind === "ok"
        ? "green"
        : status.kind === "error"
          ? "red"
          : "idle";

  return (
    <div className="flex h-full min-h-0 flex-col">
      <StationTitle
        icon={mode === "merge" ? <Layers className="h-5 w-5" /> : <Scissors className="h-5 w-5" />}
        name={mode === "merge" ? "Unir PDFs" : "Separar / extraer páginas"}
        description={
          mode === "merge"
            ? "Elige en qué orden van las páginas de todos tus PDFs y genera uno solo."
            : "Elige qué páginas formarán el documento nuevo."
        }
        lamp={lamp}
      >
        {busy && <Loader2 className="spinner h-4 w-4 text-sky-400" />}
        {mode === "merge" && sources.length > 0 && (
          <Key
            onClick={quickMerge}
            disabled={busy}
            title="Añade todas las páginas de todos los PDFs en el orden actual y genera el PDF"
          >
            <Zap className="h-3.5 w-3.5 text-sky-400" /> Unir todo rápido
          </Key>
        )}
        <Key onClick={pickFiles}>
          <FilePlus2 className="h-3.5 w-3.5" />
          {mode === "merge" ? "Añadir PDFs" : "Abrir PDF"}
        </Key>
      </StationTitle>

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

            <aside className="panel flex w-80 shrink-0 overflow-hidden">
              <OutputPanel items={output} onChange={setOutput} />
            </aside>
          </div>
        )}
      </div>

      <footer className="panel-flat mt-3 shrink-0 px-4 py-3">
        <div className="flex flex-wrap items-end gap-3">
          <div className="w-52">
            <FieldLabel>Nombre del archivo</FieldLabel>
            <input
              value={name}
              onChange={(event) => {
                setName(event.target.value);
                setNameTouched(true);
              }}
              className="field"
            />
          </div>
          <div className="min-w-0 flex-1">
            <FieldLabel>Carpeta de destino</FieldLabel>
            <div className="flex items-center gap-2">
              <span
                className="min-w-0 flex-1 truncate rounded-lg border border-slate-800 bg-slate-950 px-2.5 py-2 text-xs text-slate-400"
                title={outputDir ?? undefined}
              >
                {outputDir ?? "Selecciona una carpeta (los archivos están en carpetas distintas)"}
              </span>
              <Key onClick={chooseDir}>
                <FolderOpen className="h-3.5 w-3.5" /> Cambiar
              </Key>
            </div>
          </div>
          <Key variant="primary" onClick={handleSave} disabled={!output.length} className="px-5 py-2.5 text-sm">
            {mode === "merge" ? "Unir y guardar" : "Guardar selección"}
          </Key>
        </div>

        <div className="mt-2.5 flex min-h-[22px] items-center gap-2 text-xs">
          <Lamp tone={lamp} size="sm" blink={status.kind === "working"} />
          {status.kind === "working" && <span className="text-slate-400">{status.message}</span>}
          {status.kind === "error" && <span className="text-rose-300">{status.message}</span>}
          {status.kind === "ok" && (
            <>
              <span className="text-emerald-300">{status.message}</span>
              <Key variant="ghost" size="sm" onClick={() => revealItemInDir(status.output)}>
                Abrir carpeta
              </Key>
              <Key variant="ghost" size="sm" onClick={() => openInViewer(status.output)}>
                Ver en el visor
              </Key>
            </>
          )}
          {status.kind === "idle" && (
            <span className="text-slate-500">
              {output.length
                ? `${output.length} página(s) listas para guardar.`
                : mode === "merge"
                  ? "Añade PDFs y elige las páginas para empezar."
                  : "Abre un PDF y elige las páginas para empezar."}
            </span>
          )}
        </div>
      </footer>

      {notice && <Toast tone="amber" message={notice} onClose={() => setNotice(null)} />}
    </div>
  );
}
