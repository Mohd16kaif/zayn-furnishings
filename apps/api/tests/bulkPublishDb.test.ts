import { randomBytes } from "node:crypto";
import { and, count, eq, inArray } from "drizzle-orm";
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
  priceChangeBatches,
  productImages,
  products,
  suppliers,
} from "../src/db/schema";
import {
  applyBulkPublish,
  applyBulkUnpublish,
  previewBulkPublish,
  undoBulkPublish,
} from "../src/lib/bulkPublish";
import type { PriceChangeParamsInput } from "../src/lib/priceChanges";
import {
  applyPriceChange,
  previewPriceChange,
  undoPriceChangeBatch,
} from "../src/lib/priceChanges";
import { signPriceChangePreview } from "../src/lib/priceChangeToken";

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
const describeWithDatabase = TEST_DATABASE_URL
  ? describe
  : describe.skip;
const SECRET = `test-bulk-publish-db-secret-${"x".repeat(20)}`;

let client: ReturnType<typeof postgres> | null = null;
let database: Database;
let adminId = "";
let categoryId = "";
const productIds: string[] = [];
const supplierIds: string[] = [];

function uniqueLabel(): string {
  return `${Date.now()}-${randomBytes(4).toString("hex")}`;
}

async function createSupplier() {
  const [supplier] = await database
    .insert(suppliers)
    .values({ name: `Bulk publish supplier ${uniqueLabel()}` })
    .returning();

  supplierIds.push(supplier.id);

  return supplier;
}

async function createDraftProduct(options: {
  priceCents: number;
  categoryId: string | null;
  withImage: boolean;
  supplierId?: string | null;
  supplierCostCents?: number | null;
  nameSuffix?: string;
}) {
  const label = uniqueLabel();
  const [product] = await database
    .insert(products)
    .values({
      name: `Bulk publish product ${label}`,
      slug: `bulk-publish-product-${label}`,
      sku: `BP-${label}`,
      priceCents: options.priceCents,
      supplierId: options.supplierId ?? null,
      supplierCostCents: options.supplierCostCents ?? null,
      status: "draft",
      categoryId: options.categoryId,
    })
    .returning();

  productIds.push(product.id);

  if (options.withImage) {
    await database.insert(productImages).values({
      productId: product.id,
      url: `/media/fake-${label}.jpg`,
      altText: `Bulk publish product ${label}`,
    });
  }

  return product;
}

function priceParams(
  overrides: Partial<PriceChangeParamsInput> = {},
): PriceChangeParamsInput {
  return {
    scope: { type: "all" },
    statuses: ["draft"],
    mode: "percent_increase",
    value: 10,
    apply_to: "regular",
    rounding: "none",
    ...overrides,
  };
}

async function signFor(params: PriceChangeParamsInput) {
  const preview = await previewPriceChange(database, params);
  const okRows = preview.rows.filter((row) => row.status === "ok");

  return {
    preview,
    okRows,
    token: signPriceChangePreview({
      params,
      okRows,
      secret: SECRET,
    }),
  };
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

  const [admin] = await database
    .insert(adminUsers)
    .values({
      email: `bulk-publish-${uniqueLabel()}@example.com`,
      role: "owner",
      isActive: true,
    })
    .returning();
  adminId = admin.id;

  const [category] = await database
    .insert(categories)
    .values({
      name: `Bulk publish category ${uniqueLabel()}`,
      slug: `bulk-publish-category-${uniqueLabel()}`,
      isActive: true,
    })
    .returning();
  categoryId = category.id;
});

afterEach(async () => {
  if (!TEST_DATABASE_URL) {
    return;
  }

  if (adminId) {
    await database
      .delete(priceChangeBatches)
      .where(eq(priceChangeBatches.adminUserId, adminId));
    await database
      .delete(auditLog)
      .where(eq(auditLog.adminUserId, adminId));
  }

  if (productIds.length > 0) {
    await database
      .delete(products)
      .where(inArray(products.id, productIds));
    productIds.length = 0;
  }

  if (supplierIds.length > 0) {
    await database
      .delete(suppliers)
      .where(inArray(suppliers.id, supplierIds));
    supplierIds.length = 0;
  }
});

afterAll(async () => {
  if (!client) {
    return;
  }

  if (categoryId) {
    await database
      .delete(categories)
      .where(eq(categories.id, categoryId));
  }

  if (adminId) {
    await database.delete(adminUsers).where(eq(adminUsers.id, adminId));
  }

  await client.end();
});

