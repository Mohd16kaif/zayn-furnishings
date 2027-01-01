import { randomUUID } from "node:crypto";
import express from "express";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { and, eq, like } from "drizzle-orm";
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
  adminUsers,
  auditLog,
  categories,
  products,
  suppliers,
} from "../src/db/schema";

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;

if (TEST_DATABASE_URL) {
  process.env.DATABASE_URL = TEST_DATABASE_URL;
  process.env.DATABASE_SSL = "disable";
  process.env.APP_ENV = "development";
  process.env.NODE_ENV = "test";
  process.env.MEDIA_PUBLIC_BASE_URL = "https://media.example.test";
}

const state = vi.hoisted(() => ({
  role: "owner" as "owner" | "staff",
  adminId: "",
}));

vi.mock("../src/middleware/requireAdmin", () => ({
  requireAdmin: (
    req: Record<string, unknown>,
    _res: unknown,
    next: () => void,
  ) => {
    req.admin = {
      id: state.adminId,
      email: "bulk-category@example.com",
      name: "Bulk Category Admin",
      role: state.role,
    };
    next();
  },
  requireRole: () => (
    _req: unknown,
    _res: unknown,
    next: () => void,
  ) => next(),
}));

const describeWithDatabase = TEST_DATABASE_URL ? describe : describe.skip;
const PREFIX = `BULK-CAT-${Date.now().toString(36)}-${randomUUID().slice(0, 6)}`;

type PostgresClient = ReturnType<typeof postgres>;
type Database = ReturnType<typeof drizzle>;

let server: Server | null = null;
let baseUrl = "";
let client: PostgresClient | null = null;
let database: Database | null = null;
let categoryA = "";
let categoryB = "";
let supplierA = "";
let supplierB = "";
let productP1 = "";
let productP2 = "";
let productP3 = "";
let productP4 = "";

