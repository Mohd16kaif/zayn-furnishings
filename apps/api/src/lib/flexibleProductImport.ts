import { createHash } from "node:crypto";
import path from "node:path";
import readXlsxFile from "read-excel-file/node";
import {
  DEFAULT_FLEXIBLE_OPTIONS,
  FLEXIBLE_IMPORT_MAX_BYTES,
  FLEXIBLE_IMPORT_MAX_ROWS,
  FLEXIBLE_IMPORT_SAMPLE_ROWS,
  allCapsDefault,
  detectFlexibleMapping,
  dimensionToInches,
  hasMemberItemColumns,
  headerFingerprint,
  isFlexibleTarget,
  memberSentence,
  normalizeSupplierText,
  priceToCents,
  readableName,
  resolveCategorySlug,
  sentenceCase,
  splitImageCell,
  suggestCategorySlug,
  truncateWordwise,
  type FlexibleCategorySuggestion,
  type FlexibleColumnSuggestion,
  type FlexibleImportConfig,
  type FlexibleImportOptions,
  type FlexibleSheetOption,
  type FlexibleTargetField,
} from "@zayn/shared";
import { HttpError } from "./adminCatalog";
import {
  parseCsvRecords,
  previewProductImport,
  type ProductImportPreview,
  type ProductImportRow,
} from "./productImport";
import { extractXlsxHyperlinks } from "./xlsxHyperlinks";

const STANDARD_HEADERS = [
  "sku",
  "name",
  "category_slug",
  "colour",
  "material",
  "width_in",
  "depth_in",
  "height_in",
  "dimensions_text",
  "description",
  "price",
  "key_features",
  "style",
  "assembly_required",
  "image_urls",
  "product_page_url",
];

const STANDARD_HEADER_LINE = `${STANDARD_HEADERS.join(",")}\r\n`;
const VIRTUAL_MAX_BYTES = 80 * 1024 * 1024;
const CONTROL_RATIO_LIMIT = 0.02;

export type FlexibleCategoryOption = {
  id: string;
  slug: string;
  name: string;
};

export type FlexibleSourceFormat = "csv" | "tsv" | "xlsx" | "pdf";

export type FlexibleDecodedFile = {
  headers: string[];
  records: Array<{
    line: number;
    values: Record<string, string>;
    links?: Record<number, string>;
  }>;
  samples: string[][];
  delimiter: "," | ";" | "\t";
  encoding: "utf-8" | "windows-1252";
  format: FlexibleSourceFormat;
  sheets: FlexibleSheetOption[];
  selectedSheets: string[];
  canMergeSheets: boolean;
  warnings: string[];
};

export type FlexibleAnalysis = {
  headers: string[];
  samples: string[][];
  rowCount: number;
  delimiter: "," | ";" | "\t";
  encoding: "utf-8" | "windows-1252";
  format: FlexibleSourceFormat;
  fingerprint: string;
  suggestions: FlexibleColumnSuggestion[];
  defaultOptions: FlexibleImportOptions;
  defaultConfig: FlexibleImportConfig;
  categorySuggestions: FlexibleCategorySuggestion[];
  hasMemberItems: boolean;
  categories: FlexibleCategoryOption[];
  sheets: FlexibleSheetOption[];
  selectedSheets: string[];
  canMergeSheets: boolean;
  warnings: string[];
};

export type FlexibleRowMeta = {
  sourceLine: number;
  sku: string;
  priceCents: number;
  hasPrice: boolean;
  hasImage: boolean;
  hasCategory: boolean;
  productPageUrl: string;
};

export type FlexiblePreviewRow = ProductImportRow & {
  source: Record<string, string>;
  hasPrice: boolean;
  hasImage: boolean;
  hasCategory: boolean;
};

export type FlexiblePreview = Omit<ProductImportPreview, "rows"> & {
  rows: FlexiblePreviewRow[];
  fileHash: string;
  virtualFileHash: string;
  sourceHeaders: string[];
  blockingReasons: string[];
  rowsWithoutPrice: number;
  rowsWithoutImage: number;
  rowsWithoutCategory: number;
  sampleProducts: Array<{
    line: number;
    sku: string;
    name: string;
    priceCents: number;
    categorySlug: string | null;
    imageUrls: number;
    status: ProductImportRow["status"];
  }>;
};

function countDelimiter(line: string, delimiter: string): number {
  let count = 0;
  let inQuotes = false;

  for (let index = 0; index < line.length; index += 1) {
    const character = line[index];

    if (character === '"') {
      if (inQuotes && line[index + 1] === '"') {
        index += 1;
      } else {
        inQuotes = !inQuotes;
      }
      continue;
    }

    if (!inQuotes && character === delimiter) {
      count += 1;
    }
  }

  return count;
}

function detectDelimiter(text: string): "," | ";" | "\t" {
  const lines = text
    .split(/\r?\n/)
    .filter((line) => line.trim() !== "")
    .slice(0, 30);
  const candidates = [",", ";", "\t"] as const;
  let best: "," | ";" | "\t" = ",";
  let bestScore = 0;

  for (const candidate of candidates) {
    const counts = lines
      .map((line) => countDelimiter(line, candidate))
      .filter((count) => count > 0);

    if (counts.length === 0) {
      continue;
    }

    const frequencies = new Map<number, number>();

    for (const count of counts) {
      frequencies.set(count, (frequencies.get(count) ?? 0) + 1);
    }

    const modeFrequency = Math.max(...frequencies.values());
    const total = counts.reduce((sum, count) => sum + count, 0);
    const score = modeFrequency * 1000 + total / counts.length;

    if (score > bestScore) {
      best = candidate;
      bestScore = score;
    }
  }

  return bestScore > 0 ? best : ",";
}

function decodeBuffer(
  buffer: Buffer,
): { text: string; encoding: "utf-8" | "windows-1252" } {
  let text: string;

  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(buffer);
  } catch {
    try {
      text = new TextDecoder("windows-1252", { fatal: true }).decode(
        buffer,
      );
    } catch {
      throw new HttpError(
        400,
        "The file could not be read as UTF-8 or Windows-1252 text. Save it as CSV.",
      );
    }

    return { text, encoding: "windows-1252" };
  }

  return { text, encoding: "utf-8" };
}

function looksBinary(text: string): boolean {
  if (text.includes("\u0000")) {
    return true;
  }

  const sample = text.slice(0, 20_000);
  let controls = 0;

  for (const character of sample) {
    const code = character.charCodeAt(0);

    if (
      (code < 32 && code !== 9 && code !== 10 && code !== 13) ||
      code === 127
    ) {
      controls += 1;
    }
  }

  return sample.length > 0 && controls / sample.length > CONTROL_RATIO_LIMIT;
}

function normalizeHeaderNames(
  rawHeaders: string[],
  dataCells: string[][],
): string[] {
  let width = Math.max(
    rawHeaders.length,
    ...dataCells.map((cells) => cells.length),
  );

  while (width > 0) {
    const index = width - 1;
    const headerEmpty = (rawHeaders[index] ?? "").trim() === "";
    const dataEmpty = dataCells.every(
      (cells) => (cells[index] ?? "").trim() === "",
    );

    if (headerEmpty && dataEmpty) {
      width -= 1;
    } else {
      break;
    }
  }

  const seen = new Map<string, number>();
  const headers: string[] = [];

  for (let index = 0; index < width; index += 1) {
    const trimmed = (rawHeaders[index] ?? "").trim() || `Column ${index + 1}`;
    const count = (seen.get(trimmed) ?? 0) + 1;
    seen.set(trimmed, count);
    headers.push(count === 1 ? trimmed : `${trimmed} (${count})`);
  }

  return headers;
}

