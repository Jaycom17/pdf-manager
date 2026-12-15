import * as pdfjsLib from "pdfjs-dist";
import type { PDFDocumentProxy } from "pdfjs-dist";
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import { readFile } from "./backend";

pdfjsLib.GlobalWorkerOptions.workerSrc = workerUrl;

/**
 * Carpeta con los módulos `.wasm` de pdfjs (JBIG2, JPEG2000, ICC), copiados a
 * `public/pdfjs`. Sin esto, los PDFs con imágenes JBIG2 (escaneos) salen en
 * blanco porque el decodificador no puede inicializarse.
 */
const WASM_URL = `${import.meta.env.BASE_URL}pdfjs/`;

const cache = new Map<string, Promise<PDFDocumentProxy>>();

export function loadPdf(path: string): Promise<PDFDocumentProxy> {
  let entry = cache.get(path);
  if (!entry) {
    entry = readFile(path).then((buffer) =>
      pdfjsLib.getDocument({ data: new Uint8Array(buffer), wasmUrl: WASM_URL }).promise,
    );
    entry.catch(() => cache.delete(path));
    cache.set(path, entry);
  }
  return entry;
}

/** Olvida el documento cacheado: úsalo cuando el archivo cambió en disco. */
export function forgetPdf(path: string): void {
  const entry = cache.get(path);
  if (!entry) return;
  cache.delete(path);
  entry
    .then((doc) => doc.cleanup?.())
    .catch(() => undefined);
}

export type OpenedPdf = {
  doc: PDFDocumentProxy;
  close: () => Promise<void>;
};

export async function openPdf(path: string): Promise<OpenedPdf> {
  const buffer = await readFile(path);
  const task = pdfjsLib.getDocument({ data: new Uint8Array(buffer), wasmUrl: WASM_URL });
  const doc = await task.promise;
  return { doc, close: () => task.destroy() };
}


export async function renderPageToCanvas(
  doc: PDFDocumentProxy,
  pageNumber: number,
  canvas: HTMLCanvasElement,
  targetWidth: number,
  signal?: AbortSignal,
  pixelRatio?: number,
): Promise<void> {
  const page = await doc.getPage(pageNumber);
  const base = page.getViewport({ scale: 1 });
  const scale = targetWidth / base.width;
  const viewport = page.getViewport({ scale });
  const dpr = pixelRatio ?? (window.devicePixelRatio || 1);
  canvas.width = Math.max(1, Math.floor(viewport.width * dpr));
  canvas.height = Math.max(1, Math.floor(viewport.height * dpr));
  canvas.style.width = `${Math.floor(viewport.width)}px`;
  canvas.style.height = `${Math.floor(viewport.height)}px`;
  const context = canvas.getContext("2d");
  if (!context) return;
  // Fondo blanco: muchos PDFs no pintan el fondo y el OCR recibiría
  // transparencia (que al convertir a RGB se vuelve negro).
  context.save();
  context.setTransform(1, 0, 0, 1, 0, 0);
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.restore();
  context.setTransform(dpr, 0, 0, dpr, 0, 0);
  const task = page.render({ canvasContext: context, canvas, viewport });
  const onAbort = () => task.cancel();
  if (signal) {
    if (signal.aborted) {
      task.cancel();
      return;
    }
    signal.addEventListener("abort", onAbort, { once: true });
  }
  try {
    await task.promise;
  } catch (error) {
    if (signal?.aborted || (error as { name?: string })?.name === "RenderingCancelledException") return;
    throw error;
  } finally {
    signal?.removeEventListener("abort", onAbort);
  }
}

/**
 * Dibuja la capa de texto transparente sobre el lienzo, para poder seleccionar y copiar texto.
 * La escala debe coincidir con la usada en `renderPageToCanvas`.
 */
export async function renderPageTextLayer(
  doc: PDFDocumentProxy,
  pageNumber: number,
  container: HTMLDivElement,
  targetWidth: number,
  signal?: AbortSignal,
): Promise<void> {
  const page = await doc.getPage(pageNumber);
  const base = page.getViewport({ scale: 1 });
  const scale = targetWidth / base.width;
  const viewport = page.getViewport({ scale });
  container.replaceChildren();
  container.style.setProperty("--total-scale-factor", String(viewport.scale));
  container.style.setProperty("--scale-round-x", "1px");
  container.style.setProperty("--scale-round-y", "1px");
  const layer = new pdfjsLib.TextLayer({
    textContentSource: page.streamTextContent(),
    container,
    viewport,
  });
  const onAbort = () => layer.cancel();
  if (signal) {
    if (signal.aborted) return;
    signal.addEventListener("abort", onAbort, { once: true });
  }
  try {
    await layer.render();
  } catch (error) {
    if (signal?.aborted || (error as { name?: string })?.name === "AbortException") return;
    throw error;
  } finally {
    signal?.removeEventListener("abort", onAbort);
  }
}

export function fileName(path: string): string {
  const parts = path.split(/[\\/]/);
  return parts[parts.length - 1] || path;
}

export function fileStem(path: string): string {
  const name = fileName(path);
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(0, dot) : name;
}

export function fileDir(path: string): string {
  const index = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  return index > 0 ? path.slice(0, index) : "";
}

export function extension(path: string): string {
  const name = fileName(path);
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
}

let counter = 0;
export function uid(): string {
  counter += 1;
  return `${Date.now().toString(36)}-${counter}-${Math.random().toString(36).slice(2, 8)}`;
}
