import { randomBytes } from "node:crypto";
import { count, eq, inArray, like, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import {
  afterAll,
  beforeAll,
  describe,
  expect,
  it,
} from "vitest";
import type { Database } from "../src/db/client";
import {
  adminUsers,
  auditLog,
  categories,
  productImages,
  products,
  stockMovements,
  suppliers,
} from "../src/db/schema";
import {
  analyzeFlexibleCsv,
  analyzeFlexibleFile,
  previewFlexibleCsv,
} from "../src/lib/flexibleProductImport";
import { makeXlsxWorkbookBuffer } from "./helpers/flexibleFixtures";
import {
  applyProductImport,
  previewProductImport,
  productImportFileHash,
  type ProductImportRow,
} from "../src/lib/productImport";
import { signProductImportPreview } from "../src/lib/productImportToken";

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
const describeWithDatabase = TEST_DATABASE_URL
  ? describe
  : describe.skip;
const SECRET = `test-product-import-db-secret-${"x".repeat(20)}`;
const HEADER =
  "sku,name,category_slug,colour,material,width_in,depth_in,height_in,dimensions_text";

let client: ReturnType<typeof postgres> | null = null;
let database: Database;
let adminId = "";
let categoryId = "";
let categorySlug = "";
let supplierId = "";

function uniqueLabel(): string {
  return `${Date.now()}-${randomBytes(4).toString("hex")}`;
}

function csv(body: string): Buffer {
  return Buffer.from(body, "utf8");
}

async function createAdmin() {
  const [admin] = await database
    .insert(adminUsers)
    .values({
      email: `product-import-${uniqueLabel()}@example.com`,
      role: "owner",
      isActive: true,
    })
    .returning();

  return admin;
}

async function createCategory() {
  const [category] = await database
    .insert(categories)
    .values({
      name: `Import category ${uniqueLabel()}`,
      slug: `import-category-${uniqueLabel()}`,
      isActive: true,
    })
    .returning();

  return category;
}

function tokenFor(buffer: Buffer, now?: Date): string {
  return signProductImportPreview({
    fileHash: productImportFileHash(buffer),
    supplierId,
    secret: SECRET,
    now,
  });
}

async function preview(buffer: Buffer) {
  return previewProductImport(database, buffer);
}

async function apply(buffer: Buffer, token: string) {
  return applyProductImport(database, {
    adminId,
    buffer,
    previewToken: token,
    supplierId,
    secret: SECRET,
  });
}

async function productsWithPrefix(prefix: string) {
  return database
    .select()
    .from(products)
    .where(like(products.sku, `${prefix}%`))
    .orderBy(products.slug);
}

async function auditCount(): Promise<number> {
  const [row] = await database
    .select({ value: count() })
    .from(auditLog)
    .where(eq(auditLog.adminUserId, adminId));

  return Number(row?.value ?? 0);
}

function categoriesOf(
  rows: ProductImportRow[],
): Array<string | null> {
  return rows.map((row) => row.values?.categoryId ?? null);
}

beforeAll(async () => {
  if (!TEST_DATABASE_URL) {
    return;
  }

  client = postgres(TEST_DATABASE_URL, {
    max: 5,
    prepare: false,
    onnotice: () => {},
  });
  database = drizzle(client);

  const admin = await createAdmin();
  adminId = admin.id;
  const category = await createCategory();
  categoryId = category.id;
  categorySlug = category.slug;
  const [supplier] = await database
    .insert(suppliers)
    .values({ name: `Import supplier ${uniqueLabel()}` })
    .returning();
  supplierId = supplier.id;
});

afterAll(async () => {
  if (!client) {
    return;
  }

  const added = await database
    .select({ id: products.id })
    .from(products)
    .where(
      sql`${products.sku} like ${"IMP-%"} or ${products.sku} like ${"EXIST-%"} or ${products.sku} like ${"CASE-%"} or ${products.sku} like ${"NEW-%"} or ${products.sku} like ${"SAME-%"} or ${products.sku} like ${"ROLL-%"}`,
    );
  const productIds = added.map((row) => row.id);

  if (productIds.length > 0) {
    await database
      .delete(stockMovements)
      .where(inArray(stockMovements.productId, productIds));
    await database
      .delete(productImages)
      .where(inArray(productImages.productId, productIds));
    await database
      .delete(products)
      .where(inArray(products.id, productIds));
  }

  if (categoryId) {
    await database
      .delete(auditLog)
      .where(eq(auditLog.adminUserId, adminId));
    await database
      .delete(categories)
      .where(eq(categories.id, categoryId));
    if (supplierId) {
      await database
        .delete(suppliers)
        .where(eq(suppliers.id, supplierId));
    }
    await database
      .delete(adminUsers)
      .where(eq(adminUsers.id, adminId));
  }

  await client.end();
});

describeWithDatabase("product import preview and apply", () => {
  it("previews without writing", async () => {
    const before = await auditCount();
    const buffer = csv(
      `${HEADER}\nIMP-${uniqueLabel()},Preview Only,${categorySlug},Black,,1,2,3,\n`,
    );
    const result = await preview(buffer);

    expect(result.totals).toMatchObject({ create: 1, error: 0 });
    expect(await auditCount()).toBe(before);
  });

  it("applies drafts with zero price and stock, category warnings and audit rows", async () => {
    const label = uniqueLabel();
    const prefix = `IMP-${label}`;
    const buffer = csv(
      `${HEADER}\n` +
        `${prefix}-1, Oak Chest ,${categorySlug},Walnut,Oak,40.5,18.25,50.25,\n` +
        `${prefix}-2,"Oak, Chest",missing-category,Black,,30,20,,\n`,
    );
    const previewResult = await preview(buffer);

    expect(previewResult.totals).toMatchObject({
      rows: 2,
      create: 2,
      error: 0,
      skip_existing_sku: 0,
    });
    expect(categoriesOf(previewResult.rows)).toEqual([
      categoryId,
      null,
    ]);
    expect(previewResult.rows[1].warnings.join(" ")).toContain(
      "was not found",
    );

    const result = await apply(buffer, tokenFor(buffer));

    expect(result).toMatchObject({
      created: 2,
      skipped: 0,
      errors: 0,
    });

    const rows = await productsWithPrefix(prefix);

    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      name: "Oak Chest",
      status: "draft",
      priceCents: 0,
      stockQty: 0,
      madeToOrder: true,
      widthIn: "40.50",
      depthIn: "18.25",
      heightIn: "50.25",
      material: "Oak",
      color: "Walnut",
      categoryId,
      supplierId,
      sku: `${prefix}-1`,
    });
    expect(rows[0].slug).toBe(`oak-chest-${prefix}-1`.toLowerCase());
    expect(rows[1].name).toBe("Oak, Chest");
    expect(rows[1].categoryId).toBeNull();

    const imageCount = await database
      .select({ value: count() })
      .from(productImages)
      .where(
        inArray(
          productImages.productId,
          rows.map((row) => row.id),
        ),
      );
    const movementCount = await database
      .select({ value: count() })
      .from(stockMovements)
      .where(
        inArray(
          stockMovements.productId,
          rows.map((row) => row.id),
        ),
      );

    expect(Number(imageCount[0]?.value ?? 0)).toBe(0);
    expect(Number(movementCount[0]?.value ?? 0)).toBe(0);

    const audits = await database
      .select()
      .from(auditLog)
      .where(eq(auditLog.adminUserId, adminId));

    expect(
      audits.filter((row) => row.action === "product.import"),
    ).toHaveLength(1);
    expect(
      audits.filter((row) => row.action === "product.create"),
    ).toHaveLength(2);
    expect(
      audits.find((row) => row.action === "product.import")?.details,
    ).toMatchObject({
      created_count: 2,
      skipped_count: 0,
      error_count: 0,
    });

    const second = await apply(buffer, tokenFor(buffer));

    expect(second).toMatchObject({
      created: 0,
      skipped: 2,
      errors: 0,
    });

    const afterSecond = await productsWithPrefix(prefix);

    expect(afterSecond).toHaveLength(2);
    expect(afterSecond[0]).toEqual(rows[0]);
  });

  it("stores the optional product data on apply", async () => {
    const label = uniqueLabel();
    const sku = `IMP-${label}-FULL`;
    const header =
      "sku,name,category_slug,colour,material,width_in,depth_in,height_in,dimensions_text,description,price,key_features,style,assembly_required,image_urls";
    const buffer = csv(
      `${header}\n` +
        `${sku},Full Chair,${categorySlug},Black,Oak,20,21,32,25W x 21D,` +
        "A sturdy chair.,404.50,Solid wood|Hand finished,Modern,yes," +
        "https://example.com/main.jpg|https://example.com/detail.jpg\n",
    );

    await apply(buffer, tokenFor(buffer));

    const [created] = await productsWithPrefix(sku);

    expect(created).toMatchObject({
      sku,
      description: "A sturdy chair.",
      priceCents: 40450,
      keyFeatures: ["Solid wood", "Hand finished"],
      style: "Modern",
      assemblyRequired: true,
      dimensionsText: "25W x 21D",
      pendingImageUrls: [
        "https://example.com/main.jpg",
        "https://example.com/detail.jpg",
      ],
    });

    const imageCount = await database
      .select({ value: count() })
      .from(productImages)
      .where(eq(productImages.productId, created.id));

    expect(Number(imageCount[0]?.value ?? 0)).toBe(0);
  });

  it("imports the flexible price as-is and keeps products as drafts", async () => {
    const label = uniqueLabel();
    const sku = `IMP-${label}-PRICE`;
    const buffer = csv(
      `SKU,Display Name,Price\n${sku},Price Chair,10.00\n`,
    );
    const analysis = analyzeFlexibleCsv(buffer, []);
    const config = {
      ...analysis.defaultConfig,
      options: {
        ...analysis.defaultConfig.options,
        priceMode: "cost",
        costMultiplier: "1.65",
      },
    };
    const { preview, prepared } = await previewFlexibleCsv(
      database,
      buffer,
      config,
    );

    expect(preview.sampleProducts[0]).toMatchObject({
      sku,
      priceCents: 1000,
    });

    const importedAt = new Date("2026-12-30T10:00:00.000Z");
    const result = await applyProductImport(database, {
      adminId,
      buffer: prepared.buffer,
      previewToken: signProductImportPreview({
        fileHash: prepared.virtualHash,
        supplierId,
        secret: SECRET,
      }),
      supplierId,
      sourceFileName: "supplier-price.csv",
      sourceRowNumbers: prepared.meta.map((meta) => meta.sourceLine),
      secret: SECRET,
      now: importedAt,
    });

    expect(result.created).toBe(1);

    const [created] = await productsWithPrefix(sku);

    expect(created).toMatchObject({
      sku,
      name: "Price Chair",
      status: "draft",
      supplierId,
      priceCents: 1000,
      supplierCostCents: 1000,
      sourceFileName: "supplier-price.csv",
      sourceRowNumber: 2,
      importedAt,
      stockQty: 0,
      madeToOrder: true,
    });
  });

  it("imports valid rows and skips problem rows when allowed", async () => {
    const label = uniqueLabel();
    const sku = `IMP-${label}-GOOD`;
    const buffer = csv(
      `SKU,Display Name,Price\n${sku},Good Chair,15.00\n,Missing SKU,20.00\n`,
    );
    const { preview, prepared } = await previewFlexibleCsv(
      database,
      buffer,
      analyzeFlexibleCsv(buffer, []).defaultConfig,
    );

    expect(preview.totals).toMatchObject({
      create: 1,
      error: 1,
    });

    const result = await applyProductImport(database, {
      adminId,
      buffer: prepared.buffer,
      previewToken: signProductImportPreview({
        fileHash: prepared.virtualHash,
        supplierId,
        secret: SECRET,
      }),
      supplierId,
      skipErrorRows: true,
      secret: SECRET,
    });

    expect(result).toMatchObject({
      created: 1,
      skipped: 0,
      errors: 1,
    });
    expect(await productsWithPrefix(sku)).toHaveLength(1);
  });

  it("stores formula-looking cells as plain text", async () => {
    const label = uniqueLabel();
    const sku = `IMP-${label}-FORMULA`;
    const buffer = csv(
      `${HEADER}\n` +
        ` ${sku} ,=SUM(A1:A2),${categorySlug},+Black,@Oak,1,2,3,\n`,
    );

    await apply(buffer, tokenFor(buffer));

    const [created] = await productsWithPrefix(sku);

    expect(created).toMatchObject({
      sku,
      name: "=SUM(A1:A2)",
      color: "+Black",
      material: "@Oak",
    });
  });

  it("skips existing SKUs and never modifies them", async () => {
    const label = uniqueLabel();
    const sku = `EXIST-${label}`;
    const [existing] = await database
      .insert(products)
      .values({
        name: "Owner Edited Product",
        slug: `owner-edited-${label}`,
        priceCents: 4599,
        sku,
        stockQty: 7,
        status: "active",
        categoryId,
      })
      .returning();
    const buffer = csv(
      `${HEADER}\n${sku},Imported Different Name,${categorySlug},Black,,1,2,3,\n`,
    );

    const result = await preview(buffer);

    expect(result.rows[0].status).toBe("skip_existing_sku");
    expect(result.rows[0].reason).toContain("already exists");

    const applied = await apply(buffer, tokenFor(buffer));

    expect(applied).toMatchObject({
      created: 0,
      skipped: 1,
      errors: 0,
    });

    const [after] = await database
      .select()
      .from(products)
      .where(eq(products.id, existing.id));

    expect(after).toEqual(existing);
  });

  it("fills only an empty product_page_url for existing skipped SKUs", async () => {
    const label = uniqueLabel();
    const sku = `EXIST-${label}`;
    const keepSku = `EXIST-${label}-KEEP`;
    const spaceSku = `EXIST-${label}-SPACE`;
    const nearSku = `EXIST-${label}-EXTRA`;
    const url =
      "https://nj.homelegance.com/seat_accentchairs/swivel-chair/link-1/";
    const ownerUrl =
      "https://nj.homelegance.com/seat_accentchairs/swivel-chair/keep-1/";
    const [existing] = await database
      .insert(products)
      .values({
        name: "Owner Edited Product",
        slug: `owner-edited-${label}`,
        priceCents: 4599,
        sku,
        stockQty: 7,
        status: "active",
        categoryId,
        productPageUrl: null,
      })
      .returning();
    const [keep] = await database
      .insert(products)
      .values({
        name: "Keep Link Product",
        slug: `keep-link-${label}`,
        priceCents: 2500,
        sku: keepSku,
        status: "draft",
        productPageUrl: ownerUrl,
      })
      .returning();
    const [spaced] = await database
      .insert(products)
      .values({
        name: "Spaced Link Product",
        slug: `spaced-link-${label}`,
        priceCents: 2500,
        sku: spaceSku,
        status: "draft",
        productPageUrl: "   ",
      })
      .returning();
    const [near] = await database
      .insert(products)
      .values({
        name: "Near SKU Product",
        slug: `near-sku-${label}`,
        priceCents: 2500,
        sku: nearSku,
        status: "draft",
        productPageUrl: null,
      })
      .returning();
    const buffer = csv(
      `${HEADER},product_page_url\n` +
        `${sku},Imported Different Name,${categorySlug},Black,,1,2,3,,${url}\n` +
        `${keepSku},Keep Name,,,,1,2,3,,${url}\n` +
        `${spaceSku},Space Name,,,,1,2,3,,${url}\n`,
    );

    const applied = await apply(buffer, tokenFor(buffer));

    expect(applied).toMatchObject({
      created: 0,
      skipped: 3,
      errors: 0,
    });

    const rows = await database
      .select()
      .from(products)
      .where(
        inArray(products.id, [
          existing.id,
          keep.id,
          spaced.id,
          near.id,
        ]),
      );
    const byId = new Map(rows.map((row) => [row.id, row]));

    expect(byId.get(existing.id)).toMatchObject({
      ...existing,
      productPageUrl: url,
      updatedAt: expect.any(Date),
    });
    expect(byId.get(keep.id)).toEqual(keep);
    expect(byId.get(spaced.id)).toMatchObject({
      ...spaced,
      productPageUrl: url,
      updatedAt: expect.any(Date),
    });
    expect(byId.get(near.id)).toEqual(near);
  });

  it("saves an XLSX SKU hyperlink onto an existing skipped product", async () => {
    const label = uniqueLabel();
    const sku = `EXIST-${label}-XLSX`;
    const url = `https://nj.homelegance.com/seat_accentchairs/swivel-chair/${label}/`;
    const [existing] = await database
      .insert(products)
      .values({
        name: "Existing XLSX Product",
        slug: `existing-xlsx-${label}`,
        priceCents: 2500,
        sku,
        status: "draft",
        productPageUrl: null,
      })
      .returning();
    const xlsx = makeXlsxWorkbookBuffer([
      {
        name: "Products",
        rows: [
          ["SKU", "Display Name", "Price"],
          [sku, "Supplier XLSX Name", 100],
        ],
        hyperlinks: [{ cellRef: "A2", url }],
      },
    ]);
    const analysis = await analyzeFlexibleFile(xlsx, "supplier.xlsx", []);
    const { prepared } = await previewFlexibleCsv(
      database,
      xlsx,
      analysis.defaultConfig,
      { filename: "supplier.xlsx" },
    );
    const result = await applyProductImport(database, {
      adminId,
      buffer: prepared.buffer,
      previewToken: signProductImportPreview({
        fileHash: prepared.virtualHash,
        supplierId,
        secret: SECRET,
      }),
      supplierId,
      sourceFileName: "supplier.xlsx",
      sourceRowNumbers: prepared.meta.map((meta) => meta.sourceLine),
      skipErrorRows: true,
      secret: SECRET,
      maxBytes: 80 * 1024 * 1024,
      maxRows: 5000,
      includeBlankRows: true,
    });

    expect(result).toMatchObject({
      created: 0,
      skipped: 1,
      errors: 0,
    });

    const [after] = await database
      .select()
      .from(products)
      .where(eq(products.id, existing.id));

    expect(after).toMatchObject({
      ...existing,
      productPageUrl: url,
      updatedAt: expect.any(Date),
    });
  });

  it("matches existing SKUs case-insensitively and trims new SKUs", async () => {
    const label = uniqueLabel();
    const existingSku = `CASE-${label}`;
    const [existing] = await database
      .insert(products)
      .values({
        name: "Case Product",
        slug: `case-product-${label}`,
        priceCents: 2500,
        sku: existingSku,
        status: "draft",
      })
      .returning();
    const newSku = `NEW-${label}`;
    const buffer = csv(
      `${HEADER}\n` +
        `  ${existingSku.toLowerCase()}  ,Case Variant,,Black,,1,2,3,\n` +
        `  ${newSku}  ,Trimmed SKU,,White,,4,5,6,\n`,
    );

    const previewResult = await preview(buffer);

    expect(previewResult.rows.map((row) => row.status)).toEqual([
      "skip_existing_sku",
      "create",
    ]);

    await apply(buffer, tokenFor(buffer));

    const [existingAfter] = await database
      .select()
      .from(products)
      .where(eq(products.id, existing.id));
    const created = await productsWithPrefix(newSku);

    expect(existingAfter).toEqual(existing);
    expect(created).toHaveLength(1);
    expect(created[0].sku).toBe(newSku);
  });

  it("rejects the whole file when one row is invalid during apply", async () => {
    const label = uniqueLabel();
    const prefix = `IMP-${label}`;
    const buffer = csv(
      `${HEADER}\n` +
        `${prefix}-1,Valid Row,,Black,,1,2,3,\n` +
        `${prefix}-2,Duplicate Row,,Black,,1,2,3,\n` +
        ` ${prefix}-2 ,Duplicate Row Two,,Black,,1,2,3,\n`,
    );
    const previewResult = await preview(buffer);

    expect(previewResult.rows.map((row) => row.status)).toEqual([
      "create",
      "create",
      "error",
    ]);

    await expect(
      apply(buffer, tokenFor(buffer)),
    ).rejects.toMatchObject({ status: 422 });

    expect(await productsWithPrefix(prefix)).toHaveLength(0);
  });

  it("rejects stale and tampered tokens without writing", async () => {
    const label = uniqueLabel();
    const prefix = `IMP-${label}`;
    const buffer = csv(
      `${HEADER}\n${prefix}-1,Token Row,,Black,,1,2,3,\n`,
    );
    const expired = tokenFor(
      buffer,
      new Date(Date.now() - 16 * 60 * 1000),
    );
    const valid = tokenFor(buffer);
    const tampered = `${valid.slice(0, -1)}${
      valid.endsWith("0") ? "1" : "0"
    }`;

    await expect(
      apply(buffer, expired),
    ).rejects.toMatchObject({ status: 409 });
    await expect(
      apply(buffer, tampered),
    ).rejects.toMatchObject({ status: 409 });

    expect(await productsWithPrefix(prefix)).toHaveLength(0);
  });

  it("rolls back every row when an insert fails mid-transaction", async () => {
    const label = uniqueLabel();
    const prefix = `ROLL-${label}`;
    const buffer = csv(
      `${HEADER}\n` +
        `${prefix}-1,First Valid Row,,Black,,1,2,3,\n` +
        `${prefix}-2,ROLLBACK MARKER,,Black,,4,5,6,\n`,
    );
    const before = await auditCount();

    await database.execute(sql`
      create or replace function test_fail_product_import()
      returns trigger as $$
      begin
        if new.name = 'ROLLBACK MARKER' then
          raise exception 'forced product import failure';
        end if;
        return new;
      end;
      $$ language plpgsql
    `);
    await database.execute(
      sql`drop trigger if exists test_fail_product_import_trigger on products`,
    );
    await database.execute(sql`
      create trigger test_fail_product_import_trigger
      before insert on products
      for each row execute function test_fail_product_import()
    `);

    try {
      await expect(
        apply(buffer, tokenFor(buffer)),
      ).rejects.toThrow();
    } finally {
      await database.execute(
        sql`drop trigger if exists test_fail_product_import_trigger on products`,
      );
      await database.execute(
        sql`drop function if exists test_fail_product_import()`,
      );
    }

    expect(await productsWithPrefix(prefix)).toHaveLength(0);
    expect(await auditCount()).toBe(before);
  });

  it("creates unique slugs for 50 products with the same name", async () => {
    const label = uniqueLabel();
    const prefix = `SAME-${label}`;
    const rows = Array.from(
      { length: 50 },
      (_, index) => `${prefix}-${index},Oak Chest,${categorySlug},Brown,,1,2,3,`,
    );
    const buffer = csv(`${HEADER}\n${rows.join("\n")}\n`);

    const expectedBaseSlug = `oak-chest-${prefix}-0`.toLowerCase();

    await database.insert(products).values({
      name: "Slug Blocker",
      slug: expectedBaseSlug,
      priceCents: 1000,
      sku: `IMP-blocker-${label}`,
      status: "draft",
    });

    const result = await apply(buffer, tokenFor(buffer));

    expect(result.created).toBe(50);

    const created = await productsWithPrefix(prefix);
    const slugs = created.map((row) => row.slug);

    expect(created).toHaveLength(50);
    expect(new Set(slugs).size).toBe(50);
    expect(slugs).toContain(`${expectedBaseSlug}-2`);
    expect(
      created.every(
        (row) =>
          row.name === "Oak Chest" &&
          row.status === "draft" &&
          row.priceCents === 0 &&
          row.stockQty === 0,
      ),
    ).toBe(true);
  });
});
