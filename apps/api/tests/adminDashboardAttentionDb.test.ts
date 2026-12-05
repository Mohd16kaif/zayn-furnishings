import { randomBytes } from "node:crypto";
import express from "express";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { eq, inArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import {
  deliveries,
  deliveryIssues,
  orders,
  products,
  storeSettings,
} from "../src/db/schema";

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;

if (TEST_DATABASE_URL) {
  process.env.DATABASE_URL = TEST_DATABASE_URL;
  process.env.DATABASE_SSL = "disable";
  process.env.APP_ENV = "development";
  process.env.NODE_ENV = "test";
}

const state = vi.hoisted(() => ({
  role: "staff" as "owner" | "staff",
}));

vi.mock("../src/middleware/requireAdmin", () => ({
  requireAdmin: (
    req: Record<string, unknown>,
    _res: unknown,
    next: () => void,
  ) => {
    req.admin = {
      id: "00000000-0000-4000-8000-000000000001",
      role: state.role,
      email: "admin@example.com",
      name: "Admin",
    };
    next();
  },
}));

const describeWithDatabase = TEST_DATABASE_URL ? describe : describe.skip;

type PostgresClient = ReturnType<typeof postgres>;
type Database = ReturnType<typeof drizzle>;

let server: Server | null = null;
let baseUrl = "";
let client: PostgresClient | null = null;
let database: Database | null = null;
let orderIds: string[] = [];
let productIds: string[] = [];

function suffix(): string {
  return `${Date.now().toString(36)}-${randomBytes(3).toString("hex")}`;
}

async function insertOrder(input: {
  status: "pending" | "paid" | "processing" | "delivered";
  createdAt?: Date;
  stripeTaxCalculationId?: string | null;
  stripeTaxTransactionId?: string | null;
}): Promise<{ id: string; orderNumber: string }> {
  if (!database) {
    throw new Error("Test database is not configured.");
  }

  const [row] = await database
    .insert(orders)
    .values({
      email: `attention-${suffix()}@example.com`,
      status: input.status,
      createdAt: input.createdAt,
      subtotalCents: 1000,
      totalCents: 1000,
      stripeTaxCalculationId: input.stripeTaxCalculationId ?? null,
      stripeTaxTransactionId: input.stripeTaxTransactionId ?? null,
    })
    .returning({ id: orders.id, orderNumber: orders.orderNumber });

  orderIds.push(row.id);

  return row;
}

async function scheduleDelivery(orderId: string, scheduledDate: string) {
  if (!database) {
    throw new Error("Test database is not configured.");
  }

  await database.insert(deliveries).values({
    orderId,
    scheduledDate,
    status: "scheduled",
  });
}

async function insertProduct(
  stockQty: number,
  lowStockThreshold: number,
  status: "active" | "draft" | "archived" = "active",
  madeToOrder = false,
): Promise<string> {
  if (!database) {
    throw new Error("Test database is not configured.");
  }

  const value = suffix();
  const [row] = await database
    .insert(products)
    .values({
      name: `Attention product ${value}`,
      slug: `attention-product-${value}`,
      sku: `ATT-${value}`,
      priceCents: 1000,
      stockQty,
      madeToOrder,
      lowStockThreshold,
      status,
    })
    .returning({ id: products.id });

  productIds.push(row.id);

  return row.id;
}

async function insertIssue(
  orderId: string,
  status: "open" | "resolved",
): Promise<void> {
  if (!database) {
    throw new Error("Test database is not configured.");
  }

  await database.insert(deliveryIssues).values({
    orderId,
    type: "damaged",
    description: "Attention test issue",
    resolution: "not_decided",
    status,
  });
}

async function setTaxEnabled(enabled: boolean) {
  if (!database) {
    throw new Error("Test database is not configured.");
  }

  await database
    .insert(storeSettings)
    .values({ key: "tax_enabled", value: enabled })
    .onConflictDoUpdate({
      target: storeSettings.key,
      set: { value: enabled, updatedAt: new Date() },
    });
}

async function getAttention() {
  const response = await fetch(`${baseUrl}/admin/dashboard`);
  const body = await response.json();

  expect(response.status).toBe(200);

  return body.needs_attention as {
    deliveries_unscheduled: number;
    low_or_out_of_stock: number;
    stale_pending_orders: number;
    open_delivery_issues: number;
    tax_enabled: boolean;
    tax_transactions_missing: number;
  };
}

beforeAll(async () => {
  if (!TEST_DATABASE_URL) {
    return;
  }

  const { adminDashboardRouter } = await import(
    "../src/routes/adminDashboard"
  );

  const app = express();
  app.use(express.json());
  app.use("/admin", adminDashboardRouter);

  server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => {
    server!.once("listening", () => resolve());
  });
  const address = server.address() as AddressInfo;
  baseUrl = `http://127.0.0.1:${address.port}`;

  client = postgres(TEST_DATABASE_URL, {
    max: 5,
    prepare: false,
    onnotice: () => {},
  });
  database = drizzle(client);
});

