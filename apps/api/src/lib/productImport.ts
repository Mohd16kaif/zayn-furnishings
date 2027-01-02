import { createHash } from "node:crypto";
import { sql } from "drizzle-orm";
import {
  PRODUCT_IMPORT_COLUMNS,
  PRODUCT_IMPORT_MAX_BYTES,
  PRODUCT_IMPORT_MAX_ROWS,
  cleanProductText,
  truncateWordwise,
} from "@zayn/shared";
import {
  categories,
  products,
} from "../db/schema";
import {
  HttpError,
  slugify,
  toNumericString,
  uniqueProductSlug,
  writeAudit,
  type Database,
  type Executor,
} from "./adminCatalog";
import { requireSupplier } from "./suppliers";

export {
  PRODUCT_IMPORT_COLUMNS,
  PRODUCT_IMPORT_MAX_BYTES,
  PRODUCT_IMPORT_MAX_ROWS,
};

export type ProductImportRowStatus =
  | "create"
  | "skip_existing_sku"
  | "error";

export type ProductImportValues = {
  sku: string;
  name: string;
  categorySlug: string | null;
  categoryId: string | null;
  color: string | null;
  material: string | null;
  width: number | null;
  depth: number | null;
  height: number | null;
  dimensionsText: string | null;
  description: string | null;
  priceCents: number;
  keyFeatures: string[];
  style: string | null;
  assemblyRequired: boolean | null;
  imageUrls: string[];
  productPageUrl: string | null;
};

export type ProductImportRow = {
  line: number;
  sku: string;
  name: string;
  status: ProductImportRowStatus;
  reason: string | null;
  warnings: string[];
  values: ProductImportValues | null;
};

export type ProductImportTotals = {
  rows: number;
  create: number;
  skip_existing_sku: number;
  error: number;
  warnings: number;
};

export type ProductImportPreview = {
  rows: ProductImportRow[];
  totals: ProductImportTotals;
  warnings: string[];
  fileHash: string;
};

export class ProductImportRowError extends Error {
  status = 422;
  rows: ProductImportRow[];

  constructor(rows: ProductImportRow[]) {
    super("Fix the row errors before importing.");
    this.name = "ProductImportRowError";
    this.rows = rows;
  }
}

export type ParsedRecord = {
  cells: string[];
  line: number;
};

const MAX_DESCRIPTION_LENGTH = 5000;
const MAX_KEY_FEATURES = 8;
const MAX_KEY_FEATURE_LENGTH = 200;
const MAX_STYLE_LENGTH = 200;
const MAX_DIMENSIONS_TEXT_LENGTH = 500;
const MAX_IMAGE_URLS = 4;
const MAX_IMAGE_URL_LENGTH = 2000;
const MAX_PRODUCT_PAGE_URL_LENGTH = 2000;
const MAX_PRICE_DOLLARS = 100000;

const CONTROL_CHARACTERS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;

const SOURCE_FILE_NAME_MAX_LENGTH = 255;

export function sanitizeSourceFileName(
  value: string | undefined | null,
): string | null {
  if (typeof value !== "string") {
    return null;
  }

  const base = value
    .replace(/\\/g, "/")
    .split("/")
    .pop();
  const cleaned = (base ?? "")
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .trim()
    .slice(0, SOURCE_FILE_NAME_MAX_LENGTH);

  return cleaned || null;
}

function stripHtml(value: string): string {
  return value
    .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, " ")
    .replace(/<[^>]*>/g, " ")
    .replace(CONTROL_CHARACTERS, "");
}

function sanitizeText(
  value: string,
  options: { multiline?: boolean } = {},
): string {
  const stripped = stripHtml(value);

  if (options.multiline) {
    return stripped
      .replace(/\r\n?/g, "\n")
      .split("\n")
      .map((line) => line.replace(/[ \t]+/g, " ").trim())
      .join("\n")
      .trim();
  }

  return stripped.replace(/\s+/g, " ").trim();
}

function hashBuffer(buffer: Buffer): string {
  return createHash("sha256").update(buffer).digest("hex");
}