describeWithDatabase("bulk publish database behavior", () => {
  it("classifies ready and not-ready drafts by reason", async () => {
    const ready = await createDraftProduct({
      priceCents: 1000,
      categoryId,
      withImage: true,
    });
    const noPrice = await createDraftProduct({
      priceCents: 0,
      categoryId,
      withImage: true,
    });
    const noImage = await createDraftProduct({
      priceCents: 1000,
      categoryId,
      withImage: false,
    });
    const noCategory = await createDraftProduct({
      priceCents: 1000,
      categoryId: null,
      withImage: true,
    });

    expect(ready.status).toBe("draft");
    expect(noPrice.status).toBe("draft");
    expect(noImage.status).toBe("draft");
    expect(noCategory.status).toBe("draft");

    const preview = await previewBulkPublish(database);

    expect(preview.counts).toEqual({
      draftTotal: 4,
      ready: 1,
      notReady: 3,
      missingPrice: 1,
      priceNotAboveCost: 0,
      missingImage: 1,
      missingCategory: 1,
      missingNameSku: 0,
      activeTotal: 0,
    });
    expect(preview.lastBatch).toBeNull();
  });

  it("publishes only ready drafts by default, records ids, and undoes exactly the batch", async () => {
    const ready = await createDraftProduct({
      priceCents: 1000,
      categoryId,
      withImage: true,
    });
    const noPrice = await createDraftProduct({
      priceCents: 99,
      categoryId,
      withImage: true,
    });
    const noImage = await createDraftProduct({
      priceCents: 1000,
      categoryId,
      withImage: false,
    });
    const noCategory = await createDraftProduct({
      priceCents: 1000,
      categoryId: null,
      withImage: true,
    });

    const applied = await applyBulkPublish(database, {
      adminId,
      includeWithoutPhoto: false,
    });

    expect(applied.publishedCount).toBe(1);

    const afterApply = await database
      .select()
      .from(products)
      .where(
        inArray(products.id, [
          ready.id,
          noPrice.id,
          noImage.id,
          noCategory.id,
        ]),
      );
    const byId = new Map(
      afterApply.map((product) => [product.id, product]),
    );

    expect(byId.get(ready.id)?.status).toBe("active");
    expect(byId.get(noPrice.id)?.status).toBe("draft");
    expect(byId.get(noImage.id)?.status).toBe("draft");
    expect(byId.get(noCategory.id)?.status).toBe("draft");

    const [audit] = await database
      .select()
      .from(auditLog)
      .where(eq(auditLog.entityId, applied.batchId));

    expect(audit?.action).toBe("product.publish.bulk");
    expect(audit?.details).toMatchObject({
      product_ids: [ready.id],
      count: 1,
    });

    const preview = await previewBulkPublish(database);

    expect(preview.lastBatch).toMatchObject({
      id: applied.batchId,
      productCount: 1,
      undone: false,
    });

    const undone = await undoBulkPublish(database, { adminId });

    expect(undone.restoredCount).toBe(1);

    const [readyAfterUndo] = await database
      .select()
      .from(products)
      .where(eq(products.id, ready.id));

    expect(readyAfterUndo.status).toBe("draft");

    const [undoAudit] = await database
      .select()
      .from(auditLog)
      .where(eq(auditLog.entityId, applied.batchId));
    const undoRows = await database
      .select()
      .from(auditLog)
      .where(eq(auditLog.action, "product.publish.bulk.undo"));

    expect(undoAudit.action).toBe("product.publish.bulk");
    expect(undoRows.some((row) => row.entityId === applied.batchId)).toBe(
      true,
    );
  });

  it("never publishes drafts without photos or with a price not above supplier cost", async () => {
    const ready = await createDraftProduct({
      priceCents: 2000,
      categoryId,
      withImage: true,
      supplierCostCents: 1000,
    });
    const noImage = await createDraftProduct({
      priceCents: 2000,
      categoryId,
      withImage: false,
      supplierCostCents: 1000,
    });
    const atCost = await createDraftProduct({
      priceCents: 1000,
      categoryId,
      withImage: true,
      supplierCostCents: 1000,
    });
    const belowCost = await createDraftProduct({
      priceCents: 900,
      categoryId,
      withImage: true,
      supplierCostCents: 1000,
    });
    const noPrice = await createDraftProduct({
      priceCents: 0,
      categoryId,
      withImage: true,
    });
    const noCategory = await createDraftProduct({
      priceCents: 2000,
      categoryId: null,
      withImage: true,
      supplierCostCents: 1000,
    });
    const preview = await previewBulkPublish(database);

    expect(preview.counts).toEqual({
      draftTotal: 6,
      ready: 1,
      notReady: 5,
      missingPrice: 1,
      priceNotAboveCost: 2,
      missingImage: 1,
      missingCategory: 1,
      missingNameSku: 0,
      activeTotal: 0,
    });

    const applied = await applyBulkPublish(database, {
      adminId,
      includeWithoutPhoto: true,
    });

    expect(applied.publishedCount).toBe(1);

    const afterApply = await database
      .select()
      .from(products)
      .where(
        inArray(products.id, [
          ready.id,
          noImage.id,
          atCost.id,
          belowCost.id,
          noPrice.id,
          noCategory.id,
        ]),
      );
    const byId = new Map(
      afterApply.map((product) => [product.id, product]),
    );

    expect(byId.get(ready.id)?.status).toBe("active");
    expect(byId.get(noImage.id)?.status).toBe("draft");
    expect(byId.get(atCost.id)?.status).toBe("draft");
    expect(byId.get(belowCost.id)?.status).toBe("draft");
    expect(byId.get(noPrice.id)?.status).toBe("draft");
    expect(byId.get(noCategory.id)?.status).toBe("draft");
  });

  it("previews and publishes by supplier only", async () => {
    const supplierA = await createSupplier();
    const supplierB = await createSupplier();
    const productA = await createDraftProduct({
      priceCents: 2000,
      categoryId,
      withImage: true,
      supplierId: supplierA.id,
      supplierCostCents: 1000,
    });
    const productB = await createDraftProduct({
      priceCents: 2000,
      categoryId,
      withImage: true,
      supplierId: supplierB.id,
      supplierCostCents: 1000,
    });
    const preview = await previewBulkPublish(database, supplierA.id);

    expect(preview.counts).toMatchObject({
      draftTotal: 1,
      ready: 1,
      notReady: 0,
    });

    const applied = await applyBulkPublish(database, {
      adminId,
      supplierId: supplierA.id,
    });

    expect(applied.publishedCount).toBe(1);

    const rows = await database
      .select()
      .from(products)
      .where(inArray(products.id, [productA.id, productB.id]));
    const byId = new Map(rows.map((row) => [row.id, row]));

    expect(byId.get(productA.id)?.status).toBe("active");
    expect(byId.get(productB.id)?.status).toBe("draft");
  });

  it("unpublishes active products in bulk by supplier and records audit", async () => {
    const supplierA = await createSupplier();
    const supplierB = await createSupplier();
    const productA = await createDraftProduct({
      priceCents: 2000,
      categoryId,
      withImage: true,
      supplierId: supplierA.id,
    });
    const productB = await createDraftProduct({
      priceCents: 2000,
      categoryId,
      withImage: true,
      supplierId: supplierB.id,
    });

    await database
      .update(products)
      .set({ status: "active" })
      .where(inArray(products.id, [productA.id, productB.id]));

    const preview = await previewBulkPublish(database, supplierA.id);

    expect(preview.counts.activeTotal).toBe(1);

    const applied = await applyBulkUnpublish(database, {
      adminId,
      supplierId: supplierA.id,
    });

    expect(applied.unpublishedCount).toBe(1);

    const [rowA, rowB] = await Promise.all([
      database
        .select()
        .from(products)
        .where(eq(products.id, productA.id))
        .then((rows) => rows[0]),
      database
        .select()
        .from(products)
        .where(eq(products.id, productB.id))
        .then((rows) => rows[0]),
    ]);

    expect(rowA?.status).toBe("draft");
    expect(rowB?.status).toBe("active");

    const audits = await database
      .select()
      .from(auditLog)
      .where(eq(auditLog.entityId, applied.batchId));

    expect(audits[0]?.action).toBe("product.unpublish.bulk");
  });

  it("requires PUBLISH above 25 products for publish and undo", async () => {
    for (let index = 0; index < 26; index += 1) {
      await createDraftProduct({
        priceCents: 1000 + index,
        categoryId,
        withImage: true,
      });
    }

    await expect(
      applyBulkPublish(database, {
        adminId,
        includeWithoutPhoto: false,
      }),
    ).rejects.toMatchObject({
      status: 400,
      message: expect.stringContaining("Type PUBLISH to confirm"),
    });

    const applied = await applyBulkPublish(database, {
      adminId,
      includeWithoutPhoto: false,
      confirmation: "PUBLISH",
    });

    expect(applied.publishedCount).toBe(26);

    await expect(
      undoBulkPublish(database, { adminId }),
    ).rejects.toMatchObject({
      status: 400,
      message: expect.stringContaining("Type PUBLISH to confirm"),
    });

    const undone = await undoBulkPublish(database, {
      adminId,
      confirmation: "PUBLISH",
    });

    expect(undone.restoredCount).toBe(26);

    const [draftCount] = await database
      .select({ value: count() })
      .from(products)
      .where(
        and(
          inArray(products.id, productIds),
          eq(products.status, "draft"),
        ),
      );

    expect(Number(draftCount?.value ?? 0)).toBe(26);
  });

  it(
    "handles a 1200-product synthetic load for price change and bulk publish",
    async () => {
      const label = uniqueLabel();
      const rows = Array.from({ length: 1200 }, (_, index) => {
        const number = index + 1;
        const missingPrice = number <= 100;
        const missingImage = number > 100 && number <= 150;
        const missingCategory = number > 150 && number <= 200;

        return {
          name: `Synthetic load product ${label} ${number}`,
          slug: `synthetic-load-${label}-${number}`,
          sku: `LOAD-${label}-${number}`,
          priceCents: missingPrice ? 0 : 1000 + number,
          status: "draft" as const,
          categoryId: missingCategory ? null : categoryId,
        };
      });

      const inserted = await database
        .insert(products)
        .values(rows)
        .returning({ id: products.id, sku: products.sku });
      const idBySku = new Map(
        inserted.map((row) => [row.sku ?? "", row.id]),
      );

      productIds.push(...inserted.map((row) => row.id));

      const imageRows: Array<{
        productId: string;
        url: string;
        altText: string;
      }> = [];

      for (let number = 1; number <= 1200; number += 1) {
        if (number > 100 && number <= 150) {
          continue;
        }

        imageRows.push({
          productId: idBySku.get(`LOAD-${label}-${number}`) ?? "",
          url: `/media/synthetic-load-${label}-${number}.jpg`,
          altText: `Synthetic load product ${number}`,
        });
      }

      await database.insert(productImages).values(imageRows);

      const params = priceParams();
      const pricePreviewStart = performance.now();
      const signed = await signFor(params);
      const pricePreviewMs = performance.now() - pricePreviewStart;

      expect(signed.preview.counts).toEqual({
        ok: 1100,
        unchanged: 0,
        blocked: 100,
      });
      expect(signed.okRows).toHaveLength(1100);

      const priceApplyStart = performance.now();
      const applied = await applyPriceChange(database, {
        adminId,
        params,
        previewToken: signed.token,
        secret: SECRET,
        confirmation: "CHANGE",
      });
      const priceApplyMs = performance.now() - priceApplyStart;

      expect(applied.batch.itemCount).toBe(1100);

      const sampleAfter = await database
        .select()
        .from(products)
        .where(
          eq(products.id, idBySku.get(`LOAD-${label}-1200`) ?? ""),
        );

      expect(sampleAfter[0]?.priceCents).toBe(
        Math.round((1000 + 1200) * 1.1),
      );

      const undoStart = performance.now();
      const undonePrices = await undoPriceChangeBatch(database, {
        adminId,
        batchId: applied.batch.id,
      });
      const undoMs = performance.now() - undoStart;

      expect(undonePrices.restored_count).toBe(1100);
      expect(undonePrices.skipped_count).toBe(0);

      const publishPreviewStart = performance.now();
      const publishPreview = await previewBulkPublish(database);
      const publishPreviewMs =
        performance.now() - publishPreviewStart;

      expect(publishPreview.counts).toEqual({
        draftTotal: 1200,
        ready: 1000,
        notReady: 200,
        missingPrice: 100,
        priceNotAboveCost: 0,
        missingImage: 50,
        missingCategory: 50,
        missingNameSku: 0,
        activeTotal: 0,
      });

      const publishStart = performance.now();
      const published = await applyBulkPublish(database, {
        adminId,
        includeWithoutPhoto: false,
        confirmation: "PUBLISH",
      });
      const publishMs = performance.now() - publishStart;

      expect(published.publishedCount).toBe(1000);

      const [activeRow] = await database
        .select({ value: count() })
        .from(products)
        .where(
          and(
            inArray(products.id, productIds),
            eq(products.status, "active"),
          ),
        );

      expect(Number(activeRow?.value ?? 0)).toBe(1000);

      const publishUndoStart = performance.now();
      const publishUndone = await undoBulkPublish(database, {
        adminId,
        confirmation: "PUBLISH",
      });
      const publishUndoMs = performance.now() - publishUndoStart;

      expect(publishUndone.restoredCount).toBe(1000);

      const [draftRow] = await database
        .select({ value: count() })
        .from(products)
        .where(
          and(
            inArray(products.id, productIds),
            eq(products.status, "draft"),
          ),
        );

      expect(Number(draftRow?.value ?? 0)).toBe(1200);

      console.log(
        `1200-product timings: price preview ${pricePreviewMs.toFixed(
          0,
        )}ms, price apply ${priceApplyMs.toFixed(
          0,
        )}ms, price undo ${undoMs.toFixed(
          0,
        )}ms, publish preview ${publishPreviewMs.toFixed(
          0,
        )}ms, publish ${publishMs.toFixed(
          0,
        )}ms, publish undo ${publishUndoMs.toFixed(0)}ms`,
      );

      for (const duration of [
        pricePreviewMs,
        priceApplyMs,
        undoMs,
        publishPreviewMs,
        publishMs,
        publishUndoMs,
      ]) {
        expect(duration).toBeLessThan(60_000);
      }
    },
    120_000,
  );
});
