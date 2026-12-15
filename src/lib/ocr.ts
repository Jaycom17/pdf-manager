import { invoke } from "@tauri-apps/api/core";
import Tesseract from "tesseract.js";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { renderPageToCanvas } from "./pdf";

export type OcrWord = {
  text: string;
  x: number;
  y: number;
  w: number;
  h: number;
};

export type PageOcr = {
  page: number;
  words: OcrWord[];
};

export type OcrSource = "pp-ocrv6" | "windows-ocr" | "tesseract";

export const OCR_RENDER_WIDTH = 1600;

let tesseractWorker: Promise<Tesseract.Worker> | null = null;

function tesseract(): Promise<Tesseract.Worker> {
  if (!tesseractWorker) {
    tesseractWorker = Tesseract.createWorker("spa", 1, {
      workerPath: "/tesseract/worker.min.js",
      corePath: "/tesseract",
      langPath: "/tesseract/lang",
      gzip: true,
      workerBlobURL: false,
    });
    tesseractWorker.catch(() => {
      tesseractWorker = null;
    });
  }
  return tesseractWorker;
}

async function canvasPngBytes(canvas: HTMLCanvasElement): Promise<number[]> {
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (value) => (value ? resolve(value) : reject(new Error("No se pudo generar la imagen"))),
      "image/png",
    );
  });
  return Array.from(new Uint8Array(await blob.arrayBuffer()));
}

function normalizeWords(raw: OcrWord[], canvas: HTMLCanvasElement): OcrWord[] {
  const width = canvas.width;
  const height = canvas.height;
  return raw
    .filter((word) => word.text.trim().length > 0)
    .map((word) => ({
      text: word.text,
      x: word.x / width,
      y: word.y / height,
      w: word.w / width,
      h: word.h / height,
    }));
}

async function ocrPpOcrWords(canvas: HTMLCanvasElement): Promise<OcrWord[]> {
  const bytes = await canvasPngBytes(canvas);
  const raw = await invoke<OcrWord[]>("ocr_image_words_ppocr", { bytes });
  return normalizeWords(raw, canvas);
}

async function ocrWindowsWords(canvas: HTMLCanvasElement): Promise<OcrWord[]> {
  const bytes = await canvasPngBytes(canvas);
  const raw = await invoke<OcrWord[]>("ocr_image_words", { bytes });
  return normalizeWords(raw, canvas);
}

async function ocrTesseractWords(canvas: HTMLCanvasElement): Promise<OcrWord[]> {
  const worker = await tesseract();
  const result = await worker.recognize(canvas, {}, { blocks: true, text: false });
  const blocks = (result.data as { blocks?: unknown[] }).blocks ?? [];
  const width = canvas.width;
  const height = canvas.height;
  const words: OcrWord[] = [];
  for (const block of blocks as Array<{
    paragraphs?: Array<{ lines?: Array<{ words?: Array<{ text?: string; bbox?: { x0: number; y0: number; x1: number; y1: number } }> }> }>;
  }>) {
    for (const paragraph of block.paragraphs ?? []) {
      for (const line of paragraph.lines ?? []) {
        for (const word of line.words ?? []) {
          const box = word.bbox;
          const text = (word.text ?? "").trim();
          if (!box || !text) continue;
          words.push({
            text,
            x: box.x0 / width,
            y: box.y0 / height,
            w: (box.x1 - box.x0) / width,
            h: (box.y1 - box.y0) / height,
          });
        }
      }
    }
  }
  return words;
}

export async function ocrPageWords(
  doc: PDFDocumentProxy,
  pageNumber: number,
): Promise<{ words: OcrWord[]; source: OcrSource | null }> {
  const canvas = document.createElement("canvas");
  // Para OCR se usa un ancho de píxeles fijo (sin escalar por DPI): el motor
  // reescala internamente y así el resultado es igual en cualquier pantalla.
  await renderPageToCanvas(doc, pageNumber, canvas, OCR_RENDER_WIDTH, undefined, 1);
  // PP-OCRv6 es el motor principal (local, incluido en la app).
  try {
    const words = await ocrPpOcrWords(canvas);
    if (words.length > 0) return { words, source: "pp-ocrv6" };
  } catch {
    // Si PP-OCRv6 no está disponible, se usa el OCR nativo de Windows.
  }
  try {
    const words = await ocrWindowsWords(canvas);
    if (words.length > 0) return { words, source: "windows-ocr" };
  } catch {
    // Sin OCR nativo: se intenta con Tesseract.
  }
  try {
    const words = await ocrTesseractWords(canvas);
    return { words, source: words.length > 0 ? "tesseract" : null };
  } catch {
    return { words: [], source: null };
  }
}

export function wordsToText(words: OcrWord[]): string {
  if (words.length === 0) return "";
  const lines: { y: number; words: OcrWord[] }[] = [];
  for (const word of words) {
    const line = lines.find((candidate) => Math.abs(candidate.y - word.y) < 0.012);
    if (line) line.words.push(word);
    else lines.push({ y: word.y, words: [word] });
  }
  return lines
    .sort((a, b) => a.y - b.y)
    .map((line) =>
      line.words
        .sort((a, b) => a.x - b.x)
        .map((word) => word.text)
        .join(" "),
    )
    .join("\n");
}

export async function ocrPageText(
  doc: PDFDocumentProxy,
  pageNumber: number,
): Promise<{ text: string; source: OcrSource | null }> {
  const { words, source } = await ocrPageWords(doc, pageNumber);
  return { text: wordsToText(words), source };
}

export async function addOcrTextLayer(
  input: string,
  output: string,
  pages: PageOcr[],
): Promise<void> {
  await invoke("add_ocr_text_layer", { input, output, pages });
}

export function terminateOcrWorker(): void {
  if (tesseractWorker) {
    const pending = tesseractWorker;
    tesseractWorker = null;
    pending.then((worker) => worker.terminate()).catch(() => undefined);
  }
}
