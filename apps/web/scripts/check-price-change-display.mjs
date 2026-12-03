import assert from "node:assert/strict";
import {
  newPriceDisplay,
  newSalePriceDisplay,
  SKIPPED_PRICE_DISPLAY,
} from "../src/lib/money.ts";

let passed = 0;

function check(name, assertion) {
  assertion();
  passed += 1;
  console.log(`PASS ${name}`);
}

check("a changing row shows the formatted new price", () => {
  assert.equal(
    newPriceDisplay({
      status: "ok",
      new_price_cents: 1000,
      new_sale_price_cents: null,
    }),
    "$10.00",
  );
});

check("a changing row shows its formatted new sale price", () => {
  assert.equal(
    newSalePriceDisplay({
      status: "ok",
      new_price_cents: 1000,
      new_sale_price_cents: 900,
    }),
    "$9.00",
  );
});

check("a blocked row shows an em dash, never a negative amount", () => {
  const display = newPriceDisplay({
    status: "blocked",
    new_price_cents: -400,
    new_sale_price_cents: -500,
  });

  assert.equal(display, SKIPPED_PRICE_DISPLAY);
  assert.equal(display, "—");
  assert.ok(!display.includes("-"));
  assert.equal(
    newSalePriceDisplay({
      status: "blocked",
      new_price_cents: -400,
      new_sale_price_cents: -500,
    }),
    null,
  );
});

check("an unchanged row shows an em dash", () => {
  assert.equal(
    newPriceDisplay({
      status: "unchanged",
      new_price_cents: 1000,
      new_sale_price_cents: null,
    }),
    SKIPPED_PRICE_DISPLAY,
  );
});

check("a changing row without a sale price shows no sale line", () => {
  assert.equal(
    newSalePriceDisplay({
      status: "ok",
      new_price_cents: 1000,
      new_sale_price_cents: null,
    }),
    null,
  );
});

console.log(`PASS: price-change display unit checks (${passed} checks).`);