function finalizeFlexibleDecoded(
  rawHeaders: string[],
  dataRecords: Array<{
    cells: string[];
    line: number;
    links?: Record<number, string>;
  }>,
  meta: {
    format: FlexibleSourceFormat;
    delimiter: "," | ";" | "\t";
    encoding: "utf-8" | "windows-1252";
    noRowsMessage: string;
    sheets?: FlexibleSheetOption[];
    selectedSheets?: string[];
    canMergeSheets?: boolean;
    warnings?: string[];
  },
): FlexibleDecodedFile {
  if (dataRecords.length === 0) {
    throw new HttpError(400, meta.noRowsMessage);
  }

  if (dataRecords.length > FLEXIBLE_IMPORT_MAX_ROWS) {
    throw new HttpError(
      400,
      `The file can have at most ${FLEXIBLE_IMPORT_MAX_ROWS} product rows.`,
    );
  }

  const headers = normalizeHeaderNames(
    rawHeaders,
    dataRecords.map((record) => record.cells),
  );
  const records = dataRecords.map((record) => {
    const values: Record<string, string> = {};

    headers.forEach((header, index) => {
      values[header] = record.cells[index] ?? "";
    });

    return record.links && Object.keys(record.links).length > 0
      ? { line: record.line, values, links: record.links }
      : { line: record.line, values };
  });
  const samples = records
    .slice(0, FLEXIBLE_IMPORT_SAMPLE_ROWS)
    .map((record) =>
      headers.map((header) => record.values[header] ?? ""),
    );

  return {
    headers,
    records,
    samples,
    delimiter: meta.delimiter,
    encoding: meta.encoding,
    format: meta.format,
    sheets: meta.sheets ?? [],
    selectedSheets: meta.selectedSheets ?? [],
    canMergeSheets: meta.canMergeSheets === true,
    warnings: meta.warnings ?? [],
  };
}

function rowSignature(cells: string[]): string {
  const trimmed = cells.map((cell) => cell.trim());

  while (trimmed.length > 0 && trimmed[trimmed.length - 1] === "") {
    trimmed.pop();
  }

  return trimmed.map((cell) => cell.toLowerCase()).join("\u0001");
}

function looksLikePriceCell(value: string): boolean {
  const trimmed = value.trim();

  if (!trimmed) {
    return false;
  }

  return (
    /^\$?\s*-?\d{1,3}(?:,\d{3})*(?:\.\d{1,2})?$/.test(trimmed) ||
    /^\$?\s*-?\d+(?:\.\d{1,2})?$/.test(trimmed)
  );
}

function looksLikeDateCell(value: string): boolean {
  const trimmed = value.trim();

  if (!trimmed) {
    return false;
  }

  return (
    /^\d{4}[-/.]\d{1,2}[-/.]\d{1,2}(?:[T\s].*)?$/.test(trimmed) ||
    /^\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4}$/.test(trimmed) ||
    /^(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?\s+\d{1,2},?\s+\d{2,4}$/i.test(
      trimmed,
    )
  );
}

function isLabelLikeCell(value: string): boolean {
  const trimmed = value.trim();

  return (
    trimmed.length > 0 &&
    trimmed.length <= 40 &&
    /[A-Za-z]/.test(trimmed) &&
    !looksLikePriceCell(trimmed) &&
    !looksLikeDateCell(trimmed) &&
    !/^https?:\/\//i.test(trimmed)
  );
}

function scoreHeaderCandidate(
  cells: string[],
  samples: string[][],
): number {
  const normalizedHeaders = cells.map(
    (cell, index) => cell.trim() || `Column ${index + 1}`,
  );
  const sampleMatrix = samples.map((row) =>
    cells.map((_, index) => (row[index] ?? "").trim()),
  );
  const suggestions = detectFlexibleMapping(
    normalizedHeaders,
    sampleMatrix,
  );
  let recognized = 0;

  for (const suggestion of suggestions) {
    if (suggestion.target !== "ignore") {
      recognized += suggestion.confidence === "sure" ? 3 : 1;
    }
  }

  let labelish = 0;
  let dataLike = 0;
  let nonEmpty = 0;

  for (const cell of cells) {
    const trimmed = cell.trim();

    if (!trimmed) {
      continue;
    }

    nonEmpty += 1;

    if (isLabelLikeCell(trimmed)) {
      labelish += 1;
    } else {
      dataLike += 1;
    }

    if (
      looksLikePriceCell(trimmed) ||
      /^\d+(?:\.\d+)?$/.test(trimmed) ||
      looksLikeDateCell(trimmed) ||
      /^https?:\/\//i.test(trimmed) ||
      trimmed.length > 60
    ) {
      dataLike += 1;
    }
  }

  let score =
    recognized +
    labelish * 0.5 +
    Math.min(nonEmpty, 30) * 0.15 -
    dataLike * 2.5;

  if (nonEmpty < 2) {
    score -= 4;
  }

  return score;
}

function findHeaderRowIndex(rows: string[][]): number {
  const nonEmptyIndices: number[] = [];

  for (let index = 0; index < rows.length; index += 1) {
    if (rows[index].some((cell) => cell.trim() !== "")) {
      nonEmptyIndices.push(index);
    }
  }

  if (nonEmptyIndices.length === 0) {
    return -1;
  }

  let bestIndex = nonEmptyIndices[0];
  let bestScore = -Infinity;

  for (const index of nonEmptyIndices.slice(0, 30)) {
    const candidateKey = rowSignature(rows[index]);
    const followingRows = rows
      .slice(index + 1)
      .filter(
        (row) =>
          row.some((cell) => cell.trim() !== "") &&
          rowSignature(row) !== candidateKey,
      )
      .slice(0, 5);
    const score = scoreHeaderCandidate(rows[index], followingRows);

    if (score > bestScore) {
      bestScore = score;
      bestIndex = index;
    }
  }

  return bestIndex;
}

type EntryRecord = {
  cells: string[];
  line: number;
  cellLinks?: Record<number, string>;
};

type AnalyzedTable = {
  headerEntry: EntryRecord;
  data: EntryRecord[];
  skippedTitles: number;
  repeatedHeaders: number;
};

function analyzeEntries(entries: EntryRecord[]): AnalyzedTable | null {
  const nonEmpty = entries.filter((entry) =>
    entry.cells.some((cell) => cell.trim() !== ""),
  );

  if (nonEmpty.length === 0) {
    return null;
  }

  const headerPos = findHeaderRowIndex(nonEmpty.map((entry) => entry.cells));

  if (headerPos < 0) {
    return null;
  }

  const headerEntry = nonEmpty[headerPos];
  const headerKey = rowSignature(headerEntry.cells);
  const data: EntryRecord[] = [];
  let repeatedHeaders = 0;

  for (const entry of nonEmpty.slice(headerPos + 1)) {
    if (rowSignature(entry.cells) === headerKey) {
      repeatedHeaders += 1;
      continue;
    }

    data.push(entry);
  }

  return {
    headerEntry,
    data,
    skippedTitles: headerPos,
    repeatedHeaders,
  };
}

function decodeEntriesToFlexible(
  entries: EntryRecord[],
  meta: {
    format: FlexibleSourceFormat;
    delimiter: "," | ";" | "\t";
    encoding: "utf-8" | "windows-1252";
    emptyMessage: string;
    noRowsMessage: string;
  },
): FlexibleDecodedFile {
  const table = analyzeEntries(entries);

  if (!table) {
    throw new HttpError(400, meta.emptyMessage);
  }

  const warnings: string[] = [];

  if (table.skippedTitles > 0) {
    warnings.push(
      `Skipped ${table.skippedTitles} title row${
        table.skippedTitles === 1 ? "" : "s"
      } before the header.`,
    );
  }

  if (table.repeatedHeaders > 0) {
    warnings.push(
      `Skipped ${table.repeatedHeaders} repeated header row${
        table.repeatedHeaders === 1 ? "" : "s"
      }.`,
    );
  }

  return finalizeFlexibleDecoded(table.headerEntry.cells, table.data, {
    format: meta.format,
    delimiter: meta.delimiter,
    encoding: meta.encoding,
    noRowsMessage: meta.noRowsMessage,
    warnings,
  });
}