export function productImportFileHash(buffer: Buffer): string {
  return hashBuffer(buffer);
}

export function parseCsvRecords(
  text: string,
  delimiter = ",",
): ParsedRecord[] {
  const records: ParsedRecord[] = [];
  let cells: string[] = [];
  let cell = "";
  let cellStarted = false;
  let inQuotes = false;
  let line = 1;
  let recordLine = 1;

  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];

    if (inQuotes) {
      if (character === '"') {
        if (text[index + 1] === '"') {
          cell += '"';
          index += 1;
        } else {
          inQuotes = false;
        }
      } else {
        if (character === "\n") {
          line += 1;
        }

        cell += character;
      }

      continue;
    }

    if (character === '"') {
      inQuotes = true;
      cellStarted = true;
      continue;
    }

    if (character === delimiter) {
      cells.push(cell);
      cell = "";
      cellStarted = false;
      continue;
    }

    if (character === "\r" || character === "\n") {
      if (character === "\r" && text[index + 1] === "\n") {
        index += 1;
      }

      cells.push(cell);
      records.push({ cells, line: recordLine });
      cells = [];
      cell = "";
      cellStarted = false;
      line += 1;
      recordLine = line;
      continue;
    }

    cell += character;
    cellStarted = true;
  }

  if (inQuotes) {
    throw new HttpError(400, "The CSV has an unclosed quote.");
  }

  if (cellStarted || cell.length > 0 || cells.length > 0) {
    cells.push(cell);
    records.push({ cells, line: recordLine });
  }

  return records;
}

function isBlankRecord(record: ParsedRecord): boolean {
  return record.cells.every((cell) => cell.trim() === "");
}

export function parseProductImportCsv(
  buffer: Buffer,
  options: {
    maxBytes?: number;
    maxRows?: number;
    includeBlankRows?: boolean;
  } = {},
): {
  records: Array<{ line: number; values: Record<string, string> }>;
  warnings: string[];
} {
  const maxBytes = options.maxBytes ?? PRODUCT_IMPORT_MAX_BYTES;
  const maxRows = options.maxRows ?? PRODUCT_IMPORT_MAX_ROWS;

  if (buffer.length > maxBytes) {
    throw new HttpError(
      413,
      `The CSV must be ${Math.round(maxBytes / (1024 * 1024))} MB or smaller.`,
    );
  }

  let text: string;

  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(buffer);
  } catch {
    throw new HttpError(400, "The CSV must be UTF-8 text.");
  }

  if (text.charCodeAt(0) === 0xfeff) {
    text = text.slice(1);
  }

  const records = parseCsvRecords(text);
  const headerIndex = records.findIndex(
    (record) => !isBlankRecord(record),
  );

  if (headerIndex === -1) {
    throw new HttpError(400, "The CSV is empty.");
  }

  const header = records[headerIndex].cells.map((cell) =>
    cell.trim().toLowerCase(),
  );

  if (header.some((cell) => cell === "")) {
    throw new HttpError(400, "The CSV header has an empty column name.");
  }

  const seenHeaders = new Set<string>();

  for (const name of header) {
    if (seenHeaders.has(name)) {
      throw new HttpError(400, `The CSV header repeats "${name}".`);
    }

    seenHeaders.add(name);

    if (!(PRODUCT_IMPORT_COLUMNS as readonly string[]).includes(name)) {
      throw new HttpError(400, `Unknown CSV column: ${name}`);
    }
  }

  if (!seenHeaders.has("sku")) {
    throw new HttpError(400, 'The CSV needs a "sku" column.');
  }

  if (!seenHeaders.has("name")) {
    throw new HttpError(400, 'The CSV needs a "name" column.');
  }

  const dataRecords = records
    .slice(headerIndex + 1)
    .filter(
      (record) =>
        options.includeBlankRows === true ||
        !isBlankRecord(record),
    );

  if (dataRecords.length === 0) {
    throw new HttpError(400, "The CSV has no product rows.");
  }

  if (dataRecords.length > maxRows) {
    throw new HttpError(
      400,
      `The CSV can have at most ${maxRows} product rows.`,
    );
  }

  const warnings: string[] = [];

  const parsed = dataRecords.map((record) => {
    if (record.cells.length > header.length) {
      const extra = record.cells.slice(header.length);

      if (extra.some((cell) => cell.trim() !== "")) {
        throw new HttpError(
          400,
          `Row ${record.line} has more cells than the header.`,
        );
      }
    }

    const values: Record<string, string> = {};

    header.forEach((name, index) => {
      values[name] = record.cells[index] ?? "";
    });

    return { line: record.line, values };
  });

  return { records: parsed, warnings };
}

