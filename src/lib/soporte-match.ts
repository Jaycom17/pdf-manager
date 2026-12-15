import type { SoportePageInfo } from "./soportes";

/**
 * Motor de coincidencia del organizador de soportes.
 *
 * Este módulo es puro (no depende de Tauri, PDF.js ni OCR) para poder probar
 * la comparación de páginas por separado. `soporte-templates.ts` lo envuelve
 * con el almacenamiento de plantillas y el modo legado.
 */

export type SoporteKeepRule = "all" | "first" | "last";
export type SoporteTolerance = "strict" | "balanced" | "flexible";
export type SoporteUnmatched = "discard" | "append";

export type SoporteTemplateRule = {
  /** Cuántas páginas de la sección se conservan. */
  keep: SoporteKeepRule;
  /** Avisar cuando la sección no aparece en una factura. */
  required: boolean;
  /** Frases que descartan una página de esta sección. */
  exclude: string[];
  /**
   * Si la sección tiene varias variantes (varias páginas de ejemplo), usar
   * solo la primera que aparezca. Ej.: Nueva EPS antes que ADRES.
   */
  preferFirstVariant: boolean;
};

/** Una página del PDF de ejemplo. */
export type SoporteSamplePage = {
  id: string;
  /** Página 1-based dentro del PDF de ejemplo. */
  page: number;
  /** Texto completo reconocido. */
  text: string;
  /** Primeras líneas (encabezado) para comparar títulos. */
  head: string;
  /** Título sugerido, editable por el usuario. */
  title: string;
  /** Prioridad dentro de la sección: 0 es la variante preferida. */
  variant: number;
};

/** Una sección de la plantilla: un tipo de soporte y sus páginas de ejemplo. */
export type SoporteTemplateSection = {
  id: string;
  name: string;
  samples: SoporteSamplePage[];
  rule: SoporteTemplateRule;
};

export type SoporteTemplate = {
  id: string;
  name: string;
  description: string;
  /** `legacy` replica las reglas fijas actuales; `sample` compara textos. */
  engine: "legacy" | "sample";
  /** Ruta del PDF de ejemplo (solo referencia; el texto ya está guardado). */
  samplePath?: string;
  samplePageCount?: number;
  sections: SoporteTemplateSection[];
  /** Qué hacer con las páginas que no coinciden con ninguna sección. */
  unmatched: SoporteUnmatched;
  /** Frases que descartan una página antes de compararla. */
  globalExclude: string[];
  tolerance: SoporteTolerance;
  /** Plantilla incorporada: no se edita ni se borra. */
  builtin?: boolean;
  createdAt: number;
  updatedAt: number;
};

export type SoporteSectionPlan = {
  id: string;
  name: string;
  kept: SoportePageInfo[];
  /** Páginas que coincidieron con la sección antes de aplicar la regla. */
  matched: number;
  /** La sección quedó sin páginas. */
  missing: boolean;
  /** La plantilla pidió avisar si la sección no aparece. */
  required: boolean;
  /** Variantes que quedaron representadas. */
  variants: number[];
};

export type SoportePageMatch = {
  page: SoportePageInfo;
  /** Posición de la página dentro de la factura (archivo y página). */
  order: number;
  sectionId: string | null;
  sectionName: string | null;
  sampleId: string | null;
  variant: number | null;
  score: number;
  /** Diferencia con la segunda mejor sección. */
  margin: number;
  /** Coincide con dos secciones casi por igual. */
  ambiguous: boolean;
  /** Pasó el umbral por poco; conviene revisarla. */
  lowConfidence: boolean;
  /** La descartó una frase de exclusión. */
  excluded: boolean;
  reason: string;
};

export type SoportePlan = {
  kept: SoportePageInfo[];
  sections: SoporteSectionPlan[];
  matches: SoportePageMatch[];
  unmatched: SoportePageInfo[];
  /** Páginas que no quedaron en el PDF final. */
  discarded: SoportePageInfo[];
  warnings: string[];
};

