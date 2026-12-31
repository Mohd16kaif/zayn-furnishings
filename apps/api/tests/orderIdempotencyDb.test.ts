import express from "express";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { randomBytes, randomUUID } from "node:crypto";
import { eq, inArray, sql } from "drizzle-orm";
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
  customers,
  deliveries,
  deliveryZones,
  orderItems,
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

const mock = vi.hoisted(() => ({
  createPaymentIntent: vi.fn(),
  retrievePaymentIntent: vi.fn(),
}));

vi.mock("../src/lib/customerAuth", () => ({
  requireCustomer: (
    req: {
      get?: (name: string) => string | undefined;
      customer?: unknown;
    },
    _res: unknown,
    next: () => void,
  ) => {
    req.customer = { id: req.get?.("x-test-customer-id") };
    next();
  },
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

const describeWithDatabase = TEST_DATABASE_URL ? describe : describe.skip;
const KEY = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

let server: Server | null = null;
let baseUrl = "";
let client: ReturnType<typeof postgres> | null = null;
let database: ReturnType<typeof drizzle> | null = null;
let customerId = "";
let productId = "";
let zoneId = "";

beforeAll(async () => {
  if (!TEST_DATABASE_URL) {
    return;
  }

  const { ordersRouter } = await import("../src/routes/orders");

  const app = express();
  app.set("trust proxy", true);
  app.use(express.json());
  app.use("/api", ordersRouter);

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

  const suffix = `${Date.now().toString(36)}-${randomBytes(3).toString("hex")}`;
  const [customer] = await database
    .insert(customers)
    .values({
      phone: `+1212555${String(Math.floor(Math.random() * 9000) + 1000)}`,
      name: "Idempotency Test",
    })
    .returning({ id: customers.id });
  customerId = customer.id;

  const [product] = await database
    .insert(products)
    .values({
      name: `Idempotency Chair ${suffix}`,
      slug: `idempotency-chair-${suffix}`,
      sku: `IDEM-${suffix}`,
      priceCents: 1000,
      stockQty: 50,
      status: "active",
    })
    .returning({ id: products.id });
  productId = product.id;

  const [zone] = await database
    .insert(deliveryZones)
    .values({
      name: `Idempotency zone ${suffix}`,
      zipStart: "20001",
      zipEnd: "20001",
      feeCents: 0,
      freeOverCents: null,
      isActive: true,
    })
    .returning({ id: deliveryZones.id });
  zoneId = zone.id;
});

afterAll(async () => {
  if (database && client) {
    if (customerId) {
      const orderRows = await database
        .select({ id: orders.id })
        .from(orders)
        .where(eq(orders.customerId, customerId));

      if (orderRows.length > 0) {
        await database.delete(orders).where(
          inArray(
            orders.id,
            orderRows.map((row) => row.id),
          ),
        );
      }
    }

    if (productId) {
      await database.delete(products).where(eq(products.id, productId));
    }
    if (zoneId) {
      await database.delete(deliveryZones).where(eq(deliveryZones.id, zoneId));
    }
    await database
      .delete(storeSettings)
      .where(inArray(storeSettings.key, ["delivery_fee_cents", "free_delivery_threshold_cents"]));
    if (customerId) {
      await database.delete(customers).where(eq(customers.id, customerId));
    }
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

  mock.createPaymentIntent.mockReset();
  mock.retrievePaymentIntent.mockReset();
});

describeWithDatabase("order idempotency database behavior", () => {
  it(
    "creates one order, one item set, one delivery and one PaymentIntent for five concurrent identical requests",
    async () => {
      if (!database || !client) {
        throw new Error("Test database is not configured.");
      }

      let sequence = 0;
      mock.createPaymentIntent.mockImplementation(async () => {
        sequence += 1;
        return {
          id: `pi_concurrent_${sequence}`,
          client_secret: `secret_concurrent_${sequence}`,
        };
      });
      mock.retrievePaymentIntent.mockImplementation(
        async (paymentIntentId: string) => ({
          id: paymentIntentId,
          client_secret: `secret_${paymentIntentId}`,
        }),
      );

      const indexRows = await client.unsafe<{ indexname: string }[]>(
        `select indexname from pg_indexes
          where schemaname = 'public'
            and tablename = 'orders'
            and indexname = 'orders_customer_id_idempotency_key_unique'`,
      );
      expect(indexRows).toHaveLength(1);

      const responses = await Promise.all(
        Array.from({ length: 5 }, () =>
          fetch(`${baseUrl}/api/orders`, {
            method: "POST",
            headers: {
              "content-type": "application/json",
              "idempotency-key": KEY,
              "x-test-customer-id": customerId,
            },
            body: JSON.stringify({
              items: [{ product_id: productId, quantity: 1 }],
              zip: "20001",
              email: "idempotency@example.com",
              shipping_address: {
                name: "Idempotency Test",
                line1: "1 Main St",
                city: "Washington",
                state: "DC",
                zip: "20001",
              },
            }),
          }),
        ),
      );
      const bodies = await Promise.all(
        responses.map((response) => response.json()),
      );
      const created = responses.filter((response) => response.status === 201);
      const replayed = responses.filter((response) => response.status === 200);

      expect(created).toHaveLength(1);
      expect(replayed).toHaveLength(4);
      expect(
        replayed.every(
          (response) =>
            response.headers.get("idempotent-replayed") === "true",
        ),
      ).toBe(true);
      expect(new Set(bodies.map((body) => body.order_number)).size).toBe(1);
      expect(mock.createPaymentIntent).toHaveBeenCalledTimes(1);

      const orderRows = await database
        .select()
        .from(orders)
        .where(eq(orders.customerId, customerId));
      expect(orderRows).toHaveLength(1);
      expect(orderRows[0]).toMatchObject({
        status: "pending",
        idempotencyKey: KEY,
      });

      const [itemCount] = await database
        .select({ value: sql<number>`count(*)` })
        .from(orderItems)
        .where(eq(orderItems.orderId, orderRows[0].id));
      const [deliveryCount] = await database
        .select({ value: sql<number>`count(*)` })
        .from(deliveries)
        .where(eq(deliveries.orderId, orderRows[0].id));

      expect(Number(itemCount?.value ?? 0)).toBe(1);
      expect(Number(deliveryCount?.value ?? 0)).toBe(1);
    },
    120_000,
  );

  it("charges the same flat delivery fee for one item and ten items", async () => {
    if (!database) {
      throw new Error("Test database is not configured.");
    }

    await setSetting("delivery_fee_cents", 19900);
    await clearSetting("free_delivery_threshold_cents");

    let sequence = 0;
    mock.createPaymentIntent.mockReset();
    mock.createPaymentIntent.mockImplementation(async () => {
      sequence += 1;
      return {
        id: `pi_fee_${sequence}`,
        client_secret: `secret_fee_${sequence}`,
      };
    });

    const firstResponse = await postTestOrder(randomUUID(), 1);
    const secondResponse = await postTestOrder(randomUUID(), 10);
    const first = (await firstResponse.json()) as {
      order_number: string;
      total_cents: number;
      breakdown: { delivery_fee_cents: number };
    };
    const second = (await secondResponse.json()) as {
      order_number: string;
      total_cents: number;
      breakdown: { delivery_fee_cents: number };
    };

    expect(firstResponse.status).toBe(201);
    expect(secondResponse.status).toBe(201);
    expect(first.breakdown.delivery_fee_cents).toBe(19900);
    expect(second.breakdown.delivery_fee_cents).toBe(19900);
    expect(first.total_cents).toBe(1000 + 19900);
    expect(second.total_cents).toBe(10000 + 19900);
    expect(mock.createPaymentIntent).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ amount: 1000 + 19900 }),
      expect.anything(),
    );
    expect(mock.createPaymentIntent).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ amount: 10000 + 19900 }),
      expect.anything(),
    );

    const rows = await database
      .select()
      .from(orders)
      .where(eq(orders.customerId, customerId));
    const firstRow = rows.find(
      (row) => row.orderNumber === first.order_number,
    );
    const secondRow = rows.find(
      (row) => row.orderNumber === second.order_number,
    );

    expect(firstRow?.deliveryFeeCents).toBe(19900);
    expect(secondRow?.deliveryFeeCents).toBe(19900);
  });

  it("applies a changed delivery fee to new orders only", async () => {
    if (!database) {
      throw new Error("Test database is not configured.");
    }

    await setSetting("delivery_fee_cents", 19900);
    await clearSetting("free_delivery_threshold_cents");

    let sequence = 0;
    mock.createPaymentIntent.mockReset();
    mock.createPaymentIntent.mockImplementation(async () => {
      sequence += 1;
      return {
        id: `pi_change_${sequence}`,
        client_secret: `secret_change_${sequence}`,
      };
    });
    mock.retrievePaymentIntent.mockReset();
    mock.retrievePaymentIntent.mockImplementation(
      async (paymentIntentId: string) => ({
        id: paymentIntentId,
        client_secret: `secret_${paymentIntentId}`,
      }),
    );

    const oldKey = randomUUID();
    const oldResponse = await postTestOrder(oldKey, 1);
    const oldBody = (await oldResponse.json()) as {
      order_number: string;
      total_cents: number;
      breakdown: { delivery_fee_cents: number };
    };

    expect(oldResponse.status).toBe(201);
    expect(oldBody.breakdown.delivery_fee_cents).toBe(19900);

    await setSetting("delivery_fee_cents", 25000);

    const replayResponse = await postTestOrder(oldKey, 1);
    const replayBody = (await replayResponse.json()) as {
      total_cents: number;
      breakdown: { delivery_fee_cents: number };
    };
    const newResponse = await postTestOrder(randomUUID(), 1);
    const newBody = (await newResponse.json()) as {
      order_number: string;
      total_cents: number;
      breakdown: { delivery_fee_cents: number };
    };

    expect(replayResponse.status).toBe(200);
    expect(replayBody.breakdown.delivery_fee_cents).toBe(19900);
    expect(replayBody.total_cents).toBe(1000 + 19900);
    expect(newResponse.status).toBe(201);
    expect(newBody.breakdown.delivery_fee_cents).toBe(25000);
    expect(newBody.total_cents).toBe(1000 + 25000);

    const rows = await database
      .select()
      .from(orders)
      .where(eq(orders.customerId, customerId));
    const oldRow = rows.find(
      (row) => row.orderNumber === oldBody.order_number,
    );
    const newRow = rows.find(
      (row) => row.orderNumber === newBody.order_number,
    );

    expect(oldRow?.deliveryFeeCents).toBe(19900);
    expect(oldRow?.totalCents).toBe(1000 + 19900);
    expect(newRow?.deliveryFeeCents).toBe(25000);
    expect(newRow?.totalCents).toBe(1000 + 25000);
  });
});