function parsePrice(
  value: string,
): { ok: true; cents: number } | { ok: false; reason: string } {
  const trimmed = value.trim();

  if (!trimmed) {
    return { ok: true, cents: 0 };
  }

  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(trimmed);

  if (!match) {
    return {
      ok: false,
      reason:
        "Price must be a number in dollars, for example 404 or 404.00.",
    };
  }

  const dollars = Number(match[1]);
  const cents = Number((match[2] ?? "").padEnd(2, "0"));
  const totalCents = dollars * 100 + cents;

  if (
    !Number.isSafeInteger(totalCents) ||
    totalCents > MAX_PRICE_DOLLARS * 100
  ) {
    return {
      ok: false,
      reason: `Price must be $${MAX_PRICE_DOLLARS.toLocaleString(
        "en-US",
      )}.00 or less.`,
    };
  }

  return { ok: true, cents: totalCents };
}

function parseKeyFeatures(
  value: string,
): { ok: true; items: string[] } | { ok: false; reason: string } {
  const items = value
    .split("|")
    .map((item) => sanitizeText(item))
    .filter(Boolean);

  if (items.length > MAX_KEY_FEATURES) {
    return {
      ok: false,
      reason: `Key features must be at most ${MAX_KEY_FEATURES} items.`,
    };
  }

  if (items.some((item) => item.length > MAX_KEY_FEATURE_LENGTH)) {
    return {
      ok: false,
      reason: `Each key feature must be ${MAX_KEY_FEATURE_LENGTH} characters or fewer.`,
    };
  }

  return { ok: true, items };
}

function parseImageUrls(
  value: string,
  allowHttpImageUrls = false,
): { ok: true; urls: string[] } | { ok: false; reason: string } {
  const urls = value
    .split("|")
    .map((url) => url.trim())
    .filter(Boolean);
  const invalidMessage = allowHttpImageUrls
    ? "Image URLs must be valid http or https URLs."
    : "Image URLs must be valid https URLs.";

  if (urls.length > MAX_IMAGE_URLS) {
    return {
      ok: false,
      reason: `Image URLs must be at most ${MAX_IMAGE_URLS}.`,
    };
  }

  for (const url of urls) {
    let parsed: URL;

    if (url.length > MAX_IMAGE_URL_LENGTH) {
      return {
        ok: false,
        reason: `Each image URL must be ${MAX_IMAGE_URL_LENGTH} characters or fewer.`,
      };
    }

    try {
      parsed = new URL(url);
    } catch {
      return {
        ok: false,
        reason: invalidMessage,
      };
    }

    const allowedProtocol =
      parsed.protocol === "https:" ||
      (allowHttpImageUrls && parsed.protocol === "http:");

    if (!allowedProtocol || !parsed.hostname) {
      return {
        ok: false,
        reason: invalidMessage,
      };
    }
  }

  return { ok: true, urls };
}

function parseProductPageUrl(
  value: string,
): { ok: true; value: string | null } | { ok: false; reason: string } {
  const trimmed = sanitizeText(value);

  if (!trimmed) {
    return { ok: true, value: null };
  }

  if (trimmed.length > MAX_PRODUCT_PAGE_URL_LENGTH) {
    return {
      ok: false,
      reason: `Product page URL must be ${MAX_PRODUCT_PAGE_URL_LENGTH} characters or fewer.`,
    };
  }

  try {
    const parsed = new URL(trimmed);

    if (!["http:", "https:"].includes(parsed.protocol) || !parsed.hostname) {
      return {
        ok: false,
        reason: "Product page URL must be a valid http or https URL.",
      };
    }

    return { ok: true, value: parsed.href };
  } catch {
    return {
      ok: false,
      reason: "Product page URL must be a valid http or https URL.",
    };
  }
}

