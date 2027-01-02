import type { OrderStatus } from "@zayn/shared";

const ADMIN_PROXY_BASE = "/api/admin-proxy";

function adminProxyUrl(path: string): string {
  return `${ADMIN_PROXY_BASE}${path.startsWith("/") ? path : `/${path}`}`;
}

export type AdminRole = "owner" | "staff";

export type AdminMe = {
  id: string;
  email: string;
  name: string | null;
  role: AdminRole;
};

export type AdminStoreSettings = {
  store_name: string;
  phone: string;
  email: string;
  lead_time_text: string;
  delivery_fee_cents: number;
  free_delivery_threshold_cents: number | null;
  show_financing: boolean;
  store_open: boolean;
  tax_enabled: boolean;
};

export type AdminAnnouncementStyle = "gold" | "walnut" | "ivory";

export type AdminAnnouncement = {
  enabled: boolean;
  message: string;
  link_label: string | null;
  link_path: string | null;
  style: AdminAnnouncementStyle;
  starts_at: string | null;
  ends_at: string | null;
};

export type AdminDeliveryZone = {
  id: string;
  name: string;
  zip_start: string;
  zip_end: string;
  fee_cents: number;
  free_over_cents: number | null;
  is_active: boolean;
  created_at: string;
  updated_at: string;
};

export type AdminDeliveryCoverage = {
  ranges: Array<{ zip_start: string; zip_end: string }>;
};

export type AdminCategory = {
  id: string;
  name: string;
  slug: string;
  parent_id: string | null;
  image_url: string | null;
  image_storage_path: string | null;
  focal_x: number;
  focal_y: number;
  description: string | null;
  sort_order: number;
  is_active: boolean;
  seo_title: string | null;
  seo_description: string | null;
  product_count: number;
};

export type AdminContentType =
  | "announcement"
  | "hero"
  | "promo_card"
  | "room_tile"
  | "info_card"
  | "faq";

export type AdminContentBlock = {
  id: string;
  type: AdminContentType;
  title: string | null;
  subtitle: string | null;
  body: string | null;
  image_url: string | null;
  storage_path: string | null;
  focal_x: number;
  focal_y: number;
  button_text: string | null;
  link_url: string | null;
  sort_order: number;
  starts_at: string | null;
  ends_at: string | null;
  is_active: boolean;
  created_at: string;
  updated_at: string;
};

export type AdminProductImage = {
  id: string;
  product_id: string;
  url: string;
  storage_path: string | null;
  alt_text: string | null;
  focal_x: number;
  focal_y: number;
  sort_order: number;
  created_at: string;
  updated_at: string;
};

export type AdminSupplier = {
  id: string;
  name: string;
  created_at: string;
  updated_at: string;
};

export type AdminProduct = {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  key_features: string[] | null;
  price_cents: number;
  sale_price_cents: number | null;
  supplier_cost_cents: number | null;
  source_file_name: string | null;
  source_row_number: number | null;
  imported_at: string | null;
  sku: string | null;
  supplier_id: string | null;
  supplier_name: string | null;
  stock_qty: number;
  made_to_order: boolean;
  low_stock_threshold: number;
  width_in: number | null;
  depth_in: number | null;
  height_in: number | null;
  dimensions_text: string | null;
  weight_lb: number | null;
  material: string | null;
  color: string | null;
  style: string | null;
  assembly_required: boolean | null;
  status: "draft" | "active" | "archived";
  category_id: string | null;
  category_name: string | null;
  is_featured: boolean;
  seo_title: string | null;
  seo_description: string | null;
  images: AdminProductImage[];
  primary_image_url: string | null;
  primary_image_focal_x: number;
  primary_image_focal_y: number;
  created_at: string;
  updated_at: string;
};

export type ProductListResponse = {
  items: AdminProduct[];
  total: number;
  page: number;
  page_size: number;
};

export type AdminBulkCategoryTarget =
  | { type: "selected"; product_ids: string[] }
  | { type: "filter"; search?: string; supplier_id?: string };

export type AdminBulkCategoryResult = {
  category_id: string;
  category_name: string;
  matched_count: number;
  updated_count: number;
  unchanged_count: number;
};

export type AdminBulkPhotoPreviewReason =
  | "unsupported_type"
  | "too_large"
  | "no_product"
  | "full";

