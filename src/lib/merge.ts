import { fileName, fileStem } from "./pdf";

/** Patrón con el que se agrupan y ordenan los PDFs de una carpeta. */
export type MergePattern = {
  /** Regex aplicada al nombre sin extensión. Debe capturar un grupo `base`. */
  regex: string;
  /** Variantes en orden de prioridad; "" representa «sin sufijo». */
  variants: string[];
  ignoreCase: boolean;
  ignoreLeadingZeros: boolean;
};

export type MergePreset = {
  id: string;
  label: string;
  description: string;
  pattern: MergePattern;
};

export const PRESETS: MergePreset[] = [
  {
    id: "sjp-t-first",
    label: "Facturas SJP · -T primero",
    description: "SJP0000123456-T.pdf antes que SJP0000123456.pdf (ignora ceros a la izquierda).",
    pattern: {
      regex: "^(?<base>SJP\\s*\\d+)(?<variant>-T)?$",
      variants: ["-T", ""],
      ignoreCase: true,
      ignoreLeadingZeros: true,
    },
  },
  {
    id: "sjp-normal-first",
    label: "Facturas SJP · normal primero",
    description: "SJP0000123456.pdf antes que SJP0000123456-T.pdf.",
    pattern: {
      regex: "^(?<base>SJP\\s*\\d+)(?<variant>-T)?$",
      variants: ["", "-T"],
      ignoreCase: true,
      ignoreLeadingZeros: true,
    },
  },
  {
    id: "suffix-t-first",
    label: "Cualquier nombre · sufijo -T primero",
    description: "Agrupa por nombre base y pone el archivo «-T» primero, sea cual sea el prefijo.",
    pattern: {
      regex: "^(?<base>.+?)(?<variant>-T)?$",
      variants: ["-T", ""],
      ignoreCase: true,
      ignoreLeadingZeros: false,
    },
  },
  {
    id: "plain",
    label: "Sin variantes · orden alfabético",
    description: "No agrupa: une todos los PDFs en orden natural por nombre.",
    pattern: {
      regex: "^(?<base>.+)$",
      variants: [""],
      ignoreCase: true,
      ignoreLeadingZeros: false,
    },
  },
];

export type GroupOrder = "natural" | "folder";

export type MergePlanItem = {
  path: string;
  name: string;
  stem: string;
  base: string;
  variant: string;
  groupKey: string;
};

export type MergeGroup = {
  key: string;
  base: string;
  items: MergePlanItem[];
};

export type MergePlan = {
  matched: MergePlanItem[];
  groups: MergeGroup[];
  unmatched: string[];
  error: string | null;
};

const NO_SUFFIX = "(sin sufijo)";

export function naturalCompare(a: string, b: string): number {
  return a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });
}

export function compilePattern(pattern: MergePattern): RegExp | null {
  try {
    return new RegExp(pattern.regex, pattern.ignoreCase ? "iu" : "u");
  } catch {
    return null;
  }
}

export function normalizeBase(base: string, pattern: MergePattern): string {
  let value = base.trim();
  if (pattern.ignoreCase) value = value.toUpperCase();
  if (pattern.ignoreLeadingZeros) {
    value = value.replace(/\d+/g, (digits) => digits.replace(/^0+(?=\d)/, ""));
  }
  return value;
}

function variantKey(value: string, ignoreCase: boolean): string {
  return ignoreCase ? value.toUpperCase() : value;
}

/** Serializa las variantes para mostrar en el editor («» → «(sin sufijo)»). */
export function formatVariants(variants: string[]): string {
  return variants.map((value) => (value === "" ? NO_SUFFIX : value)).join(", ");
}

/** Lee el texto del editor aceptando «(sin sufijo)» como cadena vacía. */
export function parseVariants(text: string): string[] {
  const seen = new Set<string>();
  const values: string[] = [];
  for (const part of text.split(",")) {
    const raw = part.trim();
    const value = /^(\(sin sufijo\)|sin sufijo|vac[ií]o|∅|)$/i.test(raw) ? "" : raw;
    if (seen.has(value)) continue;
    seen.add(value);
    values.push(value);
  }
  return values;
}