function parseAssemblyRequired(
  value: string,
): { ok: true; value: boolean | null } | { ok: false; reason: string } {
  const normalized = sanitizeText(value).toLowerCase();

  if (!normalized) {
    return { ok: true, value: null };
  }

  if (normalized === "yes") {
    return { ok: true, value: true };
  }

  if (normalized === "no") {
    return { ok: true, value: false };
  }

  return {
    ok: false,
    reason: "Assembly required must be yes, no, or blank.",
  };
}

function parseDimension(
  value: string,
  label: string,
): { ok: true; value: number | null } | { ok: false; reason: string } {
  const trimmed = value.trim();

  if (!trimmed) {
    return { ok: true, value: null };
  }

  const parsed = Number(trimmed);

  if (!Number.isFinite(parsed)) {
    return { ok: false, reason: `${label} must be a number.` };
  }

  if (parsed < 0) {
    return { ok: false, reason: `${label} must be zero or more.` };
  }

  if (parsed > 9999.99) {
    return { ok: false, reason: `${label} must be 9,999.99 or less.` };
  }

  return { ok: true, value: parsed };
}

export async function previewProductImport(
  executor: Executor,
  buffer: Buffer,
  options: {
    allowHttpImageUrls?: boolean;
    maxBytes?: number;
    maxRows?: number;
    includeBlankRows?: boolean;
  } = {},
): Promise<ProductImportPreview> {
  const parsed = parseProductImportCsv(buffer, {
    maxBytes: options.maxBytes,
    maxRows: options.maxRows,
    includeBlankRows: options.includeBlankRows,
  });
  const existingSkuRows = await executor
    .select({ sku: products.sku })
    .from(products);
  const existingSkus = new Set(
    existingSkuRows
      .map((row) => row.sku)
      .filter((sku): sku is string => Boolean(sku))
      .map((sku) => sku.trim().toLowerCase()),
  );
  const categoryRows = await executor
    .select({ id: categories.id, slug: categories.slug })
    .from(categories);
  const categoryBySlug = new Map(
    categoryRows.map((row) => [row.slug.trim().toLowerCase(), row.id]),
  );
  const seenSkus = new Map<string, number>();
  const rows: ProductImportRow[] = [];

  for (const record of parsed.records) {
    const values = record.values;
    const rawSku = values.sku ?? "";
    const sku = rawSku.trim();
    const fullName = sanitizeText(values.name ?? "");
    const name =
      fullName.length > 200
        ? truncateWordwise(fullName, 200)
        : fullName;
    const color = sanitizeText(values.colour ?? "");
    const material = sanitizeText(values.material ?? "");
    const warnings: string[] = [];
    const errors: string[] = [];
    const normalizedSku = sku.toLowerCase();

    if (!sku) {
      errors.push("SKU is required.");
    } else if (sku.length > 100) {
      errors.push("SKU must be 100 characters or fewer.");
    }

    if (!name) {
      errors.push("Name is required.");
    }

    if (color.length > 200) {
      errors.push("Colour must be 200 characters or fewer.");
    }

    if (material.length > 200) {
      errors.push("Material must be 200 characters or fewer.");
    }

    const width = parseDimension(values.width_in ?? "", "Width");
    const depth = parseDimension(values.depth_in ?? "", "Depth");
    const height = parseDimension(values.height_in ?? "", "Height");

    if (!width.ok) {
      errors.push(width.reason);
    }
    if (!depth.ok) {
      errors.push(depth.reason);
    }
    if (!height.ok) {
      errors.push(height.reason);
    }

    const rawCategorySlug = (values.category_slug ?? "").trim();
    const categorySlug = rawCategorySlug
      ? rawCategorySlug.toLowerCase()
      : null;
    let categoryId: string | null = null;

    if (categorySlug) {
      categoryId = categoryBySlug.get(categorySlug) ?? null;

      if (!categoryId) {
        warnings.push(
          `Category "${rawCategorySlug}" was not found; product will be uncategorised.`,
        );
      }
    }

    const dimensionsText =
      sanitizeText(values.dimensions_text ?? "") || null;

    if (dimensionsText && dimensionsText.length > MAX_DIMENSIONS_TEXT_LENGTH) {
      errors.push(
        `Dimensions text must be ${MAX_DIMENSIONS_TEXT_LENGTH} characters or fewer.`,
      );
    }

    let description =
      sanitizeText(values.description ?? "", { multiline: true }) || null;

    if (fullName.length > 200) {
      description = description
        ? `${description}\n\n${fullName}`
        : fullName;
    }

    if (description && description.length > MAX_DESCRIPTION_LENGTH) {
      errors.push(
        `Description must be ${MAX_DESCRIPTION_LENGTH} characters or fewer.`,
      );
    }

    const price = parsePrice(values.price ?? "");

    if (!price.ok) {
      errors.push(price.reason);
    }

    const keyFeatures = parseKeyFeatures(values.key_features ?? "");

    if (!keyFeatures.ok) {
      errors.push(keyFeatures.reason);
    }

    const style = sanitizeText(values.style ?? "") || null;

    if (style && style.length > MAX_STYLE_LENGTH) {
      errors.push(
        `Style must be ${MAX_STYLE_LENGTH} characters or fewer.`,
      );
    }

    const assemblyRequired = parseAssemblyRequired(
      values.assembly_required ?? "",
    );

    if (!assemblyRequired.ok) {
      errors.push(assemblyRequired.reason);
    }

    const imageUrls = parseImageUrls(
      values.image_urls ?? "",
      options.allowHttpImageUrls === true,
    );

    if (!imageUrls.ok) {
      errors.push(imageUrls.reason);
    }

    const productPageUrl = parseProductPageUrl(
      values.product_page_url ?? "",
    );

    if (!productPageUrl.ok) {
      errors.push(productPageUrl.reason);
    }

    if (normalizedSku) {
      const previousLine = seenSkus.get(normalizedSku);

      if (previousLine !== undefined) {
        errors.push(
          `Duplicate SKU in this file (first used on row ${previousLine}).`,
        );
      } else {
        seenSkus.set(normalizedSku, record.line);
      }
    }

    let status: ProductImportRowStatus = "create";
    let reason: string | null = errors.length
      ? errors.join(" ")
      : null;

    if (reason) {
      status = "error";
    } else if (existingSkus.has(normalizedSku)) {
      status = "skip_existing_sku";
      reason = "SKU already exists.";
    }

    rows.push({
      line: record.line,
      sku,
      name,
      status,
      reason,
      warnings,
      values:
        status === "error"
          ? null
          : {
              sku,
              name,
              categorySlug,
              categoryId,
              color: color || null,
              material: material || null,
              width: width.ok ? width.value : null,
              depth: depth.ok ? depth.value : null,
              height: height.ok ? height.value : null,
              dimensionsText,
              description,
              priceCents: price.ok ? price.cents : 0,
              keyFeatures: keyFeatures.ok ? keyFeatures.items : [],
              style,
              assemblyRequired: assemblyRequired.ok
                ? assemblyRequired.value
                : null,
              imageUrls: imageUrls.ok ? imageUrls.urls : [],
              productPageUrl: productPageUrl.ok
                ? productPageUrl.value
                : null,
            },
    });
  }

  const totals: ProductImportTotals = {
    rows: rows.length,
    create: rows.filter((row) => row.status === "create").length,
    skip_existing_sku: rows.filter(
      (row) => row.status === "skip_existing_sku",
    ).length,
    error: rows.filter((row) => row.status === "error").length,
    warnings: rows.reduce(
      (total, row) => total + row.warnings.length,
      0,
    ),
  };

  return {
    rows,
    totals,
    warnings: parsed.warnings,
    fileHash: hashBuffer(buffer),
  };
}