export type AdminBulkPhotoPreviewFile = {
  filename: string;
  status: "matched" | "unmatched";
  reason: AdminBulkPhotoPreviewReason | null;
  message: string | null;
  product_id: string | null;
  product_name: string | null;
  product_sku: string | null;
  slot: number | null;
  existing_images: number | null;
};

export type AdminBulkPhotoPreview = {
  files: AdminBulkPhotoPreviewFile[];
  matched_count: number;
  unmatched_count: number;
  max_images: number;
};

export type AdminBulkPhotoAttachResult = {
  filename: string;
  status: "attached" | "unmatched" | "error";
  reason: string | null;
  message: string | null;
  product_id: string | null;
  product_name: string | null;
  product_sku: string | null;
  image?: AdminProductImage;
};

export type AdminBulkPhotoAttachResponse = {
  results: AdminBulkPhotoAttachResult[];
  attached_count: number;
  failed_count: number;
};

export type AdminImportFileOption = {
  value: string;
  label: string;
  count: number;
};

export type AdminMissingPhotoItem = {
  id: string;
  sku: string | null;
  name: string;
  supplier_id: string | null;
  supplier_name: string | null;
  source_file_name: string | null;
  file: string;
  source_row_number: number | null;
  row: number | null;
  reason: "no_photo" | "download_failed";
  reason_label: string;
  failure_code: string | null;
  failure_message: string | null;
  status: "draft" | "active" | "archived";
  imported_at: string | null;
};

export type AdminMissingPhotosResponse = {
  items: AdminMissingPhotoItem[];
  total: number;
};

export type AdminSupplierDeleteMode = "file" | "all";

export type AdminSupplierDeletePreview = {
  supplier_id: string;
  supplier_name: string;
  mode: AdminSupplierDeleteMode;
  file_name: string | null;
  counts: {
    matched: number;
    will_delete: number;
    will_unpublish: number;
    ordered: number;
    photos: number;
  };
};

export type AdminSupplierDeleteResult = {
  ok: true;
  supplier_id: string;
  supplier_name: string;
  mode: AdminSupplierDeleteMode;
  file_name: string | null;
  counts: AdminSupplierDeletePreview["counts"] & {
    removed_photo_rows: number;
    removed_files: number;
  };
  deleted_count: number;
  unpublished_count: number;
};

export type AdminProductImportRowStatus =
  | "create"
  | "skip_existing_sku"
  | "error";

export type AdminProductImportRow = {
  line: number;
  sku: string;
  name: string;
  status: AdminProductImportRowStatus;
  reason: string | null;
  warnings: string[];
  category_slug: string | null;
  blocking: boolean;
};

export type AdminProductImportTotals = {
  rows: number;
  create: number;
  skip_existing_sku: number;
  error: number;
  warnings: number;
  blocking: number;
};

export type AdminProductImportPreview = {
  rows: AdminProductImportRow[];
  totals: AdminProductImportTotals;
  warnings: string[];
  preview_token: string;
  file_hash: string;
  supplier_id: string;
  supplier_name: string;
};

export type AdminProductImportResult = {
  created: number;
  skipped: number;
  errors: number;
  warnings: string[];
  rows: AdminProductImportRow[];
  file_hash: string;
  supplier_id: string;
  supplier_name: string;
  pending_images: number;
  photo_download_started: boolean;
};

export type AdminPhotoFailureReason =
  | "too_large"
  | "not_an_image"
  | "not_found"
  | "timeout"
  | "low_disk"
  | "other";

export type AdminPhotoJob = {
  running: boolean;
  started_at: string | null;
  finished_at: string | null;
  started_by: string | null;
  total_products: number;
  processed_products: number;
  images_saved: number;
  failures: number;
  stopped: "low-disk" | null;
  last_error: string | null;
  queued: boolean;
};

export type AdminPhotoStatus = {
  products_with_photos: number;
  products_waiting: number;
  products_without_image_link: number;
  failures_by_reason: Partial<
    Record<AdminPhotoFailureReason, number>
  >;
  failed_retriable: number;
  job: AdminPhotoJob;
};

export type AdminPhotoFailure = {
  sku: string | null;
  name: string;
  reason: AdminPhotoFailureReason | null;
  message: string | null;
  failed_at: string | null;
  retriable: boolean;
};

export type AdminPhotoFailureList = {
  items: AdminPhotoFailure[];
};

