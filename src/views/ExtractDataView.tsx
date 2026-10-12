import { useEffect, useMemo, useState } from "react";
import { openInViewer } from "../lib/viewer";
import { open } from "@tauri-apps/plugin-dialog";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import {
  AlertTriangle,
  FilePlus2,
  FolderOpen,
  HelpCircle,
  ListChecks,
  Loader2,
  Plus,
  Regex,
  Trash2,
  X,
  Zap,
} from "lucide-react";
import { defaultOutputDir, uniqueOutputPath } from "../lib/backend";
import { listPdfs, writeXlsx, type SheetOut } from "../lib/nuevaeps";
import { fileName, loadPdf, uid } from "../lib/pdf";
import {
  buildExtraction,
  isValidPattern,
  readPdfPages,
  scopeNeedsOcr,
  type ExtractScope,
  type ExtractVar,
  type FileText,
} from "../lib/extract";
import { DataTable } from "../components/ExcelTable";
import {
  FieldLabel,
  Key,
  Lamp,
  Meter,
  Plate,
  Readout,
  StationTitle,
  Toast,
} from "../components/panel";

type Status =
  | { kind: "idle" }
  | { kind: "working"; message: string }
  | { kind: "ok"; message: string; output: string }
  | { kind: "error"; message: string };

const EXAMPLE_VARIABLES: ExtractVar[] = [
  { id: uid(), name: "Autorización", pattern: "Autorizaci[oó]n:\\s*([A-Za-z0-9-]+)" },
  { id: uid(), name: "Descripción", pattern: "Descripci[oó]n:\\s*(.+)" },
];

const PREVIEW_LIMIT = 100;

function Code({ children }: { children: string }) {
  return (
    <code className="rounded bg-slate-950 px-1.5 py-0.5 font-mono text-[11px] text-sky-200">
      {children}
    </code>
  );
}