const PRODUCT_PAGE_URL_FILL_CHUNK_SIZE = 250;

export async function fillEmptyProductPageUrls(
  executor: Executor,
  updates: ReadonlyArray<{ sku: string; productPageUrl: string | null }>,
): Promise<void> {
  const bySku = new Map<string, string>();

  for (const update of updates) {
    const sku = update.sku.trim().toLowerCase();
    const url = (update.productPageUrl ?? "").trim();

    if (!sku || !url || bySku.has(sku)) {
      continue;
    }

    bySku.set(sku, url);
  }

  const rows = [...bySku.entries()];

  for (
    let start = 0;
    start < rows.length;
    start += PRODUCT_PAGE_URL_FILL_CHUNK_SIZE
  ) {
    const chunk = rows.slice(
      start,
      start + PRODUCT_PAGE_URL_FILL_CHUNK_SIZE,
    );
    const values = sql.join(
      chunk.map(([sku, url]) => sql`(${sku}::text, ${url}::text)`),
      sql`, `,
    );

    await executor.execute(sql`
      update ${products}
      set product_page_url = v.product_page_url
      from (values ${values}) as v(sku, product_page_url)
      where lower(btrim(${products.sku})) = v.sku
        and (
          ${products.productPageUrl} is null
          or btrim(${products.productPageUrl}) = ''
        )
    `);
  }
}

