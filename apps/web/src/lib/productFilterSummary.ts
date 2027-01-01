export type ProductFilterPayload = {
  search?: string;
  category_id?: string;
  supplier_id?: string;
  status?: "draft" | "active" | "archived";
  low_stock?: boolean;
  price_needed?: boolean;
  no_photo?: boolean;
  photo_failed?: boolean;
};

export type ProductFilterState = {
  search: string;
  categoryId: string;
  supplierId: string;
  status: string;
  lowStock: boolean;
  priceNeeded: boolean;
  noPhoto: boolean;
  photoFailed: boolean;
};

const STATUS_LABELS: Record<string, string> = {
  draft: "Draft",
  active: "Active",
  archived: "Archived",
};

export function buildProductFilterPayload(
  state: ProductFilterState,
): ProductFilterPayload {
  const filter: ProductFilterPayload = {};
  const search = state.search.trim();

  if (search) {
    filter.search = search;
  }

  if (state.categoryId) {
    filter.category_id = state.categoryId;
  }

  if (state.supplierId) {
    filter.supplier_id = state.supplierId;
  }

  if (
    state.status === "draft" ||
    state.status === "active" ||
    state.status === "archived"
  ) {
    filter.status = state.status;
  }

  if (state.lowStock) {
    filter.low_stock = true;
  }

  if (state.priceNeeded) {
    filter.price_needed = true;
  }

  if (state.noPhoto) {
    filter.no_photo = true;
  }

  if (state.photoFailed) {
    filter.photo_failed = true;
  }

  return filter;
}

export function productFilterToSearchParams(
  filter: ProductFilterPayload,
): URLSearchParams {
  const params = new URLSearchParams();

  if (filter.search) {
    params.set("search", filter.search);
  }

  if (filter.category_id) {
    params.set("category_id", filter.category_id);
  }

  if (filter.supplier_id) {
    params.set("supplier_id", filter.supplier_id);
  }

  if (filter.status) {
    params.set("status", filter.status);
  }

  if (filter.low_stock) {
    params.set("low_stock", "true");
  }

  if (filter.price_needed) {
    params.set("price_needed", "true");
  }

  if (filter.no_photo) {
    params.set("no_photo", "true");
  }

  if (filter.photo_failed) {
    params.set("photo_failed", "true");
  }

  return params;
}

export function describeProductFilter(
  filter: ProductFilterPayload,
  labels: {
    categoryName?: string | null;
    supplierName?: string | null;
  } = {},
): string {
  const parts: string[] = [];

  if (filter.search) {
    parts.push(`search "${filter.search}"`);
  }

  if (filter.category_id) {
    parts.push(
      `category "${labels.categoryName ?? "selected"}"`,
    );
  }

  if (filter.supplier_id) {
    parts.push(
      `supplier "${labels.supplierName ?? "selected"}"`,
    );
  }

  if (filter.status) {
    parts.push(
      `status "${STATUS_LABELS[filter.status] ?? filter.status}"`,
    );
  }

  if (filter.price_needed) {
    parts.push("price needed");
  }

  if (filter.low_stock) {
    parts.push("low stock only");
  }

  if (filter.no_photo) {
    parts.push("no photo");
  }

  if (filter.photo_failed) {
    parts.push("photo failed");
  }

  return parts.length > 0 ? parts.join(", ") : "No filters (all products)";
}

export type PublishResultSummaryInput = {
  published_count: number;
  matched_drafts: number;
  skipped_not_ready: number;
  reasons: {
    missing_price: number;
    price_not_above_cost: number;
    missing_image: number;
    missing_category: number;
    missing_name_sku: number;
  };
};

function plural(count: number, singular: string): string {
  return `${count} ${count === 1 ? singular : `${singular}s`}`;
}

export function formatPublishResultSummary(
  result: PublishResultSummaryInput,
): string {
  const reasons = [
    result.reasons.missing_price > 0
      ? `${result.reasons.missing_price} no price`
      : null,
    result.reasons.price_not_above_cost > 0
      ? `${result.reasons.price_not_above_cost} price not above cost`
      : null,
    result.reasons.missing_image > 0
      ? `${result.reasons.missing_image} no photo`
      : null,
    result.reasons.missing_category > 0
      ? `${result.reasons.missing_category} no category`
      : null,
    result.reasons.missing_name_sku > 0
      ? `${result.reasons.missing_name_sku} missing name or SKU`
      : null,
  ].filter(Boolean);
  const skipped =
    result.skipped_not_ready > 0
      ? ` Skipped ${plural(result.skipped_not_ready, "draft")} not ready${
          reasons.length > 0 ? ` (${reasons.join(", ")})` : ""
        }.`
      : "";

  return `Published ${plural(result.published_count, "ready product")}.${skipped}`;
}

export type DeleteResultSummaryInput = {
  matched_drafts: number;
  deleted_count: number;
  kept_in_orders_count: number;
  counts: {
    matched: number;
    deleted: number;
    kept_in_orders: number;
    removed_photo_rows: number;
    removed_files: number;
  };
};

export function formatDeleteResultSummary(
  result: DeleteResultSummaryInput,
): string {
  return `Deleted ${plural(result.deleted_count, "draft")}; kept ${plural(
    result.kept_in_orders_count,
    "draft",
  )} used in orders; removed ${plural(
    result.counts.removed_photo_rows,
    "photo row",
  )} and ${plural(result.counts.removed_files, "file")}.`;
}
