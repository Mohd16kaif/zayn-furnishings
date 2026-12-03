import express from "express";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { eq, inArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import {
  afterAll,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import {
  deliveries,
  deliveryIssues,
  orders,
} from "../src/db/schema";

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;

if (TEST_DATABASE_URL) {
  process.env.DATABASE_URL = TEST_DATABASE_URL;
  process.env.DATABASE_SSL = "disable";
  process.env.APP_ENV = "development";
  process.env.NODE_ENV = "test";
}

const state = vi.hoisted(() => ({
  role: "owner" as "owner" | "staff",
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
let orderNumberA = "";
let orderNumberB = "";
const createdOrderIds: string[] = [];

beforeAll(async () => {
  if (!TEST_DATABASE_URL) {
    return;
  }

  const { adminOrdersRouter } = await import("../src/routes/adminOrders");

  const app = express();
  app.use(express.json());
  app.use("/admin", adminOrdersRouter);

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

  const base = 900000 + Math.floor(Math.random() * 90000);
  orderNumberA = `ZF-${base}`;
  orderNumberB = `ZF-${base + 1}`;

  const inserted = await database
    .insert(orders)
    .values([
      {
        orderNumber: orderNumberA,
        email: "search.customer@example.com",
        status: "paid",
        shippingName: "Search Customer",
        shippingPhone: "+1 (212) 555-0199",
        subtotalCents: 1000,
        totalCents: 1000,
      },
      {
        orderNumber: orderNumberB,
        email: "other.person@example.com",
        status: "paid",
        shippingName: "Other Person",
        shippingPhone: "+1 (415) 555-0100",
        subtotalCents: 2000,
        totalCents: 2000,
      },
    ])
    .returning({ id: orders.id });

  createdOrderIds.push(...inserted.map((row) => row.id));
});

afterAll(async () => {
  if (database && createdOrderIds.length > 0) {
    await database
      .delete(orders)
      .where(inArray(orders.id, createdOrderIds));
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

async function listOrders(params: Record<string, string>) {
  const search = new URLSearchParams({ page_size: "10", ...params });
  const response = await fetch(`${baseUrl}/admin/orders?${search}`);
  const body = await response.json();

  return { response, body };
}

async function searchOrders(query: string) {
  return listOrders({ q: query });
}

describeWithDatabase("admin order search", () => {
  it("finds an order by its full order number or just the digits", async () => {
    const full = await searchOrders(orderNumberA);
    const digits = await searchOrders(orderNumberA.slice(3));

    expect(full.response.status).toBe(200);
    expect(full.body.items).toHaveLength(1);
    expect(full.body.items[0].order_number).toBe(orderNumberA);
    expect(digits.body.items).toHaveLength(1);
    expect(digits.body.items[0].order_number).toBe(orderNumberA);
  });

  it("matches customer name and email case-insensitively", async () => {
    const name = await searchOrders("SEARCH CUSTOMER");
    const partialName = await searchOrders("customer");
    const email = await searchOrders("search.customer@example.com");

    expect(name.body.items).toHaveLength(1);
    expect(name.body.items[0].order_number).toBe(orderNumberA);
    expect(partialName.body.items).toHaveLength(1);
    expect(email.body.items).toHaveLength(1);
    expect(email.body.items[0].order_number).toBe(orderNumberA);
  });

  it("normalises phone formats and matches the last four digits", async () => {
    const formatted = await searchOrders("+1 (212) 555-0199");
    const lastFour = await searchOrders("0199");
    const otherPhone = await searchOrders("0100");

    expect(formatted.body.items).toHaveLength(1);
    expect(formatted.body.items[0].order_number).toBe(orderNumberA);
    expect(lastFour.body.items).toHaveLength(1);
    expect(lastFour.body.items[0].order_number).toBe(orderNumberA);
    expect(otherPhone.body.items).toHaveLength(1);
    expect(otherPhone.body.items[0].order_number).toBe(orderNumberB);
  });

  it("does not run the phone match for fewer than four digits", async () => {
    const result = await searchOrders("019");

    expect(result.response.status).toBe(200);
    expect(result.body.items).toHaveLength(0);
  });

  it("returns an empty list when nothing matches", async () => {
    const result = await searchOrders("no-such-order-here");

    expect(result.response.status).toBe(200);
    expect(result.body.items).toEqual([]);
    expect(result.body.pagination.total).toBe(0);
  });

  it("treats injection-looking input and wildcards as literal text", async () => {
    for (const query of [
      "' OR 1=1 --",
      "%",
      "_",
      "\\",
      "%%' OR '1'='1",
    ]) {
      const result = await searchOrders(query);

      expect(result.response.status, query).toBe(200);
      expect(result.body.items, query).toEqual([]);
    }
  });

  it("filters orders for every needs-attention link", async () => {
    if (!database) {
      throw new Error("Test database is not configured.");
    }

    const now = Date.now();
    const suffix = `${now}-${Math.random().toString(36).slice(2, 8)}`;
    const insertOrder = async (
      values: Partial<typeof orders.$inferInsert>,
    ) => {
      const [row] = await database!
        .insert(orders)
        .values({
          email: `attention-${suffix}-${Math.random()
            .toString(36)
            .slice(2, 8)}@example.com`,
          status: "paid",
          subtotalCents: 1000,
          totalCents: 1000,
          ...values,
        })
        .returning({ id: orders.id, orderNumber: orders.orderNumber });

      createdOrderIds.push(row.id);

      return row;
    };

    const [orderA] = await database
      .select({ id: orders.id })
      .from(orders)
      .where(eq(orders.orderNumber, orderNumberA))
      .limit(1);
    const [orderB] = await database
      .select({ id: orders.id })
      .from(orders)
      .where(eq(orders.orderNumber, orderNumberB))
      .limit(1);

    await database.insert(deliveries).values({
      orderId: orderB.id,
      status: "scheduled",
      scheduledDate: "2030-06-01",
    });
    await database.insert(deliveryIssues).values({
      orderId: orderA.id,
      type: "late",
      description: "Open attention issue",
      resolution: "not_decided",
      status: "open",
    });

    const oldPending = await insertOrder({
      status: "pending",
      createdAt: new Date(now - 25 * 60 * 60 * 1000),
    });
    const recentPending = await insertOrder({
      status: "pending",
      createdAt: new Date(now - 60 * 60 * 1000),
    });
    const taxMissing = await insertOrder({
      stripeTaxCalculationId: "calc_attention_missing",
      stripeTaxTransactionId: null,
    });
    const taxDone = await insertOrder({
      stripeTaxCalculationId: "calc_attention_done",
      stripeTaxTransactionId: "tax_txn_attention_done",
    });

    const unscheduled = await listOrders({
      attention: "deliveries_unscheduled",
    });
    const stale = await listOrders({ attention: "stale_pending" });
    const issues = await listOrders({ attention: "delivery_issue" });
    const tax = await listOrders({ attention: "tax_pending" });

    const numbers = (body: { items: Array<{ order_number: string }> }) =>
      body.items.map((item) => item.order_number);

    expect(numbers(unscheduled.body)).toContain(orderNumberA);
    expect(numbers(unscheduled.body)).not.toContain(orderNumberB);

    expect(numbers(stale.body)).toContain(oldPending.orderNumber);
    expect(numbers(stale.body)).not.toContain(recentPending.orderNumber);

    expect(numbers(issues.body)).toContain(orderNumberA);
    expect(numbers(issues.body)).not.toContain(orderNumberB);

    expect(numbers(tax.body)).toContain(taxMissing.orderNumber);
    expect(numbers(tax.body)).not.toContain(taxDone.orderNumber);
    expect(numbers(tax.body)).not.toContain(orderNumberA);
  });
});
