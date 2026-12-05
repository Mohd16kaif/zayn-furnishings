import { allocateDiscountProportionally, STORE_COUNTRY } from "@zayn/shared";
import type Stripe from "stripe";
import { STRIPE_API_VERSION, stripe } from "./stripe";

/**
 * Stripe product tax code for "General - Tangible Goods".
 * Stripe treats product tax codes as opaque exact strings.
 */
export const DEFAULT_PRODUCT_TAX_CODE = "txcd_99999999";

/**
 * Stripe product tax code for "Shipping".
 * Whether delivery is taxable varies by state. Ask the client's tax
 * professional whether delivery is taxable in each state before enabling tax.
 */
export const SHIPPING_TAX_CODE = "txcd_92010001";

export type TaxAddress = {
  line1: string;
  line2?: string | null;
  city: string;
  state: string;
  zip: string;
};

export type TaxLineItemInput = {
  reference: string;
  amountCents: number;
  quantity: number;
};

export type TaxCalculationInput = {
  currency: string;
  lineItems: TaxLineItemInput[];
  shippingCents: number;
  address: TaxAddress;
  idempotencyKey: string;
};

export type TaxCalculationResult = {
  taxCents: number;
  calculationId: string | null;
};

export type OrderTaxLineInput = {
  reference: string;
  lineTotalCents: number;
  quantity: number;
};

/**
 * Applies the order discount to each item line before tax is calculated, so
 * the taxable amount is reduced in proportion to each line's share.
 */
export function buildDiscountedTaxLineItems(
  lines: OrderTaxLineInput[],
  discountCents: number,
): TaxLineItemInput[] {
  const shares = allocateDiscountProportionally(
    lines.map((line) => line.lineTotalCents),
    discountCents,
  );

  return lines
    .map((line, index) => ({
      reference: line.reference,
      amountCents: Math.max(0, line.lineTotalCents - shares[index]),
      quantity: line.quantity,
    }))
    .filter((line) => line.amountCents > 0);
}

export type TaxTransactionInput = {
  calculationId: string;
  reference: string;
  metadata?: Record<string, string>;
  idempotencyKey: string;
};

export type TaxReversalInput = {
  originalTransactionId: string;
  reference: string;
  mode: "full" | "partial";
  amountCents?: number;
  idempotencyKey: string;
};

export type TaxClient = {
  calculate(input: TaxCalculationInput): Promise<TaxCalculationResult>;
  createTransaction(
    input: TaxTransactionInput,
  ): Promise<{ transactionId: string }>;
  createReversal(
    input: TaxReversalInput,
  ): Promise<{ transactionId: string }>;
};

export function buildTaxCalculationParams(
  input: TaxCalculationInput,
): Stripe.Tax.CalculationCreateParams {
  const lineItems = input.lineItems
    .filter((line) => Number.isFinite(line.amountCents) && line.amountCents > 0)
    .map((line, index) => ({
      amount: Math.round(line.amountCents),
      quantity:
        Number.isInteger(line.quantity) && line.quantity > 0
          ? line.quantity
          : 1,
      tax_behavior: "exclusive" as const,
      tax_code: DEFAULT_PRODUCT_TAX_CODE,
      reference: line.reference || `line-${index + 1}`,
    }));
  const params: Stripe.Tax.CalculationCreateParams = {
    currency: input.currency,
    line_items: lineItems,
    customer_details: {
      address_source: "shipping",
      address: {
        country: STORE_COUNTRY,
        line1: input.address.line1,
        ...(input.address.line2 ? { line2: input.address.line2 } : {}),
        city: input.address.city,
        state: input.address.state,
        postal_code: input.address.zip,
      },
    },
  };

  if (Number.isFinite(input.shippingCents) && input.shippingCents > 0) {
    params.shipping_cost = {
      amount: Math.round(input.shippingCents),
      tax_behavior: "exclusive",
      tax_code: SHIPPING_TAX_CODE,
    };
  }

  return params;
}

const realStripeTaxClient: TaxClient = {
  async calculate(input) {
    if (!stripe) {
      throw new Error("Stripe is not configured.");
    }

    const calculation = await stripe.tax.calculations.create(
      buildTaxCalculationParams(input),
      {
        idempotencyKey: input.idempotencyKey,
        apiVersion: STRIPE_API_VERSION,
      },
    );
    const taxCents = Math.max(
      0,
      Math.round(calculation.tax_amount_exclusive ?? 0),
    );

    if (!calculation.id) {
      throw new Error("Stripe Tax did not return a calculation id.");
    }

    return { taxCents, calculationId: calculation.id };
  },

  async createTransaction(input) {
    if (!stripe) {
      throw new Error("Stripe is not configured.");
    }

    const transaction = await stripe.tax.transactions.createFromCalculation(
      {
        calculation: input.calculationId,
        reference: input.reference,
        ...(input.metadata ? { metadata: input.metadata } : {}),
      },
      {
        idempotencyKey: input.idempotencyKey,
        apiVersion: STRIPE_API_VERSION,
      },
    );

    if (!transaction.id) {
      throw new Error("Stripe Tax did not return a transaction id.");
    }

    return { transactionId: transaction.id };
  },

  async createReversal(input) {
    if (!stripe) {
      throw new Error("Stripe is not configured.");
    }

    const params: Stripe.Tax.TransactionCreateReversalParams = {
      mode: input.mode,
      original_transaction: input.originalTransactionId,
      reference: input.reference,
      ...(input.mode === "partial" &&
      typeof input.amountCents === "number" &&
      Number.isFinite(input.amountCents)
        ? { flat_amount: -Math.abs(Math.round(input.amountCents)) }
        : {}),
    };
    const transaction = await stripe.tax.transactions.createReversal(
      params,
      {
        idempotencyKey: input.idempotencyKey,
        apiVersion: STRIPE_API_VERSION,
      },
    );

    if (!transaction.id) {
      throw new Error("Stripe Tax did not return a reversal id.");
    }

    return { transactionId: transaction.id };
  },
};

let activeTaxClient: TaxClient = realStripeTaxClient;

/**
 * Test seam for the Stripe Tax client. Pass null to restore the real client.
 * Production code never calls this.
 */
export function setTaxClientForTests(client: TaxClient | null): void {
  activeTaxClient = client ?? realStripeTaxClient;
}

export function getTaxClient(): TaxClient {
  return activeTaxClient;
}
