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

export function writeClipboard(text: string): Promise<void> {
  return invoke("write_clipboard", { text });
}
