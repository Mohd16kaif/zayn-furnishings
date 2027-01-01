export type ImportPreviewFilterKey =
  | "rows"
  | "new"
  | "skipped"
  | "problems"
  | "without_price"
  | "without_image"
  | "without_category";

export type ImportPreviewRowLike = {
  status: string;
  hasPrice?: boolean;
  hasImage?: boolean;
  hasCategory?: boolean;
};

export function toggleImportPreviewFilter(
  current: ImportPreviewFilterKey | null,
  clicked: ImportPreviewFilterKey,
): ImportPreviewFilterKey | null {
  return current === clicked ? null : clicked;
}

export function matchesImportPreviewFilter(
  row: ImportPreviewRowLike,
  filter: ImportPreviewFilterKey,
): boolean {
  switch (filter) {
    case "rows":
      return true;
    case "new":
      return row.status === "create";
    case "skipped":
      return row.status === "skip_existing_sku";
    case "problems":
      return row.status === "error";
    case "without_price":
      return row.status !== "error" && row.hasPrice !== true;
    case "without_image":
      return row.status !== "error" && row.hasImage !== true;
    case "without_category":
      return row.status !== "error" && row.hasCategory !== true;
  }
}

export function filterImportPreviewRows<T extends ImportPreviewRowLike>(
  rows: readonly T[],
  filter: ImportPreviewFilterKey | null,
): T[] {
  if (filter === null) {
    return [...rows];
  }

  return rows.filter((row) => matchesImportPreviewFilter(row, filter));
}