export function decodeFlexibleCsv(buffer: Buffer): FlexibleDecodedFile {
  if (buffer.length > FLEXIBLE_IMPORT_MAX_BYTES) {
    throw new HttpError(413, "The file must be 20 MB or smaller.");
  }

  const { text: decoded, encoding } = decodeBuffer(buffer);

  if (looksBinary(decoded)) {
    throw new HttpError(
      400,
      "The file looks like a binary file. Save it as CSV, TSV, XLSX or PDF and try again.",
    );
  }

  const text = decoded.replace(/^\uFEFF/, "");
  const delimiter = detectDelimiter(text);
  const parsed = parseCsvRecords(text, delimiter);
  const entries = parsed.map((record) => ({
    cells: record.cells,
    line: record.line,
  }));

  return decodeEntriesToFlexible(entries, {
    format: delimiter === "\t" ? "tsv" : "csv",
    delimiter,
    encoding,
    emptyMessage: "The file is empty.",
    noRowsMessage: "The file has no product rows.",
  });
}

function excelCellText(value: unknown): string {
  if (value === null || value === undefined) {
    return "";
  }

  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? "" : value.toISOString();
  }

  if (typeof value === "number") {
    return Number.isFinite(value) ? String(value) : "";
  }

  if (typeof value === "boolean") {
    return value ? "true" : "false";
  }

  return String(value);
}

async function decodeFlexibleXlsx(
  buffer: Buffer,
  hasZipMagic: boolean,
  requestedSheet?: string,
): Promise<FlexibleDecodedFile> {
  if (!hasZipMagic) {
    throw new HttpError(
      400,
      "The Excel file could not be read. Upload a valid .xlsx file, or save it as CSV.",
    );
  }

  let rawSheets: unknown;

  try {
    rawSheets = await readXlsxFile(buffer);
  } catch {
    throw new HttpError(
      400,
      "The Excel file could not be read. Upload a valid .xlsx file, or save it as CSV.",
    );
  }

  if (!Array.isArray(rawSheets)) {
    throw new HttpError(
      400,
      "The Excel file could not be read. Upload a valid .xlsx file, or save it as CSV.",
    );
  }

  let hyperlinks = new Map();

  try {
    hyperlinks = extractXlsxHyperlinks(buffer);
  } catch {
    hyperlinks = new Map();
  }

  const parsedSheets = (
    rawSheets as Array<{ sheet?: unknown; data?: unknown }>
  ).map((raw, index) => {
    const name =
      typeof raw.sheet === "string" && raw.sheet.trim()
        ? raw.sheet.trim()
        : `Sheet ${index + 1}`;
    const rows = Array.isArray(raw.data)
      ? (raw.data as Array<Array<unknown>>)
      : [];
    const sheetLinks =
      hyperlinks.get(name) ??
      [...hyperlinks.entries()].find(
        ([sheetName]) =>
          sheetName.toLowerCase() === name.toLowerCase(),
      )?.[1];
    const entries: EntryRecord[] = rows.map((row, rowIndex) => {
      const links = sheetLinks?.get(rowIndex + 1);

      return {
        cells: (Array.isArray(row) ? row : []).map(excelCellText),
        line: rowIndex + 1,
        ...(links && Object.keys(links).length > 0
          ? { cellLinks: links }
          : {}),
      };
    });
    const table = analyzeEntries(entries);

    return { name, entries, table };
  });
  const sheetOptions: FlexibleSheetOption[] = parsedSheets.map((sheet) => ({
    name: sheet.name,
    rowCount: sheet.table ? sheet.table.data.length : 0,
    headers: sheet.table
      ? normalizeHeaderNames(
          sheet.table.headerEntry.cells,
          sheet.table.data.map((record) => record.cells),
        )
      : [],
  }));
  const dataSheets = parsedSheets.filter(
    (sheet) => sheet.table && sheet.table.data.length > 0,
  );

  if (dataSheets.length === 0) {
    throw new HttpError(400, "The Excel file has no product rows.");
  }

  let compatible = true;
  const signatures = dataSheets.map((sheet) => {
    const table = sheet.table!;
    const headers = normalizeHeaderNames(
      table.headerEntry.cells,
      table.data.map((record) => record.cells),
    );

    return headers.map((header) => header.trim().toLowerCase()).join("\u0001");
  });

  if (new Set(signatures).size > 1) {
    compatible = false;
  }

  let selected: typeof parsedSheets;

  if (requestedSheet) {
    const match = parsedSheets.find(
      (sheet) => sheet.name.toLowerCase() === requestedSheet.toLowerCase(),
    );

    if (!match) {
      throw new HttpError(
        400,
        `The workbook does not have a sheet named "${requestedSheet}".`,
      );
    }

    if (!match.table || match.table.data.length === 0) {
      throw new HttpError(
        400,
        `Sheet "${match.name}" has no product rows.`,
      );
    }

    selected = [match];
  } else if (dataSheets.length === 1) {
    selected = [dataSheets[0]];
  } else if (compatible) {
    selected = dataSheets;
  } else {
    selected = [dataSheets[0]];
  }

  const warnings: string[] = [];

  if (dataSheets.length > 1 && !compatible && !requestedSheet) {
    warnings.push(
      `The workbook has multiple sheets with different columns. Showing "${selected[0].name}". Choose the sheet to import.`,
    );
  }

  for (const sheet of selected) {
    const table = sheet.table!;
    const prefix = selected.length > 1 ? `${sheet.name}: ` : "";

    if (table.skippedTitles > 0) {
      warnings.push(
        `${prefix}Skipped ${table.skippedTitles} title row${
          table.skippedTitles === 1 ? "" : "s"
        } before the header.`,
      );
    }

    if (table.repeatedHeaders > 0) {
      warnings.push(
        `${prefix}Skipped ${table.repeatedHeaders} repeated header row${
          table.repeatedHeaders === 1 ? "" : "s"
        }.`,
      );
    }
  }

  const headerCells = selected[0].table!.headerEntry.cells;
  const dataRecords: EntryRecord[] = [];
  let recordsSoFar = 0;

  for (const sheet of selected) {
    const table = sheet.table!;

    for (const record of table.data) {
      dataRecords.push({
        cells: record.cells,
        line: selected.length === 1 ? record.line : recordsSoFar + record.line,
        ...(record.cellLinks ? { links: record.cellLinks } : {}),
      });
    }

    recordsSoFar += table.data.length;
  }

  return finalizeFlexibleDecoded(headerCells, dataRecords, {
    format: "xlsx",
    delimiter: ",",
    encoding: "utf-8",
    noRowsMessage: "The Excel file has no product rows.",
    sheets: sheetOptions,
    selectedSheets: selected.map((sheet) => sheet.name),
    canMergeSheets: dataSheets.length > 1 && compatible,
    warnings,
  });
}

type PdfJsDocument = {
  numPages: number;
  getPage: (pageNumber: number) => Promise<{
    getTextContent: () => Promise<{ items: unknown[] }>;
    cleanup: () => void;
  }>;
  destroy: () => Promise<void>;
};

type PdfJsModule = {
  getDocument: (options: Record<string, unknown>) => {
    promise: Promise<PdfJsDocument>;
  };
};

async function loadPdfJs(): Promise<PdfJsModule> {
  const specifier = "pdfjs-dist/legacy/build/pdf.mjs";

  try {
    return (await import(specifier)) as PdfJsModule;
  } catch {
    const nativeImport = new Function(
      "specifier",
      "return import(specifier);",
    ) as (value: string) => Promise<unknown>;

    return (await nativeImport(specifier)) as PdfJsModule;
  }
}

type PositionedPdfItem = {
  text: string;
  x: number;
  y: number;
  endX: number;
  height: number;
};

function extractPositionedPdfItems(
  items: unknown[],
): PositionedPdfItem[] {
  const positioned: PositionedPdfItem[] = [];

  for (const rawItem of items) {
    if (!rawItem || typeof rawItem !== "object") {
      continue;
    }

    const item = rawItem as {
      str?: unknown;
      transform?: unknown;
      width?: unknown;
      height?: unknown;
    };

    if (typeof item.str !== "string" || item.str.trim() === "") {
      continue;
    }

    if (!Array.isArray(item.transform) || item.transform.length < 6) {
      continue;
    }

    const transform = item.transform.map(Number);

    if (transform.slice(0, 6).some((value) => !Number.isFinite(value))) {
      continue;
    }

    const width =
      typeof item.width === "number" && Number.isFinite(item.width)
        ? Math.abs(item.width)
        : 0;
    const itemHeight =
      typeof item.height === "number" &&
      Number.isFinite(item.height) &&
      item.height > 0
        ? item.height
        : Math.abs(transform[3]) || 10;

    positioned.push({
      text: item.str,
      x: transform[4],
      y: transform[5],
      endX: transform[4] + width,
      height: itemHeight,
    });
  }

  return positioned;
}

