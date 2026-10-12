import ExcelJS from "exceljs";
import {
  BooleanNumber,
  HorizontalAlign,
  VerticalAlign,
  WrapStrategy,
  type ICellData,
  type IRange,
  type IStyleData,
  type IWorkbookData,
  type IWorksheetData,
} from "@univerjs/core";

/**
 * Puente entre un archivo .xlsx (ExcelJS, MIT) y el snapshot de Univer.
 *
 * Alcance acordado: valores, fórmulas, formato de número, negrita/cursiva/subrayado/tachado,
 * tamaño y fuente, color de letra, relleno, alineación, celdas combinadas y anchos/alto.
 * No se conservan gráficos, imágenes, tablas dinámicas ni comentarios.
 */

const DEFAULT_ROWS = 1000;
const DEFAULT_COLS = 26;

type Maybe<T> = T | null | undefined | void;

function argbToHex(argb?: string): string | undefined {
  if (!argb) return undefined;
  const hex = argb.length === 8 ? argb.slice(2) : argb;
  return /^[0-9a-fA-F]{6}$/.test(hex) ? `#${hex.toUpperCase()}` : undefined;
}

function hexToArgb(hex?: Maybe<string>): string | undefined {
  if (!hex) return undefined;
  const match = /^#?([0-9a-fA-F]{6})$/.exec(hex.trim());
  return match ? `FF${match[1].toUpperCase()}` : undefined;
}

function dateToSerial(date: Date): number {
  return date.getTime() / 86400000 + 25569;
}

function serialToDate(serial: number): Date {
  return new Date(Math.round((serial - 25569) * 86400000));
}

function horizontalToUniver(value: string): HorizontalAlign | undefined {
  switch (value) {
    case "left":
      return HorizontalAlign.LEFT;
    case "center":
    case "centerContinuous":
    case "justify":
      return HorizontalAlign.CENTER;
    case "right":
      return HorizontalAlign.RIGHT;
    default:
      return undefined;
  }
}

function verticalToUniver(value: string): VerticalAlign | undefined {
  switch (value) {
    case "top":
      return VerticalAlign.TOP;
    case "middle":
      return VerticalAlign.MIDDLE;
    case "bottom":
      return VerticalAlign.BOTTOM;
    default:
      return undefined;
  }
}

function univerToHorizontal(value: Maybe<HorizontalAlign>): string | undefined {
  switch (value) {
    case HorizontalAlign.LEFT:
      return "left";
    case HorizontalAlign.CENTER:
      return "center";
    case HorizontalAlign.RIGHT:
      return "right";
    default:
      return undefined;
  }
}

function univerToVertical(value: Maybe<VerticalAlign>): string | undefined {
  switch (value) {
    case VerticalAlign.TOP:
      return "top";
    case VerticalAlign.MIDDLE:
      return "middle";
    case VerticalAlign.BOTTOM:
      return "bottom";
    default:
      return undefined;
  }
}

type ArgbColor = { argb?: string };

function readStyle(cell: ExcelJS.Cell): IStyleData | undefined {
  const style: IStyleData = {};
  const font = cell.font as ExcelJS.Font | undefined;
  if (font) {
    if (font.bold) style.bl = BooleanNumber.TRUE;
    if (font.italic) style.it = BooleanNumber.TRUE;
    if (font.underline) style.ul = { s: BooleanNumber.TRUE };
    if (font.strike) style.st = { s: BooleanNumber.TRUE };
    if (font.size) style.fs = font.size;
    if (font.name) style.ff = font.name;
    const color = argbToHex((font.color as ArgbColor | undefined)?.argb);
    if (color) style.cl = { rgb: color };
  }
  const alignment = cell.alignment as ExcelJS.Alignment | undefined;
  if (alignment) {
    if (alignment.horizontal) {
      const value = horizontalToUniver(alignment.horizontal);
      if (value !== undefined) style.ht = value;
    }
    if (alignment.vertical) {
      const value = verticalToUniver(alignment.vertical);
      if (value !== undefined) style.vt = value;
    }
    if (alignment.wrapText) style.tb = WrapStrategy.WRAP;
  }
  const fill = cell.fill as (ExcelJS.Fill & { fgColor?: ArgbColor }) | undefined;
  if (fill && fill.type === "pattern" && fill.pattern === "solid") {
    const bg = argbToHex(fill.fgColor?.argb);
    if (bg) style.bg = { rgb: bg };
  }
  const numFmt = cell.numFmt;
  if (numFmt && numFmt !== "General") style.n = { pattern: numFmt };
  return Object.keys(style).length > 0 ? style : undefined;
}

