import assert from "node:assert/strict";
import {
  BULK_PHOTO_BATCH_SIZE,
  buildBulkPhotoBatches,
  sortBulkPhotoItems,
} from "../src/lib/bulkPhotoUpload.ts";

let passed = 0;

function check(name, assertion) {
  assertion();
  passed += 1;
  console.log(`PASS ${name}`);
}

const items = [
  { productId: "p2", slot: 2, filename: "B_2.jpg", index: 0 },
  { productId: "p1", slot: 3, filename: "A_3.jpg", index: 1 },
  { productId: "p1", slot: null, filename: "A.jpg", index: 2 },
  { productId: "p1", slot: 2, filename: "A_2.jpg", index: 3 },
  { productId: "p2", slot: null, filename: "B.jpg", index: 4 },
  { productId: "p1", slot: 4, filename: "A_4.jpg", index: 5 },
  { productId: "p1", slot: 5, filename: "A_5.jpg", index: 6 },
  { productId: "p1", slot: 6, filename: "A_6.jpg", index: 7 },
];

check("sorting groups products and orders base photo before numbered slots", () => {
  assert.deepEqual(
    sortBulkPhotoItems(items).map((item) => item.filename),
    [
      "A.jpg",
      "A_2.jpg",
      "A_3.jpg",
      "A_4.jpg",
      "A_5.jpg",
      "A_6.jpg",
      "B.jpg",
      "B_2.jpg",
    ],
  );
});

check("batches default to five photos", () => {
  assert.equal(BULK_PHOTO_BATCH_SIZE, 5);
  const batches = buildBulkPhotoBatches(items);

  assert.deepEqual(
    batches.map((batch) => batch.map((item) => item.filename)),
    [
      ["A.jpg", "A_2.jpg", "A_3.jpg", "A_4.jpg", "A_5.jpg"],
      ["A_6.jpg", "B.jpg", "B_2.jpg"],
    ],
  );
  assert.equal(
    batches.flat().every((item) => item.index >= 0),
    true,
  );
});

check("large sets stay in bounded batches without losing or repeating files", () => {
  const large = Array.from({ length: 47 }, (_, index) => ({
    productId: `p${String(index % 7).padStart(2, "0")}`,
    slot: index % 3 === 0 ? null : (index % 5) + 1,
    filename: `SKU-${index}.jpg`,
    index,
  }));
  const batches = buildBulkPhotoBatches(large);
  const flattened = batches.flat();

  assert.equal(batches.length, 10);
  assert.equal(batches.every((batch) => batch.length <= 5), true);
  assert.equal(flattened.length, large.length);
  assert.deepEqual(
    flattened.map((item) => item.index).sort((a, b) => a - b),
    large.map((item) => item.index),
  );
  assert.deepEqual(
    buildBulkPhotoBatches(items, 2).map((batch) => batch.length),
    [2, 2, 2, 2],
  );
});

check("an empty set produces no batches", () => {
  assert.deepEqual(buildBulkPhotoBatches([]), []);
});

console.log(`PASS: bulk photo batching unit checks (${passed} checks).`);