beforeEach(async () => {
  if (!database) {
    return;
  }

  if (orderIds.length > 0) {
    await database.delete(orders).where(inArray(orders.id, orderIds));
  }
  if (productIds.length > 0) {
    await database
      .delete(products)
      .where(inArray(products.id, productIds));
  }
  await database
    .delete(storeSettings)
    .where(eq(storeSettings.key, "tax_enabled"));

  orderIds = [];
  productIds = [];
});

afterAll(async () => {
  if (database) {
    if (orderIds.length > 0) {
      await database.delete(orders).where(inArray(orders.id, orderIds));
    }
    if (productIds.length > 0) {
      await database
        .delete(products)
        .where(inArray(products.id, productIds));
    }
    await database
      .delete(storeSettings)
      .where(eq(storeSettings.key, "tax_enabled"));
  }

  if (server) {
    await new Promise<void>((resolve, reject) => {
      server!.close((error) => {
        if (error) {
          reject(error);
        } else {
          resolve();
        }
      });
    });
  }

  if (client) {
    await client.end();
  }

  const { connection } = await import("../src/db/client");
  await connection?.end();
});

describeWithDatabase("dashboard attention counts", () => {
  it("counts paid and processing orders with no scheduled delivery", async () => {
    const before = await getAttention();
    const paid = await insertOrder({ status: "paid" });
    const processing = await insertOrder({ status: "processing" });
    const scheduled = await insertOrder({ status: "paid" });
    const pending = await insertOrder({ status: "pending" });
    const delivered = await insertOrder({ status: "delivered" });

    await scheduleDelivery(scheduled.id, "2030-06-01");
    void paid;
    void processing;
    void pending;
    void delivered;

    const attention = await getAttention();

    expect(
      attention.deliveries_unscheduled -
        before.deliveries_unscheduled,
    ).toBe(2);
  });

  it("counts active products at or below the low-stock threshold, including zero", async () => {
    const before = await getAttention();

    await insertProduct(0, 2);
    await insertProduct(2, 2);
    await insertProduct(1, 2);
    await insertProduct(3, 2);
    await insertProduct(0, 0, "draft");
    await insertProduct(0, 0, "archived");
    await insertProduct(0, 2, "active", true);
    await insertProduct(1, 2, "active", true);

    const attention = await getAttention();

    expect(
      attention.low_or_out_of_stock - before.low_or_out_of_stock,
    ).toBe(3);
  });

  it("counts only pending orders older than 24 hours", async () => {
    const before = await getAttention();
    const now = Date.now();

    await insertOrder({
      status: "pending",
      createdAt: new Date(now - 25 * 60 * 60 * 1000),
    });
    await insertOrder({
      status: "pending",
      createdAt: new Date(now - 23 * 60 * 60 * 1000),
    });
    await insertOrder({
      status: "paid",
      createdAt: new Date(now - 30 * 60 * 60 * 1000),
    });

    const attention = await getAttention();

    expect(
      attention.stale_pending_orders - before.stale_pending_orders,
    ).toBe(1);
  });

  it("counts only open delivery issues", async () => {
    const before = await getAttention();
    const order = await insertOrder({ status: "paid" });

    await scheduleDelivery(order.id, "2030-06-01");
    await insertIssue(order.id, "open");
    await insertIssue(order.id, "resolved");

    const attention = await getAttention();

    expect(
      attention.open_delivery_issues - before.open_delivery_issues,
    ).toBe(1);
  });

  it("counts missing tax transactions only while tax is enabled", async () => {
    const now = Date.now();

    await setTaxEnabled(true);
    const before = await getAttention();

    await insertOrder({
      status: "paid",
      stripeTaxCalculationId: "calc_paid_missing",
      createdAt: new Date(now),
    });
    await insertOrder({
      status: "processing",
      stripeTaxCalculationId: "calc_processing_missing",
      createdAt: new Date(now),
    });
    await insertOrder({
      status: "paid",
      stripeTaxCalculationId: "calc_with_transaction",
      stripeTaxTransactionId: "tax_txn_present",
      createdAt: new Date(now),
    });
    await insertOrder({
      status: "paid",
      stripeTaxCalculationId: null,
      stripeTaxTransactionId: null,
      createdAt: new Date(now),
    });
    await insertOrder({
      status: "pending",
      stripeTaxCalculationId: "calc_pending",
      createdAt: new Date(now),
    });

    const enabled = await getAttention();

    expect(enabled.tax_enabled).toBe(true);
    expect(
      enabled.tax_transactions_missing -
        before.tax_transactions_missing,
    ).toBe(2);

    await setTaxEnabled(false);
    const disabled = await getAttention();

    expect(disabled.tax_enabled).toBe(false);
    expect(disabled.tax_transactions_missing).toBe(0);
  });
});
