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
const createdProductIds: string[] = [];
const createdCategoryIds: string[] = [];

let currentInA = "";
let currentInC = "";
let currentNoCategory = "";
let currentSlugA = "";
let currentSlugC = "";
let currentSlugNone = "";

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

type RelatedResponse = {
  related_products: Array<{
    id: string;
    slug: string;
    category_slug: string | null;
    primary_image_url: string | null;
  }>;
};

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

  const categoryRows = await db!
    .insert(schema!.categories)
    .values([
      {
        name: `Related parent ${suffix}`,
        slug: `related-parent-${suffix}`,
        isActive: true,
      },
    ])
    .returning();
  const parent = categoryRows[0]!;
  createdCategoryIds.push(parent.id);

  const childRows = await db!
    .insert(schema!.categories)
    .values(
      ["a", "b", "c"].map((key) => ({
        name: `Related ${key} ${suffix}`,
        slug: `related-${key}-${suffix}`,
        parentId: parent.id,
        isActive: true,
      })),
    )
    .returning();
  createdCategoryIds.push(...childRows.map((row) => row.id));

  const topRows = await db!
    .insert(schema!.categories)
    .values({
      name: `Related other top ${suffix}`,
      slug: `related-other-top-${suffix}`,
      isActive: true,
    })
    .returning();
  const otherTop = topRows[0]!;
  createdCategoryIds.push(otherTop.id);

  const childA = childRows[0]!;
  const childB = childRows[1]!;
  const childC = childRows[2]!;

  const productValues: Array<{
    name: string;
    slug: string;
    priceCents: number;
    sku: string;
    status: "active" | "draft" | "archived";
    stockQty: number;
    categoryId: string | null;
    createdAt?: Date;
  }> = [];

  productValues.push({
    name: `Related current in A ${suffix}`,
    slug: `related-current-a-${suffix}`,
    priceCents: 1000,
    sku: `REL-CUR-A-${suffix}`,
    status: "active",
    stockQty: 2,
    categoryId: childA.id,
  });

  for (let index = 0; index < 20; index += 1) {
    productValues.push({
      name: `Related A ${index} ${suffix}`,
      slug: `related-a-${index}-${suffix}`,
      priceCents: 1000 + index,
      sku: `REL-A-${index}-${suffix}`,
      status: "active",
      stockQty: 2,
      categoryId: childA.id,
      createdAt: new Date(Date.UTC(2026, 0, 1, 0, index)),
    });
  }

  for (let index = 0; index < 4; index += 1) {
    productValues.push({
      name: `Related B ${index} ${suffix}`,
      slug: `related-b-${index}-${suffix}`,
      priceCents: 2000 + index,
      sku: `REL-B-${index}-${suffix}`,
      status: "active",
      stockQty: 2,
      categoryId: childB.id,
      createdAt: new Date(Date.UTC(2026, 1, 1, 0, index)),
    });
  }

  productValues.push({
    name: `Related C other ${suffix}`,
    slug: `related-c-other-${suffix}`,
    priceCents: 3000,
    sku: `REL-C-OTHER-${suffix}`,
    status: "active",
    stockQty: 2,
    categoryId: childC.id,
    createdAt: new Date(Date.UTC(2026, 2, 1, 0, 1)),
  });

  productValues.push({
    name: `Related current in C ${suffix}`,
    slug: `related-current-c-${suffix}`,
    priceCents: 3000,
    sku: `REL-CUR-C-${suffix}`,
    status: "active",
    stockQty: 2,
    categoryId: childC.id,
    createdAt: new Date(Date.UTC(2026, 2, 1, 0, 2)),
  });

  for (let index = 0; index < 5; index += 1) {
    productValues.push({
      name: `Related other top ${index} ${suffix}`,
      slug: `related-other-top-${index}-${suffix}`,
      priceCents: 4000 + index,
      sku: `REL-TOP-${index}-${suffix}`,
      status: "active",
      stockQty: 2,
      categoryId: otherTop.id,
      createdAt: new Date(Date.UTC(2026, 3, 1, 0, index)),
    });
  }

  productValues.push({
    name: `Related current no category ${suffix}`,
    slug: `related-current-none-${suffix}`,
    priceCents: 5000,
    sku: `REL-CUR-NONE-${suffix}`,
    status: "active",
    stockQty: 2,
    categoryId: null,
  });

  productValues.push({
    name: `Related draft in A ${suffix}`,
    slug: `related-draft-${suffix}`,
    priceCents: 1000,
    sku: `REL-DRAFT-${suffix}`,
    status: "draft",
    stockQty: 2,
    categoryId: childA.id,
  });

  productValues.push({
    name: `Related archived in A ${suffix}`,
    slug: `related-archived-${suffix}`,
    priceCents: 1000,
    sku: `REL-ARCHIVED-${suffix}`,
    status: "archived",
    stockQty: 2,
    categoryId: childA.id,
  });

  productValues.push({
    name: `Related no photo in A ${suffix}`,
    slug: `related-no-photo-${suffix}`,
    priceCents: 1000,
    sku: `REL-NOPHOTO-${suffix}`,
    status: "active",
    stockQty: 2,
    categoryId: childA.id,
  });

  const productRows = await db!
    .insert(schema!.products)
    .values(productValues)
    .returning();
  createdProductIds.push(...productRows.map((row) => row.id));

  const bySlug = new Map(productRows.map((row) => [row.slug, row]));
  currentSlugA = `related-current-a-${suffix}`;
  currentSlugC = `related-current-c-${suffix}`;
  currentSlugNone = `related-current-none-${suffix}`;
  currentInA = bySlug.get(currentSlugA)!.id;
  currentInC = bySlug.get(currentSlugC)!.id;
  currentNoCategory = bySlug.get(currentSlugNone)!.id;

  const withPhotos = productRows.filter(
    (row) => row.slug !== `related-no-photo-${suffix}`,
  );
  await db!.insert(schema!.productImages).values(
    withPhotos.map((row, index) => ({
      productId: row.id,
      url: `/media/related-${suffix}-${index}.webp`,
      altText: row.name,
      sortOrder: 0,
    })),
  );
});