export type AdminSupplierPhotoFetchJob = {
  id: string;
  provider: string;
  status: string;
  fill_description: boolean;
  cancel_requested: boolean;
  created_at: string;
  started_at: string | null;
  finished_at: string | null;
  last_error: string | null;
  total_items: number;
  processed_items: number;
  done_items: number;
  already_done_items: number;
  skipped_items: number;
  failed_items: number;
  images_added: number;
  descriptions_filled: number;
};

export type AdminSupplierPhotoFetchFailedItem = {
  sku: string;
  product_page_url: string | null;
  reason: string | null;
  processed_at: string | null;
};

export type AdminSupplierCategoryFetchJob = {
  id: string;
  provider: string;
  status: string;
  cancel_requested: boolean;
  created_at: string;
  started_at: string | null;
  finished_at: string | null;
  last_error: string | null;
  total_items: number;
  processed_items: number;
  done_items: number;
  manual_items: number;
  skipped_items: number;
  failed_items: number;
};

export type AdminSupplierCategoryFetchCategory = {
  supplier_category: string;
  count: number;
};

export type AdminSupplierCategoryFetchManualItem = {
  product_id: string | null;
  sku: string;
  name: string | null;
  reason: string | null;
};

export type AdminSupplierCategoryFetchFailedItem = {
  product_id: string | null;
  sku: string;
  product_page_url: string | null;
  reason: string | null;
};

export type AdminSupplierCategoryNameSuggestionItem = {
  product_id: string | null;
  sku: string;
  name: string | null;
  supplier_category: string | null;
  reason: string | null;
};

export type AdminSupplierCategoryNameSuggestionGroup = {
  category_id: string | null;
  category_name: string | null;
  count: number;
  items: AdminSupplierCategoryNameSuggestionItem[];
};

export type AdminSupplierCategoryFetchResults = {
  job: AdminSupplierCategoryFetchJob;
  categories: AdminSupplierCategoryFetchCategory[];
  manual_items: AdminSupplierCategoryFetchManualItem[];
  failed_items: AdminSupplierCategoryFetchFailedItem[];
  saved_mapping: Record<string, string>;
  suggested_mapping: Record<string, string>;
  name_suggestions: AdminSupplierCategoryNameSuggestionGroup[];
};

export type AdminSupplierCategoryMapping = Record<string, string | null>;

export type AdminSupplierCategoryApplyPreview = {
  job_id: string;
  updates: Array<{
    supplier_category: string;
    category_id: string;
    category_name: string;
    count: number;
  }>;
  total_products: number;
  skipped_ineligible_items: number;
  manual_count: number;
  unmapped_products: number;
};

export type AdminSupplierCategoryApplyResult = {
  job_id: string;
  updated_count: number;
  skipped_ineligible_items: number;
  manual_count: number;
  unmapped_products: number;
  updates: Array<{
    supplier_category: string;
    category_id: string;
    category_name: string;
    updated_count: number;
  }>;
};

export type AdminOrderStatus = OrderStatus;

export type AdminOrderListItem = {
  order_number: string;
  status: AdminOrderStatus;
  total_cents: number;
  created_at: string;
  customer_name: string | null;
  customer_phone: string | null;
  item_count: number;
  delivery_status: string | null;
  has_stock_shortage: boolean;
};

export type AdminOrderListResponse = {
  items: AdminOrderListItem[];
  pagination: {
    page: number;
    page_size: number;
    total: number;
    total_pages: number;
    has_more: boolean;
  };
  counts_by_status: Record<AdminOrderStatus, number>;
};

export type AdminOrderItem = {
  name: string;
  sku: string | null;
  image_url: string | null;
  unit_price_cents: number;
  quantity: number;
  line_total_cents: number;
};

export type AdminOrderPayment = {
  provider: string;
  status: string;
  amount_cents: number;
  created_at: string;
};

export type AdminOrderRefund = {
  amount_cents: number;
  created_at: string;
  reason: string | null;
};

export type AdminOrderDelivery = {
  status: string;
  method: string | null;
  partner_name: string | null;
  scheduled_date: string | null;
  time_window: string | null;
  tracking_number: string | null;
  carrier: string | null;
  driver_notes: string | null;
  delivered_at: string | null;
  created_at: string;
  updated_at: string;
};

export type AdminOrderActivity = {
  action: string;
  admin_email: string | null;
  created_at: string;
  details: unknown;
};

export type AdminOrderMessage = {
  id: string;
  template: string | null;
  to_masked: string;
  status: "queued" | "sent" | "delivered" | "failed" | "logged";
  created_at: string;
  sent_at: string | null;
  error: string | null;
};

