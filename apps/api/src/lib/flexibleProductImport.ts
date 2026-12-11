import { createHash } from "node:crypto";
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

export type FlexibleDecodedFile = {
  headers: string[];
  records: Array<{ line: number; values: Record<string, string> }>;
  samples: string[][];
  delimiter: "," | ";" | "\t";
  encoding: "utf-8" | "windows-1252";
};

export type FlexibleAnalysis = {
  headers: string[];
  samples: string[][];
  rowCount: number;
  delimiter: "," | ";" | "\t";
  encoding: "utf-8" | "windows-1252";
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
};

export type FlexiblePreview = ProductImportPreview & {
  fileHash: string;
  virtualFileHash: string;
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

export function decodeFlexibleCsv(buffer: Buffer): FlexibleDecodedFile {
  if (buffer.length > FLEXIBLE_IMPORT_MAX_BYTES) {
    throw new HttpError(413, "The CSV must be 20 MB or smaller.");
  }

  const { text: decoded, encoding } = decodeBuffer(buffer);

  if (looksBinary(decoded)) {
    throw new HttpError(
      400,
      "The file looks like a binary file. Save the spreadsheet as CSV and try again.",
    );
  }

  const text = decoded.replace(/^\uFEFF/, "");
  const delimiter = detectDelimiter(text);
  const parsed = parseCsvRecords(text, delimiter);
  const headerIndex = parsed.findIndex((record) =>
    record.cells.some((cell) => cell.trim() !== ""),
  );

  if (headerIndex === -1) {
    throw new HttpError(400, "The CSV is empty.");
  }

  const rawHeaders = parsed[headerIndex].cells;
  const seen = new Map<string, number>();
  const headers = rawHeaders.map((cell, index) => {
    const trimmed = cell.trim() || `Column ${index + 1}`;
    const count = (seen.get(trimmed) ?? 0) + 1;
    seen.set(trimmed, count);

    return count === 1 ? trimmed : `${trimmed} (${count})`;
  });
  const dataRecords = parsed
    .slice(headerIndex + 1)
    .filter((record) => record.cells.some((cell) => cell.trim() !== ""));

  if (dataRecords.length === 0) {
    throw new HttpError(400, "The CSV has no product rows.");
  }

  if (dataRecords.length > FLEXIBLE_IMPORT_MAX_ROWS) {
    throw new HttpError(
      400,
      `The CSV can have at most ${FLEXIBLE_IMPORT_MAX_ROWS} product rows.`,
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

  return { headers, records, samples, delimiter, encoding };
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

export function analyzeFlexibleCsv(
  buffer: Buffer,
  categories: FlexibleCategoryOption[],
  configInput?: unknown,
): FlexibleAnalysis {
  const decoded = decodeFlexibleCsv(buffer);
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
    fingerprint: headerFingerprint(decoded.headers),
    suggestions,
    defaultOptions: config.options,
    defaultConfig: config,
    categorySuggestions,
    hasMemberItems: hasMemberItemColumns(decoded.headers),
    categories,
  };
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
};

export function prepareFlexibleImport(
  sourceBuffer: Buffer,
  rawConfig: unknown,
): PreparedFlexibleImport {
  const decoded = decodeFlexibleCsv(sourceBuffer);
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
    const priceCents = price.ok ? price.cents : 0;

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

  return { buffer: virtualBuffer, sourceHash, virtualHash, meta };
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
  options: { allowHttpImageUrls?: boolean } = {},
): Promise<{ preview: FlexiblePreview; prepared: PreparedFlexibleImport }> {
  const prepared = prepareFlexibleImport(sourceBuffer, rawConfig);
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
