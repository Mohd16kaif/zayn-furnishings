import express from "express";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;

if (TEST_DATABASE_URL) {
  process.env.DATABASE_URL = TEST_DATABASE_URL;
  process.env.DATABASE_SSL = "disable";
  process.env.APP_ENV = "development";
  process.env.NODE_ENV = "test";
}

vi.mock("../src/middleware/requireAdmin", () => ({
  requireAdmin: (
    req: Record<string, unknown>,
    _res: unknown,
    next: () => void,
  ) => {
    req.admin = {
      id: "00000000-0000-4000-8000-000000000001",
      role: "owner",
      email: "admin@example.com",
      name: "Admin",
    };
    next();
  },
}));

const describeWithDatabase = TEST_DATABASE_URL ? describe : describe.skip;
const ADMIN_ID = "00000000-0000-4000-8000-000000000001";

type Database = Awaited<typeof import("../src/db/client")>["db"];
type Schema = typeof import("../src/db/schema");

let server: Server | null = null;
let baseUrl = "";
let db: Database = null;
let schema: Schema | null = null;
let categoryId = "";
let productId = "";
let productImageId = "";
let contentId = "";
let createdContentId = "";
let createdCategoryId = "";

async function jsonRequest(
  method: string,
  path: string,
  body?: unknown,
): Promise<{ status: number; data: unknown }> {
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: body === undefined ? undefined : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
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

  const [{ adminContentRouter }, { adminCategoriesRouter }, { adminProductsRouter }, { publicRouter }, clientModule, schemaModule] =
    await Promise.all([
      import("../src/routes/adminContent"),
      import("../src/routes/adminCategories"),
      import("../src/routes/adminProducts"),
      import("../src/routes/public"),
      import("../src/db/client"),
      import("../src/db/schema"),
    ]);

  db = clientModule.db;
  schema = schemaModule;

  const app = express();
  app.use(express.json());
  app.use("/admin", adminContentRouter);
  app.use("/admin", adminCategoriesRouter);
  app.use("/admin", adminProductsRouter);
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

  await db
    .insert(schema.adminUsers)
    .values({
      id: ADMIN_ID,
      email: `focal-admin-${suffix}@example.com`,
      name: "Focal Admin",
      role: "owner",
    })
    .onConflictDoNothing();

  const [category] = await db
    .insert(schema.categories)
    .values({
      name: `Focal category ${suffix}`,
      slug: `focal-category-${suffix}`,
      isActive: true,
    })
    .returning();

  categoryId = category.id;

  const [product] = await db
    .insert(schema.products)
    .values({
      name: `Focal product ${suffix}`,
      slug: `focal-product-${suffix}`,
      priceCents: 1000,
      sku: `FOCAL-${suffix}`,
      status: "active",
      stockQty: 3,
      categoryId: category.id,
    })
    .returning();

  productId = product.id;

  const [image] = await db
    .insert(schema.productImages)
    .values({
      productId: product.id,
      url: "/images/home/room-living.jpg",
      sortOrder: 0,
    })
    .returning();

  productImageId = image.id;

  const [block] = await db
    .insert(schema.contentBlocks)
    .values({
      type: "room_tile",
      title: `Focal room ${suffix}`,
      imageUrl: "/images/home/room-living.jpg",
      isActive: true,
    })
    .returning();

  contentId = block.id;
});

afterAll(async () => {
  if (!TEST_DATABASE_URL || !db || !schema) {
    return;
  }

  if (createdContentId) {
    await db
      .delete(schema.contentBlocks)
      .where(eq(schema.contentBlocks.id, createdContentId));
  }

  if (contentId) {
    await db
      .delete(schema.contentBlocks)
      .where(eq(schema.contentBlocks.id, contentId));
  }

  if (productId) {
    await db.delete(schema.products).where(eq(schema.products.id, productId));
  }

  if (createdCategoryId) {
    await db
      .delete(schema.categories)
      .where(eq(schema.categories.id, createdCategoryId));
  }

  if (categoryId) {
    await db
      .delete(schema.categories)
      .where(eq(schema.categories.id, categoryId));
  }

  await db
    .delete(schema.auditLog)
    .where(eq(schema.auditLog.adminUserId, ADMIN_ID));
  await db.delete(schema.adminUsers).where(eq(schema.adminUsers.id, ADMIN_ID));

  if (server) {
    await new Promise<void>((resolve, reject) => {
      server?.close((error) => (error ? reject(error) : resolve()));
    });
    server = null;
  }
});

