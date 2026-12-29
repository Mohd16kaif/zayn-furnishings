import express from "express";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DELIVERY_STATE_RESTRICTION_MESSAGE } from "@zayn/shared";
import { computeOrderIdempotencyFingerprint } from "../src/lib/orderIdempotency";
import {
  createFakeOrderDb,
  createFakeOrderState,
  type FakeOrderState,
} from "./helpers/fakeOrderDb";

const CUSTOMER_A = "11111111-1111-4111-8111-111111111112";
const CUSTOMER_B = "22222222-2222-4222-8222-222222222223";
const PRODUCT_ID = "11111111-1111-4111-8111-111111111111";
const KEY = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

const mock = vi.hoisted(() => ({
  customerId: "11111111-1111-4111-8111-111111111112",
  db: null as unknown,
  createPaymentIntent: vi.fn(),
  retrievePaymentIntent: vi.fn(),
  taxEnabled: false,
  taxCalculate: vi.fn(),
  computeDeliveryQuote: vi.fn(async () => ({
    zone: { id: "zone-1" },
    computation: { feeCents: 0 },
  })),
}));

vi.mock("../src/db/client", () => ({
  get db() {
    return mock.db;
  },
  connection: null,
}));

vi.mock("../src/lib/customerAuth", () => ({
  requireCustomer: (
    req: Record<string, unknown>,
    _res: unknown,
    next: () => void,
  ) => {
    req.customer = { id: mock.customerId };
    next();
  },
}));

vi.mock("../src/lib/storeSettings", () => ({
  readStoreSettings: vi.fn(async () => ({
    store_name: "Test Store",
    phone: "",
    email: "",
    free_delivery_threshold_cents: null,
    show_financing: false,
    store_open: true,
    tax_enabled: mock.taxEnabled,
  })),
}));

vi.mock("../src/lib/deliveryPricing", () => ({
  computeDeliveryQuote: mock.computeDeliveryQuote,
}));

vi.mock("../src/lib/productImages", () => ({
  primaryImagesByProduct: vi.fn(async () => new Map()),
}));

vi.mock("../src/lib/stripe", () => ({
  STRIPE_API_VERSION: "2024-06-20",
  stripe: {
    paymentIntents: {
      create: mock.createPaymentIntent,
      retrieve: mock.retrievePaymentIntent,
    },
  },
}));

import {
  orderCustomerRateLimiter,
  ordersRouter,
} from "../src/routes/orders";
import { setTaxClientForTests } from "../src/lib/stripeTax";

const body = {
  items: [{ product_id: PRODUCT_ID, quantity: 1 }],
  zip: "20001",
  email: "customer@example.com",
  shipping_address: {
    name: "Jordan Lee",
    line1: "1 Main St",
    city: "Washington",
    state: "DC",
    zip: "20001",
  },
};

function deliveryBody(zip: string, state: string) {
  return {
    ...body,
    zip,
    shipping_address: {
      ...body.shipping_address,
      city: "Delivery Test",
      state,
      zip,
    },
  };
}

function fingerprintFor(value = body): string {
  return computeOrderIdempotencyFingerprint({
    items: value.items,
    zip: value.zip,
    email: value.email,
    shipping_address: value.shipping_address,
    discount_code: null,
  });
}

