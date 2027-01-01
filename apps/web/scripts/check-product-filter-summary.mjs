import assert from "node:assert/strict";
import {
  buildProductFilterPayload,
  describeProductFilter,
  formatDeleteResultSummary,
  formatPublishResultSummary,
  productFilterToSearchParams,
} from "../src/lib/productFilterSummary.ts";

let passed = 0;

function check(name, assertion) {
  assertion();
  passed += 1;
  console.log(`PASS ${name}`);
}

const emptyState = {
  search: "  ",
  categoryId: "",
  supplierId: "",
  status: "",
  lowStock: false,
  priceNeeded: false,
  noPhoto: false,
  photoFailed: false,
};

check("empty filter state builds an empty payload", () => {
  assert.deepEqual(buildProductFilterPayload(emptyState), {});
  assert.equal(
    describeProductFilter(buildProductFilterPayload(emptyState)),
    "No filters (all products)",
  );
});

check("filter payload keeps search, category, supplier, status and chips", () => {
  const payload = buildProductFilterPayload({
    search: "  chair  ",
    categoryId: "category-1",
    supplierId: "supplier-1",
    status: "draft",
    lowStock: true,
    priceNeeded: false,
    noPhoto: true,
    photoFailed: true,
  });

  assert.deepEqual(payload, {
    search: "chair",
    category_id: "category-1",
    supplier_id: "supplier-1",
    status: "draft",
    low_stock: true,
    no_photo: true,
    photo_failed: true,
  });

  const params = productFilterToSearchParams(payload);

  assert.equal(params.get("search"), "chair");
  assert.equal(params.get("category_id"), "category-1");
  assert.equal(params.get("supplier_id"), "supplier-1");
  assert.equal(params.get("status"), "draft");
  assert.equal(params.get("low_stock"), "true");
  assert.equal(params.get("no_photo"), "true");
  assert.equal(params.get("photo_failed"), "true");
  assert.equal(params.get("price_needed"), null);
});

check("filter description uses selected category and supplier names", () => {
  const description = describeProductFilter(
    {
      search: "oak",
      category_id: "category-1",
      supplier_id: "supplier-1",
      status: "active",
      price_needed: true,
      low_stock: true,
      no_photo: true,
      photo_failed: true,
    },
    { categoryName: "Dining", supplierName: "Acme" },
  );

  assert.equal(
    description,
    'search "oak", category "Dining", supplier "Acme", status "Active", price needed, low stock only, no photo, photo failed',
  );
});

check("publish result summary reports published and skipped reasons", () => {
  const summary = formatPublishResultSummary({
    published_count: 2,
    matched_drafts: 5,
    skipped_not_ready: 3,
    reasons: {
      missing_price: 1,
      price_not_above_cost: 1,
      missing_image: 1,
      missing_category: 0,
      missing_name_sku: 0,
    },
  });

  assert.equal(
    summary,
    "Published 2 ready products. Skipped 3 drafts not ready (1 no price, 1 price not above cost, 1 no photo).",
  );
});

check("publish result summary omits skipped text when nothing was skipped", () => {
  assert.equal(
    formatPublishResultSummary({
      published_count: 1,
      matched_drafts: 1,
      skipped_not_ready: 0,
      reasons: {
        missing_price: 0,
        price_not_above_cost: 0,
        missing_image: 0,
        missing_category: 0,
        missing_name_sku: 0,
      },
    }),
    "Published 1 ready product.",
  );
});

check("delete result summary reports deleted, kept and cleaned files", () => {
  assert.equal(
    formatDeleteResultSummary({
      matched_drafts: 3,
      deleted_count: 2,
      kept_in_orders_count: 1,
      counts: {
        matched: 3,
        deleted: 2,
        kept_in_orders: 1,
        removed_photo_rows: 4,
        removed_files: 2,
      },
    }),
    "Deleted 2 drafts; kept 1 draft used in orders; removed 4 photo rows and 2 files.",
  );
});

console.log(`PASS: product filter summary unit checks (${passed} checks).`);