export type AdminOrderTextEvent =
  | "ready_for_delivery"
  | "out_for_delivery";

export type AdminOrderTextStatus = "sent" | "failed" | "skipped";

export type AdminOrderTextRecord = {
  status: AdminOrderTextStatus | null;
  at: string | null;
  error: string | null;
};

export type AdminOrderTextSendResponse = {
  order_number: string;
  event: AdminOrderTextEvent;
  status: AdminOrderTextStatus;
  sent: boolean;
  at: string;
  error: string | null;
};

export type AdminOrderDetail = {
  order_number: string;
  status: AdminOrderStatus;
  created_at: string;
  updated_at: string;
  subtotal_cents: number;
  discount_cents: number;
  delivery_fee_cents: number;
  tax_cents: number;
  total_cents: number;
  discount_code: string | null;
  customer: {
    name: string | null;
    phone: string | null;
    sms_phone: string | null;
    receipt_email: string;
    sms_opt_in: boolean;
    sms_opt_in_at: string | null;
  };
  delivery_texts: Record<AdminOrderTextEvent, AdminOrderTextRecord>;
  shipping_address: {
    name: string | null;
    line1: string | null;
    line2: string | null;
    city: string | null;
    state: string | null;
    zip: string | null;
    phone: string | null;
  };
  items: AdminOrderItem[];
  payments: AdminOrderPayment[];
  refunds: AdminOrderRefund[];
  total_refunded_cents: number;
  refundable_remaining_cents: number;
  can_refund: boolean;
  stripe_payment_intent_id: string | null;
  delivery: AdminOrderDelivery | null;
  messages: AdminOrderMessage[];
  notes: string | null;
  has_stock_shortage: boolean;
  activity: AdminOrderActivity[];
};

export type AdminDeliveryIssueType =
  | "damaged"
  | "missing_part"
  | "wrong_item"
  | "late"
  | "other";

export type AdminDeliveryIssueResolution =
  | "not_decided"
  | "repair"
  | "replacement_part"
  | "re_delivery"
  | "partial_refund"
  | "full_refund"
  | "other";

export type AdminDeliveryIssueStatus = "open" | "resolved";

export type AdminDeliveryIssuePhoto = {
  id: string;
  url: string;
  sort_order: number;
  created_at: string;
};

export type AdminDeliveryIssue = {
  id: string;
  type: AdminDeliveryIssueType;
  description: string;
  resolution: AdminDeliveryIssueResolution;
  status: AdminDeliveryIssueStatus;
  created_at: string;
  updated_at: string;
  resolved_at: string | null;
  created_by: {
    name: string | null;
    email: string | null;
  } | null;
  photos: AdminDeliveryIssuePhoto[];
};

export type AdminDeliveryIssueListResponse = {
  issues: AdminDeliveryIssue[];
};

export class AdminApiError extends Error {
  status: number;
  fields?: Record<string, string>;

  constructor(
    status: number,
    message: string,
    fields?: Record<string, string>,
  ) {
    super(message);
    this.name = "AdminApiError";
    this.status = status;
    this.fields = fields;
  }
}

type AdminFetchOptions = Omit<RequestInit, "body"> & {
  json?: unknown;
  body?: BodyInit | null;
};

let redirectingToLogin = false;

function handleUnauthorized(): void {
  if (typeof window === "undefined" || redirectingToLogin) {
    return;
  }

  redirectingToLogin = true;
  window.location.replace("/admin/login?reason=expired");
}

function friendlyErrorMessage(
  status: number,
  apiMessage: string | undefined,
): string {
  if (status === 413) {
    return apiMessage && apiMessage !== "Payload Too Large"
      ? apiMessage
      : "That upload is too large. The maximum upload size is 45 MB.";
  }

  if (status === 403) {
    return apiMessage && apiMessage !== "Forbidden"
      ? apiMessage
      : "This action was blocked. Refresh the page and try again.";
  }

  return apiMessage ?? "Something went wrong. Please try again.";
}

