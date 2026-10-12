import { useCallback, useEffect, useMemo, useState } from "react";
import { openInViewer } from "../lib/viewer";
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
import { FieldLabel, Key, Lamp, Readout, StationTitle } from "../components/panel";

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

  const lamp = busy
    ? "amber"
    : error || summary.failed > 0
      ? "red"
      : summary.ok > 0
        ? "green"
        : "idle";

  return (
    <div
      className={[
        "flex h-full min-h-0 flex-col",
        isOver ? "ring-2 ring-inset ring-sky-400/70" : "",
      ].join(" ")}
    >
      <StationTitle
        icon={<FilePlus2 className="h-5 w-5" />}
        name="Convertir a PDF"
        description="Convierte imágenes, Office, texto y casi cualquier archivo a PDF."
        lamp={lamp}
      >
        <Key onClick={pickFiles}>
          <FilePlus2 className="h-3.5 w-3.5" /> Añadir archivos
        </Key>
      </StationTitle>

      {nativeFallback && (
        <div className="relay mx-3 mt-3 overflow-hidden rounded-lg border border-amber-700/60">
          <div className="hazard h-1.5 w-full" aria-hidden="true" />
          <div className="flex items-start gap-2 bg-amber-950/50 px-3 py-2 text-xs text-amber-200">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>
              No se detectó <b>LibreOffice</b>. Word, Excel y PowerPoint se convertirán con el motor
              interno (o con Microsoft Office si está instalado): se conservará el texto, las tablas y
              las imágenes, aunque el diseño puede variar.
            </span>
          </div>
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
            <div className="well flex min-h-0 flex-1 flex-col overflow-hidden">
              <div className="flex items-center justify-between gap-2 border-b border-slate-800 px-3 py-2">
                <div className="flex flex-wrap items-center gap-2">
                  <Readout value={files.length} label="archivo(s)" />
                  {Object.keys(results).length > 0 && (
                    <>
                      <span className="inline-flex items-center gap-1">
                        <Lamp tone="green" size="sm" />
                        <span className="text-xs text-emerald-300">{summary.ok} correctos</span>
                      </span>
                      {summary.failed > 0 && (
                        <span className="inline-flex items-center gap-1">
                          <Lamp tone="red" size="sm" />
                          <span className="text-xs text-rose-300">{summary.failed} con error</span>
                        </span>
                      )}
                    </>
                  )}
                </div>
                <Key
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setFiles([]);
                    setResults({});
                    setManualDir(null);
                  }}
                >
                  <Trash2 className="h-3 w-3" /> Limpiar
                </Key>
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
                        <>
                          <Key
                            variant="ghost"
                            size="sm"
                            onClick={() => revealItemInDir(result.output as string)}
                          >
                            <CheckCircle2 className="h-3 w-3 text-emerald-400" /> Abrir carpeta
                          </Key>
                          <Key variant="ghost" size="sm" onClick={() => openInViewer(result.output as string)}>
                            Ver en el visor
                          </Key>
                        </>
                      )}
                      {result && !result.ok && (
                        <span className="flex items-center gap-1 text-[11px] text-rose-400">
                          <AlertTriangle className="h-3 w-3" /> Error
                        </span>
                      )}
                      {!result && <span className="plate text-slate-500">Pendiente</span>}
                      <Key
                        variant="ghost"
                        size="sm"
                        onClick={() =>
                          setFiles((prev) => prev.filter((item) => item.uid !== file.uid))
                        }
                        title="Quitar"
                        aria-label="Quitar archivo"
                      >
                        <X className="h-3.5 w-3.5" />
                      </Key>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        )}
      </div>

      <footer className="panel-flat m-3 mt-0 shrink-0 px-4 py-3">
        <div className="flex flex-wrap items-end gap-3">
          <div className="min-w-0 flex-1">
            <FieldLabel>Carpeta de destino</FieldLabel>
            <div className="flex items-center gap-2">
              <span
                className="well min-w-0 flex-1 truncate px-2.5 py-2 text-xs text-slate-400"
                title={outputDir ?? undefined}
              >
                {outputDir ??
                  "Cada PDF se guarda junto a su archivo original; si vienen de carpetas distintas, elige una."}
              </span>
              <Key onClick={chooseDir}>
                <FolderOpen className="h-3.5 w-3.5" /> Cambiar
              </Key>
            </div>
          </div>
          <Key
            variant="primary"
            onClick={handleConvert}
            disabled={!files.length || busy}
            className="px-5 py-2.5 text-sm"
          >
            {busy ? <Loader2 className="spinner h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
            {busy && progress
              ? `Convirtiendo ${progress.index + 1}/${progress.total}…`
              : "Convertir todo"}
          </Key>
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
