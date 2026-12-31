import express from "express";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createFakeRefundDb,
  createFakeRefundState,
  type FakeRefundState,
} from "./helpers/fakeRefundDb";

const mock = vi.hoisted(() => ({
  db: null as unknown,
  mode: "success" as "success" | "fail21610" | "failOther",
  disabled: false,
  sent: [] as Array<{ to: string; body: string }>,
}));

vi.mock("../src/middleware/requireAdmin", () => ({
  requireAdmin: (
    req: Record<string, unknown>,
    _res: unknown,
    next: () => void,
  ) => {
    req.admin = {
      id: "admin-1",
      role: "owner",
      email: "owner@example.com",
      name: "Owner",
    };
    next();
  },
}));

vi.mock("../src/db/client", () => ({
  get db() {
    return mock.db;
  },
  connection: null,
}));

vi.mock("../src/lib/smsSender", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../src/lib/smsSender")>();

  return {
    ...actual,
    getSmsSender: () =>
      mock.disabled
        ? null
        : {
            name: "fake",
            async send(message: { to: string; body: string }) {
              mock.sent.push(message);

              if (mock.mode === "fail21610") {
                throw Object.assign(new Error("opted out"), {
                  code: 21610,
                });
              }

              if (mock.mode === "failOther") {
                throw Object.assign(new Error("rejected"), {
                  code: 30007,
                });
              }

              return { providerMessageId: "SM_test_1" };
            },
          },
  };
});

import { adminOrdersRouter } from "../src/routes/adminOrders";

const ORDER_NUMBER = "ZF-100013";

function orderRow(overrides: Record<string, unknown> = {}) {
  return {
    id: "order-1",
    orderNumber: ORDER_NUMBER,
    customerId: "customer-1",
    email: "customer@example.com",
    status: "paid",
    subtotalCents: 10000,
    discountCents: 0,
    deliveryFeeCents: 0,
    taxCents: 0,
    totalCents: 10000,
    shippingName: "Jordan Lee",
    shippingLine1: "1 Main St",
    shippingLine2: null,
    shippingCity: "Washington",
    shippingState: "DC",
    shippingZip: "20001",
    shippingPhone: "+12025550100",
    internalNotes: null,
    createdAt: new Date("2026-11-13T10:00:00.000Z"),
    updatedAt: new Date("2026-11-13T10:00:00.000Z"),
    ...overrides,
  };
}

function customerRow(overrides: Record<string, unknown> = {}) {
  return {
    id: "customer-1",
    email: "customer@example.com",
    name: "Jordan Lee",
    phone: "+14155550123",
    smsOptIn: true,
    smsOptInAt: new Date("2026-11-13T09:00:00.000Z"),
    ...overrides,
  };
}

let server: Server;
let baseUrl: string;
let state: FakeRefundState;

beforeEach(async () => {
  mock.mode = "success";
  mock.disabled = false;
  mock.sent.length = 0;
  state = createFakeRefundState({
    orders: [orderRow()],
    customers: [customerRow()],
    deliveries: [],
  });
  mock.db = createFakeRefundDb(state);
  vi.spyOn(console, "error").mockImplementation(() => {});

  const app = express();
  app.use(express.json());
  app.use("/admin", adminOrdersRouter);

  server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => {
    server.once("listening", () => resolve());
  });
  const address = server.address() as AddressInfo;
  baseUrl = `http://127.0.0.1:${address.port}`;
});

