import { copyFile, copyFiles, type StagedFile } from "./soportes-staging";
import { mergePdfs, uniqueOutputPath } from "./backend";
import { forgetPdf } from "./pdf";
import { planOrganizedFiles, writeOrganizedPdf } from "./soportes-organize";
import type { SoporteTemplate } from "./soporte-templates";
import type { SaveMode } from "../components/SoportesSavePanel";

export type SaveFile = {
  file: StagedFile;
  factura: string;
};

export type SaveProgress = {
  done: number;
  total: number;
  message: string;
};

export type SaveResult = {
  saved: string[];
  warnings: string[];
};

function groupFiles(files: SaveFile[]): Array<{ factura: string; files: StagedFile[] }> {
  const map = new Map<string, StagedFile[]>();
  for (const item of files) {
    const list = map.get(item.factura) ?? [];
    list.push(item.file);
    map.set(item.factura, list);
  }
  return [...map.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([factura, list]) => ({ factura, files: list }));
}

function safeName(value: string): string {
  return value.replace(/[<>:"/\\|?*]/g, "_").trim() || "soportes";
}

function stamp(): string {
  const now = new Date();
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}_${pad(now.getHours())}${pad(now.getMinutes())}`;
}

/**
 * Guarda las copias temporales en el destino elegido. Solo salen del
 * temporales los archivos seleccionados; el resto se borra al cerrar la app.
 */
export async function saveSoportes(options: {
  mode: SaveMode;
  files: SaveFile[];
  destination: string;
  keepOriginals: boolean;
  template: SoporteTemplate | null;
  onProgress?: (progress: SaveProgress) => void;
  onOcrProgress?: (progress: { done: number; total: number; file: string }) => void;
}): Promise<SaveResult> {
  const { mode, files, destination, keepOriginals, template } = options;
  const saved: string[] = [];
  const warnings: string[] = [];
  const groups = groupFiles(files);
  const total = groups.length;
  let done = 0;

  if (mode === "global") {
    const ordered = groups.flatMap((group) => group.files);
    if (ordered.length === 0) throw new Error("No hay archivos marcados.");
    options.onProgress?.({
      done: 0,
      total: ordered.length,
      message: "Uniendo todos los archivos…",
    });
    const out = await uniqueOutputPath(
      destination,
      `Soportes_${stamp()}.pdf`,
    );
    await mergePdfs(
      ordered.map((file) => file.path),
      out,
    );
    forgetPdf(out);
    saved.push(out);
    options.onProgress?.({
      done: ordered.length,
      total: ordered.length,
      message: "PDF global generado.",
    });
    return { saved, warnings };
  }

  if (mode === "organizado" && !template) {
    throw new Error("No hay una plantilla OCR activa.");
  }

  for (const group of groups) {
    const numero = safeName(group.factura);
    options.onProgress?.({
      done,
      total,
      message: `${group.factura} · ${mode === "originales" ? "copiando" : "guardando"}…`,
    });

    if (mode === "originales") {
      const paths = await copyFiles(
        group.files.map((file) => file.path),
        destination,
        numero,
      );
      saved.push(...paths);
    } else if (mode === "unido") {
      const out = await uniqueOutputPath(destination, `${numero}.pdf`);
      if (group.files.length === 1) {
        await copyFile(group.files[0].path, out);
      } else {
        await mergePdfs(
          group.files.map((file) => file.path),
          out,
        );
      }
      forgetPdf(out);
      saved.push(out);
      if (keepOriginals) {
        saved.push(
          ...(await copyFiles(
            group.files.map((file) => file.path),
            destination,
            numero,
          )),
        );
      }
    } else if (mode === "organizado" && template) {
      const plan = await planOrganizedFiles(
        group.files.map((file) => file.path),
        template,
        options.onOcrProgress,
      );
      if (plan.kept.length === 0) {
        warnings.push(
          `${group.factura}: la plantilla no reconoció páginas; no se generó el organizado.`,
        );
      } else {
        const out = await uniqueOutputPath(
          destination,
          `${numero}-organizado.pdf`,
        );
        await writeOrganizedPdf(plan, out);
        forgetPdf(out);
        saved.push(out);
      }
      if (plan.warnings.length > 0) {
        warnings.push(`${group.factura}: ${plan.warnings.join(" ")}`);
      }
      if (keepOriginals) {
        saved.push(
          ...(await copyFiles(
            group.files.map((file) => file.path),
            destination,
            numero,
          )),
        );
      }
    }

    done += 1;
    options.onProgress?.({
      done,
      total,
      message: `${group.factura} listo.`,
    });
  }

  return { saved, warnings };
}