function orderRow(overrides: Record<string, unknown> = {}) {
  return {
    id: "existing-order",
    orderNumber: "ZF-TEST-9001",
    customerId: CUSTOMER_A,
    email: "customer@example.com",
    status: "pending",
    subtotalCents: 1000,
    discountCents: 0,
    deliveryFeeCents: 0,
    taxCents: 0,
    totalCents: 1000,
    discountCode: null,
    stripePaymentIntentId: "pi_existing",
    idempotencyKey: KEY,
    idempotencyFingerprint: fingerprintFor(),
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

let server: Server;
let baseUrl: string;
let state: FakeOrderState;
let ipCounter = 0;

beforeEach(async () => {
  mock.customerId = CUSTOMER_A;
  orderCustomerRateLimiter.resetKey(`order-customer:${CUSTOMER_A}`);
  orderCustomerRateLimiter.resetKey(`order-customer:${CUSTOMER_B}`);
  mock.createPaymentIntent.mockReset();
  mock.retrievePaymentIntent.mockReset();
  mock.taxEnabled = false;
  mock.taxCalculate.mockReset();
  mock.computeDeliveryQuote.mockReset();
  mock.computeDeliveryQuote.mockResolvedValue({
    zone: { id: "zone-1" },
    computation: { feeCents: 0 },
  });
  setTaxClientForTests({
    calculate: mock.taxCalculate,
    createTransaction: vi.fn(),
    createReversal: vi.fn(),
  });
  mock.createPaymentIntent.mockResolvedValue({
    id: "pi_created",
    client_secret: "secret_created",
  });
  mock.retrievePaymentIntent.mockResolvedValue({
    id: "pi_existing",
    client_secret: "secret_existing",
  });

  state = createFakeOrderState({
    customerId: CUSTOMER_A,
    customers: [
      {
        id: CUSTOMER_A,
        name: "Jordan Lee",
        phone: "+12125550142",
        smsOptIn: false,
        smsOptInAt: null,
      },
      {
        id: CUSTOMER_B,
        name: "Other Customer",
        phone: "+12125550143",
        smsOptIn: false,
        smsOptInAt: null,
      },
    ],
    products: [
      {
        id: PRODUCT_ID,
        name: "Oak Chair",
        slug: "oak-chair",
        sku: "CHAIR-1",
        priceCents: 1000,
        salePriceCents: null,
        stockQty: 5,
        status: "active",
      },
    ],
  });
  mock.db = createFakeOrderDb(state);

  const app = express();
  app.set("trust proxy", true);
  app.use(express.json());
  app.use("/api", ordersRouter);

  server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => {
    server.once("listening", () => resolve());
  });
  const address = server.address() as AddressInfo;
  baseUrl = `http://127.0.0.1:${address.port}`;
});

afterEach(async () => {
  setTaxClientForTests(null);
  vi.restoreAllMocks();
  await new Promise<void>((resolve, reject) => {
    server.close((error) => {
      if (error) {
        reject(error);
      } else {
        resolve();
      }
    });
  });
});

async function postOrder(
  value: unknown = body,
  key: string | null = KEY,
) {
  state.customerId = mock.customerId;
  ipCounter += 1;
  const headers: Record<string, string> = {
    "content-type": "application/json",
    "x-forwarded-for": `203.0.113.${ipCounter}`,
  };

  if (key !== null) {
    headers["idempotency-key"] = key;
  }

  return fetch(`${baseUrl}/api/orders`, {
    method: "POST",
    headers,
    body: JSON.stringify(value),
  });
}

describe("POST /api/orders idempotency", () => {
  it("requires a UUID v4 Idempotency-Key", async () => {
    const missing = await postOrder(body, null);
    const malformed = await postOrder(body, "not-a-uuid");

    expect(missing.status).toBe(400);
    expect(await missing.json()).toEqual({
      error: "A valid Idempotency-Key header is required.",
    });
    expect(malformed.status).toBe(400);
    expect(await malformed.json()).toEqual({
      error: "A valid Idempotency-Key header is required.",
    });
    expect(state.orders).toHaveLength(0);
    expect(mock.createPaymentIntent).not.toHaveBeenCalled();
  });

  it("creates exactly one order and one PaymentIntent on the first request", async () => {
    const response = await postOrder();
    const responseBody = await response.json();

    expect(response.status).toBe(201);
    expect(response.headers.get("idempotent-replayed")).toBeNull();
    expect(responseBody).toMatchObject({
      order_number: "ZF-TEST-1",
      client_secret: "secret_created",
      total_cents: 1000,
    });
    expect(state.orders).toHaveLength(1);
    expect(state.orderItems).toHaveLength(1);
    expect(state.deliveries).toHaveLength(1);
    expect(state.orders[0]).toMatchObject({
      idempotencyKey: KEY,
      idempotencyFingerprint: fingerprintFor(),
      stripePaymentIntentId: "pi_created",
    });
    expect(mock.createPaymentIntent).toHaveBeenCalledTimes(1);
    expect(mock.retrievePaymentIntent).not.toHaveBeenCalled();
  });

  it("replays the same order without inserting or creating another PaymentIntent", async () => {
    const first = await postOrder();
    const firstBody = await first.json();
    const second = await postOrder();
    const secondBody = await second.json();

    expect(first.status).toBe(201);
    expect(second.status).toBe(200);
    expect(second.headers.get("idempotent-replayed")).toBe("true");
    expect(secondBody.order_number).toBe(firstBody.order_number);
    expect(secondBody.total_cents).toBe(firstBody.total_cents);
    expect(secondBody.client_secret).toBe("secret_existing");
    expect(state.orders).toHaveLength(1);
    expect(state.orderItems).toHaveLength(1);
    expect(state.deliveries).toHaveLength(1);
    expect(mock.createPaymentIntent).toHaveBeenCalledTimes(1);
    expect(mock.retrievePaymentIntent).toHaveBeenCalledTimes(1);
    expect(mock.retrievePaymentIntent).toHaveBeenCalledWith("pi_created");
  });

  it("rejects a changed fingerprint with 422 and creates nothing", async () => {
    await postOrder();
    const changed = {
      ...body,
      items: [{ product_id: PRODUCT_ID, quantity: 2 }],
    };
    const response = await postOrder(changed);

    expect(response.status).toBe(422);
    expect(await response.json()).toEqual({
      error: "This checkout changed. Please try again.",
    });
    expect(state.orders).toHaveLength(1);
    expect(mock.createPaymentIntent).toHaveBeenCalledTimes(1);
  });

  it.each(["paid", "processing", "cancelled", "refunded"])(
    "returns 409 without a client secret for a %s order",
    async (status) => {
      state.orders.push(orderRow({ status }));

      const response = await postOrder();
      const responseBody = await response.json();

      expect(response.status).toBe(409);
      expect(responseBody).toEqual({
        error: "This order can no longer be paid. Order ZF-TEST-9001.",
        order_number: "ZF-TEST-9001",
      });
      expect(responseBody).not.toHaveProperty("client_secret");
      expect(mock.retrievePaymentIntent).not.toHaveBeenCalled();
      expect(mock.createPaymentIntent).not.toHaveBeenCalled();
    },
  );

  it("returns 502 when the existing PaymentIntent cannot be retrieved and creates nothing", async () => {
    state.orders.push(orderRow());
    mock.retrievePaymentIntent.mockRejectedValueOnce(
      new Error("Stripe retrieval failed"),
    );

    const response = await postOrder();
    const responseBody = await response.json();

    expect(response.status).toBe(502);
    expect(responseBody).toEqual({
      error: "We could not reload your existing payment. Please try again.",
      order_number: "ZF-TEST-9001",
    });
    expect(responseBody).not.toHaveProperty("client_secret");
    expect(state.orders).toHaveLength(1);
    expect(mock.createPaymentIntent).not.toHaveBeenCalled();
  });

  it("frees the key when Stripe fails and allows a fresh order with the same key", async () => {
    mock.createPaymentIntent
      .mockRejectedValueOnce(new Error("Stripe unavailable"))
      .mockResolvedValueOnce({
        id: "pi_retry",
        client_secret: "secret_retry",
      });
    vi.spyOn(console, "error").mockImplementation(() => {});

    const failed = await postOrder();
    expect(failed.status).toBe(502);
    expect(state.orders).toHaveLength(1);
    expect(state.orders[0]).toMatchObject({
      status: "cancelled",
      idempotencyKey: null,
      idempotencyFingerprint: fingerprintFor(),
    });

    const retry = await postOrder();
    const retryBody = await retry.json();

    expect(retry.status).toBe(201);
    expect(retry.headers.get("idempotent-replayed")).toBeNull();
    expect(retryBody).toMatchObject({
      order_number: "ZF-TEST-2",
      client_secret: "secret_retry",
      total_cents: 1000,
    });
    expect(state.orders).toHaveLength(2);
    expect(state.orders[1]).toMatchObject({
      status: "pending",
      idempotencyKey: KEY,
      stripePaymentIntentId: "pi_retry",
    });
    expect(mock.createPaymentIntent).toHaveBeenCalledTimes(2);
  });

  it("scopes keys per customer and never replays another customer's order", async () => {
    state.orders.push(orderRow());
    mock.customerId = CUSTOMER_B;

    const response = await postOrder();
    const responseBody = await response.json();

    expect(response.status).toBe(201);
    expect(response.headers.get("idempotent-replayed")).toBeNull();
    expect(responseBody.order_number).toBe("ZF-TEST-1");
    expect(responseBody.order_number).not.toBe("ZF-TEST-9001");
    expect(responseBody.client_secret).toBe("secret_created");
    expect(state.orders).toHaveLength(2);
    expect(state.orders[0].customerId).toBe(CUSTOMER_A);
    expect(state.orders[1].customerId).toBe(CUSTOMER_B);
    expect(mock.createPaymentIntent).toHaveBeenCalledTimes(1);
    expect(mock.retrievePaymentIntent).not.toHaveBeenCalled();
  });
});

describe("POST /api/orders SMS consent", () => {
  it("sets sms_opt_in and sms_opt_in_at when the box is ticked", async () => {
    const response = await postOrder({ ...body, sms_opt_in: true });

    expect(response.status).toBe(201);
    const customer = state.customers.find((row) => row.id === CUSTOMER_A);
    expect(customer?.smsOptIn).toBe(true);
    expect(customer?.smsOptInAt).toBeInstanceOf(Date);
  });

  it("leaves the consent fields untouched when the box is not ticked", async () => {
    const response = await postOrder({ ...body, sms_opt_in: false });

    expect(response.status).toBe(201);
    const customer = state.customers.find((row) => row.id === CUSTOMER_A);
    expect(customer?.smsOptIn).toBe(false);
    expect(customer?.smsOptInAt).toBeNull();
  });

  it("does not clear an existing opt-in when the box is unticked", async () => {
    const existingDate = new Date("2026-12-01T00:00:00.000Z");
    const customer = state.customers.find((row) => row.id === CUSTOMER_A);
    customer!.smsOptIn = true;
    customer!.smsOptInAt = existingDate;

    const response = await postOrder({ ...body, sms_opt_in: false });

    expect(response.status).toBe(201);
    expect(customer?.smsOptIn).toBe(true);
    expect(customer?.smsOptInAt).toBe(existingDate);
  });
});

describe("POST /api/orders duplicate product quantity cap", () => {
  it("rejects duplicate product lines whose combined quantity exceeds the cap", async () => {
    state.products[0].stockQty = 50;

    const response = await postOrder({
      ...body,
      items: [
        { product_id: PRODUCT_ID, quantity: 6 },
        { product_id: PRODUCT_ID, quantity: 5 },
      ],
    });
    const responseBody = await response.json();

    expect(response.status).toBe(400);
    expect(responseBody).toEqual({
      error: "Please check the highlighted fields.",
      fields: { items: "Quantity cannot exceed 10 per item." },
    });
    expect(state.orders).toHaveLength(0);
    expect(mock.createPaymentIntent).not.toHaveBeenCalled();
  });
});

describe("POST /api/orders made-to-order stock", () => {
  it("accepts a made-to-order product at zero stock", async () => {
    state.products[0].madeToOrder = true;
    state.products[0].stockQty = 0;

    const response = await postOrder();

    expect(response.status).toBe(201);
    expect(state.orders).toHaveLength(1);
    expect(state.orderItems[0]).toMatchObject({
      productId: PRODUCT_ID,
      quantity: 1,
    });
  });

  it("still rejects a normal product at zero stock", async () => {
    state.products[0].madeToOrder = false;
    state.products[0].stockQty = 0;

    const response = await postOrder();
    const responseBody = await response.json();

    expect(response.status).toBe(409);
    expect(responseBody.unavailable).toEqual([
      {
        product_id: PRODUCT_ID,
        name: "Oak Chair",
        reason: "insufficient_stock",
      },
    ]);
    expect(state.orders).toHaveLength(0);
    expect(mock.createPaymentIntent).not.toHaveBeenCalled();
  });
});

describe("POST /api/orders delivery area", () => {
  it.each([
    ["20001", "DC"],
    ["21201", "MD"],
    ["22201", "VA"],
  ])("accepts a %s ZIP in %s", async (zip, stateCode) => {
    const response = await postOrder(deliveryBody(zip, stateCode));

    expect(response.status).toBe(201);
    expect(stateTableOrders()).toHaveLength(1);
  });

  it.each([
    ["90210", "CA"],
    ["10001", "NY"],
    ["75201", "TX"],
  ])(
    "rejects a %s ZIP in %s before Stripe or an order row",
    async (zip, stateName) => {
      const response = await postOrder(deliveryBody(zip, stateName));
      const responseBody = await response.json();

      expect(response.status).toBe(422);
      expect(responseBody).toEqual({
        error: DELIVERY_STATE_RESTRICTION_MESSAGE,
      });
      expect(stateTableOrders()).toHaveLength(0);
      expect(mock.createPaymentIntent).not.toHaveBeenCalled();
      expect(mock.taxCalculate).not.toHaveBeenCalled();
      expect(mock.computeDeliveryQuote).not.toHaveBeenCalled();
    },
  );

  it("rejects a ZIP that cannot be mapped to a state the same way", async () => {
    const response = await postOrder(deliveryBody("00000", "VA"));
    const responseBody = await response.json();

    expect(response.status).toBe(422);
    expect(responseBody).toEqual({
      error: DELIVERY_STATE_RESTRICTION_MESSAGE,
    });
    expect(stateTableOrders()).toHaveLength(0);
    expect(mock.createPaymentIntent).not.toHaveBeenCalled();
    expect(mock.computeDeliveryQuote).not.toHaveBeenCalled();
  });

  it.each([
    ["20001", "VA"],
    ["21201", "DC"],
    ["22201", "MD"],
  ])(
    "rejects a delivery-area ZIP %s that does not match state %s",
    async (zip, stateCode) => {
      const response = await postOrder(deliveryBody(zip, stateCode));
      const responseBody = await response.json();

      expect(response.status).toBe(400);
      expect(responseBody).toEqual({
        error: "This ZIP code does not match the state you chose.",
      });
      expect(stateTableOrders()).toHaveLength(0);
      expect(mock.createPaymentIntent).not.toHaveBeenCalled();
      expect(mock.computeDeliveryQuote).not.toHaveBeenCalled();
    },
  );

  it("rejects a legacy address payload outside the delivery area", async () => {
    const { shipping_address, ...rest } = body;
    const response = await postOrder({
      ...rest,
      zip: "90210",
      address: {
        ...shipping_address,
        city: "Beverly Hills",
        state: "CA",
        zip: "90210",
      },
    });

    expect(response.status).toBe(422);
    expect(await response.json()).toEqual({
      error: DELIVERY_STATE_RESTRICTION_MESSAGE,
    });
    expect(stateTableOrders()).toHaveLength(0);
    expect(mock.createPaymentIntent).not.toHaveBeenCalled();
  });

  it("rejects top-level legacy address fields outside the delivery area", async () => {
    const { shipping_address, ...rest } = body;
    const response = await postOrder({
      ...rest,
      zip: "10001",
      name: shipping_address.name,
      line1: shipping_address.line1,
      city: "New York",
      state: "NY",
    });

    expect(response.status).toBe(422);
    expect(await response.json()).toEqual({
      error: DELIVERY_STATE_RESTRICTION_MESSAGE,
    });
    expect(stateTableOrders()).toHaveLength(0);
    expect(mock.createPaymentIntent).not.toHaveBeenCalled();
  });
});

function stateTableOrders() {
  return state.orders;
}

describe("POST /api/orders with Stripe Tax", () => {
  it("keeps today's totals and never calls Stripe Tax when tax is off", async () => {
    const response = await postOrder();
    const responseBody = await response.json();

    expect(response.status).toBe(201);
    expect(responseBody.total_cents).toBe(1000);
    expect(responseBody.breakdown.tax_cents).toBe(0);
    expect(mock.taxCalculate).not.toHaveBeenCalled();
    expect(state.orders[0]).toMatchObject({
      taxCents: 0,
      stripeTaxCalculationId: null,
    });
    expect(mock.createPaymentIntent).toHaveBeenCalledWith(
      expect.objectContaining({ amount: 1000 }),
      expect.anything(),
    );
  });

  it("adds tax, stores the calculation and includes it in the PaymentIntent", async () => {
    mock.taxEnabled = true;
    mock.taxCalculate.mockResolvedValue({
      taxCents: 812,
      calculationId: "calc_123",
    });

    const response = await postOrder();
    const responseBody = await response.json();

    expect(response.status).toBe(201);
    expect(responseBody.total_cents).toBe(1812);
    expect(responseBody.breakdown).toMatchObject({
      subtotal_cents: 1000,
      tax_cents: 812,
      total_cents: 1812,
    });
    expect(mock.taxCalculate).toHaveBeenCalledWith(
      expect.objectContaining({
        lineItems: [
          { reference: PRODUCT_ID, amountCents: 1000, quantity: 1 },
        ],
        shippingCents: 0,
        address: expect.objectContaining({ state: "DC", zip: "20001" }),
      }),
    );
    expect(state.orders[0]).toMatchObject({
      taxCents: 812,
      totalCents: 1812,
      stripeTaxCalculationId: "calc_123",
    });
    expect(mock.createPaymentIntent).toHaveBeenCalledWith(
      expect.objectContaining({
        amount: 1812,
        metadata: expect.objectContaining({
          tax_calculation_id: "calc_123",
        }),
      }),
      expect.anything(),
    );
  });

  it("reduces the taxable item amount by the discount and adds delivery as shipping", async () => {
    mock.taxEnabled = true;
    mock.computeDeliveryQuote.mockResolvedValue({
      zone: { id: "zone-ship" },
      computation: { feeCents: 4900 },
    });
    state.discountCodes.push({
      code: "SAVE10",
      type: "percent",
      value: 10,
      minOrderCents: 0,
      startsAt: null,
      endsAt: null,
      usageLimit: null,
      usedCount: 0,
      isActive: true,
    });
    mock.taxCalculate.mockResolvedValue({
      taxCents: 400,
      calculationId: "calc_ship",
    });

    const response = await postOrder({ ...body, discount_code: "SAVE10" });
    const responseBody = await response.json();

    expect(response.status).toBe(201);
    expect(mock.taxCalculate).toHaveBeenCalledWith(
      expect.objectContaining({
        lineItems: [
          { reference: PRODUCT_ID, amountCents: 900, quantity: 1 },
        ],
        shippingCents: 4900,
      }),
    );
    expect(responseBody.breakdown).toMatchObject({
      discount_cents: 100,
      tax_cents: 400,
    });
    expect(responseBody.total_cents).toBe(900 + 4900 + 400);
  });

  it("fails closed and frees the key when Stripe Tax fails", async () => {
    mock.taxEnabled = true;
    mock.taxCalculate
      .mockRejectedValueOnce(new Error("Stripe Tax unavailable"))
      .mockResolvedValueOnce({
        taxCents: 812,
        calculationId: "calc_retry",
      });
    vi.spyOn(console, "error").mockImplementation(() => {});

    const failed = await postOrder();

    expect(failed.status).toBe(502);
    expect(await failed.json()).toEqual({
      error:
        "We could not calculate sales tax for this order. Please try again or contact us.",
    });
    expect(state.orders).toHaveLength(0);
    expect(mock.createPaymentIntent).not.toHaveBeenCalled();

    const retry = await postOrder();

    expect(retry.status).toBe(201);
    expect(state.orders).toHaveLength(1);
    expect(state.orders[0]).toMatchObject({
      taxCents: 812,
      stripeTaxCalculationId: "calc_retry",
    });
  });

  it("reuses the stored tax on replay instead of recalculating", async () => {
    mock.taxEnabled = true;
    mock.taxCalculate.mockResolvedValueOnce({
      taxCents: 812,
      calculationId: "calc_first",
    });

    const first = await postOrder();
    const firstBody = await first.json();
    mock.taxCalculate.mockResolvedValueOnce({
      taxCents: 9999,
      calculationId: "calc_changed",
    });
    const second = await postOrder();
    const secondBody = await second.json();

    expect(second.status).toBe(200);
    expect(second.headers.get("idempotent-replayed")).toBe("true");
    expect(secondBody.total_cents).toBe(firstBody.total_cents);
    expect(secondBody.breakdown.tax_cents).toBe(812);
    expect(mock.taxCalculate).toHaveBeenCalledTimes(1);
  });

  it("ignores client-supplied tax and totals", async () => {
    mock.taxEnabled = true;
    mock.taxCalculate.mockResolvedValue({
      taxCents: 812,
      calculationId: "calc_123",
    });

    const response = await postOrder({
      ...body,
      tax_cents: 1,
      total_cents: 1,
      breakdown: { tax_cents: 1, total_cents: 1 },
    });
    const responseBody = await response.json();

    expect(response.status).toBe(201);
    expect(responseBody.total_cents).toBe(1812);
    expect(responseBody.breakdown.tax_cents).toBe(812);
  });
});
