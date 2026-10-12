import { openPdf } from "./pdf";
import { ocrPageText } from "./ocr";
import { classifySoportePage, type SoportePageInfo } from "./soportes";

/**
 * Si una página trae al menos esta cantidad de texto embebido se considera
 * «con texto» y no hace falta aplicarle OCR.
 */
const EMBEDDED_TEXT_THRESHOLD = 60;

export type AnalyzeProgress = {
  file: string;
  /** Página analizada dentro del archivo. */
  page: number;
  /** Páginas analizadas en total (todos los archivos). */
  done: number;
  /** Páginas a analizar en total (todos los archivos). */
  total: number;
};

/** Texto embebido de una página (sin OCR), normalizado a una sola línea. */
async function embeddedText(
  doc: Awaited<ReturnType<typeof openPdf>>["doc"],
  pageNumber: number,
): Promise<string> {
  const page = await doc.getPage(pageNumber);
  const content = await page.getTextContent();
  return content.items
    .map((item) => ("str" in item ? item.str : ""))
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Analiza un PDF de soporte página por página: usa el texto embebido y, cuando
 * la página viene escaneada, le aplica OCR. Devuelve cada página clasificada.
 */
export async function analyzeSoporteFile(
  path: string,
  onProgress?: (progress: AnalyzeProgress) => void,
  offset: { done: number; total: number } = { done: 0, total: 0 },
): Promise<SoportePageInfo[]> {
  const opened = await openPdf(path);
  try {
    const total = opened.doc.numPages;
    const pages: SoportePageInfo[] = [];
    for (let number = 1; number <= total; number += 1) {
      let text = await embeddedText(opened.doc, number);
      let source: SoportePageInfo["source"] = null;

      if (text.length < EMBEDDED_TEXT_THRESHOLD) {
        const ocr = await ocrPageText(opened.doc, number);
        if (ocr.text.trim()) {
          text = [text, ocr.text].join(" ").replace(/\s+/g, " ").trim();
          source = ocr.source;
        }
      }

      pages.push({
        path,
        page: number,
        kind: classifySoportePage(text),
        text,
        source,
      });

      onProgress?.({
        file: path,
        page: number,
        done: offset.done + number,
        total: Math.max(offset.total, offset.done + total),
      });
    }
    return pages;
  } finally {
    await opened.close();
  }
}
