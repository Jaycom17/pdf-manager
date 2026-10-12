import { invoke, Channel } from "@tauri-apps/api/core";

export type Deps = {
  libreoffice: string | null;
  pandoc: string | null;
  native_office: boolean;
  os: string;
};

export type PdfInfo = {
  num_pages: number;
  title: string | null;
};

export type BuildItem = {
  path: string;
  page: number;
};

export type ConvertResult = {
  input: string;
  output: string | null;
  ok: boolean;
  message: string;
};

export type ConvertProgress = {
  index: number;
  total: number;
  input: string;
};

export const checkDependencies = () => invoke<Deps>("check_dependencies");

export const inspectPdf = (path: string) => invoke<PdfInfo>("inspect_pdf", { path });

export const buildPdf = (items: BuildItem[], outputPath: string) =>
  invoke<string>("build_pdf", { items, outputPath });

export const mergePdfs = (paths: string[], outputPath: string) =>
  invoke<string>("merge_pdfs", { paths, outputPath });

export const defaultOutputDir = (paths: string[]) =>
  invoke<string | null>("default_output_dir", { paths });

export const uniqueOutputPath = (dir: string, filename: string) =>
  invoke<string>("unique_output_path", { dir, filename });

export const ensureDir = (path: string) => invoke<string>("ensure_dir", { path });

export const convertFiles = (
  paths: string[],
  outputDir: string | null,
  onProgress: (progress: ConvertProgress) => void,
) => {
  const channel = new Channel<ConvertProgress>();
  channel.onmessage = onProgress;
  return invoke<ConvertResult[]>("convert_files", { paths, outputDir, onProgress: channel });
};

export const readFile = (path: string) => invoke<ArrayBuffer>("read_file", { path });

export const writeFile = (path: string, bytes: Uint8Array) =>
  invoke<void>("write_file", { path, bytes: Array.from(bytes) });

export const renameFile = (from: string, to: string) =>
  invoke<string>("rename_file", { from, to });

export const deleteFiles = (paths: string[]) => invoke<void>("delete_files", { paths });

export type RecepcionMark = {
  row: number;
  hecho: boolean;
  checkpoint: boolean;
};

export const writeRecepcionMarks = (path: string, sheet: string, marks: RecepcionMark[]) =>
  invoke<void>("write_recepcion_marks", { path, sheet, marks });

export const sortSheetRows = (path: string, sheet: string, order: number[]) =>
  invoke<void>("sort_sheet_rows", { path, sheet, order });
