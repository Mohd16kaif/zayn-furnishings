import { and, asc, eq, sql, type SQL } from "drizzle-orm";
import { productImages, products, suppliers } from "../db/schema";
import type { Executor } from "./adminCatalog";

export const UNKNOWN_IMPORT_FILE_VALUE = "__unknown__";
export const UNKNOWN_IMPORT_FILE_LABEL = "file unknown";

export type MissingPhotoReason = "no_photo" | "download_failed";

export type ImportFileOption = {
  value: string;
  label: string;
  count: number;
};

export type MissingPhotoItem = {
  id: string;
  sku: string | null;
  name: string;
  supplier_id: string | null;
  supplier_name: string | null;
  source_file_name: string | null;
  file: string;
  source_row_number: number | null;
  row: number | null;
  reason: MissingPhotoReason;
  reason_label: string;
  failure_code: string | null;
  failure_message: string | null;
  status: string;
  imported_at: Date | null;
};

export function normalizeImportFileFilter(
  value: string | null | undefined,
): string | null {
  const trimmed = typeof value === "string" ? value.trim() : "";

  if (!trimmed) {
    return null;
  }

  const lower = trimmed.toLowerCase();

  if (
    lower === UNKNOWN_IMPORT_FILE_VALUE ||
    lower === "unknown" ||
    lower === UNKNOWN_IMPORT_FILE_LABEL
  ) {
    return UNKNOWN_IMPORT_FILE_VALUE;
  }

  return trimmed;
}

function sourceFileCondition(fileFilter: string): SQL {
  if (fileFilter === UNKNOWN_IMPORT_FILE_VALUE) {
    return sql`(${products.sourceFileName} is null or btrim(${products.sourceFileName}) = '')`;
  }

  return eq(products.sourceFileName, fileFilter);
}

export async function listImportFiles(
  executor: Executor,
  supplierId?: string | null,
): Promise<ImportFileOption[]> {
  const conditions: SQL[] = [];

  if (supplierId) {
    conditions.push(eq(products.supplierId, supplierId));
  }

  const rows = await executor
    .select({
      sourceFileName: products.sourceFileName,
      count: sql`count(*)`,
    })
    .from(products)
    .where(conditions.length > 0 ? and(...conditions) : undefined)
    .groupBy(products.sourceFileName)
    .orderBy(asc(products.sourceFileName));
  const options: ImportFileOption[] = [];

  for (const row of rows) {
    const trimmed = row.sourceFileName?.trim() ?? "";
    const count = Number(row.count ?? 0);

    if (count <= 0) {
      continue;
    }

    if (!trimmed) {
      options.push({
        value: UNKNOWN_IMPORT_FILE_VALUE,
        label: UNKNOWN_IMPORT_FILE_LABEL,
        count,
      });
    } else {
      options.push({ value: trimmed, label: trimmed, count });
    }
  }

  return options.sort((left, right) =>
    left.label.localeCompare(right.label),
  );
}

export async function listMissingPhotos(
  executor: Executor,
  filter: { supplierId?: string | null; file?: string | null } = {},
): Promise<MissingPhotoItem[]> {
  const conditions: SQL[] = [
    sql`not exists (
      select 1 from ${productImages}
      where ${productImages.productId} = ${products.id}
    )`,
  ];
  const fileFilter = normalizeImportFileFilter(filter.file);

  if (filter.supplierId) {
    conditions.push(eq(products.supplierId, filter.supplierId));
  }

  if (fileFilter) {
    conditions.push(sourceFileCondition(fileFilter));
  }

  const rows = await executor
    .select({
      id: products.id,
      sku: products.sku,
      name: products.name,
      supplierId: products.supplierId,
      supplierName: suppliers.name,
      sourceFileName: products.sourceFileName,
      sourceRowNumber: products.sourceRowNumber,
      failureCode: products.imageDownloadFailureCode,
      failureMessage: products.imageDownloadFailureMessage,
      failureAt: products.imageDownloadFailedAt,
      status: products.status,
      importedAt: products.importedAt,
    })
    .from(products)
    .leftJoin(suppliers, eq(products.supplierId, suppliers.id))
    .where(and(...conditions))
    .orderBy(
      sql`${suppliers.name} asc nulls last`,
      sql`${products.sourceFileName} asc nulls last`,
      sql`${products.sourceRowNumber} asc nulls last`,
      asc(products.sku),
    );

  return rows.map((row) => {
    const rawFile = row.sourceFileName?.trim() || null;
    const failed = Boolean(
      row.failureCode || row.failureMessage || row.failureAt,
    );

    return {
      id: row.id,
      sku: row.sku,
      name: row.name,
      supplier_id: row.supplierId,
      supplier_name: row.supplierName,
      source_file_name: rawFile,
      file: rawFile ?? UNKNOWN_IMPORT_FILE_LABEL,
      source_row_number: row.sourceRowNumber,
      row: row.sourceRowNumber,
      reason: failed ? "download_failed" : "no_photo",
      reason_label: failed ? "Download failed" : "No photo",
      failure_code: row.failureCode,
      failure_message: row.failureMessage,
      status: row.status,
      imported_at: row.importedAt,
    };
  });
}

function csvCell(value: unknown): string {
  const text = value === null || value === undefined ? "" : String(value);

  return /[",\r\n]/.test(text)
    ? `"${text.replace(/"/g, '""')}"`
    : text;
}

export function missingPhotosCsv(items: MissingPhotoItem[]): string {
  const lines = [
    "sku,name,supplier,file,row,reason",
    ...items.map((item) =>
      [
        item.sku ?? "",
        item.name,
        item.supplier_name ?? "",
        item.file,
        item.row ?? "",
        item.reason_label.toLowerCase(),
      ]
        .map(csvCell)
        .join(","),
    ),
  ];

  return `${lines.join("\r\n")}\r\n`;
}