describeWithDatabase("photo focal point persistence", () => {
  it("returns the 50/50 default when values are not set", async () => {
    const content = await jsonRequest("GET", "/admin/content");
    const block = (content.data as Array<Record<string, unknown>>).find(
      (item) => item.id === contentId,
    );

    expect(content.status).toBe(200);
    expect(block?.focal_x).toBe(50);
    expect(block?.focal_y).toBe(50);

    const categories = await jsonRequest("GET", "/admin/categories");
    const category = (categories.data as Array<Record<string, unknown>>).find(
      (item) => item.id === categoryId,
    );

    expect(category?.focal_x).toBe(50);
    expect(category?.focal_y).toBe(50);

    const product = await jsonRequest("GET", `/admin/products/${productId}`);
    const image = (product.data as { images: Array<Record<string, unknown>> })
      .images[0];

    expect(image?.focal_x).toBe(50);
    expect(image?.focal_y).toBe(50);
  });

  it("accepts 0 and 100 for content and returns them publicly", async () => {
    const update = await jsonRequest(
      "PATCH",
      `/admin/content/${contentId}`,
      { focal_x: 0, focal_y: 100 },
    );

    expect(update.status).toBe(200);
    expect((update.data as Record<string, unknown>).focal_x).toBe(0);
    expect((update.data as Record<string, unknown>).focal_y).toBe(100);

    const publicContent = await jsonRequest(
      "GET",
      "/api/public/content/home",
    );
    const blocks = (publicContent.data as Record<
      string,
      Array<Record<string, unknown>>
    >).room_tile;
    const block = blocks?.find((item) => item.id === contentId);

    expect(block?.focal_x).toBe(0);
    expect(block?.focal_y).toBe(100);
  });

  it("rejects 101, -1 and 50.5 for content with 422", async () => {
    for (const value of [101, -1, 50.5]) {
      const response = await jsonRequest(
        "PATCH",
        `/admin/content/${contentId}`,
        { focal_x: value, focal_y: 50 },
      );

      expect(response.status).toBe(422);
    }
  });

  it("accepts and returns focal values for categories", async () => {
    const update = await jsonRequest(
      "PATCH",
      `/admin/categories/${categoryId}`,
      { focal_x: 12, focal_y: 34 },
    );

    expect(update.status).toBe(200);
    expect((update.data as Record<string, unknown>).focal_x).toBe(12);
    expect((update.data as Record<string, unknown>).focal_y).toBe(34);

    const publicCategories = await jsonRequest(
      "GET",
      "/api/public/categories",
    );
    const node = (
      publicCategories.data as Array<Record<string, unknown>>
    ).find((item) => item.id === categoryId);

    expect(node?.focal_x).toBe(12);
    expect(node?.focal_y).toBe(34);

    for (const value of [101, -1, 50.5]) {
      const response = await jsonRequest(
        "PATCH",
        `/admin/categories/${categoryId}`,
        { focal_x: value, focal_y: 50 },
      );

      expect(response.status).toBe(422);
    }
  });

  it("accepts and returns focal values for product images", async () => {
    const update = await jsonRequest(
      "PATCH",
      `/admin/products/${productId}/images/${productImageId}`,
      { focal_x: 22, focal_y: 88 },
    );

    expect(update.status).toBe(200);
    expect((update.data as Record<string, unknown>).focal_x).toBe(22);
    expect((update.data as Record<string, unknown>).focal_y).toBe(88);

    const detail = await jsonRequest(
      "GET",
      "/api/public/products?page_size=48",
    );
    const item = (
      detail.data as { items: Array<Record<string, unknown>> }
    ).items.find((entry) => entry.id === productId);

    expect(item?.primary_image_focal_x).toBe(22);
    expect(item?.primary_image_focal_y).toBe(88);

    const productDetail = await jsonRequest(
      "GET",
      `/api/public/products/${(detail.data as {
        items: Array<{ id: string; slug: string }>;
      }).items.find((entry) => entry.id === productId)?.slug}`,
    );
    const image = (
      productDetail.data as {
        images: Array<Record<string, unknown>>;
      }
    ).images[0];

    expect(image?.focal_x).toBe(22);
    expect(image?.focal_y).toBe(88);

    for (const value of [101, -1, 50.5]) {
      const response = await jsonRequest(
        "PATCH",
        `/admin/products/${productId}/images/${productImageId}`,
        { focal_x: value, focal_y: 50 },
      );

      expect(response.status).toBe(422);
    }
  });

  it("saves focal values on content and category create", async () => {
    const content = await jsonRequest("POST", "/admin/content", {
      type: "room_tile",
      title: "Focal create room",
      focal_x: 1,
      focal_y: 2,
      is_active: false,
    });

    expect(content.status).toBe(201);
    expect((content.data as Record<string, unknown>).focal_x).toBe(1);
    expect((content.data as Record<string, unknown>).focal_y).toBe(2);
    createdContentId = (content.data as { id: string }).id;

    const category = await jsonRequest("POST", "/admin/categories", {
      name: "Focal create category",
      focal_x: 3,
      focal_y: 4,
    });

    expect(category.status).toBe(201);
    expect((category.data as Record<string, unknown>).focal_x).toBe(3);
    expect((category.data as Record<string, unknown>).focal_y).toBe(4);
    createdCategoryId = (category.data as { id: string }).id;

    const invalidContent = await jsonRequest("POST", "/admin/content", {
      type: "room_tile",
      title: "Focal invalid room",
      focal_x: 101,
    });

    expect(invalidContent.status).toBe(422);

    const invalidCategory = await jsonRequest(
      "POST",
      "/admin/categories",
      {
        name: "Focal invalid category",
        focal_y: -1,
      },
    );

    expect(invalidCategory.status).toBe(422);
  });

  it("returns focal values in cart validation", async () => {
    const response = await jsonRequest("POST", "/api/public/cart/validate", {
      items: [{ product_id: productId, quantity: 1 }],
    });
    const item = (
      response.data as { items: Array<Record<string, unknown>> }
    ).items[0];

    expect(response.status).toBe(200);
    expect(item?.primary_image_focal_x).toBe(22);
    expect(item?.primary_image_focal_y).toBe(88);
  });
});
