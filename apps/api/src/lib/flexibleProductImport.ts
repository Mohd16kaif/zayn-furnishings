import { createHash } from "node:crypto";
import path from "node:path";
import { readSheet } from "read-excel-file/node";
import {
  DEFAULT_FLEXIBLE_OPTIONS,
  FLEXIBLE_IMPORT_MAX_BYTES,
  FLEXIBLE_IMPORT_MAX_ROWS,
  FLEXIBLE_IMPORT_SAMPLE_ROWS,
  MAX_FLEXIBLE_PRICE_CENTS,
  allCapsDefault,
  costToSellingCents,
  detectFlexibleMapping,
  dimensionToInches,
  hasMemberItemColumns,
  headerFingerprint,
  isFlexibleTarget,
  memberSentence,
  normalizeSupplierText,
  parseCostMultiplier,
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
  type FlexiblePriceMode,
  type FlexibleTargetField,
} from "@zayn/shared";
import { HttpError } from "./adminCatalog";
import {
  parseCsvRecords,
  previewProductImport,
  type ProductImportPreview,
  type ProductImportRow,
} from "./productImport";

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
  records: Array<{ line: number; values: Record<string, string> }>;
  samples: string[][];
  delimiter: "," | ";" | "\t";
  encoding: "utf-8" | "windows-1252";
  format: FlexibleSourceFormat;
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
};

export type FlexibleRowMeta = {
  sourceLine: number;
  hasPrice: boolean;
  hasImage: boolean;
  hasCategory: boolean;
  costCents: number | null;
};