afterEach(async () => {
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

async function sendText(event: string) {
  return fetch(
    `${baseUrl}/admin/orders/${ORDER_NUMBER}/delivery-texts/${event}`,
    { method: "POST" },
  );
}

describe("POST delivery texts", () => {
  it("sends the ready text to the consent phone and records the result", async () => {
    const response = await sendText("ready_for_delivery");

    expect(response.status).toBe(200);

    const body = await response.json();

    expect(body).toMatchObject({
      order_number: ORDER_NUMBER,
      event: "ready_for_delivery",
      status: "sent",
      sent: true,
      error: null,
    });
    expect(mock.sent).toEqual([
      {
        to: "+14155550123",
        body: "K&M Furniture Gallery: your order ZF-100013 is ready for delivery. We will contact you to arrange it. Reply STOP to opt out, HELP for help.",
      },
    ]);
    expect(state.orders[0]).toMatchObject({
      status: "paid",
      readyForDeliveryTextStatus: "sent",
      readyForDeliveryTextError: null,
    });
    expect(state.orders[0].readyForDeliveryTextAt).toBeInstanceOf(Date);
    expect(
      state.audits.some(
        (audit) =>
          audit.action === "order.delivery_text_sent" &&
          (audit.details as { event?: string }).event ===
            "ready_for_delivery",
      ),
    ).toBe(true);
  });

  it("sends the out-for-delivery text and records it on the order detail", async () => {
    const response = await sendText("out_for_delivery");

    expect(response.status).toBe(200);
    expect(mock.sent).toEqual([
      {
        to: "+14155550123",
        body: "K&M Furniture Gallery: your order ZF-100013 is out for delivery today. Reply STOP to opt out, HELP for help.",
      },
    ]);

    const detail = await fetch(
      `${baseUrl}/admin/orders/${ORDER_NUMBER}`,
    );
    const detailBody = await detail.json();

    expect(detailBody.customer.sms_phone).toBe("+14155550123");
    expect(detailBody.delivery_texts.out_for_delivery).toMatchObject({
      status: "sent",
      error: null,
    });
    expect(detailBody.delivery_texts.ready_for_delivery).toMatchObject({
      status: null,
      at: null,
      error: null,
    });
  });

  it("skips when the customer did not tick consent and explains why", async () => {
    state.customers[0].smsOptIn = false;

    const response = await sendText("ready_for_delivery");

    expect(response.status).toBe(200);

    const body = await response.json();

    expect(body).toMatchObject({
      status: "skipped",
      sent: false,
    });
    expect(body.error).toContain("did not tick delivery-text consent");
    expect(mock.sent).toHaveLength(0);
    expect(state.orders[0]).toMatchObject({
      readyForDeliveryTextStatus: "skipped",
      readyForDeliveryTextError: body.error,
    });
  });

  it("skips when the consent phone is missing or invalid", async () => {
    state.customers[0].phone = "not-a-phone";

    const response = await sendText("out_for_delivery");

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      status: "skipped",
      sent: false,
      error: "The consent phone number is not a valid US number.",
    });
    expect(mock.sent).toHaveLength(0);
  });

  it("skips when no customer consent record is linked", async () => {
    state.orders[0].customerId = null;

    const response = await sendText("ready_for_delivery");

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      status: "skipped",
      sent: false,
      error: "No customer record is linked to this order.",
    });
    expect(mock.sent).toHaveLength(0);
  });

  it("never sends the same text twice for one order", async () => {
    const first = await sendText("ready_for_delivery");

    expect(first.status).toBe(200);

    const second = await sendText("ready_for_delivery");

    expect(second.status).toBe(409);
    expect(await second.json()).toMatchObject({
      error: "This text was already sent for this order.",
    });
    expect(mock.sent).toHaveLength(1);
  });

  it("maps error 21610 to customer has opted out and allows a later retry", async () => {
    mock.mode = "fail21610";

    const failed = await sendText("out_for_delivery");

    expect(failed.status).toBe(200);
    expect(await failed.json()).toMatchObject({
      status: "failed",
      sent: false,
      error: "customer has opted out",
    });
    expect(state.orders[0]).toMatchObject({
      status: "paid",
      outForDeliveryTextStatus: "failed",
      outForDeliveryTextError: "customer has opted out",
    });
    expect(mock.sent).toHaveLength(1);

    mock.mode = "success";

    const retried = await sendText("out_for_delivery");

    expect(retried.status).toBe(200);
    expect(await retried.json()).toMatchObject({
      status: "sent",
      sent: true,
      error: null,
    });
    expect(state.orders[0]).toMatchObject({
      outForDeliveryTextStatus: "sent",
      outForDeliveryTextError: null,
    });
    expect(mock.sent).toHaveLength(2);

    const third = await sendText("out_for_delivery");

    expect(third.status).toBe(409);
    expect(mock.sent).toHaveLength(2);
  });

  it("records other provider failures without breaking the order and allows retry", async () => {
    mock.mode = "failOther";

    const failed = await sendText("ready_for_delivery");
    const body = await failed.json();

    expect(failed.status).toBe(200);
    expect(body).toMatchObject({
      status: "failed",
      sent: false,
      error: "Text could not be sent (error 30007).",
    });
    expect(state.orders[0].status).toBe("paid");
    expect(state.orders[0].readyForDeliveryTextStatus).toBe("failed");
    expect(mock.sent).toHaveLength(1);

    mock.mode = "success";

    expect((await sendText("ready_for_delivery")).status).toBe(200);
    expect(state.orders[0].readyForDeliveryTextStatus).toBe("sent");
    expect(mock.sent).toHaveLength(2);
  });

  it("skips and records when messaging is not configured", async () => {
    mock.disabled = true;

    const response = await sendText("ready_for_delivery");

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      status: "skipped",
      sent: false,
      error: "Text messaging is not configured.",
    });
    expect(mock.sent).toHaveLength(0);
    expect(state.orders[0].readyForDeliveryTextStatus).toBe("skipped");
  });

  it("refuses pending, cancelled, and refunded orders", async () => {
    for (const status of [
      "pending",
      "cancelled",
      "refunded",
      "partially_refunded",
    ]) {
      state.orders[0].status = status;

      const response = await sendText("ready_for_delivery");

      expect(response.status, status).toBe(409);
    }

    expect(mock.sent).toHaveLength(0);
  });

  it("rejects unknown text events", async () => {
    const response = await sendText("review_request");

    expect(response.status).toBe(400);
    expect(mock.sent).toHaveLength(0);
  });
});
