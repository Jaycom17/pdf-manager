import { loadPdf, fileName } from "./pdf";
import { ocrPageText } from "./ocr";
import type { SheetOut } from "./nuevaeps";

export type ExtractVar = {
  id: string;
  name: string;
  pattern: string;
};

export type ExtractScope = "file" | "page";

export type PageText = {
  page: number;
  text: string;
  usedOcr: boolean;
};

export type FileText = {
  file: string;
  pages: PageText[];
};

/** Permite el prefijo `(?i)` para buscar sin distinguir mayúsculas. */
function normalize(pattern: string): { source: string; flags: string } {
  let source = pattern;
  let flags = "g";
  if (source.startsWith("(?i)")) {
    source = source.slice(4);
    flags += "i";
  }
  return { source, flags };
}

export function isValidPattern(pattern: string): boolean {
  if (!pattern.trim()) return false;
  try {
    const { source, flags } = normalize(pattern);
    new RegExp(source, flags);
    return true;
  } catch {
    return false;
  }
}

/** Usa el primer grupo de captura con valor; si no hay, toda la coincidencia. */
function capture(match: RegExpMatchArray): string {
  for (let index = 1; index < match.length; index += 1) {
    if (match[index] !== undefined) return match[index].trim();
  }
  return (match[0] ?? "").trim();
}

export function applyVariables(text: string, variables: ExtractVar[]): string[] {
  return variables.map((variable) => {
    if (!isValidPattern(variable.pattern)) return "";
    const { source, flags } = normalize(variable.pattern);
    const found: string[] = [];
    for (const match of text.matchAll(new RegExp(source, flags))) {
      const value = capture(match);
      if (value) found.push(value);
    }
    return found.join(" | ");
  });
}

export async function readPdfPages(
  path: string,
  withOcr: boolean,
  onPage?: (page: number, pages: number) => void,
): Promise<PageText[]> {
  const doc = await loadPdf(path);
  const pages: PageText[] = [];
  for (let number = 1; number <= doc.numPages; number += 1) {
    const page = await doc.getPage(number);
    const content = await page.getTextContent();
    let text = content.items
      .map((item) => {
        const part = item as { str?: string; hasEOL?: boolean };
        return (part.str ?? "") + (part.hasEOL ? "\n" : "");
      })
      .join("")
      .replace(/[ \t]+/g, " ")
      .replace(/\n{2,}/g, "\n")
      .trim();
    let usedOcr = false;
    if (!text && withOcr) {
      const result = await ocrPageText(doc, number);
      text = result.text;
      usedOcr = true;
    }
    pages.push({ page: number, text, usedOcr });
    onPage?.(number, doc.numPages);
  }
  return pages;
}

export function buildExtraction(
  results: FileText[],
  variables: ExtractVar[],
  scope: ExtractScope,
): SheetOut {
  const names = variables.map((variable, index) => variable.name.trim() || `Variable ${index + 1}`);
  const headers = scope === "page" ? ["Archivo", "Página", ...names] : ["Archivo", ...names];
  const rows: string[][] = [];
  for (const result of results) {
    if (scope === "page") {
      for (const page of result.pages) {
        rows.push([fileName(result.file), String(page.page), ...applyVariables(page.text, variables)]);
      }
    } else {
      const text = result.pages.map((page) => page.text).join("\n");
      rows.push([fileName(result.file), ...applyVariables(text, variables)]);
    }
  }
  return { name: "Extracción", headers, rows };
}

export function scopeNeedsOcr(results: FileText[]): boolean {
  return results.some((result) => result.pages.some((page) => page.usedOcr));
}
