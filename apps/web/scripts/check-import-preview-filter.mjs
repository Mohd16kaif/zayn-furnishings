import assert from "node:assert/strict";
import {
  filterImportPreviewRows,
  matchesImportPreviewFilter,
  toggleImportPreviewFilter,
} from "../src/lib/importPreviewFilter.ts";

let passed = 0;

function check(name, assertion) {
  assertion();
  passed += 1;
  console.log(`PASS ${name}`);
}

const rows = [
  {
    line: 2,
    status: "create",
    hasPrice: true,
    hasImage: true,
    hasCategory: true,
  },
  {
    line: 3,
    status: "create",
    hasPrice: false,
    hasImage: true,
    hasCategory: true,
  },
  {
    line: 4,
    status: "create",
    hasPrice: true,
    hasImage: false,
    hasCategory: false,
  },
  {
    line: 5,
    status: "skip_existing_sku",
    hasPrice: false,
    hasImage: false,
    hasCategory: false,
  },
  {
    line: 6,
    status: "error",
    hasPrice: false,
    hasImage: false,
    hasCategory: false,
  },
];

check("rows read keeps every row including errors", () => {
  assert.equal(filterImportPreviewRows(rows, "rows").length, 5);
});

check("new products filters to create rows", () => {
  assert.deepEqual(
    filterImportPreviewRows(rows, "new").map((row) => row.line),
    [2, 3, 4],
  );
});

check("skipped filters to existing SKU rows", () => {
  assert.deepEqual(
    filterImportPreviewRows(rows, "skipped").map((row) => row.line),
    [5],
  );
});

check("problems filters to error rows", () => {
  assert.deepEqual(
    filterImportPreviewRows(rows, "problems").map((row) => row.line),
    [6],
  );
});

check("without price excludes error rows and keeps rows missing price", () => {
  assert.deepEqual(
    filterImportPreviewRows(rows, "without_price").map((row) => row.line),
    [3, 5],
  );
});

check("without image excludes error rows", () => {
  assert.deepEqual(
    filterImportPreviewRows(rows, "without_image").map((row) => row.line),
    [4, 5],
  );
});

check("without category excludes error rows", () => {
  assert.deepEqual(
    filterImportPreviewRows(rows, "without_category").map((row) => row.line),
    [4, 5],
  );
});

check("filtered rows paginate in slices of 25", () => {
  const many = Array.from({ length: 90 }, (_, index) => ({
    line: index + 2,
    status: index % 2 === 0 ? "error" : "create",
    hasPrice: true,
    hasImage: true,
    hasCategory: true,
  }));
  const errors = filterImportPreviewRows(many, "problems");
  const pageOne = errors.slice(0, 25);
  const pageTwo = errors.slice(25, 50);

  assert.equal(errors.length, 45);
  assert.equal(pageOne.length, 25);
  assert.equal(pageTwo.length, 20);
});

check("null filter returns all rows", () => {
  assert.equal(filterImportPreviewRows(rows, null).length, rows.length);
});

check("clicking the active count clears it and another click switches it", () => {
  assert.equal(toggleImportPreviewFilter(null, "problems"), "problems");
  assert.equal(toggleImportPreviewFilter("problems", "problems"), null);
  assert.equal(toggleImportPreviewFilter("problems", "without_price"), "without_price");
});

check("row matcher does not treat errors as missing-price rows", () => {
  assert.equal(
    matchesImportPreviewFilter(
      { status: "error", hasPrice: false },
      "without_price",
    ),
    false,
  );
});

console.log(`PASS: import preview filter unit checks (${passed} checks).`);
