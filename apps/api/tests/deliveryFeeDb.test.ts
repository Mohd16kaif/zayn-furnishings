import { randomBytes } from "node:crypto";
import express from "express";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  adminUsers,
  auditLog,
  deliveryZones,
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
  adminId: "00000000-0000-4000-8000-000000000000",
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
      email: "delivery-fee-test@example.com",
      name: "Delivery fee test",
    };
    next();
  },
  requireRole: () => (_req: unknown, _res: unknown, next: () => void) => {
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
let adminEmail = "";
let zoneId = "";
let productId = "";

function suffix(): string {
  return `${Date.now().toString(36)}-${randomBytes(3).toString("hex")}`;
}

async function patchSettings(body: unknown): Promise<Response> {
  return fetch(`${baseUrl}/admin/settings`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

async function getJson(path: string): Promise<Response> {
  return fetch(`${baseUrl}${path}`);
}

beforeAll(async () => {
  if (!TEST_DATABASE_URL) {
    return;
  }

  const { adminSettingsRouter } = await import(
    "../src/routes/adminSettings"
  );
  const { publicRouter } = await import("../src/routes/public");

  const app = express();
  app.use(express.json());
  app.use("/admin", adminSettingsRouter);
  app.use("/api/public", publicRouter);

  server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => {
    server!.once("listening", () => resolve());
  });
  const address = server.address() as AddressInfo;
  baseUrl = `http://127.0.0.1:${address.port}`;

  client = postgres(TEST_DATABASE_URL, {
    max: 2,
    prepare: false,
    onnotice: () => {},
  });
  database = drizzle(client);

  adminEmail = `delivery-fee-${suffix()}@example.com`;
  const [admin] = await database
    .insert(adminUsers)
    .values({
      email: adminEmail,
      role: "owner",
      isActive: true,
    })
    .returning({ id: adminUsers.id });
  state.adminId = admin.id;

  await database
    .delete(storeSettings)
    .where(eq(storeSettings.key, "delivery_fee_cents"));
  await database
    .delete(storeSettings)
    .where(eq(storeSettings.key, "free_delivery_threshold_cents"));

  const tag = suffix();
  const [zone] = await database
    .insert(deliveryZones)
    .values({
      name: `Delivery fee zone ${tag}`,
      zipStart: "20001",
      zipEnd: "20001",
      feeCents: 5000,
      freeOverCents: null,
      isActive: true,
    })
    .returning({ id: deliveryZones.id });
  zoneId = zone.id;

  const [product] = await database
    .insert(products)
    .values({
      name: `Delivery fee chair ${tag}`,
      slug: `delivery-fee-chair-${tag}`,
      sku: `DELIVERY-FEE-${tag}`,
      priceCents: 1000,
      stockQty: 50,
      status: "active",
    })
    .returning({ id: products.id });
  productId = product.id;
});

afterAll(async () => {
  if (!TEST_DATABASE_URL || !database) {
    return;
  }

  await database
    .delete(storeSettings)
    .where(eq(storeSettings.key, "delivery_fee_cents"));
  await database
    .delete(storeSettings)
    .where(eq(storeSettings.key, "free_delivery_threshold_cents"));

  if (productId) {
    await database.delete(products).where(eq(products.id, productId));
  }

  if (zoneId) {
    await database.delete(deliveryZones).where(eq(deliveryZones.id, zoneId));
  }

  await database
    .delete(auditLog)
    .where(eq(auditLog.adminUserId, state.adminId));
  await database.delete(adminUsers).where(eq(adminUsers.id, state.adminId));

  if (server) {
    await new Promise<void>((resolve, reject) => {
      server!.close((error) => (error ? reject(error) : resolve()));
    });
    server = null;
  }

  await client?.end();
  client = null;
  database = null;

  const { connection } = await import("../src/db/client");
  await connection?.end();
});

describeWithDatabase("admin-editable delivery fee", () => {
  it("defaults to 19900 cents and rejects a non-positive fee", async () => {
    const settingsResponse = await getJson("/admin/settings");
    const settings = (await settingsResponse.json()) as {
      delivery_fee_cents: number;
    };

    expect(settingsResponse.status).toBe(200);
    expect(settings.delivery_fee_cents).toBe(19900);

    for (const invalid of [0, -500]) {
      const response = await patchSettings({
        delivery_fee_cents: invalid,
      });
      const body = (await response.json()) as {
        error: string;
        fields?: Record<string, string>;
      };

      expect(response.status).toBe(400);
      expect(body.fields?.delivery_fee_cents).toBe(
        "Delivery fee must be above 0.",
      );
    }

    const updatedResponse = await patchSettings({
      delivery_fee_cents: 25000,
    });
    const updated = (await updatedResponse.json()) as {
      delivery_fee_cents: number;
    };

    expect(updatedResponse.status).toBe(200);
    expect(updated.delivery_fee_cents).toBe(25000);

    const rows = await database!
      .select({ value: storeSettings.value })
      .from(storeSettings)
      .where(eq(storeSettings.key, "delivery_fee_cents"));
    expect(rows[0]?.value).toBe(25000);

    const publicResponse = await getJson("/api/public/settings");
    const publicSettings = (await publicResponse.json()) as {
      delivery_fee_cents: number;
    };

    expect(publicResponse.status).toBe(200);
    expect(publicSettings.delivery_fee_cents).toBe(25000);
  });

  it("keeps the free-delivery toggle behaviour with the flat fee", async () => {
    const save = await patchSettings({
      delivery_fee_cents: 19900,
      free_delivery_threshold_cents: 50000,
    });

    expect(save.status).toBe(200);

    const belowResponse = await getJson(
      "/api/public/delivery/check?zip=20001&subtotal_cents=49999",
    );
    const below = (await belowResponse.json()) as {
      available: boolean;
      fee_cents: number;
      is_free: boolean;
      free_over_cents: number | null;
      amount_to_free_cents: number | null;
    };

    expect(belowResponse.status).toBe(200);
    expect(below.available).toBe(true);
    expect(below.fee_cents).toBe(19900);
    expect(below.is_free).toBe(false);
    expect(below.free_over_cents).toBe(50000);
    expect(below.amount_to_free_cents).toBe(1);

    const atThresholdResponse = await getJson(
      "/api/public/delivery/check?zip=20001&subtotal_cents=50000",
    );
    const atThreshold = (await atThresholdResponse.json()) as {
      fee_cents: number;
      is_free: boolean;
    };

    expect(atThreshold.fee_cents).toBe(0);
    expect(atThreshold.is_free).toBe(true);

    const noFreeResponse = await patchSettings({
      free_delivery_threshold_cents: null,
    });

    expect(noFreeResponse.status).toBe(200);

    const noFreeCheckResponse = await getJson(
      "/api/public/delivery/check?zip=20001&subtotal_cents=50000",
    );
    const noFreeCheck = (await noFreeCheckResponse.json()) as {
      fee_cents: number;
      is_free: boolean;
      free_over_cents: number | null;
    };

    expect(noFreeCheck.fee_cents).toBe(19900);
    expect(noFreeCheck.is_free).toBe(false);
    expect(noFreeCheck.free_over_cents).toBeNull();
  });

  it("charges the same flat fee for one item and ten items", async () => {
    const save = await patchSettings({
      delivery_fee_cents: 19900,
      free_delivery_threshold_cents: null,
    });

    expect(save.status).toBe(200);

    const validate = async (quantity: number) => {
      const response = await fetch(
        `${baseUrl}/api/public/cart/validate`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            items: [{ product_id: productId, quantity }],
            zip: "20001",
          }),
        },
      );
      const body = (await response.json()) as {
        subtotal_cents: number;
        delivery: {
          available: boolean;
          fee_cents: number;
          is_free: boolean;
        };
      };

      expect(response.status).toBe(200);
      return body;
    };

    const oneItem = await validate(1);
    const tenItems = await validate(10);

    expect(oneItem.subtotal_cents).toBe(1000);
    expect(tenItems.subtotal_cents).toBe(10000);
    expect(oneItem.delivery).toMatchObject({
      available: true,
      fee_cents: 19900,
      is_free: false,
    });
    expect(tenItems.delivery).toMatchObject({
      available: true,
      fee_cents: 19900,
      is_free: false,
    });
  });
});