export async function adminFetch<T>(
  path: string,
  options: AdminFetchOptions = {},
): Promise<T> {
  const { json, ...init } = options;
  const headers = new Headers(init.headers);

  let body = init.body;

  if (json !== undefined) {
    headers.set("Content-Type", "application/json");
    body = JSON.stringify(json);
  }

  const response = await fetch(adminProxyUrl(path), {
    ...init,
    headers,
    body,
    cache: "no-store",
    credentials: "same-origin",
  });

  if (response.status === 401) {
    handleUnauthorized();
    throw new AdminApiError(401, "Your session has expired.");
  }

  const data = (await response.json().catch(() => null)) as
    | { error?: string; fields?: Record<string, string> }
    | null;

  if (!response.ok) {
    throw new AdminApiError(
      response.status,
      friendlyErrorMessage(response.status, data?.error),
      data?.fields,
    );
  }

  return data as T;
}

export async function adminUpload<T>(
  path: string,
  formData: FormData,
  onProgress?: (percent: number) => void,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const request = new XMLHttpRequest();

    request.open("POST", adminProxyUrl(path));
    request.withCredentials = true;

    request.upload.onprogress = (event) => {
      if (onProgress && event.lengthComputable) {
        onProgress(Math.round((event.loaded / event.total) * 100));
      }
    };

    request.onload = () => {
      let data:
        | { error?: string; fields?: Record<string, string> }
        | null = null;

      try {
        data = request.responseText
          ? (JSON.parse(request.responseText) as {
              error?: string;
              fields?: Record<string, string>;
            })
          : null;
      } catch {
        data = null;
      }

      if (request.status === 401) {
        handleUnauthorized();
        reject(new AdminApiError(401, "Your session has expired."));
        return;
      }

      if (request.status < 200 || request.status >= 300) {
        reject(
          new AdminApiError(
            request.status,
            friendlyErrorMessage(request.status, data?.error),
            data?.fields,
          ),
        );
        return;
      }

      resolve(data as T);
    };

    request.onerror = () => {
      reject(
        new AdminApiError(
          0,
          "Unable to reach the server. Please check your connection and try again.",
        ),
      );
    };

    request.onabort = () => {
      reject(new AdminApiError(0, "The upload was cancelled."));
    };

    request.send(formData);
  });
}

export type AdminPriceChangeMode =
  | "percent_increase"
  | "percent_decrease"
  | "amount_increase"
  | "amount_decrease"
  | "multiplier"
  | "cost_multiplier"
  | "cost_percent";

export type AdminPriceChangeScope =
  | { type: "all" }
  | {
      type: "category";
      category_id: string;
      include_children: boolean;
    };

export type AdminPriceChangeParams = {
  scope: AdminPriceChangeScope;
  supplier_id?: string;
  statuses: Array<"active" | "draft" | "archived">;
  mode: AdminPriceChangeMode;
  value: number;
  apply_to: "regular" | "sale" | "both";
  rounding: "none" | "nearest_dollar" | "end_99" | "end_00_up";
};

export type AdminPriceChangeRow = {
  product_id: string;
  name: string;
  category_id: string | null;
  product_status: "active" | "draft" | "archived";
  old_price_cents: number;
  old_sale_price_cents: number | null;
  new_price_cents: number;
  new_sale_price_cents: number | null;
  percent_change?: number | null;
  supplier_cost_cents?: number | null;
  status: "ok" | "unchanged" | "blocked";
  reason: string | null;
};

export type AdminPriceChangeCounts = {
  ok: number;
  unchanged: number;
  blocked: number;
};

export type AdminPriceChangeTotals = {
  okCount: number;
  oldRegularCents: number;
  newRegularCents: number;
  regularDifferenceCents: number;
  oldSaleCents: number;
  newSaleCents: number;
  saleDifferenceCents: number;
};

export type AdminPriceChangePreview = {
  rows: AdminPriceChangeRow[];
  counts: AdminPriceChangeCounts;
  totals: AdminPriceChangeTotals;
  preview_token: string;
};

export type AdminPriceChangeApplied = {
  id: string;
  created_at: string;
  item_count: number;
  undone_at: string | null;
  counts: AdminPriceChangeCounts;
  totals: AdminPriceChangeTotals;
  summary: string;
};

export type AdminPriceChangeSummary = {
  id: string;
  created_at: string;
  item_count: number;
  undone_at: string | null;
  admin: {
    id: string;
    email: string | null;
    name: string | null;
  };
  undone_by: {
    id: string;
    email: string | null;
    name: string | null;
  } | null;
  params: unknown;
  summary: string;
};

