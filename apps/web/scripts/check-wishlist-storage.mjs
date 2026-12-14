import assert from "node:assert/strict";
import {
  normalizeWishlistIds,
  parseWishlistValue,
  readWishlist,
  removeWishlistIds,
  toggleWishlistId,
  WISHLIST_MAX_ITEMS,
  WISHLIST_STORAGE_KEY,
  writeWishlist,
} from "../src/lib/wishlistStorage.ts";

let checks = 0;

function pass(name) {
  checks += 1;
  console.log(`PASS ${name}`);
}

function memoryStorage(initial = null) {
  let value = initial;
  return {
    getItem() {
      return value;
    },
    setItem(_key, next) {
      value = next;
    },
    read() {
      return value;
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

assert.deepEqual(readWishlist(null), []);
assert.deepEqual(readWishlist(undefined), []);
assert.deepEqual(readWishlist(memoryStorage(null)), []);
pass("empty storage reads as an empty list");

assert.deepEqual(parseWishlistValue("{not json"), []);
assert.deepEqual(parseWishlistValue("null"), []);
pass("corrupt JSON reads as an empty list");

assert.deepEqual(parseWishlistValue('{"ids":["a"]}'), []);
assert.deepEqual(parseWishlistValue('"a"'), []);
assert.deepEqual(parseWishlistValue("42"), []);
assert.deepEqual(parseWishlistValue('["a",2,true,null,{"id":"b"},"  ","a","b"]'), [
  "a",
  "b",
]);
pass("wrong types and non-string array entries are dropped");

const ids120 = Array.from({ length: 120 }, (_, index) => `id-${index}`);
assert.equal(normalizeWishlistIds(ids120).length, WISHLIST_MAX_ITEMS);
assert.equal(normalizeWishlistIds(ids120)[0], "id-0");
assert.equal(
  normalizeWishlistIds(ids120)[WISHLIST_MAX_ITEMS - 1],
  `id-${WISHLIST_MAX_ITEMS - 1}`,
);
pass("arrays are capped at 100 in order");

const store = memoryStorage();
const written = writeWishlist(store, ids120);
assert.equal(written.length, 100);
assert.equal(
  JSON.parse(store.read()).length,
  100,
  "stored JSON is capped",
);
assert.equal(store.read().includes(WISHLIST_STORAGE_KEY), false);
pass("writes are capped at 100 and use the shared key");

const blockedRead = readWishlist(throwingStorage());
assert.deepEqual(blockedRead, []);
const blockedWrite = writeWishlist(throwingStorage(), ["a", "b"]);
assert.deepEqual(blockedWrite, ["a", "b"]);
pass("blocked storage never throws on read or write");

const saved = toggleWishlistId([], "a");
assert.deepEqual(saved, ["a"]);
assert.deepEqual(toggleWishlistId(saved, "a"), []);
assert.deepEqual(toggleWishlistId(["a", "b"], "c"), ["c", "a", "b"]);
pass("toggle adds newest first and removes saved ids");

const full = Array.from({ length: WISHLIST_MAX_ITEMS }, (_, index) => `id-${index}`);
const overflowed = toggleWishlistId(full, "newest");
assert.equal(overflowed.length, WISHLIST_MAX_ITEMS);
assert.equal(overflowed[0], "newest");
assert.equal(overflowed.includes(`id-${WISHLIST_MAX_ITEMS - 1}`), false);
pass("toggle over the cap keeps the newest 100");

assert.deepEqual(removeWishlistIds(["a", "b", "c"], ["b", "c"]), ["a"]);
assert.deepEqual(removeWishlistIds(["a"], []), ["a"]);
pass("remove drops only the requested ids");

console.log(`PASS: wishlist storage checks (${checks} groups).`);
