import assert from "node:assert/strict";
import {
  normalizeRecentlyViewedIds,
  parseRecentlyViewedValue,
  readRecentlyViewed,
  recordRecentlyViewed,
  RECENTLY_VIEWED_MAX_ITEMS,
  RECENTLY_VIEWED_STORAGE_KEY,
  writeRecentlyViewed,
} from "../src/lib/recentlyViewedStorage.ts";

let checks = 0;

function pass(name) {
  checks += 1;
  console.log(`PASS ${name}`);
}

function memoryStorage(initial = null) {
  const values = new Map(
    initial === null ? [] : [[RECENTLY_VIEWED_STORAGE_KEY, initial]],
  );

  return {
    getItem(key) {
      return values.get(key) ?? null;
    },
    setItem(key, value) {
      values.set(key, value);
    },
    read() {
      return values.get(RECENTLY_VIEWED_STORAGE_KEY) ?? null;
    },
  };
}

function throwingStorage() {
  return {
    getItem() {
      throw new Error("blocked");
    },
    setItem() {
      throw new Error("blocked");
    },
  };
}

assert.deepEqual(readRecentlyViewed(null), []);
assert.deepEqual(readRecentlyViewed(undefined), []);
assert.deepEqual(readRecentlyViewed(memoryStorage()), []);
pass("empty storage reads as an empty list");

assert.deepEqual(parseRecentlyViewedValue("{not json"), []);
assert.deepEqual(parseRecentlyViewedValue("null"), []);
assert.deepEqual(parseRecentlyViewedValue('"a"'), []);
pass("corrupt JSON reads as an empty list");

assert.deepEqual(
  parseRecentlyViewedValue('["a",2,true,null,"  ","a","b"]'),
  ["a", "b"],
);
pass("wrong types and duplicates are dropped");

const many = Array.from({ length: 20 }, (_, index) => `id-${index}`);
assert.equal(normalizeRecentlyViewedIds(many).length, RECENTLY_VIEWED_MAX_ITEMS);
pass("arrays are capped in order");

const store = memoryStorage();
assert.deepEqual(recordRecentlyViewed(store, "a"), ["a"]);
assert.deepEqual(recordRecentlyViewed(store, "b"), ["b", "a"]);
assert.deepEqual(recordRecentlyViewed(store, "c"), ["c", "b", "a"]);
assert.deepEqual(recordRecentlyViewed(store, "b"), ["b", "c", "a"]);
pass("recording prepends, dedupes and caps");

for (let index = 0; index < 20; index += 1) {
  recordRecentlyViewed(store, `new-${index}`);
}
assert.equal(JSON.parse(store.read()).length, RECENTLY_VIEWED_MAX_ITEMS);
assert.equal(JSON.parse(store.read())[0], "new-19");
pass("stored JSON stays capped");

assert.deepEqual(readRecentlyViewed(throwingStorage()), []);
assert.deepEqual(writeRecentlyViewed(throwingStorage(), ["a", "b"]), [
  "a",
  "b",
]);
pass("blocked storage never throws on read or write");

console.log(`PASS: recently viewed storage checks (${checks} groups).`);
