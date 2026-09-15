import { useState } from "react";
import { open, save } from "@tauri-apps/plugin-dialog";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import {
  AlertTriangle,
  CheckCircle2,
  FilePlus2,
  FileText,
  Loader2,
  ScanText,
  Trash2,
} from "lucide-react";
import { DataTable } from "../components/ExcelTable";
import { DropZone } from "../components/DropZone";
import { inspectPdf } from "../lib/backend";
import { useNativeDragDrop } from "../lib/hooks";
import { extension, fileDir, fileName, fileStem, openPdf } from "../lib/pdf";
import { addOcrTextLayer, ocrPageWords, type PageOcr, type OcrSource } from "../lib/ocr";

const SCANNED_TEXT_THRESHOLD = 400;

type PageSummary = {
  page: number;
  kind: "texto" | "ocr" | "vacio";
  words: number;
  source: OcrSource | null;
};

type PdfItem = {
  path: string;
  name: string;
  numPages: number;
};

const SOURCE_LABEL: Record<OcrSource, string> = {
  "windows-ocr": "OCR Windows",
  tesseract: "OCR Tesseract",
};

export function OcrPdfView() {
  const [file, setFile] = useState<PdfItem | null>(null);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState({ done: 0, total: 0, page: 0, phase: "" });
  const [pages, setPages] = useState<PageSummary[]>([]);
  const [result, setResult] = useState<string | null>(null);
  const [error, setError] = useState("");

  async function loadFile(path: string) {
    setError("");
    setResult(null);
    setPages([]);
    try {
      const info = await inspectPdf(path);
      setFile({ path, name: fileName(path), numPages: info.num_pages });
    } catch (e) {
      setError(String(e));
    }
  }

  const isOver = useNativeDragDrop((paths) => {
    const pdf = paths.find((path) => extension(path) === "pdf");
    if (pdf) void loadFile(pdf);
  });

  const pickFile = async () => {
    const selected = await open({
      multiple: false,
      title: "Seleccionar PDF",
      filters: [{ name: "PDF", extensions: ["pdf"] }],
    });
    if (!selected || Array.isArray(selected)) return;
    await loadFile(selected);
  };

  async function convert() {
    if (!file) return;
    setError("");
    setPages([]);
    setResult(null);

    const dir = fileDir(file.path);
    const separator = dir.includes("\\") ? "\\" : "/";
    const defaultPath = `${dir}${dir ? separator : ""}${fileStem(file.path)}-ocr.pdf`;
    const output = await save({
      defaultPath,
      filters: [{ name: "PDF", extensions: ["pdf"] }],
    });
    if (!output) return;

    setBusy(true);
    setProgress({ done: 0, total: file.numPages, page: 0, phase: "" });
    try {
      const opened = await openPdf(file.path);
      const doc = opened.doc;
      const collected: PageOcr[] = [];
      const summary: PageSummary[] = [];
      try {
        for (let pageNumber = 1; pageNumber <= doc.numPages; pageNumber += 1) {
          setProgress({
            done: pageNumber - 1,
            total: doc.numPages,
            page: pageNumber,
            phase: "Analizando",
          });
          const page = await doc.getPage(pageNumber);
          const content = await page.getTextContent();
          const text = content.items
            .map((item) => ("str" in item ? item.str : ""))
            .join(" ");

          if (text.trim().length >= SCANNED_TEXT_THRESHOLD) {
            summary.push({ page: pageNumber, kind: "texto", words: 0, source: null });
            setPages([...summary]);
            continue;
          }

          setProgress({
            done: pageNumber - 1,
            total: doc.numPages,
            page: pageNumber,
            phase: "Reconociendo texto (OCR)",
          });
          const { words, source } = await ocrPageWords(doc, pageNumber);
          if (words.length > 0) collected.push({ page: pageNumber, words });
          summary.push({
            page: pageNumber,
            kind: words.length > 0 ? "ocr" : "vacio",
            words: words.length,
            source,
          });
          setPages([...summary]);
        }
      } finally {
        await opened.close();
      }

      if (collected.length === 0) {
        setError("No se encontró texto por OCR en las páginas escaneadas de este PDF.");
        return;
      }

      setProgress({
        done: file.numPages,
        total: file.numPages,
        page: file.numPages,
        phase: "Escribiendo PDF",
      });
      await addOcrTextLayer(file.path, output, collected);
      setResult(output);
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }

  const scannedCount = pages.filter((page) => page.kind === "ocr").length;
  const percentage =
    progress.total > 0 ? Math.round((progress.done / progress.total) * 100) : 0;

  return (
    <div
      className={[
        "flex h-full min-h-0 flex-col rounded-xl transition",
        isOver ? "ring-2 ring-sky-400/80" : "",
      ].join(" ")}
    >
      <div className="flex items-center justify-between gap-2 border-b border-slate-800 px-4 py-2">
        <div className="flex items-center gap-2 text-sm text-slate-300">
          <ScanText className="h-4 w-4 text-sky-400" />
          <span className="font-medium">PDF con OCR</span>
          <span className="text-xs text-slate-500">
            · convierte las partes escaneadas en texto buscable sin cambiar el aspecto
          </span>
        </div>
        <div className="flex items-center gap-2">
          {busy && <Loader2 className="h-4 w-4 animate-spin text-sky-400" />}
          {file && (
            <button
              onClick={convert}
              disabled={busy}
              className="flex items-center gap-1.5 rounded-md bg-sky-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-sky-500 disabled:cursor-not-allowed disabled:bg-slate-700 disabled:text-slate-400"
            >
              <ScanText className="h-3.5 w-3.5" /> Convertir
            </button>
          )}
          <button
            onClick={pickFile}
            className="flex items-center gap-1.5 rounded-md border border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:border-sky-500 hover:text-white"
          >
            <FilePlus2 className="h-3.5 w-3.5" /> {file ? "Cambiar PDF" : "Abrir PDF"}
          </button>
        </div>
      </div>

      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
        {!file ? (
          <DropZone
            active={isOver}
            onClick={pickFile}
            title="Arrastra un PDF con partes escaneadas"
            subtitle="Se conserva el documento original y se añade una capa de texto invisible sobre lo escaneado, de forma que el PDF queda buscable y copiable."
          />
        ) : (
          <section className="rounded-xl border border-slate-800 bg-slate-900/40 p-4">
            <div className="flex items-center gap-3">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-rose-500/15 text-rose-300">
                <FileText className="h-4 w-4" />
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-semibold text-slate-100" title={file.path}>
                  {file.name}
                </p>
                <p className="text-xs text-slate-400">{file.numPages} páginas</p>
              </div>
              <button
                onClick={() => {
                  setFile(null);
                  setPages([]);
                  setResult(null);
                  setError("");
                }}
                className="flex items-center gap-1.5 rounded-md border border-slate-700 px-2.5 py-1 text-xs text-slate-300 transition hover:border-rose-500 hover:text-rose-400"
              >
                <Trash2 className="h-3.5 w-3.5" /> Quitar
              </button>
            </div>
          </section>
        )}

        {busy && (
          <section className="rounded-xl border border-slate-800 bg-slate-900/40 p-4">
            <div className="mb-2 flex items-center justify-between text-xs text-slate-300">
              <span className="truncate">
                Página {progress.page}/{progress.total} · {progress.phase}
              </span>
              <span>{percentage}%</span>
            </div>
            <div className="h-2 overflow-hidden rounded-full bg-slate-800">
              <div
                className="h-full rounded-full bg-sky-500 transition-all"
                style={{ width: `${percentage}%` }}
              />
            </div>
          </section>
        )}

        {error && (
          <div className="flex items-start gap-2 rounded-xl border border-rose-700 bg-rose-950/50 px-3.5 py-2.5 text-sm text-rose-200">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {pages.length > 0 && (
          <section className="rounded-xl border border-slate-800 bg-slate-900/40 p-4">
            <div className="mb-3">
              <h2 className="text-sm font-semibold text-slate-100">Páginas</h2>
              <p className="text-xs text-slate-400">
                {scannedCount} página(s) escaneada(s) reconocidas · las que ya tenían texto se dejan
                intactas.
              </p>
            </div>
            <DataTable
              headers={["Página", "Estado", "Palabras", "Fuente"]}
              rows={pages.map((page) => [
                String(page.page),
                page.kind === "texto" ? "Ya tenía texto" : page.kind === "ocr" ? "OCR aplicado" : "Sin texto",
                page.kind === "texto" ? "—" : String(page.words),
                page.source ? SOURCE_LABEL[page.source] : "—",
              ])}
              emptyText="Sin páginas analizadas."
            />
          </section>
        )}

        {result && (
          <section className="rounded-xl border border-emerald-800 bg-emerald-950/30 p-4">
            <div className="flex items-center gap-2 text-sm text-emerald-200">
              <CheckCircle2 className="h-4 w-4" />
              <span className="font-semibold">PDF generado</span>
              <button
                onClick={() => revealItemInDir(result)}
                className="rounded border border-emerald-700 px-2 py-0.5 text-[11px] transition hover:bg-emerald-900/40"
              >
                Abrir carpeta
              </button>
            </div>
            <code className="mt-2 block truncate text-xs text-emerald-100" title={result}>
              {result}
            </code>
          </section>
        )}
      </div>

      <footer className="border-t border-slate-800 bg-slate-900/70 px-4 py-3">
        <div className="flex items-center justify-between gap-3">
          <span className="text-xs text-slate-400">
            {file
              ? "Elige dónde guardar el PDF con texto al convertir."
              : "Arrastra o abre un PDF para empezar."}
          </span>
          <button
            onClick={convert}
            disabled={!file || busy}
            className="shrink-0 rounded-md bg-sky-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-sky-500 disabled:cursor-not-allowed disabled:bg-slate-700 disabled:text-slate-400"
          >
            {busy ? "Procesando…" : "Convertir a PDF con texto"}
          </button>
        </div>
      </footer>
    </div>
  );
}