export type AdminPriceChangeDetail = {
  batch: AdminPriceChangeSummary;
  items: Array<{
    id: string;
    product_id: string;
    product_name: string | null;
    old_price_cents: number;
    old_sale_price_cents: number | null;
    new_price_cents: number;
    new_sale_price_cents: number | null;
  }>;
};

export type AdminPriceChangeUndoResult = {
  restored_count: number;
  skipped_count: number;
  skipped: Array<{
    product_id: string;
    product_name: string | null;
    reason: string;
  }>;
};

export type AdminProductNameCleanupStatus =
  | "change"
  | "needs_review"
  | "unchanged";

export type AdminProductNameCleanupRow = {
  product_id: string;
  sku: string | null;
  old_name: string;
  new_name: string;
  old_description: string | null;
  new_description: string | null;
  old_seo_title: string | null;
  new_seo_title: string | null;
  old_seo_description: string | null;
  new_seo_description: string | null;
  old_key_features: string[] | null;
  new_key_features: string[] | null;
  status: AdminProductNameCleanupStatus;
  review_issues: string[];
};

export type AdminProductNameCleanupReviewGroup = {
  reason: string;
  count: number;
  examples: string[];
};

export type AdminProductNameCleanupPreview = {
  supplier_id: string;
  supplier_name: string;
  rows: AdminProductNameCleanupRow[];
  counts: {
    total: number;
    changed: number;
    needs_review: number;
    unchanged: number;
  };
  review_groups: AdminProductNameCleanupReviewGroup[];
};

export type AdminProductNameCleanupApplyRow = {
  product_id: string;
  name?: string;
  description?: string | null;
  seo_title?: string | null;
  seo_description?: string | null;
  key_features?: string[] | null;
};

export type AdminProductNameCleanupApplied = {
  id: string;
  supplier_id: string | null;
  supplier_name: string | null;
  item_count: number;
  updated_count: number;
  unchanged_count: number;
  created_at: string;
};

export type AdminProductNameCleanupBatch = {
  id: string;
  supplier_id: string | null;
  supplier_name: string | null;
  item_count: number;
  created_at: string;
  undone_at: string | null;
  admin: {
    id: string;
    email: string | null;
    name: string | null;
  };
  undone_by: {
    id: string;
    email: string | null;
    name: string | null;
  } | null;
};

export type AdminProductNameCleanupUndoResult = {
  restored_count: number;
  skipped_count: number;
  skipped: Array<{
    product_id: string;
    product_name: string | null;
    reason: string;
  }>;
};

export type AdminBulkPublishCounts = {
  draft_total: number;
  ready: number;
  not_ready: number;
  missing_price: number;
  price_not_above_cost: number;
  missing_image: number;
  missing_category: number;
  missing_name_sku: number;
  active_total: number;
};

export type AdminBulkPublishBatch = {
  id: string;
  product_count: number;
  created_at: string;
  undone: boolean;
};

export type AdminBulkPublishPreview = {
  counts: AdminBulkPublishCounts;
  last_batch: AdminBulkPublishBatch | null;
};

export type AdminBulkPublishApplied = {
  batch_id: string;
  published_count: number;
  counts?: AdminBulkPublishCounts;
};

export type AdminBulkUnpublishApplied = {
  batch_id: string;
  unpublished_count: number;
};

export type AdminBulkPublishUndoResult = {
  batch_id: string;
  restored_count: number;
};

export type AdminProductFilterPayload = {
  search?: string;
  category_id?: string;
  supplier_id?: string;
  status?: "draft" | "active" | "archived";
  low_stock?: boolean;
  price_needed?: boolean;
  no_photo?: boolean;
  photo_failed?: boolean;
};

export type AdminLiveWebsiteCounts = {
  total: number;
  with_photos: number;
  without_photos: number;
  failed_photos: number;
};

export type AdminProductFilterCounts = {
  total: number;
  live: number;
  drafts: number;
  with_photos: number;
  no_photo: number;
  ready_to_publish: number;
  not_ready: number;
  missing_price: number;
  price_not_above_cost: number;
  missing_image: number;
  missing_category: number;
  missing_name_sku: number;
  drafts_in_orders: number;
  deletable_drafts: number;
};

export type AdminProductFilterSummary = {
  live_on_website: AdminLiveWebsiteCounts;
  current_filter: AdminProductFilterCounts;
};

export type AdminFilterPublishResult = {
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

export type AdminFilterDeleteResult = {
  ok: true;
  filter: Record<string, unknown>;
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
