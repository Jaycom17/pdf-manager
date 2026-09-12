import { invoke } from "@tauri-apps/api/core";

export type Deps = {
  libreoffice: string | null;
  pandoc: string | null;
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

export const checkDependencies = () => invoke<Deps>("check_dependencies");

export const inspectPdf = (path: string) => invoke<PdfInfo>("inspect_pdf", { path });

export const buildPdf = (items: BuildItem[], outputPath: string) =>
  invoke<string>("build_pdf", { items, outputPath });

export const defaultOutputDir = (paths: string[]) =>
  invoke<string | null>("default_output_dir", { paths });

export const uniqueOutputPath = (dir: string, filename: string) =>
  invoke<string>("unique_output_path", { dir, filename });

export const convertFiles = (paths: string[], outputDir: string | null) =>
  invoke<ConvertResult[]>("convert_files", { paths, outputDir });

export const readFile = (path: string) => invoke<ArrayBuffer>("read_file", { path });
