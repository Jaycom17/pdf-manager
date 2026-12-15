import { useState } from "react";
import { openInViewer } from "../lib/viewer";
import { open, save } from "@tauri-apps/plugin-dialog";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import {
  CheckCircle2,
  FilePlus2,
  FileText,
  Loader2,
  ScanText,
  Trash2,
} from "lucide-react";
import { DataTable } from "../components/ExcelTable";
import { DropZone } from "../components/DropZone";
import {
  Key,
  Lamp,
  Meter,
  Plate,
  Readout,
  StationTitle,
  Toast,
} from "../components/panel";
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
  "pp-ocrv6": "PP-OCRv6",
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
  const lamp = busy ? "amber" : result ? "green" : error ? "red" : "idle";

  return (
    <div className="flex h-full min-h-0 flex-col">
      <StationTitle
        icon={<ScanText className="h-5 w-5" />}
        name="PDF con OCR"
        description="convierte las partes escaneadas en texto buscable sin cambiar el aspecto"
        lamp={lamp}
      >
        {busy && <Loader2 className="spinner h-4 w-4 text-sky-400" />}
        <Key onClick={pickFile}>
          <FilePlus2 className="h-3.5 w-3.5" /> {file ? "Cambiar PDF" : "Abrir PDF"}
        </Key>
      </StationTitle>

      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
        {!file ? (
          <DropZone
            active={isOver}
            onClick={pickFile}
            title="Arrastra un PDF con partes escaneadas"
            subtitle="Se conserva el documento original y se añade una capa de texto invisible sobre lo escaneado, de forma que el PDF queda buscable y copiable."
          />
        ) : (
          <section className="panel fadein p-4">
            <div className="flex items-center gap-3">
              <span className="well flex h-9 w-9 shrink-0 items-center justify-center text-rose-300">
                <FileText className="h-4 w-4" />
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-semibold text-slate-100" title={file.path}>
                  {file.name}
                </p>
                <p className="flex items-center gap-2 text-xs text-slate-400">
                  <Readout value={file.numPages} label="páginas" />
                </p>
              </div>
              <Key
                variant="ghost"
                size="sm"
                onClick={() => {
                  setFile(null);
                  setPages([]);
                  setResult(null);
                  setError("");
                }}
              >
                <Trash2 className="h-3.5 w-3.5" /> Quitar
              </Key>
            </div>
          </section>
        )}

        {busy && (
          <section className="panel fadein px-4 py-3">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <span className="flex items-center gap-2">
                <Lamp tone="amber" size="sm" blink />
                <Plate>
                  Página {progress.page}/{progress.total}
                </Plate>
                <span className="text-xs text-slate-400">{progress.phase}</span>
              </span>
              <Readout value={`${percentage}%`} label="avance" />
            </div>
            <Meter value={progress.done} total={progress.total} tone="amber" />
          </section>
        )}

        {pages.length > 0 && (
          <section className="well fadein p-4">
            <div className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-1">
              <Plate className="text-slate-300">Páginas</Plate>
              <Readout value={scannedCount} label="escaneadas" />
              <p className="text-xs text-slate-400">
                las que ya tenían texto se dejan intactas.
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
          <section className="panel fadein relative overflow-hidden p-4 pt-5">
            <div className="hazard absolute inset-x-0 top-0 h-1.5" aria-hidden="true" />
            <div className="flex items-center gap-2 text-sm text-emerald-200">
              <CheckCircle2 className="h-4 w-4 text-emerald-400" />
              <span className="font-semibold">PDF generado</span>
              <Key variant="ghost" size="sm" onClick={() => revealItemInDir(result)}>
                Abrir carpeta
              </Key>
              <Key variant="ghost" size="sm" onClick={() => openInViewer(result)}>
                Ver en el visor
              </Key>
            </div>
            <code className="mt-2 block truncate text-xs text-emerald-100" title={result}>
              {result}
            </code>
          </section>
        )}
      </div>

      <footer className="panel-flat mt-3 shrink-0 px-4 py-3">
        <div className="flex items-center justify-between gap-3">
          <span className="flex items-center gap-2 text-xs text-slate-400">
            <Lamp tone={lamp} size="sm" blink={busy} />
            {file
              ? "Elige dónde guardar el PDF con texto al convertir."
              : "Arrastra o abre un PDF para empezar."}
          </span>
          <Key
            variant="primary"
            onClick={convert}
            disabled={!file || busy}
            className="shrink-0 px-4 py-2 text-sm"
          >
            {busy ? "Procesando…" : "Convertir a PDF con texto"}
          </Key>
        </div>
      </footer>

      {error && <Toast tone="red" message={error} onClose={() => setError("")} />}
    </div>
  );
}