afterAll(async () => {
  if (!TEST_DATABASE_URL || !db || !schema) {
    return;
  }

  if (createdProductIds.length > 0) {
    await db
      .delete(schema.products)
      .where(inArray(schema.products.id, createdProductIds))
      .catch(() => undefined);
  }

  if (createdCategoryIds.length > 0) {
    await db
      .delete(schema.categories)
      .where(inArray(schema.categories.id, createdCategoryIds))
      .catch(() => undefined);
  }

  if (server) {
    await new Promise<void>((resolve, reject) => {
      server?.close((error) => (error ? reject(error) : resolve()));
    });
    server = null;
  }
});

describeWithDatabase("public related products rotation", () => {
  it("returns up to 18 same-category cards, with photos only, deterministic per bucket and different across buckets", async () => {
    const bucketA1 = await jsonRequest(
      `/products/${currentSlugA}?related_bucket=100`,
    );
    const bucketA2 = await jsonRequest(
      `/products/${currentSlugA}?related_bucket=100`,
    );
    const bucketB = await jsonRequest(
      `/products/${currentSlugA}?related_bucket=101`,
    );

    expect(bucketA1.status).toBe(200);
    expect(bucketA2.status).toBe(200);
    expect(bucketB.status).toBe(200);

    const firstData = bucketA1.data as RelatedResponse;
    const replayData = bucketA2.data as RelatedResponse;
    const otherData = bucketB.data as RelatedResponse;

    expect(firstData.related_products).toHaveLength(18);
    expect(firstData.related_products.map((item) => item.id)).toEqual(
      replayData.related_products.map((item) => item.id),
    );
    expect(
      firstData.related_products.every(
        (item) =>
          item.category_slug?.startsWith("related-a-") &&
          item.primary_image_url !== null &&
          item.id !== currentInA,
      ),
    ).toBe(true);
    expect(new Set(firstData.related_products.map((item) => item.id)).size).toBe(
      18,
    );

    const firstIds = firstData.related_products.map((item) => item.id);
    const otherIds = otherData.related_products.map((item) => item.id);
    expect(otherIds).not.toEqual(firstIds);

    const draftSlug = `related-draft-`;
    expect(
      firstData.related_products.some((item) =>
        item.slug.startsWith(draftSlug),
      ),
    ).toBe(false);
    expect(
      firstData.related_products.some((item) =>
        item.slug.startsWith("related-archived-") ||
        item.slug.startsWith("related-no-photo-"),
      ),
    ).toBe(false);
  });

  it("prefers same category then sibling categories before fallback", async () => {
    const response = await jsonRequest(
      `/products/${currentSlugC}?related_bucket=7`,
    );
    expect(response.status).toBe(200);
    const data = response.data as RelatedResponse;

    expect(data.related_products.length).toBe(18);
    expect(data.related_products[0]?.category_slug).toMatch(/^related-c-/);
    expect(
      data.related_products.every((item) =>
        /^related-(a|b|c)-/.test(item.category_slug ?? ""),
      ),
    ).toBe(true);
    expect(
      data.related_products.some((item) => item.id === currentInC),
    ).toBe(false);
    expect(new Set(data.related_products.map((item) => item.id)).size).toBe(18);
  });

  it("falls back to active newest products with photos for an uncategorized product and validates the bucket", async () => {
    const response = await jsonRequest(
      `/products/${currentSlugNone}?related_bucket=9`,
    );
    expect(response.status).toBe(200);
    const data = response.data as RelatedResponse;

    expect(data.related_products.length).toBe(18);
    expect(
      data.related_products.every(
        (item) =>
          item.id !== currentNoCategory &&
          item.primary_image_url !== null &&
          !item.slug.startsWith("related-draft-") &&
          !item.slug.startsWith("related-archived-") &&
          !item.slug.startsWith("related-no-photo-"),
      ),
    ).toBe(true);
    expect(new Set(data.related_products.map((item) => item.id)).size).toBe(18);

    const invalid = await jsonRequest(
      `/products/${currentSlugNone}?related_bucket=not-a-number`,
    );
    expect(invalid.status).toBe(400);
  });
});