/** Frases de relleno que no aportan a la comparación. */
const STOPWORDS = new Set([
  "a",
  "al",
  "algo",
  "algunas",
  "algunos",
  "ante",
  "antes",
  "como",
  "con",
  "contra",
  "cual",
  "cuando",
  "de",
  "del",
  "desde",
  "donde",
  "dos",
  "el",
  "ella",
  "ellas",
  "ellos",
  "en",
  "entre",
  "era",
  "eran",
  "es",
  "esa",
  "esas",
  "ese",
  "eso",
  "esos",
  "esta",
  "estas",
  "este",
  "esto",
  "estos",
  "fue",
  "han",
  "hasta",
  "hay",
  "la",
  "las",
  "le",
  "les",
  "lo",
  "los",
  "mas",
  "me",
  "mi",
  "mis",
  "mucho",
  "muchos",
  "muy",
  "nada",
  "ni",
  "no",
  "nos",
  "o",
  "otra",
  "otras",
  "otro",
  "otros",
  "para",
  "pero",
  "poco",
  "por",
  "porque",
  "que",
  "quien",
  "quienes",
  "se",
  "sea",
  "ser",
  "si",
  "sin",
  "sobre",
  "son",
  "su",
  "sus",
  "tal",
  "tambien",
  "tanto",
  "te",
  "tiene",
  "todo",
  "todos",
  "tu",
  "tus",
  "un",
  "una",
  "unas",
  "uno",
  "unos",
  "y",
  "ya",
  "yo",
]);

const TOLERANCE: Record<SoporteTolerance, { threshold: number; margin: number }> = {
  strict: { threshold: 0.52, margin: 0.08 },
  balanced: { threshold: 0.38, margin: 0.04 },
  flexible: { threshold: 0.28, margin: 0.02 },
};

export function defaultSoporteRule(): SoporteTemplateRule {
  return {
    keep: "all",
    required: false,
    exclude: [],
    preferFirstVariant: false,
  };
}

