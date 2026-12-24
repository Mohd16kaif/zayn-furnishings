import express from "express";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { eq } from "drizzle-orm";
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
let productId = "";
let slug = "";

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

  const [{ publicRouter }, clientModule, schemaModule] = await Promise.all([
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
  slug = `code-hiding-${suffix}`;

  const [row] = await db!
    .insert(schema!.products)
    .values({
      name: "D6752 Dining Table",
      slug,
      description:
        "The D6752 round dining table brings warmth. Includes: D6752DT-BLK x 1.",
      keyFeatures: ["Matches the D6752 dining table and end table"],
      priceCents: 50000,
      sku: `D6752-${suffix}`,
      status: "active",
      stockQty: 2,
    })
    .returning({ id: schema!.products.id });

  productId = row!.id;
});

afterAll(async () => {
  if (!TEST_DATABASE_URL || !db || !schema) {
    return;
  }

  if (productId) {
    await db
      .delete(schema.products)
      .where(eq(schema.products.id, productId))
      .catch(() => undefined);
  }

  if (server) {
    await new Promise<void>((resolve, reject) => {
      server?.close((error) => (error ? reject(error) : resolve()));
    });
    server = null;
  }
});

describeWithDatabase("customer product code hiding", () => {
  it("still finds the product when searching by its supplier code", async () => {
    const result = await jsonRequest(
      `/products?q=${encodeURIComponent("D6752")}`,
    );

    expect(result.status).toBe(200);
    const data = result.data as {
      items: Array<{
        id: string;
        name: string;
        short_description: string | null;
      }>;
    };

    expect(data.items).toEqual([
      expect.objectContaining({
        id: productId,
        name: "D6752 Dining Table",
        short_description: "The round dining table brings warmth.",
      }),
    ]);

    const suggest = await jsonRequest(
      `/search/suggest?q=${encodeURIComponent("D6752")}`,
    );
    expect(suggest.status).toBe(200);
    expect(
      (suggest.data as { products: Array<{ slug: string }> }).products.map(
        (item) => item.slug,
      ),
    ).toContain(slug);
  });

  it("cleans the public long description and key features without touching stored data", async () => {
    const result = await jsonRequest(`/products/${slug}`);

    expect(result.status).toBe(200);
    const data = result.data as {
      name: string;
      description: string | null;
      key_features: string[];
    };

    expect(data).toMatchObject({
      name: "D6752 Dining Table",
      description: "The round dining table brings warmth.",
      key_features: ["Matches the dining table and end table"],
    });

    const [stored] = await db!
      .select({
        name: schema!.products.name,
        description: schema!.products.description,
        sku: schema!.products.sku,
      })
      .from(schema!.products)
      .where(eq(schema!.products.id, productId))
      .limit(1);

    expect(stored?.name).toBe("D6752 Dining Table");
    expect(stored?.description).toContain("D6752");
    expect(stored?.sku).toContain("D6752-");
  });
});