type PdfLine = {
  y: number;
  height: number;
  items: PositionedPdfItem[];
};

function dedupePositionedPdfItems(
  items: PositionedPdfItem[],
): PositionedPdfItem[] {
  const seen = new Set<string>();
  const result: PositionedPdfItem[] = [];

  for (const item of items) {
    const key = `${item.text.trim()}|${item.x.toFixed(1)}|${item.y.toFixed(
      1,
    )}`;

    if (seen.has(key)) {
      continue;
    }

    seen.add(key);
    result.push(item);
  }

  return result;
}

function groupPdfItemsIntoLines(items: PositionedPdfItem[]): PdfLine[] {
  const lines: PdfLine[] = [];
  const sorted = items
    .slice()
    .sort((left, right) => right.y - left.y || left.x - right.x);

  for (const item of sorted) {
    const existing = lines.find(
      (line) =>
        Math.abs(line.y - item.y) <=
        Math.max(2, Math.min(line.height, item.height) * 0.5),
    );

    if (existing) {
      existing.items.push(item);
      existing.height = (existing.height + item.height) / 2;
    } else {
      lines.push({ y: item.y, height: item.height, items: [item] });
    }
  }

  lines.sort((left, right) => right.y - left.y);

  for (const line of lines) {
    line.items.sort((left, right) => left.x - right.x);
  }

  return lines;
}

function joinPdfFragments(items: PositionedPdfItem[]): string {
  const sorted = items.slice().sort((left, right) => left.x - right.x);
  let text = "";
  let lastEnd: number | null = null;
  let lastHeight = 10;

  for (const item of sorted) {
    const fragment = item.text.replace(/\s+/g, " ").trim();

    if (!fragment) {
      continue;
    }

    if (!text) {
      text = fragment;
    } else {
      const gap = item.x - (lastEnd ?? item.x);
      const needsSpace =
        gap > Math.max(lastHeight, item.height) * 0.15;

      text += `${needsSpace ? " " : ""}${fragment}`;
    }

    lastEnd = Math.max(lastEnd ?? item.endX, item.endX);
    lastHeight = item.height;
  }

  return text.replace(/\s+/g, " ").trim();
}

function pdfHeaderLabels(
  headerLine: PdfLine,
): string[] {
  return headerLine.items
    .slice()
    .sort((left, right) => left.x - right.x)
    .map((item) => item.text.replace(/\s+/g, " ").trim())
    .filter(Boolean);
}

function isPdfHeaderLine(
  line: PdfLine,
  headerLabels: string[],
): boolean {
  if (headerLabels.length < 2) {
    return false;
  }

  const normalizedLabels = headerLabels.map((label) =>
    label.toLowerCase(),
  );
  const itemTexts = line.items.map((item) =>
    item.text.replace(/\s+/g, " ").trim().toLowerCase(),
  );
  const present = normalizedLabels.filter((label) =>
    itemTexts.includes(label),
  ).length;

  return present >= Math.max(2, Math.ceil(normalizedLabels.length * 0.6));
}

function isPdfPageFooter(line: PdfLine): boolean {
  const text = line.items
    .map((item) => item.text.replace(/\s+/g, " ").trim())
    .join(" ")
    .trim();

  return (
    /^page\s+\d+(?:\s+of\s+\d+)?$/i.test(text) ||
    /^\d+\s*\/\s*\d+$/.test(text)
  );
}

function computePdfColumnBoundaries(
  headerItems: PositionedPdfItem[],
  dataItems: PositionedPdfItem[],
): number[] {
  const sortedHeaders = headerItems
    .slice()
    .sort((left, right) => left.x - right.x);
  const centers = sortedHeaders.map(
    (item) => (item.x + item.endX) / 2,
  );
  const boundaries: number[] = [];

  for (let index = 0; index < centers.length - 1; index += 1) {
    const left = centers[index];
    const right = centers[index + 1];
    const intervals: Array<[number, number]> = [];

    for (const item of dataItems) {
      const start = Math.max(item.x, left);
      const end = Math.min(item.endX, right);

      if (end > start) {
        intervals.push([start, end]);
      }
    }

    intervals.sort(
      (first, second) =>
        first[0] - second[0] || first[1] - second[1],
    );

    let coveredTo = left;
    let bestGapStart = left;
    let bestGapLength = 0;

    for (const [start, end] of intervals) {
      if (start > coveredTo) {
        const gapLength = start - coveredTo;

        if (gapLength > bestGapLength) {
          bestGapLength = gapLength;
          bestGapStart = coveredTo;
        }
      }

      if (end > coveredTo) {
        coveredTo = end;
      }
    }

    if (right > coveredTo) {
      const gapLength = right - coveredTo;

      if (gapLength > bestGapLength) {
        bestGapLength = gapLength;
        bestGapStart = coveredTo;
      }
    }

    boundaries.push(
      bestGapLength >= 0.5
        ? bestGapStart + bestGapLength / 2
        : (left + right) / 2,
    );
  }

  return boundaries;
}

function looksLikePdfPriceValue(value: string): boolean {
  const trimmed = value.trim();

  if (!trimmed) {
    return false;
  }

  return (
    /^\$?\s*-?\d{1,3}(?:,\d{3})*(?:\.\d{1,2})?$/.test(trimmed) ||
    /^\$?\s*-?\d+(?:\.\d{1,2})?$/.test(trimmed)
  );
}

function pdfColumnIndex(
  item: PositionedPdfItem,
  boundaries: number[],
): number {
  const center = (item.x + item.endX) / 2;
  let index = 0;

  while (index < boundaries.length && center > boundaries[index]) {
    index += 1;
  }

  return index;
}

type PdfDataLine = {
  page: number;
  y: number;
  height: number;
  cols: Map<number, PositionedPdfItem[]>;
};

