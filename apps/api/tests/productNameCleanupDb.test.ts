import { randomBytes } from "node:crypto";
import { inArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import {
  afterAll,
  afterEach,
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
  productNameCleanupBatches,
  products,
  suppliers,
} from "../src/db/schema";
import {
  applyProductNameCleanup,
  listProductNameCleanupBatches,
  previewProductNameCleanup,
  undoProductNameCleanupBatch,
} from "../src/lib/productNameCleanup";
import {
  applyProductImport,
  productImportFileHash,
} from "../src/lib/productImport";
import { signProductImportPreview } from "../src/lib/productImportToken";

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
const describeWithDatabase = TEST_DATABASE_URL
  ? describe
  : describe.skip;
const SECRET = `test-name-cleanup-db-secret-${"x".repeat(20)}`;

let client: ReturnType<typeof postgres> | null = null;
let database: Database;
let adminId = "";
const supplierIds: string[] = [];
const productIds: string[] = [];
const categoryIds: string[] = [];

function uniqueLabel(): string {
  return `${Date.now()}-${randomBytes(4).toString("hex")}`;
}

async function createSupplier(name: string) {
  const [supplier] = await database
    .insert(suppliers)
    .values({ name: `${name} ${uniqueLabel()}` })
    .returning();

  supplierIds.push(supplier.id);

  return supplier;
}

async function createProduct(options: {
  supplierId: string;
  sku: string;
  name: string;
  description?: string | null;
  seoTitle?: string | null;
  seoDescription?: string | null;
  keyFeatures?: string[] | null;
  status?: "draft" | "active" | "archived";
  categoryId?: string | null;
}) {
  const label = uniqueLabel();
  const [product] = await database
    .insert(products)
    .values({
      name: options.name,
      slug: `cleanup-product-${label}`,
      sku: options.sku,
      description: options.description ?? null,
      seoTitle: options.seoTitle ?? null,
      seoDescription: options.seoDescription ?? null,
      keyFeatures: options.keyFeatures ?? null,
      priceCents: 2000,
      supplierCostCents: 1000,
      stockQty: 3,
      status: options.status ?? "draft",
      supplierId: options.supplierId,
      categoryId: options.categoryId ?? null,
    })
    .returning();

  productIds.push(product.id);

  return product;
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
  database = drizzle(client) as unknown as Database;

  const [admin] = await database
    .insert(adminUsers)
    .values({
      email: `name-cleanup-${uniqueLabel()}@example.com`,
      role: "owner",
      isActive: true,
    })
    .returning();

  adminId = admin.id;
});

afterEach(async () => {
  if (!TEST_DATABASE_URL) {
    return;
  }

  await database
    .delete(productNameCleanupBatches)
    .where(inArray(productNameCleanupBatches.adminUserId, [adminId]));

  if (productIds.length > 0) {
    await database
      .delete(products)
      .where(inArray(products.id, productIds));
    productIds.length = 0;
  }

  await database
    .delete(auditLog)
    .where(inArray(auditLog.adminUserId, [adminId]));
});

afterAll(async () => {
  if (!client) {
    return;
  }

  if (categoryIds.length > 0) {
    await database
      .delete(categories)
      .where(inArray(categories.id, categoryIds));
  }

  if (supplierIds.length > 0) {
    await database
      .delete(suppliers)
      .where(inArray(suppliers.id, supplierIds));
  }

  await database.delete(adminUsers).where(inArray(adminUsers.id, [adminId]));
  await client.end();
});

