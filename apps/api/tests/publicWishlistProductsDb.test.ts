import { randomUUID } from "node:crypto";
import express from "express";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;

if (TEST_DATABASE_URL) {
  process.env.DATABASE_URL = TEST_DATABASE_URL;
  process.env.DATABASE_SSL = "disable";
  process.env.APP_ENV = "development";
  process.env.NODE_ENV = "test";
}

const describeWithDatabase = TEST_DATABASE_URL ? describe : describe.skip;

type Database = Awaited<typeof import("../src/db/client")>["db"];
type Schema = typeof import("../src/db/schema");

let server: Server | null = null;
let baseUrl = "";
let db: Database = null;
let schema: Schema | null = null;
let activeA = "";
let activeB = "";
let draftId = "";
let archivedId = "";
const createdIds: string[] = [];

async function jsonRequest(
  path: string,
): Promise<{ status: number; data: unknown }> {
  const response = await fetch(`${baseUrl}/api/public${path}`);
  const text = await response.text();
  let data: unknown = null;

  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }

  return { status: response.status, data };
}

beforeAll(async () => {
  if (!TEST_DATABASE_URL) {
    return;
  }

  const [{ publicRouter }, clientModule, schemaModule] =
    await Promise.all([
      import("../src/routes/public"),
      import("../src/db/client"),
      import("../src/db/schema"),
    ]);

  db = clientModule.db;
  schema = schemaModule;

  const app = express();
  app.use(express.json());
  app.use("/api/public", publicRouter);

  server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => {
    server!.once("listening", () => resolve());
  });
  const address = server.address() as AddressInfo;
  baseUrl = `http://127.0.0.1:${address.port}`;

  const suffix = `${Date.now().toString(36)}${Math.random()
    .toString(36)
    .slice(2, 6)}`;

  const rows = await db!
    .insert(schema!.products)
    .values([
      {
        name: `Wishlist active A ${suffix}`,
        slug: `wishlist-active-a-${suffix}`,
        priceCents: 1000,
        sku: `WISH-A-${suffix}`,
        status: "active" as const,
        stockQty: 2,
      },
      {
        name: `Wishlist active B ${suffix}`,
        slug: `wishlist-active-b-${suffix}`,
        priceCents: 2000,
        sku: `WISH-B-${suffix}`,
        status: "active" as const,
        stockQty: 0,
        madeToOrder: true,
      },
      {
        name: `Wishlist draft ${suffix}`,
        slug: `wishlist-draft-${suffix}`,
        priceCents: 3000,
        sku: `WISH-D-${suffix}`,
        status: "draft" as const,
        stockQty: 4,
      },
      {
        name: `Wishlist archived ${suffix}`,
        slug: `wishlist-archived-${suffix}`,
        priceCents: 4000,
        sku: `WISH-R-${suffix}`,
        status: "archived" as const,
        stockQty: 4,
      },
    ])
    .returning();

  activeA = rows[0]!.id;
  activeB = rows[1]!.id;
  draftId = rows[2]!.id;
  archivedId = rows[3]!.id;
  createdIds.push(...rows.map((row) => row.id));
});

afterAll(async () => {
  if (!TEST_DATABASE_URL || !db || !schema) {
    return;
  }

  if (createdIds.length > 0) {
    await db
      .delete(schema.products)
      .where(inArray(schema.products.id, createdIds))
      .catch(() => undefined);
  }

  if (server) {
    await new Promise<void>((resolve, reject) => {
      server?.close((error) => (error ? reject(error) : resolve()));
    });
    server = null;
  }
});

describeWithDatabase("public wishlist product lookup", () => {
  it("returns standard cards for up to 100 ids, active only, in order", async () => {
    const missing = randomUUID();
    const ids = [activeB, draftId, activeA, missing, activeB].join(",");
    const result = await jsonRequest(
      `/products?ids=${encodeURIComponent(ids)}`,
    );

    expect(result.status).toBe(200);
    const data = result.data as {
      items: Array<Record<string, unknown>>;
      total: number;
      page: number;
      page_size: number;
      facets: Record<string, unknown>;
    };

    expect(data.items.map((item) => item.id)).toEqual([activeB, activeA]);
    expect(data.total).toBe(2);
    expect(data.page).toBe(1);
    expect(data.page_size).toBe(4);
    expect(typeof data.facets).toBe("object");
    expect(data.items[0]).toMatchObject({
      id: activeB,
      name: expect.stringContaining("Wishlist active B"),
      price_cents: 2000,
      in_stock: true,
    });
  });

  it("excludes inactive products", async () => {
    const result = await jsonRequest(
      `/products?ids=${encodeURIComponent(`${draftId},${archivedId}`)}`,
    );

    expect(result.status).toBe(200);
    const data = result.data as {
      items: unknown[];
      total: number;
      page_size: number;
    };

    expect(data.items).toEqual([]);
    expect(data.total).toBe(0);
    expect(data.page_size).toBe(2);
  });

  it("rejects more than 100 ids", async () => {
    const ids = Array.from({ length: 101 }, () => randomUUID()).join(",");
    const result = await jsonRequest(
      `/products?ids=${encodeURIComponent(ids)}`,
    );

    expect(result.status).toBe(400);
  });

  it("rejects invalid ids", async () => {
    const result = await jsonRequest(
      `/products?ids=${encodeURIComponent("not-a-product-id")}`,
    );

    expect(result.status).toBe(400);
  });

  it("returns an empty standard list for an empty ids parameter", async () => {
    const result = await jsonRequest("/products?ids=");
    const data = result.data as {
      items: unknown[];
      total: number;
      page: number;
      page_size: number;
      facets: unknown;
    };

    expect(result.status).toBe(200);
    expect(data.items).toEqual([]);
    expect(data.total).toBe(0);
    expect(data.page).toBe(1);
    expect(data.page_size).toBe(0);
    expect(data.facets).toBeTruthy();
  });

  it("leaves the normal product list unchanged", async () => {
    const result = await jsonRequest("/products?page_size=1");

    expect(result.status).toBe(200);
    const data = result.data as {
      items: unknown[];
      total: number;
      page: number;
      page_size: number;
      facets: unknown;
    };

    expect(data.items.length).toBeLessThanOrEqual(1);
    expect(data.page).toBe(1);
    expect(data.page_size).toBe(1);
    expect(data.facets).toBeTruthy();
  });
});
