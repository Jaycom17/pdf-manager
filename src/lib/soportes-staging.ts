import { invoke } from "@tauri-apps/api/core";

/** Archivo copiado a la zona temporal de la sesión. */
export type StagedFile = {
  /** Ruta original (vacía cuando vino por descarga directa de la API). */
  source: string;
  /** Ruta local de la copia temporal. */
  path: string;
  name: string;
  size: number;
};

export type StageResult = {
  files: StagedFile[];
  errors: string[];
};

export function newRunId(): string {
  return `run-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

let sessionRunId: string | null = null;

/** Una sola sesión temporal para todos los módulos de soportes. */
export function getSessionRunId(): string {
  if (!sessionRunId) sessionRunId = newRunId();
  return sessionRunId;
}

export function resetSessionRunId(): string {
  sessionRunId = newRunId();
  return sessionRunId;
}

/**
 * Copia archivos o carpetas completas a la zona temporal. Si una ruta es una
 * carpeta, se copian todos los PDFs que contenga (recursivo).
 */
export function stagePaths(
  runId: string,
  group: string,
  sources: string[],
  recursive = true,
): Promise<StageResult> {
  return invoke<StageResult>("stage_paths", { runId, group, sources, recursive });
}

/** Devuelve (y crea) la carpeta temporal de una factura/grupo. */
export function stagingGroupDir(runId: string, group: string): Promise<string> {
  return invoke<string>("staging_group_dir", { runId, group });
}

/** Lista los PDFs que quedaron en la carpeta temporal de un grupo. */
export function listStagedFiles(runId: string, group: string): Promise<StagedFile[]> {
  return invoke<StagedFile[]>("list_staged_files", { runId, group });
}

/** Copia un archivo temporal al destino final (falla si ya existe). */
export function copyFile(from: string, to: string): Promise<string> {
  return invoke<string>("copy_file", { from, to });
}

/** Copia varios archivos temporales a una carpeta destino. */
export function copyFiles(
  paths: string[],
  destDir: string,
  subdir?: string,
): Promise<string[]> {
  return invoke<string[]>("copy_files", { paths, destDir, subdir });
}

export function stagingRoot(): Promise<string> {
  return invoke<string>("staging_root");
}

/** Borra los temporales de esta sesión (o todos si no se indica runId). */
export function clearStaging(runId?: string): Promise<void> {
  return invoke<void>("clear_staging", { runId: runId ?? null });
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 KB";
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}
