import express from "express";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { eq } from "drizzle-orm";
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
  adminUsers,
  auditLog,
  customers,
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
  adminId: "",
  email: "texts-admin@example.com",
  mode: "success" as "success" | "fail21610",
  sent: [] as Array<{ to: string; body: string }>,
}));

vi.mock("../src/middleware/requireAdmin", () => ({
  requireAdmin: (
    req: Record<string, unknown>,
    _res: unknown,
    next: () => void,
  ) => {
    req.admin = {
      id: state.adminId,
      role: "owner",
      email: state.email,
      name: "Texts Admin",
    };
    next();
  },
}));

vi.mock("../src/lib/smsSender", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../src/lib/smsSender")>();

  return {
    ...actual,
    getSmsSender: () => ({
      name: "fake",
      async send(message: { to: string; body: string }) {
        state.sent.push(message);

        if (state.mode === "fail21610") {
          throw Object.assign(new Error("opted out"), { code: 21610 });
        }

        return { providerMessageId: "SM_db_test" };
      },
    }),
  };
});

const describeWithDatabase = TEST_DATABASE_URL ? describe : describe.skip;

let server: Server | null = null;
let baseUrl = "";
let client: ReturnType<typeof postgres> | null = null;
let database: ReturnType<typeof drizzle> | null = null;
let orderId = "";
let orderNumber = "";
let customerId = "";
let adminId = "";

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

  const suffix = `${Date.now().toString(36)}-${Math.random()
    .toString(36)
    .slice(2, 8)}`;
  const [admin] = await database
    .insert(adminUsers)
    .values({
      email: `texts-admin-${suffix}@example.com`,
      name: "Texts Admin",
      role: "owner",
    })
    .returning({ id: adminUsers.id });

  adminId = admin.id;
  state.adminId = admin.id;
  state.email = `texts-admin-${suffix}@example.com`;

  const [customer] = await database
    .insert(customers)
    .values({
      email: `texts-customer-${suffix}@example.com`,
      name: "Texts Customer",
      phone: `+1202555${String(
        Math.floor(Math.random() * 9000) + 1000,
      )}`,
      smsOptIn: true,
      smsOptInAt: new Date("2026-12-01T10:00:00.000Z"),
    })
    .returning({ id: customers.id, phone: customers.phone });

  customerId = customer.id;

  const [order] = await database
    .insert(orders)
    .values({
      customerId: customer.id,
      email: "texts-customer@example.com",
      status: "paid",
      shippingName: "Texts Customer",
      shippingPhone: "+12025550100",
      subtotalCents: 10000,
      totalCents: 10000,
    })
    .returning({ id: orders.id, orderNumber: orders.orderNumber });

  orderId = order.id;
  orderNumber = order.orderNumber;
});

afterAll(async () => {
  if (database) {
    await database
      .delete(auditLog)
      .where(eq(auditLog.entityId, orderId));
    await database.delete(orders).where(eq(orders.id, orderId));
    await database.delete(customers).where(eq(customers.id, customerId));
    await database
      .delete(adminUsers)
      .where(eq(adminUsers.id, adminId));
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

async function sendText(event: string) {
  return fetch(
    `${baseUrl}/admin/orders/${encodeURIComponent(
      orderNumber,
    )}/delivery-texts/${event}`,
    { method: "POST" },
  );
}

describeWithDatabase("order delivery texts persistence", () => {
  it("records sent, failed opt-out, retry, and duplicate prevention in Postgres", async () => {
    if (!database) {
      throw new Error("Test database is not configured.");
    }

    const first = await sendText("ready_for_delivery");

    expect(first.status).toBe(200);
    expect(await first.json()).toMatchObject({
      status: "sent",
      sent: true,
      error: null,
    });

    const [afterSent] = await database
      .select({
        status: orders.readyForDeliveryTextStatus,
        at: orders.readyForDeliveryTextAt,
        error: orders.readyForDeliveryTextError,
      })
      .from(orders)
      .where(eq(orders.id, orderId));

    expect(afterSent.status).toBe("sent");
    expect(afterSent.at).toBeInstanceOf(Date);
    expect(afterSent.error).toBeNull();

    state.mode = "fail21610";

    const failed = await sendText("out_for_delivery");

    expect(failed.status).toBe(200);
    expect(await failed.json()).toMatchObject({
      status: "failed",
      sent: false,
      error: "customer has opted out",
    });

    const [afterFailed] = await database
      .select({
        status: orders.outForDeliveryTextStatus,
        at: orders.outForDeliveryTextAt,
        error: orders.outForDeliveryTextError,
      })
      .from(orders)
      .where(eq(orders.id, orderId));

    expect(afterFailed.status).toBe("failed");
    expect(afterFailed.at).toBeInstanceOf(Date);
    expect(afterFailed.error).toBe("customer has opted out");

    state.mode = "success";

    const retried = await sendText("out_for_delivery");

    expect(retried.status).toBe(200);
    expect(await retried.json()).toMatchObject({
      status: "sent",
      sent: true,
      error: null,
    });

    const duplicate = await sendText("out_for_delivery");

    expect(duplicate.status).toBe(409);
    expect(await duplicate.json()).toMatchObject({
      error: "This text was already sent for this order.",
    });
    expect(state.sent).toHaveLength(3);

    const [customer] = await database
      .select({ phone: customers.phone })
      .from(customers)
      .where(eq(customers.id, customerId));

    expect(state.sent[0].to).toBe(customer.phone);
  });
});