async function decodeFlexiblePdf(
  buffer: Buffer,
  hasPdfMagic: boolean,
): Promise<FlexibleDecodedFile> {
  if (!hasPdfMagic) {
    throw new HttpError(
      400,
      "The PDF could not be read. Upload a text-based PDF file.",
    );
  }

  let pdfjs: PdfJsModule;

  try {
    pdfjs = await loadPdfJs();
  } catch {
    throw new HttpError(
      400,
      "The PDF could not be read. Upload a text-based PDF file.",
    );
  }

  let document: PdfJsDocument | null = null;

  try {
    const loadingTask = pdfjs.getDocument({
      data: new Uint8Array(buffer),
      isEvalSupported: false,
      disableFontFace: true,
      useSystemFonts: false,
      standardFontDataUrl: `${path.join(
        path.dirname(require.resolve("pdfjs-dist/package.json")),
        "standard_fonts",
      )}${path.sep}`,
    });
    document = await loadingTask.promise;
    const rawPages: Array<{
      page: number;
      lines: PdfLine[];
    }> = [];

    for (
      let pageNumber = 1;
      pageNumber <= document.numPages;
      pageNumber += 1
    ) {
      const page = await document.getPage(pageNumber);

      try {
        const content = await page.getTextContent();
        const items = dedupePositionedPdfItems(
          extractPositionedPdfItems(content.items),
        );

        if (items.length === 0) {
          throw new HttpError(
            400,
            `Page ${pageNumber} has no readable text. Scanned or image-only PDFs are not supported; upload a text-based PDF, XLSX, CSV or TSV file.`,
          );
        }

        rawPages.push({
          page: pageNumber,
          lines: groupPdfItemsIntoLines(items),
        });
      } finally {
        page.cleanup();
      }
    }

    if (rawPages.length === 0) {
      throw new HttpError(
        400,
        "The PDF has no readable text. Scanned or image-only PDFs are not supported; upload a text-based PDF, XLSX, CSV or TSV file.",
      );
    }

    const firstPageLines = rawPages[0].lines;
    const headerLineIndex = findHeaderRowIndex(
      firstPageLines.map((line) =>
        line.items.map((item) => item.text.trim()),
      ),
    );
    const firstHeaderLine = firstPageLines[headerLineIndex];

    if (!firstHeaderLine) {
      throw new HttpError(
        400,
        "The PDF has no price or item table (no header row was found), so it was not imported. Upload a text-based price list with item and price columns.",
      );
    }

    const headerItems = firstHeaderLine.items
      .slice()
      .sort((left, right) => left.x - right.x);
    const headerLabels = pdfHeaderLabels(firstHeaderLine);

    if (headerLabels.length < 2) {
      throw new HttpError(
        400,
        "The PDF has no price or item table (the header has fewer than two columns), so it was not imported. Upload a text-based price list with item and price columns.",
      );
    }

    const rawDataLines: Array<{
      page: number;
      y: number;
      height: number;
      items: PositionedPdfItem[];
    }> = [];
    let repeatedPageHeaders = 0;
    let skippedTitleRows = 0;

    for (const rawPage of rawPages) {
      const isFirstPage = rawPage.page === 1;
      const pageHeaderLine = isFirstPage
        ? firstHeaderLine
        : rawPage.lines.find((line) =>
            isPdfHeaderLine(line, headerLabels),
          );

      if (!isFirstPage && pageHeaderLine) {
        repeatedPageHeaders += 1;
      }

      for (const line of rawPage.lines) {
        if (pageHeaderLine && line === pageHeaderLine) {
          continue;
        }

        if (pageHeaderLine && line.y > pageHeaderLine.y + 0.5) {
          if (isFirstPage) {
            skippedTitleRows += 1;
          }
          continue;
        }

        if (isPdfHeaderLine(line, headerLabels)) {
          repeatedPageHeaders += 1;
          continue;
        }

        if (isPdfPageFooter(line)) {
          continue;
        }

        const height =
          line.items.reduce((total, item) => total + item.height, 0) /
          Math.max(line.items.length, 1);

        rawDataLines.push({
          page: rawPage.page,
          y: line.y,
          height,
          items: line.items,
        });
      }
    }

    const boundaries = computePdfColumnBoundaries(
      headerItems,
      rawDataLines.flatMap((line) => line.items),
    );
    const dataLines: PdfDataLine[] = rawDataLines.map((line) => {
      const cols = new Map<number, PositionedPdfItem[]>();

      for (const item of line.items) {
        const columnIndex = pdfColumnIndex(item, boundaries);
        const existing = cols.get(columnIndex) ?? [];
        existing.push(item);
        cols.set(columnIndex, existing);
      }

      return {
        page: line.page,
        y: line.y,
        height: line.height,
        cols,
      };
    });
    const wrappedColumns = new Set<number>();

    for (const line of dataLines) {
      if (line.cols.size === 1) {
        wrappedColumns.add([...line.cols.keys()][0]);
      }
    }

    let anchorColumns = headerLabels
      .map((_, index) => index)
      .filter((index) => !wrappedColumns.has(index));

    if (anchorColumns.length === 0) {
      anchorColumns = headerLabels.map((_, index) => index);
    }

    const isAnchorLine = (line: PdfDataLine): boolean => {
      if (wrappedColumns.size === headerLabels.length) {
        return line.cols.size >= 2;
      }

      return anchorColumns.some((column) => line.cols.has(column));
    };
    const lineHeights = dataLines
      .map((line) => line.height)
      .filter((height) => Number.isFinite(height) && height > 0);
    const averageLineHeight =
      lineHeights.length > 0
        ? lineHeights.reduce((sum, height) => sum + height, 0) /
          lineHeights.length
        : 10;
    const attachThreshold = Math.max(12, averageLineHeight * 1.8);
    const rowGroups: PdfDataLine[][] = [];
    const pages = [...new Set(dataLines.map((line) => line.page))];

    for (const pageNumber of pages) {
      const pageLines = dataLines.filter(
        (line) => line.page === pageNumber,
      );
      const anchors = pageLines.filter(isAnchorLine);
      const nonAnchors = pageLines.filter((line) => !isAnchorLine(line));

      if (anchors.length === 0) {
        if (pageLines.length === 0) {
          continue;
        }

        throw new HttpError(
          400,
          "The PDF has no price or item table with rows matching the header, so it was not imported. Upload a text-based price list with item and price columns.",
        );
      }

      const firstAnchorY = anchors[0].y;
      const rowIndexes = new Map<PdfDataLine, number>();
      const previousRowIndex = rowGroups.length - 1;

      for (const anchor of anchors) {
        rowIndexes.set(anchor, rowGroups.length);
        rowGroups.push([anchor]);
      }

      for (const line of nonAnchors) {
        let nearestIndex = -1;
        let nearestDistance = Infinity;

        for (const anchor of anchors) {
          const distance = Math.abs(anchor.y - line.y);

          if (distance < nearestDistance) {
            nearestDistance = distance;
            nearestIndex = rowIndexes.get(anchor) ?? -1;
          }
        }

        if (nearestIndex >= 0 && nearestDistance <= attachThreshold) {
          rowGroups[nearestIndex].push(line);
          continue;
        }

        if (previousRowIndex >= 0 && line.y > firstAnchorY) {
          rowGroups[previousRowIndex].push(line);
          continue;
        }

        throw new HttpError(
          400,
          "The PDF table could not be read reliably because a text cell could not be matched to a product row.",
        );
      }
    }

    const rows: string[][] = rowGroups.map((group) => {
      const sortedGroup = group
        .slice()
        .sort(
          (left, right) =>
            left.page - right.page || right.y - left.y,
        );
      const row: string[] = [];

      for (let column = 0; column < headerLabels.length; column += 1) {
        const parts: string[] = [];

        for (const line of sortedGroup) {
          const items = line.cols.get(column);

          if (!items || items.length === 0) {
            continue;
          }

          const text = joinPdfFragments(items);

          if (text) {
            parts.push(text);
          }
        }

        row.push(parts.join(" ").replace(/\s+/g, " ").trim());
      }

      return row;
    }).filter((row) => row.some((cell) => cell !== ""));

    if (rows.length === 0) {
      throw new HttpError(400, "The PDF has no product rows.");
    }

    const sampleRows = rows
      .slice(0, 5)
      .map((cells) =>
        headerLabels.map((_, columnIndex) => cells[columnIndex] ?? ""),
      );
    const pdfSuggestions = detectFlexibleMapping(
      headerLabels,
      sampleRows,
    );
    const itemColumn = pdfSuggestions.find(
      (suggestion) => suggestion.target === "sku",
    );
    const priceColumn = pdfSuggestions.find(
      (suggestion) => suggestion.target === "price",
    );
    const hasItemValues =
      itemColumn !== undefined &&
      rows
        .slice(0, 20)
        .some(
          (cells) => (cells[itemColumn.index] ?? "").trim() !== "",
        );
    const hasPriceValues =
      priceColumn !== undefined &&
      rows
        .slice(0, 20)
        .some((cells) =>
          looksLikePdfPriceValue(cells[priceColumn.index] ?? ""),
        );

    if (!itemColumn || !priceColumn || !hasItemValues || !hasPriceValues) {
      throw new HttpError(
        400,
        "The PDF has no price or item table, so it was not imported. Upload a text-based price list with item and price columns.",
      );
    }

    const warnings: string[] = [];

    if (skippedTitleRows > 0) {
      warnings.push(
        `Skipped ${skippedTitleRows} title row${
          skippedTitleRows === 1 ? "" : "s"
        } before the header.`,
      );
    }

    if (repeatedPageHeaders > 0) {
      warnings.push(
        `Skipped ${repeatedPageHeaders} repeated page header${
          repeatedPageHeaders === 1 ? "" : "s"
        }.`,
      );
    }

    return finalizeFlexibleDecoded(
      headerLabels,
      rows.map((cells, index) => ({
        cells,
        line: index + 2,
      })),
      {
        format: "pdf",
        delimiter: ",",
        encoding: "utf-8",
        noRowsMessage: "The PDF has no product rows.",
        warnings,
      },
    );
  } catch (error) {
    if (error instanceof HttpError) {
      throw error;
    }

    const name =
      error &&
      typeof error === "object" &&
      "name" in error &&
      typeof (error as { name?: unknown }).name === "string"
        ? (error as { name: string }).name
        : "";

    if (name === "PasswordException") {
      throw new HttpError(
        400,
        "The PDF is password protected and could not be read.",
      );
    }

    throw new HttpError(
      400,
      "The PDF could not be read. Upload a text-based PDF file.",
    );
  } finally {
    if (document) {
      await document.destroy().catch(() => undefined);
    }
  }
}

