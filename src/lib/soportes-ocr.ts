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

type EmbeddedItem = {
  str: string;
  x: number;
  y: number;
  height: number;
};

/**
 * Texto embebido de una página (sin OCR). Agrupa los fragmentos por línea
 * usando su posición vertical para conservar títulos y orden de lectura.
 */
async function embeddedText(
  doc: Awaited<ReturnType<typeof openPdf>>["doc"],
  pageNumber: number,
): Promise<string> {
  const page = await doc.getPage(pageNumber);
  const content = await page.getTextContent();
  const items: EmbeddedItem[] = [];
  for (const item of content.items) {
    if (!("str" in item)) continue;
    const str = item.str;
    if (!str.trim()) continue;
    items.push({
      str,
      x: item.transform[4],
      y: item.transform[5],
      height: item.height || 0,
    });
  }
  if (items.length === 0) return "";

  const lines: { y: number; items: EmbeddedItem[] }[] = [];
  for (const item of items) {
    const tolerance = Math.max(2, item.height * 0.35);
    const line = lines.find((candidate) => Math.abs(candidate.y - item.y) <= tolerance);
    if (line) line.items.push(item);
    else lines.push({ y: item.y, items: [item] });
  }

  return lines
    .sort((a, b) => b.y - a.y)
    .map((line) =>
      line.items
        .sort((a, b) => a.x - b.x)
        .map((item) => item.str)
        .join(" ")
        .replace(/\s+/g, " ")
        .trim(),
    )
    .filter(Boolean)
    .join("\n")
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
          text = [text.trim(), ocr.text.trim()].filter(Boolean).join("\n");
          source = ocr.source;
        }
      }

      pages.push({
        path,
        page: number,
        kind: classifySoportePage(text),
        text,
        head: text.slice(0, 900),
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