function readCell(cell: ExcelJS.Cell): ICellData | undefined {
  const value = cell.value;
  if (value == null) return undefined;
  const style = readStyle(cell);
  const base: ICellData = style ? { s: style } : {};

  if (typeof value === "number" || typeof value === "string" || typeof value === "boolean") {
    return { ...base, v: value };
  }
  if (value instanceof Date) {
    const result: ICellData = { ...base, v: dateToSerial(value) };
    if (!style?.n) result.s = { ...style, n: { pattern: "yyyy-mm-dd" } };
    return result;
  }
  if (typeof value === "object") {
    const obj = value as {
      formula?: string;
      sharedFormula?: string;
      result?: unknown;
      richText?: Array<{ text?: string }>;
      text?: string;
      hyperlink?: string;
      error?: string;
    };
    const formula = obj.formula ?? obj.sharedFormula;
    if (formula) {
      const cellData: ICellData = { ...base, f: formula.startsWith("=") ? formula : `=${formula}` };
      if (typeof obj.result === "number" || typeof obj.result === "string" || typeof obj.result === "boolean") {
        cellData.v = obj.result;
      }
      return cellData;
    }
    if (Array.isArray(obj.richText)) {
      return { ...base, v: obj.richText.map((run) => run.text ?? "").join("") };
    }
    if (typeof obj.text === "string") {
      return { ...base, v: obj.text };
    }
    if (typeof obj.hyperlink === "string") {
      return { ...base, v: obj.hyperlink };
    }
    if (typeof obj.error === "string") {
      return { ...base, v: obj.error };
    }
  }
  return undefined;
}

function columnToIndex(letters: string): number {
  let index = 0;
  for (const char of letters.toUpperCase()) {
    index = index * 26 + (char.charCodeAt(0) - 64);
  }
  return index - 1;
}

function parseRange(reference: string): IRange | null {
  const match = /^([A-Z]+)(\d+):([A-Z]+)(\d+)$/i.exec(reference.trim());
  if (!match) return null;
  return {
    startRow: Number(match[2]) - 1,
    startColumn: columnToIndex(match[1]),
    endRow: Number(match[4]) - 1,
    endColumn: columnToIndex(match[3]),
  };
}

export async function xlsxToSnapshot(bytes: ArrayBuffer, name: string, unitId: string): Promise<IWorkbookData> {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(bytes);

  const sheets: Record<string, IWorksheetData> = {};
  const sheetOrder: string[] = [];

  workbook.eachSheet((worksheet) => {
    const id = `sheet-${worksheet.id}`;
    const cellData: Record<number, Record<number, ICellData>> = {};
    worksheet.eachRow({ includeEmpty: false }, (row, rowNumber) => {
      row.eachCell({ includeEmpty: false }, (cell, columnNumber) => {
        const data = readCell(cell);
        if (!data) return;
        cellData[rowNumber - 1] ??= {};
        cellData[rowNumber - 1][columnNumber - 1] = data;
      });
    });

    const columnData: Record<number, { w: number }> = {};
    const columnCount = Math.max(worksheet.columnCount, DEFAULT_COLS);
    for (let c = 1; c <= worksheet.columnCount; c += 1) {
      const width = worksheet.getColumn(c).width;
      if (width) columnData[c - 1] = { w: Math.round(width * 7) };
    }
    const rowData: Record<number, { h: number }> = {};
    for (let r = 1; r <= worksheet.rowCount; r += 1) {
      const height = worksheet.getRow(r).height;
      if (height) rowData[r - 1] = { h: height };
    }

    const mergeData = ((worksheet.model.merges ?? []) as string[])
      .map(parseRange)
      .filter((range): range is IRange => range !== null);

    sheets[id] = {
      id,
      name: worksheet.name,
      cellData,
      rowData,
      columnData,
      mergeData,
      rowCount: Math.max(DEFAULT_ROWS, worksheet.rowCount + 50),
      columnCount: Math.max(columnCount + 5, DEFAULT_COLS),
      defaultRowHeight: 24,
      defaultColumnWidth: 88,
      tabColor: "",
      hidden: 0,
      freeze: { xSplit: 0, ySplit: 0, startRow: -1, startColumn: -1 },
      zoomRatio: 1,
      scrollTop: 0,
      scrollLeft: 0,
    } as unknown as IWorksheetData;
    sheetOrder.push(id);
  });

  return {
    id: unitId,
    name,
    sheetOrder,
    sheets,
  } as IWorkbookData;
}

