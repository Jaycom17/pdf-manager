import { useCallback, useEffect, useMemo, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import {
  AlertTriangle,
  CheckCircle2,
  FileCode2,
  FileSpreadsheet,
  FileText,
  FileType2,
  FilePlus2,
  FolderOpen,
  Image as ImageIcon,
  Loader2,
  Play,
  Trash2,
  X,
} from "lucide-react";
import { convertFiles, defaultOutputDir, type ConvertProgress, type ConvertResult, type Deps } from "../lib/backend";
import { useNativeDragDrop } from "../lib/hooks";
import { extension, fileName, uid } from "../lib/pdf";
import { DropZone } from "../components/DropZone";

type FileKind = "pdf" | "office" | "image" | "text" | "unsupported";

type FileItem = {
  uid: string;
  path: string;
  name: string;
  ext: string;
  kind: FileKind;
};

const OFFICE_EXTS = [
  "doc",
  "docx",
  "odt",
  "rtf",
  "xls",
  "xlsx",
  "ods",
  "ppt",
  "pptx",
  "odp",
  "html",
  "htm",
];

const IMAGE_EXTS = [
  "jpg",
  "jpeg",
  "jpe",
  "png",
  "gif",
  "webp",
  "bmp",
  "tif",
  "tiff",
  "ico",
  "tga",
  "pnm",
  "ppm",
  "pgm",
  "pbm",
  "dds",
  "hdr",
  "exr",
  "qoi",
  "ff",
];

const TEXT_EXTS = [
  "txt",
  "text",
  "csv",
  "tsv",
  "json",
  "jsonl",
  "ndjson",
  "xml",
  "yaml",
  "yml",
  "toml",
  "ini",
  "cfg",
  "conf",
  "log",
  "md",
  "markdown",
  "rst",
  "tex",
  "sql",
  "sh",
  "bash",
  "bat",
  "ps1",
  "rs",
  "py",
  "js",
  "ts",
  "tsx",
  "jsx",
  "java",
  "kt",
  "c",
  "h",
  "cpp",
  "hpp",
  "cs",
  "go",
  "rb",
  "php",
  "swift",
  "lua",
  "css",
  "scss",
  "vue",
  "svelte",
  "dart",
];

function kindOf(path: string): FileKind {
  const ext = extension(path);
  if (ext === "pdf") return "pdf";
  if (OFFICE_EXTS.includes(ext)) return "office";
  if (IMAGE_EXTS.includes(ext)) return "image";
  if (TEXT_EXTS.includes(ext)) return "text";
  return "unsupported";
}

function KindIcon({ kind }: { kind: FileKind }) {
  if (kind === "office") return <FileSpreadsheet className="h-4 w-4 text-emerald-400" />;
  if (kind === "pdf") return <FileType2 className="h-4 w-4 text-rose-400" />;
  if (kind === "image") return <ImageIcon className="h-4 w-4 text-fuchsia-400" />;
  if (kind === "text") return <FileCode2 className="h-4 w-4 text-sky-400" />;
  return <FileText className="h-4 w-4 text-slate-500" />;
}

export function ConvertView({ deps }: { deps: Deps | null }) {
  const [files, setFiles] = useState<FileItem[]>([]);
  const [results, setResults] = useState<Record<string, ConvertResult>>({});
  const [detectedDir, setDetectedDir] = useState<string | null>(null);
  const [manualDir, setManualDir] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<ConvertProgress | null>(null);
  const [error, setError] = useState<string | null>(null);

  const addPaths = useCallback((paths: string[]) => {
    setFiles((prev) => {
      const existing = new Set(prev.map((file) => file.path));
      const additions = paths
        .filter((path) => !existing.has(path))
        .map((path) => ({
          uid: uid(),
          path,
          name: fileName(path),
          ext: extension(path),
          kind: kindOf(path),
        }));
      return [...prev, ...additions];
    });
    setError(null);
  }, []);

  const isOver = useNativeDragDrop(addPaths);

  useEffect(() => {
    if (!files.length) {
      setDetectedDir(null);
      return;
    }
    let cancelled = false;
    defaultOutputDir(files.map((file) => file.path))
      .then((dir) => {
        if (!cancelled) setDetectedDir(dir);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [files]);

  const hasOffice = useMemo(() => files.some((file) => file.kind === "office"), [files]);
  const nativeFallback = hasOffice && deps !== null && !deps.libreoffice;
  const outputDir = manualDir ?? detectedDir;

  const pickFiles = async () => {
    const selected = await open({ multiple: true, title: "Seleccionar archivos" });
    if (!selected) return;
    addPaths(Array.isArray(selected) ? selected : [selected]);
  };

  const chooseDir = async () => {
    const selected = await open({ directory: true, multiple: false, title: "Elegir carpeta de destino" });
    if (typeof selected === "string") setManualDir(selected);
  };

  const handleConvert = async () => {
    if (!files.length) return;
    if (!outputDir) {
      setError("Los archivos están en carpetas distintas: elige una carpeta de destino.");
      return;
    }
    setBusy(true);
    setProgress(null);
    setError(null);
    try {
      const outcome = await convertFiles(
        files.map((file) => file.path),
        outputDir,
        (message) => setProgress(message),
      );
      const map: Record<string, ConvertResult> = {};
      for (const result of outcome) map[result.input] = result;
      setResults(map);
    } catch (caught) {
      setError(String(caught));
    } finally {
      setBusy(false);
      setProgress(null);
    }
  };

  const summary = useMemo(() => {
    const values = Object.values(results);
    return { ok: values.filter((result) => result.ok).length, failed: values.filter((r) => !r.ok).length };
  }, [results]);

  return (
    <div
      className={[
        "flex h-full min-h-0 flex-col rounded-xl transition",
        isOver ? "ring-2 ring-sky-400/80" : "",
      ].join(" ")}
    >
      <div className="flex items-center justify-between gap-2 border-b border-slate-800 px-4 py-2">
        <div className="flex items-center gap-2 text-sm text-slate-300">
          <FilePlus2 className="h-4 w-4 text-sky-400" />
          <span className="font-medium">Convertir a PDF</span>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={pickFiles}
            className="flex items-center gap-1.5 rounded-md border border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:border-sky-500 hover:text-white"
          >
            <FilePlus2 className="h-3.5 w-3.5" /> Añadir archivos
          </button>
          <button
            onClick={handleConvert}
            disabled={!files.length || busy}
            className="flex items-center gap-1.5 rounded-md bg-sky-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-sky-500 disabled:cursor-not-allowed disabled:bg-slate-700 disabled:text-slate-400"
          >
            {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5" />}
            {busy && progress ? `Convirtiendo ${progress.index + 1}/${progress.total}…` : "Convertir todo"}
          </button>
        </div>
      </div>

      {nativeFallback && (
        <div className="mx-3 mt-3 flex items-start gap-2 rounded-lg border border-sky-700/60 bg-sky-950/40 px-3 py-2 text-xs text-sky-200">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>
            No se detectó <b>LibreOffice</b>. Word, Excel y PowerPoint se convertirán con el motor
            interno (o con Microsoft Office si está instalado): se conservará el texto, las tablas y
            las imágenes, aunque el diseño puede variar.
          </span>
        </div>
      )}

      <div className="min-h-0 flex-1 overflow-hidden p-3">
        {files.length === 0 ? (
          <DropZone
            active={isOver}
            onClick={pickFiles}
            title="Arrastra aquí cualquier archivo"
            subtitle="Imágenes (JPG, PNG, WEBP…), Word, Excel, PowerPoint, TXT, CSV, JSON, XML y prácticamente cualquier archivo de texto se convertirá a PDF."
          />
        ) : (
          <div className="flex h-full flex-col gap-2">
            <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border border-slate-800 bg-slate-900/40">
              <div className="flex items-center justify-between border-b border-slate-800 px-3 py-2 text-xs text-slate-400">
                <span>
                  {files.length} archivo(s)
                  {Object.keys(results).length > 0 && (
                    <span className="ml-2">
                      · <span className="text-emerald-400">{summary.ok} correctos</span>
                      {summary.failed > 0 && (
                        <span className="text-rose-400"> · {summary.failed} con error</span>
                      )}
                    </span>
                  )}
                </span>
                <button
                  onClick={() => {
                    setFiles([]);
                    setResults({});
                    setManualDir(null);
                  }}
                  className="flex items-center gap-1 rounded border border-slate-700 px-2 py-0.5 transition hover:border-rose-500 hover:text-rose-400"
                >
                  <Trash2 className="h-3 w-3" /> Limpiar
                </button>
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto divide-y divide-slate-800/70">
                {files.map((file) => {
                  const result = results[file.path];
                  return (
                    <div key={file.uid} className="flex items-center gap-3 px-3 py-2 text-sm">
                      <KindIcon kind={file.kind} />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-slate-200" title={file.path}>
                          {file.name}
                        </p>
                        <p className="truncate text-[11px] text-slate-500">
                          {result ? result.message : `Formato: ${file.ext || "sin extensión"}`}
                        </p>
                      </div>
                      {result?.ok && result.output && (
                        <button
                          onClick={() => revealItemInDir(result.output as string)}
                          className="flex items-center gap-1 rounded border border-emerald-700 px-2 py-0.5 text-[11px] text-emerald-300 transition hover:bg-emerald-900/40"
                        >
                          <CheckCircle2 className="h-3 w-3" /> Abrir carpeta
                        </button>
                      )}
                      {result && !result.ok && (
                        <span className="flex items-center gap-1 text-[11px] text-rose-400">
                          <AlertTriangle className="h-3 w-3" /> Error
                        </span>
                      )}
                      {!result && <span className="text-[11px] text-slate-500">Pendiente</span>}
                      <button
                        onClick={() =>
                          setFiles((prev) => prev.filter((item) => item.uid !== file.uid))
                        }
                        className="text-slate-600 transition hover:text-rose-400"
                        title="Quitar"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        )}
      </div>

      <footer className="border-t border-slate-800 bg-slate-900/70 px-4 py-3">
        <div className="flex flex-wrap items-center gap-3">
          <div className="min-w-0 flex-1">
            <label className="mb-1 block text-[11px] font-medium text-slate-400">
              Carpeta de destino
            </label>
            <div className="flex items-center gap-2">
              <span
                className="min-w-0 flex-1 truncate rounded-md border border-slate-800 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-400"
                title={outputDir ?? undefined}
              >
                {outputDir ??
                  "Cada PDF se guarda junto a su archivo original; si vienen de carpetas distintas, elige una."}
              </span>
              <button
                onClick={chooseDir}
                className="flex items-center gap-1.5 rounded-md border border-slate-700 px-2.5 py-1.5 text-xs text-slate-200 transition hover:border-sky-500"
              >
                <FolderOpen className="h-3.5 w-3.5" /> Cambiar
              </button>
            </div>
          </div>
        </div>
        {error && (
          <p className="mt-2 flex items-center gap-1.5 text-xs text-rose-300">
            <AlertTriangle className="h-3.5 w-3.5" /> {error}
          </p>
        )}
      </footer>
    </div>
  );
}