export function normalizeSoporteText(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Quita números (documentos, fechas, códigos) para no comparar datos. */
function cleanSoporteText(text: string): string {
  return normalizeSoporteText(text).replace(/\d+/g, " ").replace(/\s+/g, " ").trim();
}

function soporteTokens(text: string): string[] {
  return cleanSoporteText(text)
    .split(" ")
    .filter(
      (token) =>
        token.length >= 2 &&
        token.length <= 32 &&
        !STOPWORDS.has(token) &&
        !/^\d+$/.test(token),
    );
}

function soporteGrams(text: string): Set<string> {
  const clean = cleanSoporteText(text);
  const padded = ` ${clean} `;
  const grams = new Set<string>();
  for (let index = 0; index + 3 <= padded.length; index += 1) {
    grams.add(padded.slice(index, index + 3));
  }
  return grams;
}

function phraseList(tokens: string[]): string[] {
  const phrases: string[] = [];
  for (let index = 0; index < tokens.length - 1; index += 1) {
    phrases.push(`${tokens[index]} ${tokens[index + 1]}`);
    if (index + 2 < tokens.length) {
      phrases.push(`${tokens[index]} ${tokens[index + 1]} ${tokens[index + 2]}`);
    }
  }
  return phrases;
}

type PreparedText = {
  normalized: string;
  tokenList: string[];
  tokens: Set<string>;
  grams: Set<string>;
  headTokens: Set<string>;
  headGrams: Set<string>;
  phraseList: string[];
  phrases: Set<string>;
};

function prepareText(raw: string): PreparedText {
  const normalized = cleanSoporteText(raw);
  const tokenList = soporteTokens(raw);
  const head = raw.slice(0, 900);
  const phrases = phraseList(tokenList);
  return {
    normalized,
    tokenList,
    tokens: new Set(tokenList),
    grams: soporteGrams(raw),
    headTokens: new Set(soporteTokens(head)),
    headGrams: soporteGrams(head),
    phraseList: phrases,
    phrases: new Set(phrases),
  };
}

function buildIdf(texts: PreparedText[]): Map<string, number> {
  const frequency = new Map<string, number>();
  for (const text of texts) {
    for (const token of text.tokens) {
      frequency.set(token, (frequency.get(token) ?? 0) + 1);
    }
  }
  const total = Math.max(1, texts.length);
  const idf = new Map<string, number>();
  for (const [token, count] of frequency) {
    idf.set(token, Math.log((total + 1) / (count + 1)) + 1);
  }
  return idf;
}

function weightedContainment(
  sample: Set<string>,
  target: Set<string>,
  idf: Map<string, number>,
): number {
  if (sample.size === 0) return 0;
  let matched = 0;
  let total = 0;
  for (const token of sample) {
    const weight = idf.get(token) ?? 1;
    total += weight;
    if (target.has(token)) matched += weight;
  }
  return total > 0 ? matched / total : 0;
}

function weightedJaccard(
  a: Set<string>,
  b: Set<string>,
  idf: Map<string, number>,
): number {
  if (a.size === 0 && b.size === 0) return 0;
  let intersection = 0;
  let union = 0;
  for (const token of a) {
    const weight = idf.get(token) ?? 1;
    union += weight;
    if (b.has(token)) intersection += weight;
  }
  for (const token of b) {
    if (!a.has(token)) union += idf.get(token) ?? 1;
  }
  return union > 0 ? intersection / union : 0;
}

function weightedSetScore(
  a: Set<string>,
  b: Set<string>,
  idf: Map<string, number>,
): number {
  return 0.6 * weightedContainment(a, b, idf) + 0.4 * weightedJaccard(a, b, idf);
}

function phraseScore(
  sample: PreparedText,
  target: PreparedText,
  idf: Map<string, number>,
): number {
  if (sample.phraseList.length === 0) return 0;
  const seen = new Set<string>();
  let matched = 0;
  let total = 0;
  for (const phrase of sample.phraseList) {
    if (seen.has(phrase)) continue;
    seen.add(phrase);
    const tokens = phrase.split(" ");
    const weight =
      tokens.reduce((sum, token) => sum + (idf.get(token) ?? 1), 0) / tokens.length;
    total += weight;
    if (target.phrases.has(phrase)) matched += weight;
  }
  return total > 0 ? matched / total : 0;
}

function dice(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let intersection = 0;
  for (const gram of a) {
    if (b.has(gram)) intersection += 1;
  }
  return (2 * intersection) / (a.size + b.size);
}

/** Similitud combinada entre una página de ejemplo y una página real. */
export function soporteSimilarity(sampleText: string, targetText: string): number {
  const sample = prepareText(sampleText);
  const target = prepareText(targetText);
  return similarity(sample, target, buildIdf([sample, target]));
}

function similarity(
  sample: PreparedText,
  target: PreparedText,
  idf: Map<string, number>,
): number {
  const token = weightedSetScore(sample.tokens, target.tokens, idf);
  const phrase = phraseScore(sample, target, idf);
  const chars = dice(sample.grams, target.grams);
  const head =
    0.55 * dice(sample.headGrams, target.headGrams) +
    0.45 * weightedSetScore(sample.headTokens, target.headTokens, idf);
  return Math.max(0, Math.min(1, 0.34 * token + 0.24 * phrase + 0.2 * chars + 0.22 * head));
}

export function pageKey(page: SoportePageInfo): string {
  return `${page.path}\u0000${page.page}`;
}

function includesAny(text: string, phrases: string[]): boolean {
  return phrases.some((phrase) => phrase.length > 0 && text.includes(phrase));
}

/** Sugiere un nombre de sección a partir del encabezado de la página. */
export function suggestSoporteTitle(text: string, page: number): string {
  const lines = text
    .split(/\r?\n| {2,}/)
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter(Boolean);
  for (const line of lines) {
    if (
      line.length >= 4 &&
      line.length <= 70 &&
      !/^[\d\s./-]+$/.test(line) &&
      !/^\d/.test(line)
    ) {
      return line;
    }
  }
  const compact = text.replace(/\s+/g, " ").trim();
  if (compact) return compact.slice(0, 60);
  return `Página ${page}`;
}

/**
 * Agrupa páginas de ejemplo parecidas. Devuelve índices del arreglo recibido.
 * Es solo una sugerencia: el usuario decide si la aplica.
 */
export function suggestSampleGroups(samples: SoporteSamplePage[]): number[][] {
  if (samples.length < 2) return [];
  const prepared = samples.map((sample) => prepareText(sample.text));
  const idf = buildIdf(prepared);
  const parent = samples.map((_, index) => index);
  const find = (value: number): number => {
    let current = value;
    while (parent[current] !== current) {
      parent[current] = parent[parent[current]];
      current = parent[current];
    }
    return current;
  };
  const union = (a: number, b: number) => {
    const rootA = find(a);
    const rootB = find(b);
    if (rootA !== rootB) parent[rootB] = rootA;
  };
  for (let a = 0; a < samples.length; a += 1) {
    for (let b = a + 1; b < samples.length; b += 1) {
      if (similarity(prepared[a], prepared[b], idf) >= 0.58) union(a, b);
    }
  }
  const groups = new Map<number, number[]>();
  for (let index = 0; index < samples.length; index += 1) {
    const root = find(index);
    const group = groups.get(root) ?? [];
    group.push(index);
    groups.set(root, group);
  }
  return [...groups.values()].filter((group) => group.length > 1);
}

/**
 * Compara cada página real contra las páginas de ejemplo de la plantilla y
 * devuelve el plan de páginas que deben quedar, en orden.
 */
export function planTemplatePages(
  pages: SoportePageInfo[],
  template: SoporteTemplate,
): SoportePlan {
  const sections = template.sections.filter((section) => section.samples.length > 0);
  if (sections.length === 0) {
    return {
      kept: [],
      sections: [],
      matches: [],
      unmatched: pages,
      discarded: pages,
      warnings: ["La plantilla no tiene páginas de ejemplo. Cárgale un PDF para poder organizar."],
    };
  }

  const preparedSamples = sections.flatMap((section) =>
    section.samples.map((sample) => ({
      section,
      sample,
      prepared: prepareText(sample.text),
    })),
  );
  const preparedPages = pages.map((page) => ({
    page,
    prepared: prepareText(page.text),
  }));
  const idf = buildIdf([
    ...preparedPages.map((entry) => entry.prepared),
    ...preparedSamples.map((entry) => entry.prepared),
  ]);
  const tolerance = TOLERANCE[template.tolerance] ?? TOLERANCE.balanced;
  const globalExclude = template.globalExclude
    .map((phrase) => normalizeSoporteText(phrase))
    .filter(Boolean);
  const sectionExclude = new Map(
    sections.map((section) => [
      section.id,
      section.rule.exclude.map((phrase) => normalizeSoporteText(phrase)).filter(Boolean),
    ]),
  );

  const matches: SoportePageMatch[] = [];
  for (let order = 0; order < preparedPages.length; order += 1) {
    const { page, prepared } = preparedPages[order];
    const base: SoportePageMatch = {
      page,
      order,
      sectionId: null,
      sectionName: null,
      sampleId: null,
      variant: null,
      score: 0,
      margin: 1,
      ambiguous: false,
      lowConfidence: false,
      excluded: false,
      reason: "",
    };

    if (prepared.normalized.length < 8) {
      matches.push({ ...base, reason: "La página no tiene texto reconocible" });
      continue;
    }
    if (includesAny(prepared.normalized, globalExclude)) {
      matches.push({ ...base, excluded: true, reason: "Coincide con una exclusión global" });
      continue;
    }

    const scoresBySection = new Map<
      string,
      { section: SoporteTemplateSection; sample: SoporteSamplePage; score: number }
    >();
    for (const entry of preparedSamples) {
      const exclude = sectionExclude.get(entry.section.id) ?? [];
      if (includesAny(prepared.normalized, exclude)) continue;
      const score = similarity(entry.prepared, prepared, idf);
      const current = scoresBySection.get(entry.section.id);
      if (!current || score > current.score) {
        scoresBySection.set(entry.section.id, {
          section: entry.section,
          sample: entry.sample,
          score,
        });
      }
    }

    const ranked = [...scoresBySection.values()].sort((a, b) => b.score - a.score);
    const best = ranked[0];
    const second = ranked[1];
    if (!best || best.score < tolerance.threshold) {
      matches.push({
        ...base,
        score: best?.score ?? 0,
        reason: best
          ? `Se parece poco a «${best.section.name}» (${Math.round(best.score * 100)}%)`
          : "No se parece a ninguna sección",
      });
      continue;
    }

    const margin = second ? best.score - second.score : 1;
    matches.push({
      ...base,
      sectionId: best.section.id,
      sectionName: best.section.name,
      sampleId: best.sample.id,
      variant: best.sample.variant,
      score: best.score,
      margin,
      ambiguous: second ? margin < tolerance.margin : false,
      lowConfidence: best.score < tolerance.threshold + 0.08,
      reason: `Coincide con «${best.section.name}» (${Math.round(best.score * 100)}%)`,
    });
  }

  const bySection = new Map<string, SoportePageMatch[]>();
  for (const match of matches) {
    if (!match.sectionId) continue;
    const list = bySection.get(match.sectionId) ?? [];
    list.push(match);
    bySection.set(match.sectionId, list);
  }

  const sectionPlans: SoporteSectionPlan[] = [];
  for (const section of sections) {
    let items = [...(bySection.get(section.id) ?? [])];
    items.sort((a, b) => a.order - b.order);
    let variants = [...new Set(items.map((item) => item.variant ?? 0))].sort((a, b) => a - b);

    if (section.rule.preferFirstVariant && variants.length > 1) {
      const preferred = variants[0];
      items = items.filter((item) => (item.variant ?? 0) === preferred);
      variants = [preferred];
    }
    if (section.rule.keep === "first") items = items.slice(0, 1);
    else if (section.rule.keep === "last") items = items.slice(-1);

    sectionPlans.push({
      id: section.id,
      name: section.name,
      kept: items.map((item) => item.page),
      matched: (bySection.get(section.id) ?? []).length,
      missing: items.length === 0,
      required: section.rule.required,
      variants,
    });
  }

  let kept = sectionPlans.flatMap((section) => section.kept);
  const unmatched = matches
    .filter((match) => !match.sectionId && !match.excluded)
    .map((match) => match.page);
  if (template.unmatched === "append") {
    const already = new Set(kept.map(pageKey));
    kept = [...kept, ...unmatched.filter((page) => !already.has(pageKey(page)))];
  }
  const keptKeys = new Set(kept.map(pageKey));
  const discarded = pages.filter((page) => !keptKeys.has(pageKey(page)));

  const warnings: string[] = [];
  for (const section of sections) {
    const plan = sectionPlans.find((item) => item.id === section.id);
    if (section.rule.required && (!plan || plan.kept.length === 0)) {
      warnings.push(`No se encontró la sección «${section.name}».`);
    }
  }
  const ambiguous = matches.filter((match) => match.ambiguous);
  if (ambiguous.length > 0) {
    warnings.push(
      `${ambiguous.length} página(s) coincidieron con más de una sección; se usó la de mayor parecido.`,
    );
  }
  const lowConfidence = matches.filter(
    (match) => match.sectionId && match.lowConfidence,
  );
  if (lowConfidence.length > 0) {
    warnings.push(
      `${lowConfidence.length} página(s) se parecen poco a su sección; revísalas antes de reemplazar la original.`,
    );
  }
  const noText = matches.filter((match) => match.reason === "La página no tiene texto reconocible");
  if (noText.length > 0) {
    warnings.push(`${noText.length} página(s) no se pudieron leer; revísalas a mano.`);
  }

  return {
    kept,
    sections: sectionPlans,
    matches,
    unmatched,
    discarded,
    warnings,
  };
}