function writeCell(cell: ExcelJS.Cell, data: ICellData) {
  if (data.f) {
    cell.value = { formula: data.f.replace(/^=/, ""), result: (data.v ?? undefined) as never };
  } else if (data.v != null) {
    cell.value = data.v as never;
  }

  const style = typeof data.s === "object" && data.s !== null ? (data.s as IStyleData) : undefined;
  if (!style) return;
  if (style.bl) cell.font = { ...cell.font, bold: true };
  if (style.it) cell.font = { ...cell.font, italic: true };
  if (style.ul?.s) cell.font = { ...cell.font, underline: true };
  if (style.st?.s) cell.font = { ...cell.font, strike: true };
  if (style.fs) cell.font = { ...cell.font, size: style.fs };
  if (style.ff) cell.font = { ...cell.font, name: style.ff };
  const fontColor = hexToArgb(style.cl?.rgb);
  if (fontColor) cell.font = { ...cell.font, color: { argb: fontColor } };
  const fill = hexToArgb(style.bg?.rgb);
  if (fill) {
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: fill } };
  }
  const horizontal = univerToHorizontal(style.ht);
  const vertical = univerToVertical(style.vt);
  if (horizontal || vertical || style.tb) {
    cell.alignment = {
      ...cell.alignment,
      ...(horizontal ? { horizontal } : {}),
      ...(vertical ? { vertical } : {}),
      ...(style.tb ? { wrapText: true } : {}),
    } as ExcelJS.Alignment;
  }
  if (style.n?.pattern) cell.numFmt = style.n.pattern;
}

export async function snapshotToXlsx(snapshot: IWorkbookData): Promise<Uint8Array> {
  const workbook = new ExcelJS.Workbook();
  const order = snapshot.sheetOrder ?? Object.keys(snapshot.sheets ?? {});

  for (const sheetId of order) {
    const sheet = snapshot.sheets?.[sheetId];
    if (!sheet) continue;
    const worksheet = workbook.addWorksheet(sheet.name || "Hoja");

    const cellData = sheet.cellData ?? {};
    for (const rowKey of Object.keys(cellData)) {
      const row = Number(rowKey);
      const columns = cellData[row] ?? {};
      for (const columnKey of Object.keys(columns)) {
        const column = Number(columnKey);
        const data = columns[column];
        if (!data) continue;
        writeCell(worksheet.getCell(row + 1, column + 1), data);
      }
    }

    for (const key of Object.keys(sheet.columnData ?? {})) {
      const width = (sheet.columnData as Record<number, { w?: number }>)[Number(key)]?.w;
      if (width) worksheet.getColumn(Number(key) + 1).width = Math.max(4, (width - 5) / 7);
    }
    for (const key of Object.keys(sheet.rowData ?? {})) {
      const height = (sheet.rowData as Record<number, { h?: number }>)[Number(key)]?.h;
      if (height) worksheet.getRow(Number(key) + 1).height = height;
    }
    for (const range of sheet.mergeData ?? []) {
      try {
        worksheet.mergeCells(
          range.startRow + 1,
          range.startColumn + 1,
          range.endRow + 1,
          range.endColumn + 1,
        );
      } catch {
        // Rango de combinación inválido: se omite.
      }
    }
  }

  const buffer = await workbook.xlsx.writeBuffer();
  return new Uint8Array(buffer as ArrayBuffer);
}

/** Crea un libro .xlsx nuevo con una hoja vacía ("Hoja1"). */
export async function blankXlsx(): Promise<Uint8Array> {
  const workbook = new ExcelJS.Workbook();
  workbook.addWorksheet("Hoja1");
  const buffer = await workbook.xlsx.writeBuffer();
  return new Uint8Array(buffer as ArrayBuffer);
}

export function isDatePattern(pattern?: string | null): boolean {
  return typeof pattern === "string" && /[ymd]/i.test(pattern);
}

export { serialToDate };