describeWithDatabase("product name cleanup", () => {
  it("previews supplier text, applies edited rows, and can undo", async () => {
    const supplierA = await createSupplier("Cleanup Supplier A");
    const supplierB = await createSupplier("Cleanup Supplier B");
    const [category] = await database
      .insert(categories)
      .values({
        name: `Cleanup Category ${uniqueLabel()}`,
        slug: `cleanup-category-${uniqueLabel()}`,
        isActive: true,
      })
      .returning();

    categoryIds.push(category.id);

    const token = uniqueLabel();
    const good = await createProduct({
      supplierId: supplierA.id,
      sku: `CLEAN-${token}-GOOD`,
      name: "D9002 Grey QB + NS + DR",
      description:
        "The D9002 table by Global Furniture USA includes 7 pc.",
      seoTitle: "D9002 Grey Sofa",
      seoDescription:
        "The D9002 sofa is made by Global Furniture USA.",
      keyFeatures: ["D9002 soft drawers", "Hand finished"],
      status: "active",
      categoryId: category.id,
    });
    const review = await createProduct({
      supplierId: supplierA.id,
      sku: `CLEAN-${token}-REVIEW`,
      name: "D9002 Sofa BL (3)",
      description: "A sofa with marker (1/6) and XYZ code.",
    });
    const unchanged = await createProduct({
      supplierId: supplierA.id,
      sku: `CLEAN-${token}-SAME`,
      name: "Sofa",
    });
    const otherSupplier = await createProduct({
      supplierId: supplierB.id,
      sku: `CLEAN-${token}-OTHER`,
      name: "D9002 QB + NS",
    });

    const preview = await previewProductNameCleanup(database, {
      supplierId: supplierA.id,
    });

    expect(preview.supplierId).toBe(supplierA.id);
    expect(preview.supplierName).toBe(supplierA.name);
    expect(preview.counts).toEqual({
      total: 3,
      changed: 1,
      needsReview: 1,
      unchanged: 1,
    });
    expect(preview.rows.map((row) => row.productId)).not.toContain(
      otherSupplier.id,
    );

    const goodRow = preview.rows.find(
      (row) => row.productId === good.id,
    )!;
    const reviewRow = preview.rows.find(
      (row) => row.productId === review.id,
    )!;
    const unchangedRow = preview.rows.find(
      (row) => row.productId === unchanged.id,
    )!;

    expect(goodRow).toMatchObject({
      status: "change",
      oldName: "D9002 Grey QB + NS + DR",
      newName: "Grey Queen Bed + Nightstand + Dresser",
      newDescription: "The table includes 7-piece.",
      newSeoTitle: "Grey Sofa",
      newSeoDescription: "The sofa is made.",
      newKeyFeatures: ["soft drawers", "Hand finished"],
      reviewIssues: [],
    });
    expect(reviewRow).toMatchObject({
      status: "needs_review",
      newName: "Sofa BL (3)",
      reviewIssues: expect.arrayContaining([
        'Name: Unclear marker "(3)"',
        'Name: Unknown code "BL"',
        'Description: Unclear marker "(1/6)"',
        'Description: Unknown code "XYZ"',
      ]),
    });
    expect(unchangedRow).toMatchObject({
      status: "unchanged",
      oldName: "Sofa",
      newName: "Sofa",
    });

    const [beforeApply] = await database
      .select()
      .from(products)
      .where(inArray(products.id, [good.id]));

    expect(beforeApply.name).toBe("D9002 Grey QB + NS + DR");

    await expect(
      applyProductNameCleanup(database, {
        adminId,
        supplierId: supplierA.id,
        rows: [
          {
            productId: otherSupplier.id,
            name: "Changed",
          },
        ],
      }),
    ).rejects.toMatchObject({ status: 400 });

    const applied = await applyProductNameCleanup(database, {
      adminId,
      supplierId: supplierA.id,
      rows: [
        {
          productId: good.id,
          name: goodRow.newName,
          description: goodRow.newDescription,
          seoTitle: goodRow.newSeoTitle,
          seoDescription: goodRow.newSeoDescription,
          keyFeatures: goodRow.newKeyFeatures,
        },
      ],
    });

    expect(applied.updatedCount).toBe(1);
    expect(applied.batch.itemCount).toBe(1);

    const [afterApply] = await database
      .select()
      .from(products)
      .where(inArray(products.id, [good.id]));

    expect(afterApply).toMatchObject({
      name: "Grey Queen Bed + Nightstand + Dresser",
      description: "The table includes 7-piece.",
      seoTitle: "Grey Sofa",
      seoDescription: "The sofa is made.",
      keyFeatures: ["soft drawers", "Hand finished"],
      sku: good.sku,
      supplierId: supplierA.id,
      priceCents: good.priceCents,
      supplierCostCents: good.supplierCostCents,
      stockQty: good.stockQty,
      status: "active",
      categoryId: category.id,
    });

    const [reviewAfterApply] = await database
      .select()
      .from(products)
      .where(inArray(products.id, [review.id]));

    expect(reviewAfterApply.name).toBe("D9002 Sofa BL (3)");

    const batches = await listProductNameCleanupBatches(database);

    expect(batches).toEqual([
      expect.objectContaining({
        id: applied.batch.id,
        supplier_id: supplierA.id,
        supplier_name: supplierA.name,
        item_count: 1,
        undone_at: null,
      }),
    ]);

    const undone = await undoProductNameCleanupBatch(database, {
      adminId,
      batchId: applied.batch.id,
    });

    expect(undone).toEqual({
      restored_count: 1,
      skipped_count: 0,
      skipped: [],
    });

    const [afterUndo] = await database
      .select()
      .from(products)
      .where(inArray(products.id, [good.id]));

    expect(afterUndo).toMatchObject({
      name: "D9002 Grey QB + NS + DR",
      description:
        "The D9002 table by Global Furniture USA includes 7 pc.",
      seoTitle: "D9002 Grey Sofa",
      seoDescription:
        "The D9002 sofa is made by Global Furniture USA.",
      keyFeatures: ["D9002 soft drawers", "Hand finished"],
      sku: good.sku,
      supplierId: supplierA.id,
    });

    await expect(
      undoProductNameCleanupBatch(database, {
        adminId,
        batchId: applied.batch.id,
      }),
    ).rejects.toMatchObject({ status: 409 });

    const [undoneBatch] = await database
      .select()
      .from(productNameCleanupBatches)
      .where(
        inArray(productNameCleanupBatches.id, [applied.batch.id]),
      );

    expect(undoneBatch.undoneAt).not.toBeNull();
  });

  it("groups needs review by reason and allows identical cleaned names", async () => {
    const supplier = await createSupplier("Cleanup Group Supplier");
    const token = uniqueLabel();
    const first = await createProduct({
      supplierId: supplier.id,
      sku: `CLEAN-${token}-A`,
      name: "(2) D9002 Grey Queen Bed",
    });
    const second = await createProduct({
      supplierId: supplier.id,
      sku: `CLEAN-${token}-B`,
      name: "(3)D9002 Grey Queen Bed",
    });
    const reviewProducts = [];

    for (const [index, base] of ["Chair", "Lamp", "Sofa", "Table"].entries()) {
      reviewProducts.push(
        await createProduct({
          supplierId: supplier.id,
          sku: `CLEAN-${token}-REV-${index}`,
          name: `D9002 ${base} XYZ`,
        }),
      );
    }

    const preview = await previewProductNameCleanup(database, {
      supplierId: supplier.id,
    });

    expect(preview.counts).toEqual({
      total: 6,
      changed: 2,
      needsReview: 4,
      unchanged: 0,
    });
    expect(
      preview.rows.find((row) => row.productId === first.id),
    ).toMatchObject({
      status: "change",
      newName: "Grey Queen Bed",
      reviewIssues: [],
    });
    expect(
      preview.rows.find((row) => row.productId === second.id),
    ).toMatchObject({
      status: "change",
      newName: "Grey Queen Bed",
      reviewIssues: [],
    });
    expect(preview.reviewGroups).toEqual([
      {
        reason: 'Name: Unknown code "XYZ"',
        count: 4,
        examples: [
          "D9002 Chair XYZ",
          "D9002 Lamp XYZ",
          "D9002 Sofa XYZ",
        ],
      },
    ]);

    const applied = await applyProductNameCleanup(database, {
      adminId,
      supplierId: supplier.id,
      rows: [
        { productId: first.id, name: "Grey Queen Bed" },
        { productId: second.id, name: "Grey Queen Bed" },
      ],
    });

    expect(applied.updatedCount).toBe(2);

    const updated = await database
      .select()
      .from(products)
      .where(
        inArray(products.id, [
          first.id,
          second.id,
          ...reviewProducts.map((product) => product.id),
        ]),
      );
    const byId = new Map(updated.map((row) => [row.id, row]));

    expect(byId.get(first.id)?.name).toBe("Grey Queen Bed");
    expect(byId.get(second.id)?.name).toBe("Grey Queen Bed");
    expect(byId.get(reviewProducts[0].id)?.name).toBe("D9002 Chair XYZ");
  });

  it("skips undo for products changed after cleanup", async () => {
    const supplier = await createSupplier("Cleanup Skip Supplier");
    const product = await createProduct({
      supplierId: supplier.id,
      sku: `CLEAN-${uniqueLabel()}-SKIP`,
      name: "D9002 Grey QB",
    });

    const applied = await applyProductNameCleanup(database, {
      adminId,
      supplierId: supplier.id,
      rows: [{ productId: product.id, name: "Grey Queen Bed" }],
    });

    await database
      .update(products)
      .set({ description: "Edited after cleanup." })
      .where(inArray(products.id, [product.id]));

    const undone = await undoProductNameCleanupBatch(database, {
      adminId,
      batchId: applied.batch.id,
    });

    expect(undone).toMatchObject({
      restored_count: 0,
      skipped_count: 1,
    });
    expect(undone.skipped[0]).toMatchObject({
      product_id: product.id,
      reason: "Changed since the name cleanup.",
    });

    const [after] = await database
      .select()
      .from(products)
      .where(inArray(products.id, [product.id]));

    expect(after.name).toBe("Grey Queen Bed");
    expect(after.description).toBe("Edited after cleanup.");
  });

  it("cleans safe text on later imports and keeps unclear text raw", async () => {
    const supplier = await createSupplier("Cleanup Import Supplier");
    const token = uniqueLabel();
    const skuClean = `CLEAN-IMP-${token}-1`;
    const skuRaw = `CLEAN-IMP-${token}-2`;
    const body =
      "sku,name,description,price,key_features\n" +
      `${skuClean},"D9002 Grey QB + NS + DR","The D9002 table by Global Furniture USA includes 7 pc.",10.00,"D9002 soft drawers|Hand finished"\n` +
      `${skuRaw},"D9002 Sofa BL (3)","A sofa with marker (1/6) and XYZ code.",20.00,"Hand finished"\n`;
    const buffer = Buffer.from(body, "utf8");
    const previewToken = signProductImportPreview({
      fileHash: productImportFileHash(buffer),
      supplierId: supplier.id,
      secret: SECRET,
    });
    const result = await applyProductImport(database, {
      adminId,
      buffer,
      previewToken,
      supplierId: supplier.id,
      secret: SECRET,
    });

    expect(result.created).toBe(2);

    const imported = await database
      .select()
      .from(products)
      .where(
        inArray(products.sku, [skuClean, skuRaw]),
      );

    productIds.push(...imported.map((row) => row.id));

    const bySku = new Map(
      imported.map((row) => [row.sku ?? "", row]),
    );
    const cleanRow = bySku.get(skuClean)!;
    const rawRow = bySku.get(skuRaw)!;

    expect(cleanRow).toMatchObject({
      name: "Grey Queen Bed + Nightstand + Dresser",
      description: "The table includes 7-piece.",
      keyFeatures: ["soft drawers", "Hand finished"],
      sku: skuClean,
      supplierId: supplier.id,
    });
    expect(rawRow).toMatchObject({
      name: "D9002 Sofa BL (3)",
      description: "A sofa with marker (1/6) and XYZ code.",
      sku: skuRaw,
      supplierId: supplier.id,
    });
  });
});
