import assert from "node:assert/strict";
import {
  isDelayedVisible,
  SKELETON_DELAY_MS,
} from "../src/lib/delayedVisibility.ts";
import {
  applyItemPatch,
  insertItemAt,
  restoreItemSnapshot,
} from "../src/lib/optimistic.ts";

let passed = 0;

function check(name, assertion) {
  assertion();
  passed += 1;
  console.log(`PASS ${name}`);
}

check("skeleton delay is 300ms", () => {
  assert.equal(SKELETON_DELAY_MS, 300);
});

check("inactive loading never shows a skeleton", () => {
  assert.equal(isDelayedVisible(false, 0), false);
  assert.equal(isDelayedVisible(false, 150), false);
  assert.equal(isDelayedVisible(false, 300), false);
  assert.equal(isDelayedVisible(false, 10_000), false);
});

check("skeletons only show after the delay", () => {
  assert.equal(isDelayedVisible(true, 0), false);
  assert.equal(isDelayedVisible(true, 299), false);
  assert.equal(isDelayedVisible(true, 300), true);
  assert.equal(isDelayedVisible(true, 301), true);
});

check("delays are configurable and zero is immediate", () => {
  assert.equal(isDelayedVisible(true, 0, 0), true);
  assert.equal(isDelayedVisible(true, 999, 1000), false);
  assert.equal(isDelayedVisible(true, 1000, 1000), true);
});

check("optimistic patch updates only the target item", () => {
  const items = [
    { id: "a", status: "active" },
    { id: "b", status: "active" },
  ];
  const patched = applyItemPatch(items, "a", { status: "draft" });

  assert.deepEqual(patched, [
    { id: "a", status: "draft" },
    { id: "b", status: "active" },
  ]);
  assert.deepEqual(items, [
    { id: "a", status: "active" },
    { id: "b", status: "active" },
  ]);
});

check("rollback restores the previous snapshot and keeps other items", () => {
  const original = { id: "a", status: "active" };
  const items = [
    { id: "a", status: "draft" },
    { id: "b", status: "active" },
  ];
  const rolledBack = restoreItemSnapshot(items, original);

  assert.deepEqual(rolledBack, [
    { id: "a", status: "active" },
    { id: "b", status: "active" },
  ]);
});

check("cart restore keeps the original position", () => {
  const items = [
    { id: "b", quantity: 1 },
    { id: "c", quantity: 1 },
  ];
  const restored = insertItemAt(items, { id: "a", quantity: 2 }, 1);

  assert.deepEqual(restored, [
    { id: "b", quantity: 1 },
    { id: "a", quantity: 2 },
    { id: "c", quantity: 1 },
  ]);
  assert.deepEqual(items, [
    { id: "b", quantity: 1 },
    { id: "c", quantity: 1 },
  ]);
});

check("cart restore clamps out-of-range positions", () => {
  const items = [{ id: "b", quantity: 1 }];

  assert.deepEqual(insertItemAt(items, { id: "a", quantity: 1 }, -4), [
    { id: "a", quantity: 1 },
    { id: "b", quantity: 1 },
  ]);
  assert.deepEqual(insertItemAt(items, { id: "c", quantity: 1 }, 99), [
    { id: "b", quantity: 1 },
    { id: "c", quantity: 1 },
  ]);
});

console.log(`PASS: perceived-speed unit checks (${passed} checks).`);
