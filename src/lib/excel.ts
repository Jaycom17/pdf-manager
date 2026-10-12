import { invoke } from "@tauri-apps/api/core";

export const EXCEL_FILTERS = [
  { name: "Excel", extensions: ["xlsx", "xls", "xlsm", "xlsb", "ods"] },
];

export type SheetSummary = {
  name: string;
  headers: string[];
  rowCount: number;
  columnCount: number;
};

export type TableData = {
  headers: string[];
  rows: string[][];
  rowCount: number;
};

export type SourceConfig = {
  path: string;
  sheet: string;
  keyColumn: number | null;
};

export type ColumnMapping = {
  outputIndex: number;
  outputHeader: string;
  sourceIndex: number;
  sourceColumn: number;
};

export type MergeRequest = {
  templatePath: string | null;
  templateSheet: string | null;
  sources: SourceConfig[];
  mappings: ColumnMapping[];
  joinType: "left" | "inner";
  outputPath: string;
  outputSheetName: string | null;
};

export type MergeResult = {
  outputPath: string;
  totalRows: number;
  headers: string[];
  preview: string[][];
  skippedRows: number;
};

export type ClipboardMapping = {
  filterValue: string;
  value: string;
};

export type ClipboardMapped = {
  input: string;
  output: string;
  filterValue: string;
};

/** Estado del pegado dual: valor original ↔ valor mapeado, y diagnóstico. */
export type PasteStatus = {
  armed: boolean;
  original: string | null;
  mapped: string | null;
  /** `Ctrl+Shift+V` quedó registrado en el sistema operativo. */
  hotkey: boolean;
  /** Por qué no se pudo registrar el atajo. */
  hotkeyError: string | null;
  /** Último error al intentar pegar el valor original. */
  pasteError: string | null;
  shortcut: string;
};

export function listSheets(path: string): Promise<SheetSummary[]> {
  return invoke<SheetSummary[]>("list_sheets", { path });
}

export function readSheet(path: string, sheet: string): Promise<TableData> {
  return invoke<TableData>("read_sheet", { path, sheet });
}

export function mergeFiles(request: MergeRequest): Promise<MergeResult> {
  return invoke<MergeResult>("merge_files", { request });
}

export function configureClipboardWatch(
  enabled: boolean,
  mappings: ClipboardMapping[],
): Promise<void> {
  return invoke("configure_clipboard_watch", { enabled, mappings });
}

/**
 * Escribe `text` en el portapapeles.
 *
 * Si se pasa `original` y difiere de `text`, el par queda armado: `Ctrl+V` pega
 * `text` (el valor mapeado) y `Ctrl+Shift+V` pega `original`. Devuelve el estado
 * del pegado dual, incluyendo el diagnóstico.
 */
export function writeClipboard(text: string, original?: string): Promise<PasteStatus> {
  return invoke<PasteStatus>("write_clipboard", { text, original: original ?? null });
}

/** Pega el valor original en la ventana enfocada. */
export function pasteOriginal(): Promise<PasteStatus> {
  return invoke<PasteStatus>("paste_original");
}

/** Estado actual del pegado dual (par armado, atajo registrado, últimos errores). */
export function getPasteStatus(): Promise<PasteStatus> {
  return invoke<PasteStatus>("paste_status");
}