async function setSetting(key: string, value: unknown): Promise<void> {
  if (!database) {
    throw new Error("Test database is not configured.");
  }

  await database
    .insert(storeSettings)
    .values({ key, value })
    .onConflictDoUpdate({
      target: storeSettings.key,
      set: { value, updatedAt: new Date() },
    });
}

async function clearSetting(key: string): Promise<void> {
  if (!database) {
    throw new Error("Test database is not configured.");
  }

  await database
    .delete(storeSettings)
    .where(eq(storeSettings.key, key));
}

async function postTestOrder(
  idempotencyKey: string,
  quantity: number,
): Promise<Response> {
  return fetch(`${baseUrl}/api/orders`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "idempotency-key": idempotencyKey,
      "x-test-customer-id": customerId,
      "x-forwarded-for": `203.0.114.${Math.floor(Math.random() * 200) + 1}`,
    },
    body: JSON.stringify({
      items: [{ product_id: productId, quantity }],
      zip: "20001",
      email: "idempotency@example.com",
      delivery_fee_cents: 1,
      total_cents: 1,
      breakdown: { delivery_fee_cents: 1, total_cents: 1 },
      shipping_address: {
        name: "Idempotency Test",
        line1: "1 Main St",
        city: "Washington",
        state: "DC",
        zip: "20001",
      },
    }),
  });
}
