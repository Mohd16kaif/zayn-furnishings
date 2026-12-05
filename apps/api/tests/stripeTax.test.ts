import { describe, expect, it } from "vitest";
import {
  buildDiscountedTaxLineItems,
  buildTaxCalculationParams,
  DEFAULT_PRODUCT_TAX_CODE,
  SHIPPING_TAX_CODE,
  type TaxCalculationInput,
} from "../src/lib/stripeTax";

const ADDRESS = {
  line1: "1 Main St",
  line2: null,
  city: "Washington",
  state: "DC",
  zip: "20001",
};

function calculationInput(
  overrides: Partial<TaxCalculationInput> = {},
): TaxCalculationInput {
  return {
    currency: "usd",
    lineItems: [
      { reference: "product-1", amountCents: 2500, quantity: 1 },
      { reference: "product-2", amountCents: 7500, quantity: 2 },
    ],
    shippingCents: 4900,
    address: ADDRESS,
    idempotencyKey: "tax-test",
    ...overrides,
  };
}

describe("Stripe Tax product codes", () => {
  it("uses a documented tangible-goods code and a separate shipping code", () => {
    expect(DEFAULT_PRODUCT_TAX_CODE).toBe("txcd_99999999");
    expect(SHIPPING_TAX_CODE).toBe("txcd_92010001");
    expect(DEFAULT_PRODUCT_TAX_CODE).not.toBe(SHIPPING_TAX_CODE);
  });
});

describe("buildTaxCalculationParams", () => {
  it("sends each item with its amount, quantity and tangible-goods code", () => {
    const params = buildTaxCalculationParams(calculationInput());

    expect(params.currency).toBe("usd");
    expect(params.line_items).toEqual([
      {
        amount: 2500,
        quantity: 1,
        tax_behavior: "exclusive",
        tax_code: DEFAULT_PRODUCT_TAX_CODE,
        reference: "product-1",
      },
      {
        amount: 7500,
        quantity: 2,
        tax_behavior: "exclusive",
        tax_code: DEFAULT_PRODUCT_TAX_CODE,
        reference: "product-2",
      },
    ]);
  });

  it("sends delivery as its own shipping line with the shipping code", () => {
    const params = buildTaxCalculationParams(calculationInput());

    expect(params.shipping_cost).toEqual({
      amount: 4900,
      tax_behavior: "exclusive",
      tax_code: SHIPPING_TAX_CODE,
    });
  });

  it("omits shipping when delivery is free", () => {
    const params = buildTaxCalculationParams(
      calculationInput({ shippingCents: 0 }),
    );

    expect(params.shipping_cost).toBeUndefined();
  });

  it("uses the verified US shipping address", () => {
    const params = buildTaxCalculationParams(calculationInput());

    expect(params.customer_details).toEqual({
      address_source: "shipping",
      address: {
        country: "US",
        line1: "1 Main St",
        city: "Washington",
        state: "DC",
        postal_code: "20001",
      },
    });
  });

  it("drops zero-amount lines that Stripe would reject", () => {
    const params = buildTaxCalculationParams(
      calculationInput({
        lineItems: [
          { reference: "free", amountCents: 0, quantity: 1 },
          { reference: "paid", amountCents: 1000, quantity: 1 },
        ],
      }),
    );

    expect(params.line_items).toHaveLength(1);
    expect(params.line_items?.[0].reference).toBe("paid");
  });
});

describe("buildDiscountedTaxLineItems", () => {
  it("reduces the taxable amount in proportion to each line", () => {
    const lines = buildDiscountedTaxLineItems(
      [
        { reference: "a", lineTotalCents: 2500, quantity: 1 },
        { reference: "b", lineTotalCents: 7500, quantity: 1 },
      ],
      1000,
    );

    expect(lines).toEqual([
      { reference: "a", amountCents: 2250, quantity: 1 },
      { reference: "b", amountCents: 6750, quantity: 1 },
    ]);
  });

  it("keeps integer cents when the discount does not divide evenly", () => {
    const lines = buildDiscountedTaxLineItems(
      [
        { reference: "a", lineTotalCents: 3333, quantity: 1 },
        { reference: "b", lineTotalCents: 3333, quantity: 1 },
        { reference: "c", lineTotalCents: 3334, quantity: 1 },
      ],
      1000,
    );
    const total = lines.reduce((sum, line) => sum + line.amountCents, 0);

    expect(total).toBe(10000 - 1000);
  });

  it("drops a line when the whole line is discounted away", () => {
    const lines = buildDiscountedTaxLineItems(
      [{ reference: "a", lineTotalCents: 1000, quantity: 1 }],
      1000,
    );

    expect(lines).toEqual([]);
  });
});
