import assert from "node:assert/strict";
import {
  DELIVERY_STATE_OPTIONS,
  US_STATES,
} from "../src/lib/usStates.ts";

assert.deepEqual(
  DELIVERY_STATE_OPTIONS.map((state) => state.code),
  ["DC", "MD", "VA"],
);
assert.deepEqual(
  DELIVERY_STATE_OPTIONS.map((state) => state.name),
  ["District of Columbia", "Maryland", "Virginia"],
);
assert.equal(US_STATES.length, 51);
console.log("PASS: delivery state options contain only DC, MD and VA.");
