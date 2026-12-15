import { buildPdf, inspectPdf } from "./backend";
import { analyzeSoporteFile } from "./soportes-ocr";
import type { SoportePageInfo } from "./soportes";
import {
  planSoportePages,
  type SoportePlan,
  type SoporteSectionPlan,
  type SoporteTemplate,
} from "./soporte-templates";

export type OrganizeProgress = {
  done: number;
  total: number;
  file: string;
};

export type OrganizeResult = {
  pages: SoportePageInfo[];
  kept: SoportePageInfo[];
  plan: SoportePlan;
  sections: SoporteSectionPlan[];
  warnings: string[];
};

/**
 * Analiza los PDFs (texto embebido + OCR cuando hace falta) y aplica la
 * plantilla activa. Es la misma lógica que usa «Descargar soportes».
 */
export async function planOrganizedFiles(
  files: string[],
  template: SoporteTemplate,
  onProgress?: (progress: OrganizeProgress) => void,
): Promise<OrganizeResult> {
  let totalPages = 0;
  for (const file of files) {
    try {
      totalPages += (await inspectPdf(file)).num_pages;
    } catch {
      // Si no se puede inspeccionar, el OCR lo reportará igual.
    }
  }

  const pages: SoportePageInfo[] = [];
  let donePages = 0;
  for (const file of files) {
    const filePages = await analyzeSoporteFile(file, (progress) => {
      onProgress?.({
        done: donePages + progress.page,
        total: Math.max(totalPages, donePages + progress.page),
        file: progress.file,
      });
    });
    pages.push(...filePages);
    donePages += filePages.length;
  }

  const plan = planSoportePages(pages, template);
  return {
    pages,
    kept: plan.kept,
    plan,
    sections: plan.sections,
    warnings: plan.warnings,
  };
}

/** Genera el PDF organizado a partir de las páginas que conservó la plantilla. */
export async function writeOrganizedPdf(
  result: OrganizeResult,
  outputPath: string,
): Promise<void> {
  await buildPdf(
    result.kept.map((page) => ({ path: page.path, page: page.page })),
    outputPath,
  );
}