export async function decodeFlexibleFile(
  buffer: Buffer,
  filename?: string,
  options: { sheet?: string } = {},
): Promise<FlexibleDecodedFile> {
  if (buffer.length > FLEXIBLE_IMPORT_MAX_BYTES) {
    throw new HttpError(413, "The file must be 20 MB or smaller.");
  }

  if (buffer.length === 0) {
    throw new HttpError(400, "The file is empty.");
  }

  const lowerName = (filename ?? "").trim().toLowerCase();
  const hasPdfMagic =
    buffer.subarray(0, 1024).toString("latin1").includes("%PDF-");
  const hasZipMagic =
    buffer.length >= 4 &&
    buffer[0] === 0x50 &&
    buffer[1] === 0x4b &&
    (buffer[2] === 0x03 || buffer[2] === 0x05 || buffer[2] === 0x07) &&
    (buffer[3] === 0x04 || buffer[3] === 0x06 || buffer[3] === 0x08);

  if (hasPdfMagic || lowerName.endsWith(".pdf")) {
    return decodeFlexiblePdf(buffer, hasPdfMagic);
  }

  if (hasZipMagic || /\.(xlsx|xlsm)$/i.test(lowerName)) {
    return decodeFlexibleXlsx(buffer, hasZipMagic, options.sheet);
  }

  if (lowerName.endsWith(".xls")) {
    throw new HttpError(
      400,
      "Old .xls files are not supported. Save the spreadsheet as .xlsx or CSV.",
    );
  }

  return decodeFlexibleCsv(buffer);
}

export function normalizeFlexibleConfig(
  headers: string[],
  raw: unknown,
): FlexibleImportConfig {
  const object =
    raw && typeof raw === "object"
      ? (raw as Record<string, unknown>)
      : {};
  const rawMapping =
    object.columnMapping && typeof object.columnMapping === "object"
      ? (object.columnMapping as Record<string, unknown>)
      : {};
  const rawOptions =
    object.options && typeof object.options === "object"
      ? (object.options as Record<string, unknown>)
      : {};
  const rawCategories =
    object.categoryMapping &&
    typeof object.categoryMapping === "object"
      ? (object.categoryMapping as Record<string, unknown>)
      : {};
  const columnMapping: Record<string, FlexibleTargetField> = {};

  for (const header of headers) {
    const value = rawMapping[header];
    columnMapping[header] = isFlexibleTarget(value) ? value : "ignore";
  }

  const options: FlexibleImportOptions = {
    convertAllCaps:
      typeof rawOptions.convertAllCaps === "boolean"
        ? rawOptions.convertAllCaps
        : DEFAULT_FLEXIBLE_OPTIONS.convertAllCaps,
    priceUnit:
      rawOptions.priceUnit === "cents" ? "cents" : "dollars",
    dimensionUnit:
      rawOptions.dimensionUnit === "centimeters"
        ? "centimeters"
        : "inches",
    includePieces:
      typeof rawOptions.includePieces === "boolean"
        ? rawOptions.includePieces
        : DEFAULT_FLEXIBLE_OPTIONS.includePieces,
    useNameAsSku:
      typeof rawOptions.useNameAsSku === "boolean"
        ? rawOptions.useNameAsSku
        : DEFAULT_FLEXIBLE_OPTIONS.useNameAsSku,
  };
  const categoryMapping: Record<string, string | null> = {};

  for (const [key, value] of Object.entries(rawCategories)) {
    if (typeof key === "string" && key.length <= 500) {
      categoryMapping[key] =
        typeof value === "string" && value.length <= 200 ? value : null;
    }
  }

  const sheetValue =
    typeof object.sheet === "string" && object.sheet.trim()
      ? object.sheet.trim().slice(0, 200)
      : null;

  return sheetValue
    ? { columnMapping, options, categoryMapping, sheet: sheetValue }
    : { columnMapping, options, categoryMapping };
}

function requestedSheetFromConfig(raw: unknown): string | undefined {
  if (!raw || typeof raw !== "object") {
    return undefined;
  }

  const sheet = (raw as { sheet?: unknown }).sheet;

  return typeof sheet === "string" && sheet.trim()
    ? sheet.trim().slice(0, 200)
    : undefined;
}

export function categoryValueForRow(
  values: Record<string, string>,
  headers: string[],
  config: FlexibleImportConfig,
): string {
  const valuesForCategory = headers
    .filter((header) => config.columnMapping[header] === "category")
    .map((header) => normalizeSupplierText(values[header] ?? ""))
    .filter(Boolean);

  return valuesForCategory.join(" / ");
}

export function computeCategorySuggestions(
  decoded: FlexibleDecodedFile,
  config: FlexibleImportConfig,
  categories: FlexibleCategoryOption[],
): FlexibleCategorySuggestion[] {
  const counts = new Map<string, number>();

  for (const record of decoded.records) {
    const value = categoryValueForRow(
      record.values,
      decoded.headers,
      config,
    );

    if (value) {
      counts.set(value, (counts.get(value) ?? 0) + 1);
    }
  }

  return [...counts.entries()]
    .map(([value, rows]) => ({
      value,
      rows,
      suggestedSlug: suggestCategorySlug(value, categories),
    }))
    .sort((left, right) =>
      right.rows - left.rows || left.value.localeCompare(right.value),
    );
}

function analyzeDecodedFlexibleFile(
  decoded: FlexibleDecodedFile,
  categories: FlexibleCategoryOption[],
  configInput?: unknown,
): FlexibleAnalysis {
  const suggestions = detectFlexibleMapping(
    decoded.headers,
    decoded.samples,
  );
  const autoMapping: Record<string, FlexibleTargetField> = {};

  for (const suggestion of suggestions) {
    autoMapping[suggestion.header] = suggestion.target;
  }

  const defaultSheet =
    decoded.sheets.length > 1 && decoded.selectedSheets.length === 1
      ? decoded.selectedSheets[0]
      : null;
  const baseConfig = normalizeFlexibleConfig(decoded.headers, {
    columnMapping: autoMapping,
    options: {
      convertAllCaps: allCapsDefault(
        decoded.headers,
        decoded.samples,
        suggestions,
      ),
      priceUnit: "dollars",
      dimensionUnit: "inches",
      includePieces: hasMemberItemColumns(decoded.headers),
      useNameAsSku: false,
    },
    categoryMapping: {},
    sheet: defaultSheet,
  });
  const providedConfig =
    configInput === undefined
      ? null
      : normalizeFlexibleConfig(decoded.headers, configInput);
  const rawConfigObject =
    configInput && typeof configInput === "object"
      ? (configInput as Record<string, unknown>)
      : null;
  const rawMapping = rawConfigObject?.columnMapping;
  const hasProvidedMapping =
    rawMapping &&
    typeof rawMapping === "object" &&
    Object.keys(rawMapping as Record<string, unknown>).length > 0;
  const config = !providedConfig
    ? baseConfig
    : hasProvidedMapping
      ? providedConfig
      : {
          ...baseConfig,
          ...(providedConfig.sheet ? { sheet: providedConfig.sheet } : {}),
        };

  if (!config.sheet && defaultSheet) {
    config.sheet = defaultSheet;
  }

  const categorySuggestions = computeCategorySuggestions(
    decoded,
    config,
    categories,
  );
  const providedCategoryMapping = config.categoryMapping;

  config.categoryMapping = Object.fromEntries(
    categorySuggestions.map((item) => [
      item.value,
      Object.prototype.hasOwnProperty.call(
        providedCategoryMapping,
        item.value,
      )
        ? providedCategoryMapping[item.value]
        : item.suggestedSlug,
    ]),
  );

  return {
    headers: decoded.headers,
    samples: decoded.samples
      .slice(0, 3)
      .map((row) => row.map((cell) => cell.trim())),
    rowCount: decoded.records.length,
    delimiter: decoded.delimiter,
    encoding: decoded.encoding,
    format: decoded.format,
    fingerprint: headerFingerprint(decoded.headers),
    suggestions,
    defaultOptions: config.options,
    defaultConfig: config,
    categorySuggestions,
    hasMemberItems: hasMemberItemColumns(decoded.headers),
    categories,
    sheets: decoded.sheets,
    selectedSheets: decoded.selectedSheets,
    canMergeSheets: decoded.canMergeSheets,
    warnings: decoded.warnings,
  };
}