function ExtractHelpDialog({ onClose }: { onClose: () => void }) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const steps: { title: string; body: string }[] = [
    {
      title: "1. Elige los documentos",
      body: "Un archivo suelto, varios PDFs, o una carpeta completa. Si un PDF está escaneado y no tiene texto, se le aplica OCR automáticamente (más lento, pero funciona).",
    },
    {
      title: "2. Define las variables",
      body: "Cada variable es una columna del Excel: escríbele un nombre y un patrón. Si el patrón tiene un grupo entre paréntesis, se guarda lo capturado; si no, se guarda toda la coincidencia.",
    },
    {
      title: "3. Elige el ámbito",
      body: "Por archivo: una fila por PDF. Por página: una fila por página, con columnas Archivo y Página. Si una variable aparece varias veces en el ámbito, se unen separadas por « | ».",
    },
    {
      title: "4. Extrae y guarda",
      body: "«Probar» muestra la tabla sin guardar. «Extraer y guardar Excel» genera el archivo .xlsx con una columna por variable.",
    },
  ];

  const examples: { label: string; pattern: string; result: string }[] = [
    {
      label: "Autorización",
      pattern: "Autorizaci[oó]n:\\s*([A-Za-z0-9-]+)",
      result: "De «Autorización: POS123456» guarda «POS123456».",
    },
    {
      label: "Descripción (resto de la línea)",
      pattern: "Descripci[oó]n:\\s*(.+)",
      result: "De «Descripción: Consulta general» guarda todo lo que sigue.",
    },
    {
      label: "Sin distinguir mayúsculas",
      pattern: "(?i)fecha de ingreso:\\s*(\\d{2}/\\d{2}/\\d{4})",
      result: "Encuentra «Fecha de ingreso: 12/03/2026» aunque cambie el uso de mayúsculas.",
    },
    {
      label: "Toda la coincidencia (sin grupo)",
      pattern: "NIT:\\s*\\d+",
      result: "Sin paréntesis, guarda «NIT: 900123456» completo.",
    },
  ];

  const cheat: { token: string; meaning: string }[] = [
    { token: "( )", meaning: "Grupo a capturar: solo se guarda lo de dentro" },
    { token: "\\d", meaning: "Un dígito (0-9)" },
    { token: "\\w", meaning: "Letra, número o guion bajo" },
    { token: "\\s", meaning: "Un espacio (incluye tabulaciones y saltos)" },
    { token: ".", meaning: "Cualquier carácter" },
    { token: "?", meaning: "Lo anterior es opcional (0 o 1 vez)" },
    { token: "*", meaning: "Lo anterior, 0 o más veces" },
    { token: "+", meaning: "Lo anterior, 1 o más veces" },
    { token: "[oó]", meaning: "Uno de los caracteres de la lista" },
    { token: "(?i)", meaning: "Al inicio: ignora mayúsculas/minúsculas" },
    { token: "\\", meaning: "Escapa un carácter especial (por ejemplo \\., \\-)" },
    { token: "|", meaning: "Alternativa: esto o aquello" },
  ];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4"
      onClick={onClose}
    >
      <div
        className="panel relay flex max-h-[88vh] w-full max-w-2xl flex-col overflow-hidden"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3 border-b border-slate-800 px-5 py-3">
          <div className="flex items-center gap-2 text-slate-100">
            <HelpCircle className="h-4 w-4 text-sky-400" />
            <h2 className="plate-lg text-sm text-slate-100">Cómo funciona «Extraer datos (regex)»</h2>
          </div>
          <Key variant="ghost" size="sm" onClick={onClose} aria-label="Cerrar">
            <X className="h-4 w-4" />
          </Key>
        </div>

        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-5 py-4 text-sm text-slate-300">
          <ol className="space-y-3">
            {steps.map((step) => (
              <li key={step.title}>
                <p className="plate text-sky-200">{step.title}</p>
                <p className="mt-0.5 text-xs leading-relaxed text-slate-400">{step.body}</p>
              </li>
            ))}
          </ol>

          <div>
            <Plate className="mb-2 block text-sky-200">Ejemplos de patrones</Plate>
            <div className="space-y-2">
              {examples.map((example) => (
                <div
                  key={example.label}
                  className="rounded-lg border border-slate-800 bg-slate-950/50 p-3"
                >
                  <p className="text-xs font-semibold text-slate-200">{example.label}</p>
                  <p className="mt-1">
                    <Code>{example.pattern}</Code>
                  </p>
                  <p className="mt-1.5 text-[11px] leading-relaxed text-slate-400">
                    {example.result}
                  </p>
                </div>
              ))}
            </div>
          </div>

          <div>
            <Plate className="mb-2 block text-sky-200">Chuletas de la expresión</Plate>
            <div className="grid gap-1.5 sm:grid-cols-2">
              {cheat.map((item) => (
                <div key={item.token} className="flex items-baseline gap-2 text-xs">
                  <Code>{item.token}</Code>
                  <span className="text-slate-400">{item.meaning}</span>
                </div>
              ))}
            </div>
          </div>

          <div className="overflow-hidden rounded-lg border border-amber-700/60">
            <div className="hazard h-1.5 w-full" aria-hidden="true" />
            <p className="flex items-start gap-2 bg-amber-950/40 px-3 py-2 text-xs leading-relaxed text-amber-100">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              El OCR no es perfecto: en documentos escaneados puede leer mal algún carácter. Usa
              patrones tolerantes (por ejemplo <Code>[oó]</Code> y <Code>(?i)</Code>) y revisa la
              vista previa antes de guardar.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}

