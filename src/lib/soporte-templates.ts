import { uid } from "./pdf";
import { planOrganizedPages, type SoportePageInfo } from "./soportes";
import {
  defaultSoporteRule,
  pageKey,
  planTemplatePages,
  suggestSoporteTitle,
  type SoportePageMatch,
  type SoportePlan,
  type SoporteSamplePage,
  type SoporteSectionPlan,
  type SoporteTemplate,
  type SoporteTemplateSection,
} from "./soporte-match";

export * from "./soporte-match";

const STORAGE_KEY = "descargar-soportes.templates.v1";
const ACTIVE_KEY = "descargar-soportes.active-template.v1";

/**
 * Plantilla por defecto: conserva exactamente el comportamiento anterior.
 * No tiene páginas de ejemplo; usa `planOrganizedPages`.
 */
export const DEFAULT_SOPORTE_TEMPLATE: SoporteTemplate = {
  id: "builtin-nueva-eps",
  name: "Nueva EPS (actual)",
  description:
    "Autorizaciones de servicio primero y luego la validación del estado. Descarta el resto.",
  engine: "legacy",
  sections: [
    {
      id: "legacy-autorizaciones",
      name: "Autorizaciones",
      samples: [],
      rule: { ...defaultSoporteRule() },
    },
    {
      id: "legacy-estado",
      name: "Estado",
      samples: [],
      rule: { ...defaultSoporteRule(), preferFirstVariant: true },
    },
  ],
  unmatched: "discard",
  globalExclude: ["tramite de objecion"],
  tolerance: "balanced",
  builtin: true,
  createdAt: 0,
  updatedAt: 0,
};

/** Texto máximo que se guarda por página de ejemplo (evita llenar localStorage). */
const MAX_SAMPLE_TEXT = 20_000;

/** Convierte una página analizada en una página de ejemplo de la plantilla. */
export function sampleFromSoportePage(info: SoportePageInfo): SoporteSamplePage {
  const text = info.text.slice(0, MAX_SAMPLE_TEXT);
  return {
    id: uid(),
    page: info.page,
    text,
    head: info.head || text.slice(0, 900),
    title: suggestSoporteTitle(text, info.page),
    variant: 0,
  };
}

/** Reasigna `variant` según el orden actual de las páginas dentro de la sección. */
export function normalizeVariants(section: SoporteTemplateSection): SoporteTemplateSection {
  return {
    ...section,
    samples: section.samples.map((sample, index) => ({ ...sample, variant: index })),
  };
}

/** Clona una plantilla con IDs nuevos (para duplicar o importar). */
export function cloneSoporteTemplate(
  template: SoporteTemplate,
  nameSuffix = " (copia)",
): SoporteTemplate {
  const now = Date.now();
  return {
    ...template,
    id: uid(),
    name: `${template.name}${nameSuffix}`,
    builtin: false,
    sections: template.sections.map((section) => ({
      ...section,
      id: uid(),
      rule: { ...section.rule, exclude: [...section.rule.exclude] },
      samples: section.samples.map((sample) => ({ ...sample, id: uid() })),
    })),
    globalExclude: [...template.globalExclude],
    createdAt: now,
    updatedAt: now,
  };
}

function legacyPlan(pages: SoportePageInfo[], template: SoporteTemplate): SoportePlan {
  const kept = planOrganizedPages(pages);
  const keptKeys = new Set(kept.map(pageKey));
  const autorizaciones = kept.filter((page) => page.kind === "autorizacion");
  const estados = kept.filter((page) => page.kind === "estado");
  const sections: SoporteSectionPlan[] = [
    {
      id: template.sections[0]?.id ?? "legacy-autorizaciones",
      name: template.sections[0]?.name ?? "Autorizaciones",
      kept: autorizaciones,
      matched: pages.filter((page) => page.kind === "autorizacion").length,
      missing: autorizaciones.length === 0,
      required: false,
      variants: [0],
    },
    {
      id: template.sections[1]?.id ?? "legacy-estado",
      name: template.sections[1]?.name ?? "Estado",
      kept: estados,
      matched: pages.filter((page) => page.kind === "estado").length,
      missing: estados.length === 0,
      required: false,
      variants: [0],
    },
  ];
  const matches: SoportePageMatch[] = pages.map((page, order) => {
    const section =
      page.kind === "autorizacion"
        ? sections[0]
        : page.kind === "estado"
          ? sections[1]
          : null;
    return {
      page,
      order,
      sectionId: section?.id ?? null,
      sectionName: section?.name ?? null,
      sampleId: null,
      variant: null,
      score: keptKeys.has(pageKey(page)) ? 1 : 0,
      margin: 1,
      ambiguous: false,
      lowConfidence: false,
      excluded: false,
      reason:
        page.kind === "autorizacion"
          ? "Autorización detectada por las reglas actuales"
          : page.kind === "estado"
            ? "Estado detectado por las reglas actuales"
            : "Sin coincidencia con las reglas actuales",
    };
  });
  const unmatched = pages.filter((page) => !keptKeys.has(pageKey(page)));
  const warnings: string[] = [];
  if (kept.length === 0) {
    warnings.push("No se encontraron autorizaciones ni validación de estado reconocibles.");
  }
  return {
    kept,
    sections,
    matches,
    unmatched,
    discarded: unmatched,
    warnings,
  };
}

/**
 * Compara cada página real contra la plantilla activa. La plantilla incorporada
 * usa las reglas fijas de siempre; las plantillas con PDF de ejemplo comparan
 * textos y aplican sus reglas.
 */