export function analyzeFlexibleCsv(
  buffer: Buffer,
  categories: FlexibleCategoryOption[],
  configInput?: unknown,
): FlexibleAnalysis {
  return analyzeDecodedFlexibleFile(
    decodeFlexibleCsv(buffer),
    categories,
    configInput,
  );
}

export async function analyzeFlexibleFile(
  buffer: Buffer,
  filename: string | undefined,
  categories: FlexibleCategoryOption[],
  configInput?: unknown,
): Promise<FlexibleAnalysis> {
  return analyzeDecodedFlexibleFile(
    await decodeFlexibleFile(buffer, filename, {
      sheet: requestedSheetFromConfig(configInput),
    }),
    categories,
    configInput,
  );
}

function csvCell(value: string): string {
  return /[",\r\n]/.test(value)
    ? `"${value.replace(/"/g, '""')}"`
    : value;
}

function firstValue(
  headers: string[],
  values: Record<string, string>,
  target: FlexibleTargetField,
  config: FlexibleImportConfig,
): { header: string; value: string } | null {
  for (const header of headers) {
    if (config.columnMapping[header] !== target) {
      continue;
    }

    const value = normalizeSupplierText(values[header] ?? "");

    if (value) {
      return { header, value };
    }
  }

  return null;
}

function valuesForTarget(
  headers: string[],
  values: Record<string, string>,
  target: FlexibleTargetField,
  config: FlexibleImportConfig,
): Array<{ header: string; value: string }> {
  return headers.flatMap((header) => {
    if (config.columnMapping[header] !== target) {
      return [];
    }

    const value = normalizeSupplierText(values[header] ?? "");

    return value ? [{ header, value }] : [];
  });
}

function formatNumber(value: number | null): string {
  if (value === null) {
    return "";
  }

  const fixed = value.toFixed(2);

  return fixed.replace(/\.?0+$/, "") || "0";
}

function imagePriority(header: string): number {
  const normalized = header.toLowerCase();

  if (normalized === "main product image") {
    return 0;
  }

  const match = /product image (\d+)/.exec(normalized);

  return match ? Number(match[1]) : 100;
}

export type PreparedFlexibleImport = {
  buffer: Buffer;
  sourceHash: string;
  virtualHash: string;
  meta: FlexibleRowMeta[];
  headers: string[];
  records: Array<{ line: number; values: Record<string, string> }>;
};

function prepareDecodedFlexibleImport(
  sourceBuffer: Buffer,
  decoded: FlexibleDecodedFile,
  rawConfig: unknown,
): PreparedFlexibleImport {
  const config = normalizeFlexibleConfig(decoded.headers, rawConfig);
  const rows: string[][] = [];
  const meta: FlexibleRowMeta[] = [];
  const hasTypeColumn = decoded.headers.some(
    (header) => header.trim().toLowerCase() === "type",
  );
  const typeHeader = decoded.headers.find(
    (header) => header.trim().toLowerCase() === "type",
  );

  for (const record of decoded.records) {
    const values = record.values;
    const skuHeader = decoded.headers.find(
      (header) => config.columnMapping[header] === "sku",
    );
    const nameValue = firstValue(
      decoded.headers,
      values,
      "name",
      config,
    );
    const rawName = nameValue?.value ?? "";
    const name = config.options.convertAllCaps
      ? readableName(rawName)
      : rawName;
    let sku = skuHeader ? (values[skuHeader] ?? "").trim() : "";

    if (!sku && config.options.useNameAsSku) {
      sku = name || rawName;
    }

    const descriptionValues = valuesForTarget(
      decoded.headers,
      values,
      "description",
      config,
    );
    const romance =
      descriptionValues.find((item) =>
        /product\s*romance/i.test(item.header),
      )?.value ?? "";
    const shortValue =
      descriptionValues.find(
        (item) => !/product\s*romance/i.test(item.header),
      )?.value ?? "";
    let description = romance
      ? normalizeSupplierText(romance)
      : config.options.convertAllCaps
        ? sentenceCase(shortValue)
        : normalizeSupplierText(shortValue);

    if (config.options.includePieces) {
      const type = typeHeader
        ? normalizeSupplierText(values[typeHeader] ?? "").toLowerCase()
        : "";

      if (!hasTypeColumn || type === "kit") {
        const sentence = memberSentence(values, decoded.headers);

        if (sentence) {
          description = `${description} ${sentence}`.trim();
        }
      }
    }

    const priceValue = firstValue(
      decoded.headers,
      values,
      "price",
      config,
    );
    const price = priceToCents(
      priceValue?.value ?? "",
      config.options.priceUnit,
    );
    const priceCents = price.ok ? price.cents : 0;
    const width = dimensionToInches(
      firstValue(decoded.headers, values, "width", config)?.value ?? "",
      config.options.dimensionUnit,
    );
    const depth = dimensionToInches(
      firstValue(decoded.headers, values, "depth", config)?.value ?? "",
      config.options.dimensionUnit,
    );
    const height = dimensionToInches(
      firstValue(decoded.headers, values, "height", config)?.value ?? "",
      config.options.dimensionUnit,
    );
    const mappedDimensions = firstValue(
      decoded.headers,
      values,
      "dimensions_text",
      config,
    )?.value;
    const dimensionsText =
      mappedDimensions ||
      (width.ok &&
      depth.ok &&
      height.ok &&
      width.value !== null &&
      depth.value !== null &&
      height.value !== null
        ? `${formatNumber(width.value)}W x ${formatNumber(
            depth.value,
          )}D x ${formatNumber(height.value)}H in`
        : "");
    const colour = firstValue(
      decoded.headers,
      values,
      "colour",
      config,
    )?.value ?? "";
    const materialValues = valuesForTarget(
      decoded.headers,
      values,
      "material",
      config,
    );
    const material =
      materialValues.find((item) => /^material$/i.test(item.header))
        ?.value ||
      materialValues.find((item) => /fabric|finish/i.test(item.header))
        ?.value ||
      materialValues[0]?.value ||
      "";
    const style = firstValue(
      decoded.headers,
      values,
      "style",
      config,
    )?.value ?? "";
    const assemblyValue = (
      firstValue(decoded.headers, values, "assembly_required", config)
        ?.value ?? ""
    ).toLowerCase();
    const assembly = ["yes", "no"].includes(assemblyValue)
      ? assemblyValue
      : "";
    const features = valuesForTarget(
      decoded.headers,
      values,
      "key_feature",
      config,
    )
      .flatMap((item) => item.value.split("|"))
      .map((value) =>
        truncateWordwise(value.trim().replace(/\|/g, "/"), 200),
      )
      .filter(Boolean)
      .slice(0, 8);
    const imageHeaders = decoded.headers
      .filter((header) => config.columnMapping[header] === "image")
      .sort((left, right) => imagePriority(left) - imagePriority(right));
    const seenImages = new Set<string>();
    const images: string[] = [];

    for (const header of imageHeaders) {
      for (const url of splitImageCell(values[header] ?? "")) {
        if (!seenImages.has(url) && images.length < 4) {
          seenImages.add(url);
          images.push(url);
        }
      }
    }

    const categoryValue = categoryValueForRow(
      values,
      decoded.headers,
      config,
    );
    const categorySlug = resolveCategorySlug(
      categoryValue,
      config.categoryMapping,
      name,
    );
    const pageUrlHeaders = decoded.headers.filter(
      (header) => config.columnMapping[header] === "product_page_url",
    );
    let productPageUrl = "";

    for (const header of pageUrlHeaders) {
      const index = decoded.headers.indexOf(header);
      const linked = record.links?.[index]?.trim() ?? "";
      const mapped = normalizeSupplierText(values[header] ?? "").trim();

      if (linked || mapped) {
        productPageUrl = linked || mapped;
        break;
      }
    }

    if (!productPageUrl) {
      const skuIndex = skuHeader
        ? decoded.headers.indexOf(skuHeader)
        : -1;
      const skuLink =
        skuIndex >= 0 ? record.links?.[skuIndex]?.trim() ?? "" : "";

      if (skuLink) {
        productPageUrl = skuLink;
      } else if (record.links) {
        const rowLinks = Object.values(record.links)
          .map((value) => value.trim())
          .filter(Boolean);

        if (rowLinks.length === 1) {
          productPageUrl = rowLinks[0];
        }
      }
    }

    rows.push([
      sku,
      name,
      categorySlug ?? "",
      colour,
      material,
      width.ok ? formatNumber(width.value) : "",
      depth.ok ? formatNumber(depth.value) : "",
      height.ok ? formatNumber(height.value) : "",
      dimensionsText,
      description,
      (priceCents / 100).toFixed(2),
      features.join("|"),
      style,
      assembly,
      images.join("|"),
      productPageUrl,
    ]);
    meta.push({
      sourceLine: record.line,
      sku,
      priceCents,
      hasPrice: Boolean(priceValue?.value),
      hasImage: images.length > 0,
      hasCategory: Boolean(categorySlug),
      productPageUrl,
    });
  }

  const csv =
    STANDARD_HEADER_LINE +
    rows.map((row) => row.map(csvCell).join(",")).join("\r\n") +
    (rows.length > 0 ? "\r\n" : "");
  const virtualBuffer = Buffer.from(csv, "utf8");
  const sourceHash = createHash("sha256")
    .update(sourceBuffer)
    .digest("hex");
  const virtualHash = createHash("sha256")
    .update(virtualBuffer)
    .digest("hex");

  return {
    buffer: virtualBuffer,
    sourceHash,
    virtualHash,
    meta,
    headers: decoded.headers,
    records: decoded.records,
  };
}

export function prepareFlexibleImport(
  sourceBuffer: Buffer,
  rawConfig: unknown,
): PreparedFlexibleImport {
  return prepareDecodedFlexibleImport(
    sourceBuffer,
    decodeFlexibleCsv(sourceBuffer),
    rawConfig,
  );
}

export async function prepareFlexibleFile(
  sourceBuffer: Buffer,
  filename: string | undefined,
  rawConfig: unknown,
): Promise<PreparedFlexibleImport> {
  return prepareDecodedFlexibleImport(
    sourceBuffer,
    await decodeFlexibleFile(sourceBuffer, filename, {
      sheet: requestedSheetFromConfig(rawConfig),
    }),
    rawConfig,
  );
}

function looksLikeMoneySku(value: string): boolean {
  const trimmed = value.trim();

  if (!trimmed) {
    return false;
  }

  if (/^\$\s*-?\d/.test(trimmed)) {
    return true;
  }

  return (
    /^\d{1,3}(?:,\d{3})*\.\d{1,2}$/.test(trimmed) ||
    /^\d+\.\d{2}$/.test(trimmed)
  );
}

export function flexibleImportBlockingReasons(
  prepared: Pick<PreparedFlexibleImport, "meta">,
): string[] {
  const total = prepared.meta.length;

  if (total === 0) {
    return ["The file has no product rows."];
  }

  const reasons: string[] = [];
  const skuCounts = new Map<string, number>();

  for (const meta of prepared.meta) {
    const normalized = meta.sku.trim().toLowerCase();

    if (normalized) {
      skuCounts.set(normalized, (skuCounts.get(normalized) ?? 0) + 1);
    }
  }

  const duplicateSkuRows = prepared.meta.filter((meta) => {
    const normalized = meta.sku.trim().toLowerCase();

    return normalized !== "" && (skuCounts.get(normalized) ?? 0) > 1;
  }).length;
  const missingSkuRows = prepared.meta.filter(
    (meta) => meta.sku.trim() === "",
  ).length;
  const moneySkuRows = prepared.meta.filter((meta) =>
    looksLikeMoneySku(meta.sku),
  ).length;
  const zeroPriceRows = prepared.meta.filter(
    (meta) => !Number.isFinite(meta.priceCents) || meta.priceCents <= 0,
  ).length;

  if (duplicateSkuRows / total > 0.5) {
    reasons.push(
      `Most rows have duplicate SKUs (${duplicateSkuRows} of ${total}). Check the SKU column mapping before importing.`,
    );
  }

  if (missingSkuRows / total > 0.5) {
    reasons.push(
      `Most rows are missing a SKU (${missingSkuRows} of ${total}). Check the SKU column mapping before importing.`,
    );
  }

  if (moneySkuRows / total > 0.5) {
    reasons.push(
      `Most SKU values look like prices (${moneySkuRows} of ${total}). Choose the SKU column, not a price column, before importing.`,
    );
  }

  if (zeroPriceRows / total > 0.5) {
    reasons.push(
      `Most rows have no price or a price of zero (${zeroPriceRows} of ${total}). Check the price column mapping before importing.`,
    );
  }

  return reasons;
}

export function remapPreviewRows(
  preview: ProductImportPreview | ProductImportRow[],
  meta: FlexibleRowMeta[],
): ProductImportRow[] {
  const sourceRows = Array.isArray(preview) ? preview : preview.rows;

  return sourceRows.map((row, index) => ({
    ...row,
    line: meta[index]?.sourceLine ?? row.line,
  }));
}

export function buildFlexiblePreview(
  preview: ProductImportPreview,
  prepared: PreparedFlexibleImport,
): FlexiblePreview {
  const rows: FlexiblePreviewRow[] = remapPreviewRows(
    preview,
    prepared.meta,
  ).map((row, index) => ({
    ...row,
    source: prepared.records[index]?.values ?? {},
    hasPrice: prepared.meta[index]?.hasPrice ?? false,
    hasImage: prepared.meta[index]?.hasImage ?? false,
    hasCategory: prepared.meta[index]?.hasCategory ?? false,
  }));
  const sampleProducts = rows
    .filter((row) => row.status === "create" && row.values)
    .slice(0, 10)
    .map((row) => ({
      line: row.line,
      sku: row.sku,
      name: row.name,
      priceCents: row.values?.priceCents ?? 0,
      categorySlug: row.values?.categorySlug ?? null,
      imageUrls: row.values?.imageUrls.length ?? 0,
      status: row.status,
    }));

  return {
    ...preview,
    rows,
    fileHash: prepared.sourceHash,
    virtualFileHash: prepared.virtualHash,
    sourceHeaders: prepared.headers,
    blockingReasons: flexibleImportBlockingReasons(prepared),
    rowsWithoutPrice: rows.filter(
      (row) => row.status !== "error" && !row.hasPrice,
    ).length,
    rowsWithoutImage: rows.filter(
      (row) => row.status !== "error" && !row.hasImage,
    ).length,
    rowsWithoutCategory: rows.filter(
      (row) => row.status !== "error" && !row.hasCategory,
    ).length,
    sampleProducts,
  };
}

export async function previewFlexibleCsv(
  executor: Parameters<typeof previewProductImport>[0],
  sourceBuffer: Buffer,
  rawConfig: unknown,
  options: { allowHttpImageUrls?: boolean; filename?: string } = {},
): Promise<{ preview: FlexiblePreview; prepared: PreparedFlexibleImport }> {
  const prepared = await prepareFlexibleFile(
    sourceBuffer,
    options.filename,
    rawConfig,
  );
  const standard = await previewProductImport(executor, prepared.buffer, {
    allowHttpImageUrls: options.allowHttpImageUrls,
    maxBytes: VIRTUAL_MAX_BYTES,
    maxRows: FLEXIBLE_IMPORT_MAX_ROWS,
    includeBlankRows: true,
  });

  return {
    preview: buildFlexiblePreview(standard, prepared),
    prepared,
  };
}