export function ExtractDataView() {
  const [origin, setOrigin] = useState<"files" | "folder">("files");
  const [files, setFiles] = useState<string[]>([]);
  const [folder, setFolder] = useState<string | null>(null);
  const [variables, setVariables] = useState<ExtractVar[]>(EXAMPLE_VARIABLES);
  const [scope, setScope] = useState<ExtractScope>("file");
  const [withOcr, setWithOcr] = useState(true);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<Status>({ kind: "idle" });
  const [notice, setNotice] = useState<string | null>(null);
  const [preview, setPreview] = useState<SheetOut | null>(null);
  const [results, setResults] = useState<FileText[] | null>(null);
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [name, setName] = useState("extraccion");
  const [detectedDir, setDetectedDir] = useState<string | null>(null);
  const [manualDir, setManualDir] = useState<string | null>(null);
  const [showHelp, setShowHelp] = useState(false);

  const documents = origin === "files" ? files : folder ? [folder] : [];

  useEffect(() => {
    let cancelled = false;
    if (origin !== "files" || files.length === 0) {
      if (origin === "files") setDetectedDir(null);
      return;
    }
    defaultOutputDir(files)
      .then((dir) => {
        if (!cancelled) setDetectedDir(dir);
      })
      .catch(() => {
        if (!cancelled) setDetectedDir(null);
      });
    return () => {
      cancelled = true;
    };
  }, [origin, files]);

  const outputDir = manualDir ?? (origin === "folder" ? folder : detectedDir);

  const activeVariables = useMemo(
    () => variables.filter((variable) => variable.pattern.trim() !== ""),
    [variables],
  );
  const invalidVariables = useMemo(
    () => activeVariables.filter((variable) => !isValidPattern(variable.pattern)),
    [activeVariables],
  );
  const ocrUsed = results ? scopeNeedsOcr(results) : false;

  const pickFiles = async () => {
    const selected = await open({
      multiple: true,
      title: "Seleccionar PDFs",
      filters: [{ name: "PDF", extensions: ["pdf"] }],
    });
    if (!selected) return;
    const paths = Array.isArray(selected) ? selected : [selected];
    setOrigin("files");
    setFiles(paths);
    setPreview(null);
    setResults(null);
    setStatus({ kind: "idle" });
  };

  const pickFolder = async () => {
    const selected = await open({ directory: true, multiple: false, title: "Elegir carpeta con PDFs" });
    if (typeof selected !== "string") return;
    try {
      const found = await listPdfs(selected);
      setOrigin("folder");
      setFolder(selected);
      setFiles(found);
      setPreview(null);
      setResults(null);
      setStatus({ kind: "idle" });
      if (found.length === 0) setNotice("No se encontraron PDFs en esa carpeta.");
    } catch (error) {
      setStatus({ kind: "error", message: String(error) });
    }
  };

  const updateVariable = (id: string, patch: Partial<ExtractVar>) => {
    setVariables((prev) => prev.map((variable) => (variable.id === id ? { ...variable, ...patch } : variable)));
    setPreview(null);
  };

  const addVariable = () => {
    setVariables((prev) => [...prev, { id: uid(), name: "", pattern: "" }]);
    setPreview(null);
  };

  const removeVariable = (id: string) => {
    setVariables((prev) => prev.filter((variable) => variable.id !== id));
    setPreview(null);
  };

  const chooseDir = async () => {
    const selected = await open({ directory: true, multiple: false, title: "Elegir carpeta de destino" });
    if (typeof selected === "string") setManualDir(selected);
  };

  const validate = (): string | null => {
    if (documents.length === 0) {
      return origin === "folder" ? "Elige una carpeta con PDFs." : "Añade al menos un PDF.";
    }
    if (activeVariables.length === 0) return "Define al menos una variable con su patrón.";
    if (invalidVariables.length > 0) return "Hay una expresión regular no válida.";
    return null;
  };

  const run = async (save: boolean) => {
    const problem = validate();
    if (problem) {
      setStatus({ kind: "error", message: problem });
      return;
    }
    const dir = outputDir;
    if (save && !dir) {
      setStatus({ kind: "error", message: "Elige una carpeta de destino." });
      return;
    }

    setBusy(true);
    setStatus({ kind: "working", message: "Leyendo documentos…" });
    setProgress({ done: 0, total: 0 });
    try {
      const docs = await Promise.all(files.map((path) => loadPdf(path)));
      const counts = docs.map((doc) => doc.numPages);
      const total = counts.reduce((sum, value) => sum + value, 0);
      setProgress({ done: 0, total });

      let done = 0;
      const collected: FileText[] = [];
      for (const path of files) {
        setStatus({ kind: "working", message: `Leyendo ${fileName(path)}…` });
        const pages = await readPdfPages(path, withOcr, (page) => {
          setProgress({ done: done + page, total });
        });
        done += pages.length;
        setProgress({ done, total });
        collected.push({ file: path, pages });
      }

      setStatus({ kind: "working", message: "Aplicando patrones…" });
      const sheet = buildExtraction(collected, activeVariables, scope);
      setResults(collected);
      setPreview(sheet);

      if (!save) {
        setBusy(false);
        setStatus({ kind: "idle" });
        return;
      }

      const clean = name.trim().replace(/\.xlsx$/i, "") || "extraccion";
      const fullPath = await uniqueOutputPath(dir as string, `${clean}.xlsx`);
      await writeXlsx(fullPath, [sheet]);
      setBusy(false);
      setStatus({ kind: "ok", message: `Excel generado (${sheet.rows.length} filas).`, output: fullPath });
    } catch (error) {
      setBusy(false);
      setStatus({ kind: "error", message: String(error) });
    }
  };

  const lamp =
    status.kind === "working"
      ? "amber"
      : status.kind === "ok"
        ? "green"
        : status.kind === "error"
          ? "red"
          : preview
            ? "blue"
            : "idle";

  return (
    <div className="flex h-full min-h-0 flex-col">
      <StationTitle
        icon={<Regex className="h-5 w-5" />}
        name="Extraer datos (regex)"
        description="Saca datos de PDFs con patrones y expórtalos a Excel"
        lamp={lamp}
      >
        {busy && <Loader2 className="spinner h-4 w-4 text-sky-400" />}
        <Key onClick={() => setShowHelp(true)} title="Cómo funciona y cómo escribir un patrón">
          <HelpCircle className="h-3.5 w-3.5" /> Ayuda
        </Key>
      </StationTitle>

      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
        <section className="panel-flat p-4">
          <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
            <div>
              <Plate className="block">1. Documentos</Plate>
              <p className="mt-1 text-xs text-slate-400">
                Un archivo, varios PDFs o una carpeta completa.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Key
                variant={origin === "files" ? "primary" : "default"}
                size="sm"
                onClick={pickFiles}
                aria-pressed={origin === "files"}
              >
                <FilePlus2 className="h-3.5 w-3.5" /> Archivos
              </Key>
              <Key
                variant={origin === "folder" ? "primary" : "default"}
                size="sm"
                onClick={pickFolder}
                aria-pressed={origin === "folder"}
              >
                <FolderOpen className="h-3.5 w-3.5" /> Carpeta
              </Key>
            </div>
          </div>

          {files.length === 0 ? (
            <button className="slot flex flex-col items-center gap-2 px-6 py-8" onClick={origin === "folder" ? pickFolder : pickFiles}>
              <span className="flex h-11 w-11 items-center justify-center rounded-full border border-slate-700 bg-slate-900/60 text-slate-400">
                <Regex className="h-6 w-6" />
              </span>
              <span className="plate-lg text-base text-slate-100">
                {origin === "folder" ? "Elige una carpeta con PDFs" : "Añade uno o varios PDFs"}
              </span>
              <span className="flex items-center gap-2">
                <Lamp tone="idle" size="sm" />
                <span className="plate text-[10px] text-slate-500">
                  {origin === "folder" ? "se recorren todos los PDFs" : "arrastra o haz clic"}
                </span>
              </span>
            </button>
          ) : (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
              <Readout value={files.length} label={files.length === 1 ? "documento" : "documentos"} />
              {origin === "folder" && folder && (
                <span className="plate max-w-full truncate text-slate-500" title={folder}>
                  {fileName(folder)}
                </span>
              )}
              {origin === "files" && (
                <span className="max-w-full truncate text-xs text-slate-500" title={files[0]}>
                  {fileName(files[0])}
                  {files.length > 1 ? ` y ${files.length - 1} más` : ""}
                </span>
              )}
              <Key
                variant="ghost"
                size="sm"
                className="ml-auto"
                onClick={() => {
                  setFiles([]);
                  setFolder(null);
                  setPreview(null);
                  setResults(null);
                  setStatus({ kind: "idle" });
                }}
              >
                <Trash2 className="h-3 w-3" /> Quitar
              </Key>
            </div>
          )}
        </section>

        <section className="panel-flat p-4">
          <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
            <div>
              <Plate className="block">2. Variables a extraer</Plate>
              <p className="mt-1 text-xs text-slate-400">
                Cada variable es una columna. Si el patrón lleva un grupo <Code>( )</Code>, se guarda
                lo capturado.
              </p>
            </div>
            <Key size="sm" onClick={addVariable}>
              <Plus className="h-3.5 w-3.5" /> Añadir variable
            </Key>
          </div>

          <div className="space-y-2">
            {variables.map((variable, index) => {
              const valid = variable.pattern.trim() === "" || isValidPattern(variable.pattern);
              return (
                <div
                  key={variable.id}
                  className="grid items-end gap-2 sm:grid-cols-[12rem_1fr_auto]"
                >
                  <label className="flex flex-col">
                    <FieldLabel>Nombre (columna {index + 1})</FieldLabel>
                    <input
                      value={variable.name}
                      onChange={(event) => updateVariable(variable.id, { name: event.target.value })}
                      placeholder={`Variable ${index + 1}`}
                      className="field text-xs"
                    />
                  </label>
                  <label className="flex flex-col">
                    <FieldLabel>Patrón (regex)</FieldLabel>
                    <div className="flex items-center gap-2">
                      <input
                        value={variable.pattern}
                        onChange={(event) => updateVariable(variable.id, { pattern: event.target.value })}
                        spellCheck={false}
                        placeholder="Autorización:\s*(.+)"
                        className="field font-mono text-xs"
                      />
                      <Lamp
                        tone={valid ? "green" : "red"}
                        size="sm"
                        title={valid ? "Expresión válida" : "Expresión no válida"}
                      />
                    </div>
                  </label>
                  <Key
                    variant="ghost"
                    size="sm"
                    onClick={() => removeVariable(variable.id)}
                    title="Quitar variable"
                    aria-label="Quitar variable"
                    disabled={variables.length === 1}
                  >
                    <X className="h-3.5 w-3.5" />
                  </Key>
                </div>
              );
            })}
          </div>
        </section>

        <section className="panel-flat p-4">
          <Plate className="block">3. Opciones</Plate>
          <div className="mt-3 flex flex-wrap items-center gap-x-6 gap-y-3">
            <div>
              <FieldLabel>Una fila por…</FieldLabel>
              <div className="flex gap-2">
                <Key
                  size="sm"
                  variant={scope === "file" ? "primary" : "default"}
                  onClick={() => {
                    setScope("file");
                    setPreview(null);
                  }}
                  aria-pressed={scope === "file"}
                >
                  Archivo
                </Key>
                <Key
                  size="sm"
                  variant={scope === "page" ? "primary" : "default"}
                  onClick={() => {
                    setScope("page");
                    setPreview(null);
                  }}
                  aria-pressed={scope === "page"}
                >
                  Página
                </Key>
              </div>
            </div>
            <label className="flex items-center gap-2 text-xs text-slate-300">
              <input
                type="checkbox"
                checked={withOcr}
                onChange={(event) => setWithOcr(event.target.checked)}
                className="h-4 w-4 accent-sky-500"
              />
              Aplicar OCR a las páginas sin texto (más lento)
            </label>
          </div>
        </section>

        {busy && (
          <section className="panel-flat p-4">
            <div className="mb-2 flex items-center justify-between gap-3 text-xs text-slate-300">
              <span className="flex items-center gap-2">
                <Lamp tone="amber" size="sm" blink />
                {status.kind === "working" ? status.message : "Procesando…"}
              </span>
              {progress.total > 0 && <Readout value={`${progress.done}/${progress.total}`} label="páginas" />}
            </div>
            <Meter value={progress.done} total={Math.max(progress.total, 1)} tone="amber" />
          </section>
        )}

        {invalidVariables.length > 0 && !busy && (
          <div className="overflow-hidden rounded-lg border border-rose-700/60">
            <div className="hazard h-1.5 w-full" aria-hidden="true" />
            <p className="flex items-center gap-2 bg-rose-950/50 px-3 py-2 text-xs text-rose-200">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
              {invalidVariables.map((variable) => variable.name || "Una variable").join(", ")}: la
              expresión regular no es válida.
            </p>
          </div>
        )}

        {preview && (
          <section className="well fadein p-4">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Lamp tone="blue" size="sm" />
                <Plate className="text-slate-200">Vista previa</Plate>
                <Readout value={preview.rows.length} label={preview.rows.length === 1 ? "fila" : "filas"} />
              </div>
              {ocrUsed && (
                <span className="plate text-[10px] text-amber-300">
                  Incluye páginas leídas por OCR
                </span>
              )}
            </div>
            <DataTable
              headers={preview.headers}
              rows={preview.rows.slice(0, PREVIEW_LIMIT)}
              emptyText="Sin coincidencias. Revisa los patrones."
            />
            {preview.rows.length > PREVIEW_LIMIT && (
              <p className="mt-2 text-[11px] text-slate-500">
                Se muestran las primeras {PREVIEW_LIMIT} filas; el Excel incluye todas.
              </p>
            )}
          </section>
        )}
      </div>

      <footer className="panel-flat mt-3 shrink-0 px-4 py-3">
        <div className="flex flex-wrap items-end gap-3">
          <div className="w-48">
            <FieldLabel>Nombre del archivo</FieldLabel>
            <input
              value={name}
              onChange={(event) => setName(event.target.value)}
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
                {outputDir ?? "Elige una carpeta de destino"}
              </span>
              <Key onClick={chooseDir}>
                <FolderOpen className="h-3.5 w-3.5" /> Cambiar
              </Key>
            </div>
          </div>
          <Key onClick={() => run(false)} disabled={busy}>
            <ListChecks className="h-3.5 w-3.5" /> Probar
          </Key>
          <Key variant="primary" onClick={() => run(true)} disabled={busy} className="px-5 py-2.5 text-sm">
            {busy ? <Loader2 className="spinner h-3.5 w-3.5" /> : <Zap className="h-3.5 w-3.5" />}
            Extraer y guardar Excel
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
          {status.kind === "idle" && !preview && (
            <span className="text-slate-500">
              {documents.length === 0
                ? "Añade documentos y define tus variables."
                : `${documents.length} documento(s) · ${activeVariables.length} variable(s).`}
            </span>
          )}
        </div>
      </footer>

      {showHelp && <ExtractHelpDialog onClose={() => setShowHelp(false)} />}
      {notice && <Toast tone="amber" message={notice} onClose={() => setNotice(null)} />}
    </div>
  );
}