export type FlexiblePreview = ProductImportPreview & {
  fileHash: string;
  virtualFileHash: string;
  priceMode: FlexiblePriceMode;
  costMultiplier: string | null;
  rowsWithoutPrice: number;
  rowsWithoutImage: number;
  rowsWithoutCategory: number;
  sampleProducts: Array<{
    line: number;
    sku: string;
    name: string;
    priceCents: number;
    costCents: number | null;
    multiplier: string | null;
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
  const firstLine =
    text
      .split(/\r?\n/)
      .find((line) => line.trim() !== "") ?? "";
  const candidates = [",", ";", "\t"] as const;
  let best: "," | ";" | "\t" = ",";
  let bestCount = -1;

  for (const candidate of candidates) {
    const count = countDelimiter(firstLine, candidate);

    if (count > bestCount) {
      best = candidate;
      bestCount = count;
    }
  }

  return bestCount > 0 ? best : ",";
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

function finalizeFlexibleDecoded(
  rawHeaders: string[],
  dataRecords: Array<{ cells: string[]; line: number }>,
  meta: {
    format: FlexibleSourceFormat;
    delimiter: "," | ";" | "\t";
    encoding: "utf-8" | "windows-1252";
    noRowsMessage: string;
  },
): FlexibleDecodedFile {
  const seen = new Map<string, number>();
  const headers = rawHeaders.map((cell, index) => {
    const trimmed = cell.trim() || `Column ${index + 1}`;
    const count = (seen.get(trimmed) ?? 0) + 1;
    seen.set(trimmed, count);

    return count === 1 ? trimmed : `${trimmed} (${count})`;
  });

  if (dataRecords.length === 0) {
    throw new HttpError(400, meta.noRowsMessage);
  }

  if (dataRecords.length > FLEXIBLE_IMPORT_MAX_ROWS) {
    throw new HttpError(
      400,
      `The file can have at most ${FLEXIBLE_IMPORT_MAX_ROWS} product rows.`,
    );
  }

  const records = dataRecords.map((record) => {
    if (record.cells.length > headers.length) {
      const extra = record.cells.slice(headers.length);

      if (extra.some((cell) => cell.trim() !== "")) {
        throw new HttpError(
          400,
          `Row ${record.line} has more cells than the header.`,
        );
      }
    }

    const values: Record<string, string> = {};

    headers.forEach((header, index) => {
      values[header] = record.cells[index] ?? "";
    });

    return { line: record.line, values };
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
  };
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
  const headerIndex = parsed.findIndex((record) =>
    record.cells.some((cell) => cell.trim() !== ""),
  );

  if (headerIndex === -1) {
    throw new HttpError(400, "The file is empty.");
  }

  return finalizeFlexibleDecoded(
    parsed[headerIndex].cells,
    parsed
      .slice(headerIndex + 1)
      .filter((record) =>
        record.cells.some((cell) => cell.trim() !== ""),
      ),
    {
      format: delimiter === "\t" ? "tsv" : "csv",
      delimiter,
      encoding,
      noRowsMessage: "The file has no product rows.",
    },
  );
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
): Promise<FlexibleDecodedFile> {
  if (!hasZipMagic) {
    throw new HttpError(
      400,
      "The Excel file could not be read. Upload a valid .xlsx file, or save it as CSV.",
    );
  }

  let rawRows: Array<Array<unknown>>;

  try {
    rawRows = (await readSheet(buffer, 1)) as Array<Array<unknown>>;
  } catch {
    throw new HttpError(
      400,
      "The Excel file could not be read. Upload a valid .xlsx file, or save it as CSV.",
    );
  }

  const rows = rawRows.map((row) => row.map(excelCellText));
  const headerIndex = rows.findIndex((row) =>
    row.some((cell) => cell.trim() !== ""),
  );

  if (headerIndex === -1) {
    throw new HttpError(400, "The Excel file is empty.");
  }

  return finalizeFlexibleDecoded(
    rows[headerIndex],
    rows
      .slice(headerIndex + 1)
      .map((cells, index) => ({
        cells,
        line: headerIndex + index + 2,
      }))
      .filter((record) =>
        record.cells.some((cell) => cell.trim() !== ""),
      ),
    {
      format: "xlsx",
      delimiter: ",",
      encoding: "utf-8",
      noRowsMessage: "The Excel file has no product rows.",
    },
  );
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

function pdfRowsFromItems(
  items: PositionedPdfItem[],
): string[][] {
  const lines: Array<{
    y: number;
    height: number;
    items: PositionedPdfItem[];
  }> = [];
  const sorted = items
    .slice()
    .sort((left, right) => right.y - left.y || left.x - right.x);

  for (const item of sorted) {
    const existing = lines.find(
      (line) =>
        Math.abs(line.y - item.y) <=
        Math.max(
          2,
          Math.min(line.height, item.height) * 0.5,
        ),
    );

    if (existing) {
      existing.items.push(item);
      existing.height = (existing.height + item.height) / 2;
    } else {
      lines.push({ y: item.y, height: item.height, items: [item] });
    }
  }

  lines.sort((left, right) => right.y - left.y);
  const rows: string[][] = [];

  for (const line of lines) {
    const lineItems = line.items
      .slice()
      .sort((left, right) => left.x - right.x);
    const height =
      lineItems.reduce((total, item) => total + item.height, 0) /
      Math.max(lineItems.length, 1);
    const gapThreshold = Math.max(2, height * 0.6);
    const cells: string[] = [];
    let current = lineItems[0].text;
    let lastEnd = lineItems[0].endX;

    for (let index = 1; index < lineItems.length; index += 1) {
      const item = lineItems[index];
      const gap = item.x - lastEnd;

      if (gap <= gapThreshold) {
        const needsSpace =
          gap > height * 0.15 &&
          !/\s$/.test(current) &&
          !/^\s/.test(item.text);
        current += `${needsSpace ? " " : ""}${item.text}`;
        lastEnd = Math.max(lastEnd, item.endX);
      } else {
        cells.push(current.trim());
        current = item.text;
        lastEnd = item.endX;
      }
    }

    cells.push(current.trim());

    while (cells.length > 0 && cells[cells.length - 1] === "") {
      cells.pop();
    }

    if (cells.some((cell) => cell !== "")) {
      rows.push(cells);
    }
  }

  return rows;
}

function dedupePdfHeaderRows(rows: string[][]): string[][] {
  if (rows.length < 3) {
    return rows;
  }

  const headerKey = rows[0]
    .map((cell) => cell.trim().toLowerCase())
    .join("\u0001");

  return [
    rows[0],
    ...rows.slice(1).filter(
      (row) =>
        row
          .map((cell) => cell.trim().toLowerCase())
          .join("\u0001") !== headerKey,
    ),
  ];
}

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
    const positioned: PositionedPdfItem[] = [];

    for (
      let pageNumber = 1;
      pageNumber <= document.numPages;
      pageNumber += 1
    ) {
      const page = await document.getPage(pageNumber);

      try {
        const content = await page.getTextContent();
        positioned.push(...extractPositionedPdfItems(content.items));
      } finally {
        page.cleanup();
      }
    }

    const rows = dedupePdfHeaderRows(pdfRowsFromItems(positioned));

    if (rows.length === 0) {
      throw new HttpError(
        400,
        "The PDF has no readable text. Scanned or image-only PDFs are not supported; upload a text-based PDF, XLSX, CSV or TSV file.",
      );
    }

    return finalizeFlexibleDecoded(
      rows[0],
      rows.slice(1).map((cells, index) => ({
        cells,
        line: index + 2,
      })),
      {
        format: "pdf",
        delimiter: ",",
        encoding: "utf-8",
        noRowsMessage: "The PDF has no product rows.",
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
    return decodeFlexibleXlsx(buffer, hasZipMagic);
  }

  if (lowerName.endsWith(".xls")) {
    throw new HttpError(
      400,
      "Old .xls files are not supported. Save the spreadsheet as .xlsx or CSV.",
    );
  }

  const decoded = decodeFlexibleCsv(buffer);

  return lowerName.endsWith(".tsv")
    ? { ...decoded, format: "tsv" }
    : decoded;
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

  const priceMode: FlexiblePriceMode =
    rawOptions.priceMode === "cost" ? "cost" : "selling";
  let costMultiplier =
    typeof rawOptions.costMultiplier === "string"
      ? rawOptions.costMultiplier.trim().slice(0, 32)
      : "";

  if (priceMode === "cost") {
    const parsedMultiplier = parseCostMultiplier(costMultiplier);

    if (!parsedMultiplier.ok) {
      throw new HttpError(400, parsedMultiplier.reason);
    }

    costMultiplier = parsedMultiplier.value;
  }

  const options: FlexibleImportOptions = {
    convertAllCaps:
      typeof rawOptions.convertAllCaps === "boolean"
        ? rawOptions.convertAllCaps
        : DEFAULT_FLEXIBLE_OPTIONS.convertAllCaps,
    priceUnit:
      rawOptions.priceUnit === "cents" ? "cents" : "dollars",
    priceMode,
    costMultiplier,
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

  return { columnMapping, options, categoryMapping };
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

  const baseConfig = normalizeFlexibleConfig(decoded.headers, {
    columnMapping: autoMapping,
    options: {
      convertAllCaps: allCapsDefault(
        decoded.headers,
        decoded.samples,
        suggestions,
      ),
      priceUnit: "dollars",
      priceMode: "selling",
      costMultiplier: "",
      dimensionUnit: "inches",
      includePieces: hasMemberItemColumns(decoded.headers),
      useNameAsSku: false,
    },
    categoryMapping: {},
  });
  const config =
    configInput === undefined
      ? baseConfig
      : normalizeFlexibleConfig(decoded.headers, configInput);
  const categorySuggestions = computeCategorySuggestions(
    decoded,
    config,
    categories,
  );

  config.categoryMapping = Object.fromEntries(
    categorySuggestions.map((item) => [
      item.value,
      item.suggestedSlug,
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
    await decodeFlexibleFile(buffer, filename),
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
  priceMode: FlexiblePriceMode;
  costMultiplier: string;
  meta: FlexibleRowMeta[];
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
    let supplierCostCents: number | null = null;
    let priceCents = price.ok ? price.cents : 0;

    if (
      config.options.priceMode === "cost" &&
      priceValue?.value &&
      price.ok
    ) {
      supplierCostCents = price.cents;
      const computed = costToSellingCents(
        price.cents,
        config.options.costMultiplier,
      );

      priceCents = computed.ok
        ? computed.cents
        : MAX_FLEXIBLE_PRICE_CENTS + 1;
    }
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
      .map((item) =>
        truncateWordwise(item.value.replace(/\|/g, "/"), 200),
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
    ]);
    meta.push({
      sourceLine: record.line,
      hasPrice: Boolean(priceValue?.value),
      hasImage: images.length > 0,
      hasCategory: Boolean(categorySlug),
      costCents: supplierCostCents,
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
    priceMode: config.options.priceMode,
    costMultiplier: config.options.costMultiplier,
    meta,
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
    await decodeFlexibleFile(sourceBuffer, filename),
    rawConfig,
  );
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
  const rows = remapPreviewRows(preview, prepared.meta);
  const sampleProducts = rows
    .map((row, index) => ({ row, meta: prepared.meta[index] }))
    .filter(({ row }) => row.status === "create" && row.values)
    .slice(0, 10)
    .map(({ row, meta }) => ({
      line: row.line,
      sku: row.sku,
      name: row.name,
      priceCents: row.values?.priceCents ?? 0,
      costCents: meta?.costCents ?? null,
      multiplier:
        prepared.priceMode === "cost"
          ? prepared.costMultiplier
          : null,
      categorySlug: row.values?.categorySlug ?? null,
      imageUrls: row.values?.imageUrls.length ?? 0,
      status: row.status,
    }));

  return {
    ...preview,
    rows,
    fileHash: prepared.sourceHash,
    virtualFileHash: prepared.virtualHash,
    priceMode: prepared.priceMode,
    costMultiplier:
      prepared.priceMode === "cost" ? prepared.costMultiplier : null,
    rowsWithoutPrice: rows.filter(
      (row, index) =>
        row.status !== "error" && !prepared.meta[index]?.hasPrice,
    ).length,
    rowsWithoutImage: rows.filter(
      (row, index) =>
        row.status !== "error" && !prepared.meta[index]?.hasImage,
    ).length,
    rowsWithoutCategory: rows.filter(
      (row, index) =>
        row.status !== "error" && !prepared.meta[index]?.hasCategory,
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
