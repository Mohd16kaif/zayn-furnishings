import { randomUUID } from "node:crypto";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import express from "express";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { asc, eq, like } from "drizzle-orm";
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
  categories,
  productImages,
  products,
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
      email: "bulk-photos@example.com",
      name: "Bulk Photos Admin",
      role: "staff",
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
const PREFIX = `BULK-PHOTO-${Date.now().toString(36)}-${randomUUID().slice(0, 6)}`;
const PNG_1X1 = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAADUlEQVQImWP4////fwAJ+wP9CNHoHgAAAABJRU5ErkJggg==",
  "base64",
);

type PostgresClient = ReturnType<typeof postgres>;
type Database = ReturnType<typeof drizzle>;

let server: Server | null = null;
let baseUrl = "";
let client: PostgresClient | null = null;
let database: Database | null = null;
let mediaDir = "";
let categoryId = "";
let chairId = "";
let tableId = "";
let fullId = "";
let exactId = "";
let exactSuffixedId = "";
let existingImageId = "";

async function postJson(pathname: string, body: unknown) {
  const response = await fetch(`${baseUrl}${pathname}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return { status: response.status, data: await response.json() };
}

async function postFiles(
  pathname: string,
  files: Array<{ name: string; buffer: Buffer; type?: string }>,
) {
  const form = new FormData();

  for (const file of files) {
    form.append(
      "files",
      new Blob([file.buffer], {
        type: file.type ?? "image/png",
      }),
      file.name,
    );
  }

  const response = await fetch(`${baseUrl}${pathname}`, {
    method: "POST",
    body: form,
  });

  return { status: response.status, data: await response.json() };
}

beforeAll(async () => {
  if (!TEST_DATABASE_URL) {
    return;
  }

  mediaDir = await mkdtemp(path.join(tmpdir(), "zayn-bulk-photo-"));
  process.env.MEDIA_DIR = mediaDir;

  const { adminProductBulkPhotosRouter } = await import(
    "../src/routes/adminProductBulkPhotos"
  );

  const app = express();
  app.use(express.json());
  app.use("/admin", adminProductBulkPhotosRouter);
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

  const [category] = await database
    .insert(categories)
    .values({
      name: `${PREFIX} Category`,
      slug: `${PREFIX.toLowerCase()}-category`,
      isActive: true,
    })
    .returning();
  categoryId = category.id;

  const inserted = await database
    .insert(products)
    .values([
      {
        name: `${PREFIX} Chair`,
        slug: `${PREFIX.toLowerCase()}-chair`,
        sku: `${PREFIX}-CHAIR`,
        priceCents: 10000,
        categoryId,
      },
      {
        name: `${PREFIX} Table`,
        slug: `${PREFIX.toLowerCase()}-table`,
        sku: `${PREFIX}-TABLE`,
        priceCents: 20000,
        categoryId,
      },
      {
        name: `${PREFIX} Full Product`,
        slug: `${PREFIX.toLowerCase()}-full`,
        sku: `${PREFIX}-FULL`,
        priceCents: 30000,
        categoryId,
      },
      {
        name: `${PREFIX} Exact`,
        slug: `${PREFIX.toLowerCase()}-exact`,
        sku: `${PREFIX}-EXACT`,
        priceCents: 40000,
        categoryId,
      },
      {
        name: `${PREFIX} Exact Suffixed`,
        slug: `${PREFIX.toLowerCase()}-exact-2`,
        sku: `${PREFIX}-EXACT_2`,
        priceCents: 50000,
        categoryId,
      },
    ])
    .returning();
  chairId = inserted[0].id;
  tableId = inserted[1].id;
  fullId = inserted[2].id;
  exactId = inserted[3].id;
  exactSuffixedId = inserted[4].id;

  const [existingImage] = await database
    .insert(productImages)
    .values({
      productId: chairId,
      url: "https://media.example.test/media/products/existing.webp",
      storagePath: `products/${chairId}/${randomUUID()}.webp`,
      altText: "Existing photo",
      sortOrder: 0,
    })
    .returning();
  existingImageId = existingImage.id;

  await database.insert(productImages).values(
    Array.from({ length: 10 }, (_, index) => ({
      productId: fullId,
      url: `https://media.example.test/media/products/full-${index}.webp`,
      storagePath: `products/${fullId}/${randomUUID()}.webp`,
      altText: "Full photo",
      sortOrder: index,
    })),
  );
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
      .where(eq(categories.id, categoryId));
    await database
      .delete(adminUsers)
      .where(eq(adminUsers.id, state.adminId));
  }

  await client?.end();

  if (mediaDir) {
    await rm(mediaDir, { recursive: true, force: true });
  }
});

