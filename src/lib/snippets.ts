import { uid } from "./pdf";

export type Snippet = {
  id: string;
  name: string;
  description: string;
  content: string;
  createdAt: number;
  updatedAt: number;
};

const STORAGE_KEY = "snippets.v1";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function toText(value: unknown): string {
  return typeof value === "string" ? value : "";
}

export function newSnippet(name = ""): Snippet {
  const now = Date.now();
  return {
    id: uid(),
    name,
    description: "",
    content: "",
    createdAt: now,
    updatedAt: now,
  };
}

/** Normaliza un snippet venido de almacenamiento o de un JSON importado. */
export function normalizeSnippet(value: unknown): Snippet | null {
  if (!isRecord(value)) return null;
  const content = toText(value.content);
  const name = toText(value.name);
  if (!content && !name) return null;
  const now = Date.now();
  return {
    id: typeof value.id === "string" && value.id ? value.id : uid(),
    name,
    description: toText(value.description),
    content,
    createdAt: typeof value.createdAt === "number" ? value.createdAt : now,
    updatedAt: typeof value.updatedAt === "number" ? value.updatedAt : now,
  };
}

export function loadSnippets(): Snippet[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map(normalizeSnippet)
      .filter((snippet): snippet is Snippet => snippet !== null);
  } catch {
    // Datos corruptos o sin persistencia: se empieza vacío.
    return [];
  }
}

export function saveSnippets(snippets: Snippet[]): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(snippets));
  } catch {
    // Sin persistencia disponible; no es crítico.
  }
}

export function snippetsToJson(snippets: Snippet[]): string {
  return JSON.stringify({ app: "office-manager", kind: "snippets", version: 1, snippets }, null, 2);
}

/** Acepta tanto el formato exportado como un arreglo plano de snippets. */
export function parseSnippetsJson(text: string): Snippet[] {
  const parsed = JSON.parse(text) as unknown;
  const list = Array.isArray(parsed)
    ? parsed
    : isRecord(parsed) && Array.isArray(parsed.snippets)
      ? parsed.snippets
      : null;
  if (!list) throw new Error("El archivo no tiene un formato de snippets válido.");
  return list
    .map(normalizeSnippet)
    .filter((snippet): snippet is Snippet => snippet !== null);
}