export function planSoportePages(
  pages: SoportePageInfo[],
  template: SoporteTemplate,
): SoportePlan {
  if (template.engine === "legacy") return legacyPlan(pages, template);
  return planTemplatePages(pages, template);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function textValue(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function normalizeRule(value: unknown): SoporteTemplate["sections"][number]["rule"] {
  const rule = isRecord(value) ? value : {};
  const keep = rule.keep === "first" || rule.keep === "last" ? rule.keep : "all";
  return {
    keep,
    required: rule.required === true,
    exclude: Array.isArray(rule.exclude)
      ? rule.exclude.map(textValue).filter(Boolean)
      : [],
    preferFirstVariant: rule.preferFirstVariant === true,
  };
}

function normalizeSample(value: unknown): SoporteSamplePage | null {
  if (!isRecord(value)) return null;
  const text = textValue(value.text).slice(0, MAX_SAMPLE_TEXT);
  if (!text.trim()) return null;
  const page = typeof value.page === "number" ? value.page : 1;
  return {
    id: textValue(value.id) || uid(),
    page,
    text,
    head: textValue(value.head) || text.slice(0, 900),
    title: textValue(value.title) || `Página ${page}`,
    variant: typeof value.variant === "number" ? value.variant : 0,
  };
}

function normalizeSection(value: unknown): SoporteTemplateSection | null {
  if (!isRecord(value)) return null;
  const samples = Array.isArray(value.samples)
    ? value.samples
        .map(normalizeSample)
        .filter((sample): sample is SoporteSamplePage => sample !== null)
    : [];
  if (samples.length === 0) return null;
  return {
    id: textValue(value.id) || uid(),
    name: textValue(value.name) || "Sección",
    samples: samples.map((sample, index) => ({ ...sample, variant: index })),
    rule: normalizeRule(value.rule),
  };
}

/** Normaliza una plantilla venida de localStorage o de un JSON importado. */
export function normalizeSoporteTemplate(value: unknown): SoporteTemplate | null {
  if (!isRecord(value)) return null;
  const name = textValue(value.name).trim();
  const engine = value.engine === "legacy" ? "legacy" : "sample";
  const sectionsValue = Array.isArray(value.sections) ? value.sections : [];
  const sections = sectionsValue
    .map(normalizeSection)
    .filter((section): section is SoporteTemplateSection => section !== null);
  if (engine === "sample" && sections.length === 0) return null;
  if (!name) return null;
  const now = Date.now();
  return {
    id: textValue(value.id) || uid(),
    name,
    description: textValue(value.description),
    engine,
    samplePath: textValue(value.samplePath) || undefined,
    samplePageCount:
      typeof value.samplePageCount === "number" ? value.samplePageCount : undefined,
    sections,
    unmatched: value.unmatched === "append" ? "append" : "discard",
    globalExclude: Array.isArray(value.globalExclude)
      ? value.globalExclude.map(textValue).filter(Boolean)
      : [],
    tolerance:
      value.tolerance === "strict" || value.tolerance === "flexible"
        ? value.tolerance
        : "balanced",
    builtin: value.builtin === true,
    createdAt: typeof value.createdAt === "number" ? value.createdAt : now,
    updatedAt: typeof value.updatedAt === "number" ? value.updatedAt : now,
  };
}

/** Plantillas disponibles: la incorporada siempre va primero. */
export function loadSoporteTemplates(): SoporteTemplate[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [DEFAULT_SOPORTE_TEMPLATE];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [DEFAULT_SOPORTE_TEMPLATE];
    const custom = parsed
      .map(normalizeSoporteTemplate)
      .filter(
        (template): template is SoporteTemplate =>
          template !== null &&
          !template.builtin &&
          template.id !== DEFAULT_SOPORTE_TEMPLATE.id,
      );
    return [DEFAULT_SOPORTE_TEMPLATE, ...custom];
  } catch {
    return [DEFAULT_SOPORTE_TEMPLATE];
  }
}

export function saveSoporteTemplates(templates: SoporteTemplate[]): void {
  try {
    const custom = templates.filter(
      (template) => !template.builtin && template.id !== DEFAULT_SOPORTE_TEMPLATE.id,
    );
    localStorage.setItem(STORAGE_KEY, JSON.stringify(custom));
  } catch {
    // Sin persistencia disponible; no es crítico.
  }
}

export function loadActiveSoporteTemplateId(): string {
  try {
    return localStorage.getItem(ACTIVE_KEY) || DEFAULT_SOPORTE_TEMPLATE.id;
  } catch {
    return DEFAULT_SOPORTE_TEMPLATE.id;
  }
}

export function saveActiveSoporteTemplateId(id: string): void {
  try {
    localStorage.setItem(ACTIVE_KEY, id);
  } catch {
    // Sin persistencia disponible; no es crítico.
  }
}

export function soporteTemplatesToJson(templates: SoporteTemplate[]): string {
  return JSON.stringify(
    {
      app: "office-manager",
      kind: "soporte-templates",
      version: 1,
      templates: templates.filter((template) => !template.builtin),
    },
    null,
    2,
  );
}

/** Acepta el formato exportado o un arreglo plano de plantillas. */
export function parseSoporteTemplatesJson(text: string): SoporteTemplate[] {
  const parsed = JSON.parse(text) as unknown;
  const raw = Array.isArray(parsed)
    ? parsed
    : isRecord(parsed) && Array.isArray(parsed.templates)
      ? parsed.templates
      : null;
  if (!raw) throw new Error("El archivo no contiene plantillas de soportes.");
  const templates = raw
    .map(normalizeSoporteTemplate)
    .filter(
      (template): template is SoporteTemplate =>
        template !== null && !template.builtin,
    );
  if (templates.length === 0) {
    throw new Error("No se encontraron plantillas válidas en el archivo.");
  }
  return templates;
}