describeWithDatabase("bulk product photo preview", () => {
  it("matches SKUs, exact underscore SKUs and capacity while listing unmatched files", async () => {
    const response = await postJson("/admin/products/bulk-photos/preview", {
      files: [
        { filename: `${PREFIX}-CHAIR.jpg`, size: PNG_1X1.length },
        { filename: `${PREFIX}-CHAIR_2.jpg`, size: PNG_1X1.length },
        { filename: `${PREFIX}-MISSING.jpg`, size: PNG_1X1.length },
        { filename: "notes.txt", size: 20 },
        { filename: `${PREFIX}-CHAIR.jpg`, size: 9 * 1024 * 1024 },
        { filename: `${PREFIX}-FULL.jpg`, size: PNG_1X1.length },
        { filename: `${PREFIX}-EXACT_2.jpg`, size: PNG_1X1.length },
        { filename: `${PREFIX}-EXACT_3.jpg`, size: PNG_1X1.length },
      ],
    });

    expect(response.status).toBe(200);
    const files = response.data.files as Array<{
      filename: string;
      status: string;
      reason: string | null;
      product_id: string | null;
      slot: number | null;
      existing_images: number | null;
    }>;

    expect(response.data).toMatchObject({
      matched_count: 4,
      unmatched_count: 4,
      max_images: 10,
    });
    expect(files[0]).toMatchObject({
      status: "matched",
      product_id: chairId,
      slot: null,
      existing_images: 1,
    });
    expect(files[1]).toMatchObject({
      status: "matched",
      product_id: chairId,
      slot: 2,
      existing_images: 1,
    });
    expect(files[2]).toMatchObject({
      status: "unmatched",
      reason: "no_product",
      product_id: null,
    });
    expect(files[3]).toMatchObject({
      status: "unmatched",
      reason: "unsupported_type",
    });
    expect(files[4]).toMatchObject({
      status: "unmatched",
      reason: "too_large",
    });
    expect(files[5]).toMatchObject({
      status: "unmatched",
      reason: "full",
      product_id: fullId,
    });
    expect(files[6]).toMatchObject({
      status: "matched",
      product_id: exactSuffixedId,
      slot: null,
    });
    expect(files[7]).toMatchObject({
      status: "matched",
      product_id: exactId,
      slot: 3,
    });
  });
});