export type ApplyProductImportResult = {
  created: number;
  skipped: number;
  errors: number;
  pendingImages: number;
  rows: ProductImportRow[];
  warnings: string[];
  fileHash: string;
};

export async function applyProductImport(
  database: Database,
  options: {
    adminId: string;
    buffer: Buffer;
    previewToken: string;
    secret: string;
    supplierId: string;
    sourceFileName?: string | null;
    sourceRowNumbers?: ReadonlyArray<number | null>;
    skipErrorRows?: boolean;
    allowHttpImageUrls?: boolean;
    maxBytes?: number;
    maxRows?: number;
    includeBlankRows?: boolean;
    now?: Date;
  },
): Promise<ApplyProductImportResult> {
  const fileHash = hashBuffer(options.buffer);
  const { verifyProductImportPreview } = await import(
    "./productImportToken"
  );
  const verification = verifyProductImportPreview({
    token: options.previewToken,
    fileHash,
    secret: options.secret,
    supplierId: options.supplierId,
    now: options.now,
  });

  if (!verification.ok) {
    throw new HttpError(
      409,
      verification.reason === "expired"
        ? "This preview has expired. Preview the file again before importing."
        : "This preview is no longer valid. Preview the file again before importing.",
    );
  }

  return database.transaction(async (tx) => {
    const supplier = await requireSupplier(tx, options.supplierId);
    const preview = await previewProductImport(tx, options.buffer, {
      allowHttpImageUrls: options.allowHttpImageUrls,
      maxBytes: options.maxBytes,
      maxRows: options.maxRows,
      includeBlankRows: options.includeBlankRows,
    });
    const errorRows = preview.rows.filter(
      (row) => row.status === "error",
    );

    if (errorRows.length > 0 && options.skipErrorRows !== true) {
      throw new ProductImportRowError(errorRows);
    }

    const createRows = preview.rows
      .map((row, index) => ({
        row,
        sourceRowNumber:
          options.sourceRowNumbers?.[index] ?? row.line,
      }))
      .filter(({ row }) => row.status === "create" && row.values);
    const sourceFileName = sanitizeSourceFileName(
      options.sourceFileName,
    );
    const importedAt = options.now ?? new Date();
    const createdProducts: Array<{
      id: string;
      name: string;
      sku: string | null;
    }> = [];
    const APPLY_CHUNK_SIZE = 250;

    for (
      let chunkStart = 0;
      chunkStart < createRows.length;
      chunkStart += APPLY_CHUNK_SIZE
    ) {
      const chunk = createRows.slice(
        chunkStart,
        chunkStart + APPLY_CHUNK_SIZE,
      );

      for (const entry of chunk) {
      const row = entry.row;
      const values = row.values!;
      const cleaned = cleanProductText({
        name: values.name,
        description: values.description,
        keyFeatures: values.keyFeatures,
        sku: values.sku,
        supplierName: supplier.name,
      });
      const cleanName =
        cleaned.name.issues.length === 0 && cleaned.name.value.trim()
          ? cleaned.name.value
          : values.name;
      const cleanDescription =
        values.description === null
          ? null
          : cleaned.description &&
              cleaned.description.issues.length === 0
            ? cleaned.description.value || null
            : values.description;
      const cleanKeyFeatures = cleaned.keyFeatures
        ? cleaned.keyFeatures.map((feature, index) =>
            feature.issues.length === 0
              ? feature.value
              : values.keyFeatures[index] ?? feature.value,
          )
        : values.keyFeatures;
      const slug = await uniqueProductSlug(
        tx,
        `${cleanName}-${values.sku}`,
      );
      const [product] = await tx
        .insert(products)
        .values({
          name: cleanName,
          slug,
          description: cleanDescription,
          keyFeatures:
            cleanKeyFeatures.length > 0 ? cleanKeyFeatures : null,
          priceCents: values.priceCents,
          salePriceCents: null,
          supplierCostCents: values.priceCents,
          sku: values.sku,
          supplierId: options.supplierId,
          sourceFileName,
          sourceRowNumber: entry.sourceRowNumber,
          importedAt,
          stockQty: 0,
          madeToOrder: true,
          widthIn: toNumericString(values.width),
          depthIn: toNumericString(values.depth),
          heightIn: toNumericString(values.height),
          dimensionsText: values.dimensionsText,
          material: values.material,
          color: values.color,
          style: values.style,
          assemblyRequired: values.assemblyRequired,
          status: "draft",
          categoryId: values.categoryId,
          isFeatured: false,
          pendingImageUrls:
            values.imageUrls.length > 0 ? values.imageUrls : null,
          productPageUrl: values.productPageUrl,
        })
        .returning({
          id: products.id,
          name: products.name,
          sku: products.sku,
        });

      createdProducts.push(product);

      await writeAudit(tx, {
        adminUserId: options.adminId,
        action: "product.create",
        entity: "product",
        entityId: product.id,
        details: {
          source: "csv_import",
          fields: [
            "name",
            "slug",
            "description",
            "key_features",
            "price_cents",
            "supplier_cost_cents",
            "source_file_name",
            "source_row_number",
            "imported_at",
            "sku",
            "supplier_id",
            "stock_qty",
            "made_to_order",
            "width_in",
            "depth_in",
            "height_in",
            "dimensions_text",
            "material",
            "color",
            "style",
            "assembly_required",
            "pending_image_urls",
            "product_page_url",
            "status",
            "category_id",
          ],
        },
      });
      }

      if (chunkStart + APPLY_CHUNK_SIZE < createRows.length) {
        await new Promise<void>((resolve) => setImmediate(resolve));
      }
    }

    await fillEmptyProductPageUrls(
      tx,
      preview.rows
        .filter((row) => row.status === "skip_existing_sku")
        .map((row) => ({
          sku: row.sku,
          productPageUrl: row.values?.productPageUrl ?? null,
        })),
    );

    await writeAudit(tx, {
      adminUserId: options.adminId,
      action: "product.import",
      entity: "product_import",
      entityId: null,
      details: {
        counts: preview.totals,
        created_count: createRows.length,
        skipped_count: preview.totals.skip_existing_sku,
        error_count: preview.totals.error,
        first_50_skus: createRows
          .slice(0, 50)
          .map(({ row }) => row.sku),
        source_file_name: sourceFileName,
        file_hash: fileHash,
        supplier_id: options.supplierId,
      },
    });

    return {
      created: createRows.length,
      skipped: preview.totals.skip_existing_sku,
      errors: preview.totals.error,
      pendingImages: createRows.filter(
        ({ row }) => (row.values?.imageUrls.length ?? 0) > 0,
      ).length,
      rows: preview.rows,
      warnings: preview.warnings,
      fileHash,
    };
  });
}