export function planMerge(
  files: string[],
  pattern: MergePattern,
  groupOrder: GroupOrder = "natural",
): MergePlan {
  const regex = compilePattern(pattern);
  if (!regex) {
    return { matched: [], groups: [], unmatched: [], error: "La expresión regular no es válida." };
  }

  const variantList = pattern.variants.map((value) => variantKey(value, pattern.ignoreCase));
  const items: MergePlanItem[] = [];
  const unmatched: string[] = [];
  let missingBase = false;

  for (const path of files) {
    const stem = fileStem(path);
    const match = regex.exec(stem);
    const base = match?.groups?.base;
    if (!match || base === undefined) {
      if (match) missingBase = true;
      unmatched.push(path);
      continue;
    }
    items.push({
      path,
      name: fileName(path),
      stem,
      base,
      variant: match.groups?.variant ?? "",
      groupKey: normalizeBase(base, pattern),
    });
  }

  const variantIndex = (value: string) => {
    const index = variantList.indexOf(variantKey(value, pattern.ignoreCase));
    return index === -1 ? Number.MAX_SAFE_INTEGER : index;
  };

  const groupMap = new Map<string, MergeGroup>();
  for (const item of items) {
    let group = groupMap.get(item.groupKey);
    if (!group) {
      group = { key: item.groupKey, base: item.base, items: [] };
      groupMap.set(item.groupKey, group);
    }
    group.items.push(item);
  }

  const groups = [...groupMap.values()];
  for (const group of groups) {
    group.items.sort((a, b) => {
      const diff = variantIndex(a.variant) - variantIndex(b.variant);
      if (diff !== 0) return diff;
      const byVariant = naturalCompare(a.variant, b.variant);
      return byVariant !== 0 ? byVariant : naturalCompare(a.name, b.name);
    });
  }

  if (groupOrder === "natural") {
    groups.sort((a, b) => naturalCompare(a.key, b.key));
  }

  return {
    matched: groups.flatMap((group) => group.items),
    groups,
    unmatched,
    error: missingBase
      ? "El patrón debe incluir un grupo con nombre «base», por ejemplo (?<base>...)."
      : null,
  };
}

const STORAGE_KEY = "pdfmerge.folder.config.v1";

export type FolderMergeConfig = {
  presetId: string;
  pattern: MergePattern;
  groupOrder: GroupOrder;
  outputName: string;
  lastDir: string;
};

export function defaultMergeConfig(): FolderMergeConfig {
  const preset = PRESETS[0];
  return {
    presetId: preset.id,
    pattern: preset.pattern,
    groupOrder: "natural",
    outputName: "facturas-unidas",
    lastDir: "",
  };
}

export function loadMergeConfig(): FolderMergeConfig {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<FolderMergeConfig>;
      const fallback = defaultMergeConfig();
      const pattern = parsed.pattern ?? fallback.pattern;
      return {
        presetId: parsed.presetId ?? fallback.presetId,
        pattern: {
          regex: pattern.regex ?? fallback.pattern.regex,
          variants: Array.isArray(pattern.variants) ? pattern.variants.map(String) : fallback.pattern.variants,
          ignoreCase: pattern.ignoreCase ?? fallback.pattern.ignoreCase,
          ignoreLeadingZeros: pattern.ignoreLeadingZeros ?? fallback.pattern.ignoreLeadingZeros,
        },
        groupOrder: parsed.groupOrder ?? fallback.groupOrder,
        outputName: parsed.outputName ?? fallback.outputName,
        lastDir: parsed.lastDir ?? fallback.lastDir,
      };
    }
  } catch {
    // Configuración corrupta: se usa la de por defecto.
  }
  return defaultMergeConfig();
}

export function saveMergeConfig(config: FolderMergeConfig): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(config));
  } catch {
    // Sin persistencia disponible; no es crítico.
  }
}