describeWithDatabase("bulk product photo attachment", () => {
  it("attaches new photos after existing ones without replacing them", async () => {
    const response = await postFiles("/admin/products/bulk-photos/attach", [
      { name: `${PREFIX}-CHAIR.jpg`, buffer: PNG_1X1 },
      { name: `${PREFIX}-CHAIR_2.jpg`, buffer: PNG_1X1 },
      { name: `${PREFIX}-MISSING.jpg`, buffer: PNG_1X1 },
    ]);

    expect(response.status).toBe(200);
    expect(response.data).toMatchObject({
      attached_count: 2,
      failed_count: 1,
    });
    const results = response.data.results as Array<{
      filename: string;
      status: string;
      reason: string | null;
      product_id: string | null;
      image?: { id: string; sort_order: number; alt_text: string };
    }>;

    expect(results[0]).toMatchObject({
      status: "attached",
      product_id: chairId,
    });
    expect(results[1]).toMatchObject({
      status: "attached",
      product_id: chairId,
    });
    expect(results[2]).toMatchObject({
      status: "unmatched",
      reason: "no_product",
    });

    const rows = await database!
      .select()
      .from(productImages)
      .where(eq(productImages.productId, chairId))
      .orderBy(asc(productImages.sortOrder));
    const existing = rows.find((row) => row.id === existingImageId);

    expect(existing).toMatchObject({
      id: existingImageId,
      altText: "Existing photo",
      sortOrder: 0,
      url: "https://media.example.test/media/products/existing.webp",
    });
    expect(rows).toHaveLength(3);
    expect(rows.map((row) => row.sortOrder)).toEqual([0, 1, 2]);
    expect(rows[1].altText).toBe(`${PREFIX} Chair`);
    expect(rows[2].altText).toBe(`${PREFIX} Chair`);
    expect(rows[1].url).toContain("/media/products/");
    expect(rows[1].storagePath).toMatch(
      new RegExp(`^products/${chairId}/[0-9a-f-]+\\.webp$`),
    );
    expect(
      await readdir(path.join(mediaDir, "products", chairId)),
    ).toHaveLength(2);

    const auditRows = await database!
      .select()
      .from(auditLog)
      .where(eq(auditLog.adminUserId, state.adminId));
    expect(
      auditRows.filter((row) => row.action === "product.image.add").length,
    ).toBeGreaterThanOrEqual(2);
  });

  it("rejects non-image bytes per file and reports the reason", async () => {
    const response = await postFiles("/admin/products/bulk-photos/attach", [
      {
        name: `${PREFIX}-TABLE.jpg`,
        buffer: Buffer.from("not an image"),
        type: "image/jpeg",
      },
    ]);

    expect(response.status).toBe(200);
    expect(response.data).toMatchObject({
      attached_count: 0,
      failed_count: 1,
    });
    const results = response.data.results as Array<{
      status: string;
      reason: string | null;
      message: string | null;
    }>;

    expect(results[0]).toMatchObject({
      status: "error",
      reason: "invalid_image",
    });
    expect(results[0].message).toContain("not a JPG, PNG, or WebP image");

    const rows = await database!
      .select()
      .from(productImages)
      .where(eq(productImages.productId, tableId));
    expect(rows).toHaveLength(0);
  });

  it("handles a larger set across multiple batches", async () => {
    const first = await postFiles("/admin/products/bulk-photos/attach", [
      { name: `${PREFIX}-TABLE.jpg`, buffer: PNG_1X1 },
      { name: `${PREFIX}-TABLE_2.jpg`, buffer: PNG_1X1 },
      { name: `${PREFIX}-TABLE_3.jpg`, buffer: PNG_1X1 },
      { name: `${PREFIX}-TABLE_4.jpg`, buffer: PNG_1X1 },
      { name: `${PREFIX}-TABLE_5.jpg`, buffer: PNG_1X1 },
    ]);

    expect(first.status).toBe(200);
    expect(first.data).toMatchObject({
      attached_count: 5,
      failed_count: 0,
    });

    const second = await postFiles("/admin/products/bulk-photos/attach", [
      { name: `${PREFIX}-TABLE_6.jpg`, buffer: PNG_1X1 },
      { name: `${PREFIX}-TABLE_7.jpg`, buffer: PNG_1X1 },
    ]);

    expect(second.status).toBe(200);
    expect(second.data).toMatchObject({
      attached_count: 2,
      failed_count: 0,
    });

    const rows = await database!
      .select()
      .from(productImages)
      .where(eq(productImages.productId, tableId))
      .orderBy(asc(productImages.sortOrder));
    expect(rows).toHaveLength(7);
    expect(rows.map((row) => row.sortOrder)).toEqual([
      0, 1, 2, 3, 4, 5, 6,
    ]);
  });

  it("refuses a product already at the ten-photo limit and rejects more than five files per batch", async () => {
    const full = await postFiles("/admin/products/bulk-photos/attach", [
      { name: `${PREFIX}-FULL.jpg`, buffer: PNG_1X1 },
    ]);

    expect(full.status).toBe(200);
    expect(full.data).toMatchObject({
      attached_count: 0,
      failed_count: 1,
    });
    expect(full.data.results[0]).toMatchObject({
      status: "unmatched",
      reason: "full",
    });

    const tooMany = await postFiles(
      "/admin/products/bulk-photos/attach",
      Array.from({ length: 6 }, (_, index) => ({
        name: `${PREFIX}-TABLE_${index + 8}.jpg`,
        buffer: PNG_1X1,
      })),
    );

    expect(tooMany.status).toBe(400);
    expect(tooMany.data).toMatchObject({
      error: 'You can upload up to 5 photos at a time using the "files" field.',
    });

    const fullRows = await database!
      .select()
      .from(productImages)
      .where(eq(productImages.productId, fullId));
    expect(fullRows).toHaveLength(10);
  });
});