async function postJson(path: string, body: unknown) {
  const response = await fetch(`${baseUrl}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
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

  const [{ adminProductBulkCategoryRouter }] = await Promise.all([
    import("../src/routes/adminProductBulkCategory"),
  ]);

  const app = express();
  app.use(express.json());
  app.use("/admin", adminProductBulkCategoryRouter);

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

  const [admin] = await database
    .insert(adminUsers)
    .values({
      email: `${PREFIX.toLowerCase()}@example.com`,
      role: "owner",
      isActive: true,
    })
    .returning();
  state.adminId = admin.id;

  const insertedCategories = await database
    .insert(categories)
    .values([
      {
        name: `${PREFIX} Seating`,
        slug: `${PREFIX.toLowerCase()}-seating`,
        isActive: true,
      },
      {
        name: `${PREFIX} Tables`,
        slug: `${PREFIX.toLowerCase()}-tables`,
        isActive: true,
      },
    ])
    .returning();
  categoryA = insertedCategories[0].id;
  categoryB = insertedCategories[1].id;

  const insertedSuppliers = await database
    .insert(suppliers)
    .values([
      { name: `${PREFIX} Supplier A` },
      { name: `${PREFIX} Supplier B` },
    ])
    .returning();
  supplierA = insertedSuppliers[0].id;
  supplierB = insertedSuppliers[1].id;

  const insertedProducts = await database
    .insert(products)
    .values([
      {
        name: `${PREFIX} Oak Chair`,
        slug: `${PREFIX.toLowerCase()}-oak-chair`,
        sku: `${PREFIX}-P1`,
        priceCents: 10000,
        stockQty: 4,
        status: "active",
        categoryId: categoryA,
        supplierId: supplierA,
      },
      {
        name: `${PREFIX} Oak Table`,
        slug: `${PREFIX.toLowerCase()}-oak-table`,
        sku: `${PREFIX}-P2`,
        priceCents: 20000,
        stockQty: 2,
        status: "draft",
        categoryId: categoryA,
        supplierId: supplierA,
      },
      {
        name: `${PREFIX} Oak Sofa`,
        slug: `${PREFIX.toLowerCase()}-oak-sofa`,
        sku: `${PREFIX}-P3`,
        priceCents: 30000,
        stockQty: 1,
        status: "draft",
        categoryId: categoryA,
        supplierId: supplierB,
      },
      {
        name: `${PREFIX} Oak Lamp`,
        slug: `${PREFIX.toLowerCase()}-oak-lamp`,
        sku: `${PREFIX}-P4`,
        priceCents: 40000,
        stockQty: 6,
        status: "draft",
        categoryId: null,
        supplierId: supplierA,
      },
    ])
    .returning();
  productP1 = insertedProducts[0].id;
  productP2 = insertedProducts[1].id;
  productP3 = insertedProducts[2].id;
  productP4 = insertedProducts[3].id;
});

beforeEach(() => {
  state.role = "owner";
});

afterAll(async () => {
  if (server) {
    await new Promise<void>((resolve, reject) => {
      server!.close((error) => (error ? reject(error) : resolve()));
    });
  }

  if (database && state.adminId) {
    await database
      .delete(products)
      .where(like(products.sku, `${PREFIX}%`));
    await database
      .delete(auditLog)
      .where(eq(auditLog.adminUserId, state.adminId));
    await database
      .delete(categories)
      .where(like(categories.slug, `${PREFIX.toLowerCase()}-%`));
    await database
      .delete(suppliers)
      .where(like(suppliers.name, `${PREFIX}%`));
    await database
      .delete(adminUsers)
      .where(eq(adminUsers.id, state.adminId));
  }

  await client?.end();
});

describeWithDatabase("bulk category assignment", () => {
  it("previews selected products and updates only those products", async () => {
    const preview = await postJson(
      "/admin/products/bulk-category/preview",
      {
        category_id: categoryB,
        target: {
          type: "selected",
          product_ids: [productP1, productP2],
        },
      },
    );

    expect(preview.status).toBe(200);
    expect(preview.data).toMatchObject({
      category_id: categoryB,
      category_name: `${PREFIX} Tables`,
      matched_count: 2,
      updated_count: 2,
      unchanged_count: 0,
    });

    const applied = await postJson("/admin/products/bulk-category", {
      category_id: categoryB,
      target: {
        type: "selected",
        product_ids: [productP1, productP2],
      },
    });

    expect(applied.status).toBe(200);
    expect(applied.data).toMatchObject({
      matched_count: 2,
      updated_count: 2,
      unchanged_count: 0,
    });

    const rows = await database!
      .select()
      .from(products)
      .where(eq(products.supplierId, supplierA));
    const byId = new Map(rows.map((row) => [row.id, row]));

    expect(byId.get(productP1)).toMatchObject({
      categoryId: categoryB,
      priceCents: 10000,
      stockQty: 4,
      status: "active",
    });
    expect(byId.get(productP2)).toMatchObject({
      categoryId: categoryB,
      priceCents: 20000,
      stockQty: 2,
      status: "draft",
    });
    expect(byId.get(productP4)?.categoryId).toBeNull();

    const [untouched] = await database!
      .select()
      .from(products)
      .where(eq(products.id, productP3));
    expect(untouched.categoryId).toBe(categoryA);

    const auditRows = await database!
      .select()
      .from(auditLog)
      .where(
        and(
          eq(auditLog.adminUserId, state.adminId),
          eq(auditLog.action, "product.category.bulk"),
        ),
      );
    expect(auditRows.length).toBeGreaterThanOrEqual(1);
  });

  it("counts products already in the category as unchanged", async () => {
    const preview = await postJson(
      "/admin/products/bulk-category/preview",
      {
        category_id: categoryB,
        target: { type: "selected", product_ids: [productP1, productP3] },
      },
    );

    expect(preview.status).toBe(200);
    expect(preview.data).toMatchObject({
      matched_count: 2,
      updated_count: 1,
      unchanged_count: 1,
    });

    const applied = await postJson("/admin/products/bulk-category", {
      category_id: categoryB,
      target: { type: "selected", product_ids: [productP1, productP3] },
    });

    expect(applied.status).toBe(200);
    expect(applied.data).toMatchObject({
      matched_count: 2,
      updated_count: 1,
      unchanged_count: 1,
    });
  });

  it("updates every product matching the search and supplier filter", async () => {
    const preview = await postJson(
      "/admin/products/bulk-category/preview",
      {
        category_id: categoryA,
        target: {
          type: "filter",
          search: PREFIX,
          supplier_id: supplierA,
        },
      },
    );

    expect(preview.status).toBe(200);
    expect(preview.data).toMatchObject({
      matched_count: 3,
      updated_count: 3,
      unchanged_count: 0,
    });

    const applied = await postJson("/admin/products/bulk-category", {
      category_id: categoryA,
      target: {
        type: "filter",
        search: PREFIX,
        supplier_id: supplierA,
      },
    });

    expect(applied.status).toBe(200);
    expect(applied.data).toMatchObject({
      matched_count: 3,
      updated_count: 3,
      unchanged_count: 0,
    });

    const [p4] = await database!
      .select()
      .from(products)
      .where(eq(products.id, productP4));
    expect(p4.categoryId).toBe(categoryA);

    const [p3] = await database!
      .select()
      .from(products)
      .where(eq(products.id, productP3));
    expect(p3.categoryId).toBe(categoryB);

    const [p2] = await database!
      .select()
      .from(products)
      .where(eq(products.id, productP2));
    expect(p2.categoryId).toBe(categoryA);
  });

  it("rejects a filter target with no search or supplier and unknown categories", async () => {
    const emptyFilter = await postJson(
      "/admin/products/bulk-category/preview",
      {
        category_id: categoryA,
        target: { type: "filter", search: "  " },
      },
    );

    expect(emptyFilter.status).toBe(400);

    const missingCategory = await postJson(
      "/admin/products/bulk-category/preview",
      {
        category_id: randomUUID(),
        target: { type: "selected", product_ids: [productP1] },
      },
    );

    expect(missingCategory.status).toBe(400);
    expect(missingCategory.data).toMatchObject({
      error: "The selected category was not found.",
    });
  });

  it("allows staff to preview and apply a category change", async () => {
    state.role = "staff";

    const applied = await postJson("/admin/products/bulk-category", {
      category_id: categoryB,
      target: { type: "selected", product_ids: [productP4] },
    });

    expect(applied.status).toBe(200);
    expect(applied.data).toMatchObject({
      matched_count: 1,
      updated_count: 1,
    });
  });
});
