import { randomBytes } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from "vitest";
import type { Database } from "../src/db/client";
import {
  adminUsers,
  auditLog,
  categories,
  orderItems,
  orders,
  productImages,
  products,
  suppliers,
} from "../src/db/schema";
import {
  applyFilterPublish,
  deleteFilterDrafts,
  loadCurrentFilterCounts,
  loadLiveWebsiteCounts,
  loadProductFilterSummary,
} from "../src/lib/productFilterActions";
import {
  emptyProductFilter,
  type ProductFilter,
} from "../src/lib/productFilters";
import {
  base32Encode,
  currentTotpStep,
  encryptAdminSecret,
  generateTotpCodeAtStep,
  generateTotpSecret,
} from "../src/lib/totp";

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
const describeWithDatabase = TEST_DATABASE_URL ? describe : describe.skip;
const AUTH_SECRET = `product-filter-actions-db-secret-${"x".repeat(20)}`;
const totpSecret = generateTotpSecret();

let client: ReturnType<typeof postgres> | null = null;
let database: Database;
let adminId = "";
let categoryId = "";
let supplierAId = "";
let supplierBId = "";
let testNow = new Date("2026-12-30T12:00:00.000Z");
const supplierIds: string[] = [];
const productIds: string[] = [];
const orderIds: string[] = [];

function uniqueLabel(): string {
  return `${Date.now()}-${randomBytes(4).toString("hex")}`;
}

function filter(overrides: Partial<ProductFilter> = {}): ProductFilter {
  return { ...emptyProductFilter(), ...overrides };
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
  token: string;
  status?: "draft" | "active" | "archived";
  priceCents?: number;
  supplierCostCents?: number | null;
  categoryId?: string | null;
  supplierId?: string | null;
  sku?: string | null;
  stockQty?: number;
  madeToOrder?: boolean;
  images?: string[];
  failureCode?: string | null;
}) {
  const label = uniqueLabel();
  const [product] = await database
    .insert(products)
    .values({
      name: `Filter product ${options.token} ${label}`,
      slug: `filter-product-${label}`,
      sku:
        options.sku === undefined ? `FP-${label}` : options.sku,
      priceCents: options.priceCents ?? 2000,
      supplierCostCents:
        options.supplierCostCents === undefined
          ? 1000
          : options.supplierCostCents,
      status: options.status ?? "draft",
      categoryId:
        options.categoryId === undefined
          ? categoryId
          : options.categoryId,
      supplierId:
        options.supplierId === undefined
          ? supplierAId
          : options.supplierId,
      stockQty: options.stockQty ?? 10,
      madeToOrder: options.madeToOrder ?? false,
      imageDownloadFailureCode: options.failureCode ?? null,
    })
    .returning();

  productIds.push(product.id);

  for (const storagePath of options.images ?? []) {
    await database.insert(productImages).values({
      productId: product.id,
      url: `/media/${storagePath}`,
      storagePath,
      altText: `Filter product ${label}`,
    });
  }

  return product;
}

async function addOrder(product: { id: string; name: string; sku: string | null }) {
  const [order] = await database
    .insert(orders)
    .values({
      email: `filter-order-${uniqueLabel()}@example.com`,
      subtotalCents: 2000,
      totalCents: 2000,
    })
    .returning();

  orderIds.push(order.id);

  await database.insert(orderItems).values({
    orderId: order.id,
    productId: product.id,
    nameSnapshot: product.name,
    skuSnapshot: product.sku ?? "NO-SKU",
    unitPriceCents: 2000,
    quantity: 1,
    lineTotalCents: 2000,
  });

  return order;
}

function codeAt(now: Date): string {
  return generateTotpCodeAtStep(totpSecret, currentTotpStep(now));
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
      email: `product-filter-${uniqueLabel()}@example.com`,
      role: "owner",
      isActive: true,
      totpEnabledAt: new Date("2026-01-01T00:00:00.000Z"),
      totpSecretEncrypted: encryptAdminSecret(
        base32Encode(totpSecret),
        AUTH_SECRET,
      ),
      dangerTotpLastStep: null,
    })
    .returning();

  adminId = admin.id;

  const [category] = await database
    .insert(categories)
    .values({
      name: `Filter category ${uniqueLabel()}`,
      slug: `filter-category-${uniqueLabel()}`,
      isActive: true,
    })
    .returning();

  categoryId = category.id;
  supplierAId = (await createSupplier("Filter Supplier A")).id;
  supplierBId = (await createSupplier("Filter Supplier B")).id;
});

beforeEach(async () => {
  if (!TEST_DATABASE_URL) {
    return;
  }

  testNow = new Date(testNow.getTime() + 60_000);
  await database
    .update(adminUsers)
    .set({
      dangerTotpLastStep: null,
      totpEnabledAt: new Date("2026-01-01T00:00:00.000Z"),
      totpSecretEncrypted: encryptAdminSecret(
        base32Encode(totpSecret),
        AUTH_SECRET,
      ),
    })
    .where(eq(adminUsers.id, adminId));
});

afterEach(async () => {
  if (!TEST_DATABASE_URL) {
    return;
  }

  if (orderIds.length > 0) {
    await database.delete(orders).where(inArray(orders.id, orderIds));
    orderIds.length = 0;
  }

  if (productIds.length > 0) {
    await database
      .delete(products)
      .where(inArray(products.id, productIds));
    productIds.length = 0;
  }

  if (adminId) {
    await database
      .delete(auditLog)
      .where(eq(auditLog.adminUserId, adminId));
  }
});

afterAll(async () => {
  if (!client) {
    return;
  }

  if (productIds.length > 0) {
    await database
      .delete(products)
      .where(inArray(products.id, productIds));
  }

  if (orderIds.length > 0) {
    await database.delete(orders).where(inArray(orders.id, orderIds));
  }

  if (supplierIds.length > 0) {
    await database
      .delete(suppliers)
      .where(inArray(suppliers.id, supplierIds));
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

describeWithDatabase("admin product filter actions", () => {
  it("counts only published products on the Live on website card", async () => {
    const baseline = await loadLiveWebsiteCounts(database);

    await createProduct({
      token: "live",
      status: "active",
      images: [`products/${randomBytes(8).toString("hex")}/live.webp`],
    });
    await createProduct({
      token: "live",
      status: "active",
      failureCode: "timeout",
    });
    await createProduct({
      token: "live",
      status: "active",
    });
    await createProduct({
      token: "live",
      status: "draft",
      images: [`products/${randomBytes(8).toString("hex")}/draft.webp`],
      failureCode: "timeout",
    });
    await createProduct({
      token: "live",
      status: "archived",
      images: [`products/${randomBytes(8).toString("hex")}/archived.webp`],
    });

    const after = await loadLiveWebsiteCounts(database);

    expect(after.total - baseline.total).toBe(3);
    expect(after.withPhotos - baseline.withPhotos).toBe(1);
    expect(after.withoutPhotos - baseline.withoutPhotos).toBe(2);
    expect(after.failedPhotos - baseline.failedPhotos).toBe(1);
  });

  it("summarises the current filter and its readiness reasons", async () => {
    const token = uniqueLabel();

    await createProduct({
      token,
      status: "active",
      images: [`products/${randomBytes(8).toString("hex")}/live.webp`],
    });
    await createProduct({
      token,
      status: "draft",
      stockQty: 0,
      images: [`products/${randomBytes(8).toString("hex")}/ready.webp`],
    });
    await createProduct({
      token,
      status: "draft",
      priceCents: 0,
      supplierCostCents: null,
      images: [`products/${randomBytes(8).toString("hex")}/no-price.webp`],
    });
    await createProduct({
      token,
      status: "draft",
      priceCents: 1000,
      supplierCostCents: 1000,
      images: [`products/${randomBytes(8).toString("hex")}/at-cost.webp`],
    });
    await createProduct({
      token,
      status: "draft",
      supplierId: supplierBId,
    });
    await createProduct({
      token,
      status: "draft",
      categoryId: null,
      images: [`products/${randomBytes(8).toString("hex")}/no-cat.webp`],
    });
    await createProduct({
      token,
      status: "draft",
      sku: null,
      images: [`products/${randomBytes(8).toString("hex")}/no-sku.webp`],
    });
    const orderedDraft = await createProduct({
      token,
      status: "draft",
      images: [`products/${randomBytes(8).toString("hex")}/ordered.webp`],
    });
    await addOrder(orderedDraft);

    const summary = await loadCurrentFilterCounts(
      database,
      filter({ search: token }),
    );

    expect(summary).toEqual({
      total: 8,
      live: 1,
      drafts: 7,
      withPhotos: 7,
      noPhoto: 1,
      readyToPublish: 2,
      notReady: 5,
      missingPrice: 1,
      priceNotAboveCost: 1,
      missingImage: 1,
      missingCategory: 1,
      missingNameSku: 1,
      draftsInOrders: 1,
      deletableDrafts: 6,
    });

    expect(
      await loadCurrentFilterCounts(
        database,
        filter({ search: token, categoryId: categoryId }),
      ),
    ).toMatchObject({
      total: 7,
      drafts: 6,
      readyToPublish: 2,
      missingCategory: 0,
    });
    expect(
      await loadCurrentFilterCounts(
        database,
        filter({ search: token, supplierId: supplierBId }),
      ),
    ).toMatchObject({
      total: 1,
      drafts: 1,
      noPhoto: 1,
      readyToPublish: 0,
      missingImage: 1,
    });
    expect(
      await loadCurrentFilterCounts(
        database,
        filter({ search: token, status: "active" }),
      ),
    ).toMatchObject({
      total: 1,
      live: 1,
      drafts: 0,
      readyToPublish: 0,
      notReady: 0,
    });
    expect(
      await loadCurrentFilterCounts(
        database,
        filter({ search: token, noPhoto: true }),
      ),
    ).toMatchObject({
      total: 1,
      drafts: 1,
      noPhoto: 1,
      missingImage: 1,
    });
    expect(
      await loadCurrentFilterCounts(
        database,
        filter({ search: token, lowStock: true }),
      ),
    ).toMatchObject({
      total: 1,
      drafts: 1,
      readyToPublish: 1,
    });
    expect(
      await loadCurrentFilterCounts(
        database,
        filter({ search: token, priceNeeded: true }),
      ),
    ).toMatchObject({
      total: 1,
      drafts: 1,
      missingPrice: 1,
    });

    await createProduct({
      token,
      status: "draft",
      failureCode: "timeout",
      images: [`products/${randomBytes(8).toString("hex")}/failed.webp`],
    });

    expect(
      await loadCurrentFilterCounts(
        database,
        filter({ search: token, photoFailed: true }),
      ),
    ).toMatchObject({
      total: 1,
      drafts: 1,
    });
  });

  it("publishes only ready drafts in the current filter and never republishes live products", async () => {
    const token = uniqueLabel();
    const readyA = await createProduct({
      token,
      status: "draft",
      images: [`products/${randomBytes(8).toString("hex")}/ready-a.webp`],
    });
    const readyB = await createProduct({
      token,
      status: "draft",
      supplierId: supplierBId,
      images: [`products/${randomBytes(8).toString("hex")}/ready-b.webp`],
    });
    const activeA = await createProduct({
      token,
      status: "active",
      images: [`products/${randomBytes(8).toString("hex")}/active.webp`],
    });
    const activeUpdatedAt = activeA.updatedAt.getTime();
    const noPrice = await createProduct({
      token,
      status: "draft",
      priceCents: 0,
      supplierCostCents: null,
      images: [`products/${randomBytes(8).toString("hex")}/no-price.webp`],
    });
    const atCost = await createProduct({
      token,
      status: "draft",
      priceCents: 1000,
      supplierCostCents: 1000,
      images: [`products/${randomBytes(8).toString("hex")}/at-cost.webp`],
    });
    const noImage = await createProduct({
      token,
      status: "draft",
    });
    const noCategory = await createProduct({
      token,
      status: "draft",
      categoryId: null,
      images: [`products/${randomBytes(8).toString("hex")}/no-cat.webp`],
    });
    const currentFilter = filter({
      search: token,
      supplierId: supplierAId,
    });
    const previewBeforeLateProduct = await loadProductFilterSummary(
      database,
      currentFilter,
    );

    expect(previewBeforeLateProduct.currentFilter.readyToPublish).toBe(1);

    const lateReady = await createProduct({
      token,
      status: "draft",
      images: [`products/${randomBytes(8).toString("hex")}/late.webp`],
    });

    const result = await applyFilterPublish(database, {
      adminId,
      filter: currentFilter,
    });

    expect(result).toEqual({
      publishedCount: 2,
      matchedDrafts: 6,
      skippedNotReady: 4,
      reasons: {
        missingPrice: 1,
        priceNotAboveCost: 1,
        missingImage: 1,
        missingCategory: 1,
        missingNameSku: 0,
      },
    });

    const rows = await database
      .select()
      .from(products)
      .where(
        inArray(products.id, [
          readyA.id,
          lateReady.id,
          readyB.id,
          activeA.id,
          noPrice.id,
          atCost.id,
          noImage.id,
          noCategory.id,
        ]),
      );
    const byId = new Map(rows.map((row) => [row.id, row]));

    expect(byId.get(readyA.id)?.status).toBe("active");
    expect(byId.get(lateReady.id)?.status).toBe("active");
    expect(byId.get(readyB.id)?.status).toBe("draft");
    expect(byId.get(activeA.id)?.status).toBe("active");
    expect(byId.get(activeA.id)?.updatedAt.getTime()).toBe(activeUpdatedAt);
    expect(byId.get(noPrice.id)?.status).toBe("draft");
    expect(byId.get(atCost.id)?.status).toBe("draft");
    expect(byId.get(noImage.id)?.status).toBe("draft");
    expect(byId.get(noCategory.id)?.status).toBe("draft");

    const audits = await database
      .select()
      .from(auditLog)
      .where(
        and(
          eq(auditLog.adminUserId, adminId),
          eq(auditLog.action, "product.publish.filter"),
        ),
      );

    expect(audits).toHaveLength(1);
    expect(audits[0].details).toMatchObject({
      filter: { search: token, supplier_id: supplierAId },
      count: 2,
      product_ids: expect.arrayContaining([readyA.id, lateReady.id]),
    });
    expect(audits[0].details).toMatchObject({
      product_ids: expect.not.arrayContaining([activeA.id]),
    });

    await expect(
      applyFilterPublish(database, { adminId, filter: currentFilter }),
    ).rejects.toMatchObject({ status: 400 });

    const afterSecondCall = await database
      .select()
      .from(products)
      .where(inArray(products.id, [activeA.id, readyA.id]));

    expect(
      afterSecondCall.find((row) => row.id === activeA.id)?.updatedAt.getTime(),
    ).toBe(activeUpdatedAt);
    expect(
      afterSecondCall.find((row) => row.id === readyA.id)?.status,
    ).toBe("active");
  });

  it("deletes only matching drafts, keeps ordered drafts, never deletes live products, and cleans images", async () => {
    const token = uniqueLabel();
    const uniquePath = `products/${randomBytes(8).toString("hex")}/unique.webp`;
    const sharedPath = `products/${randomBytes(8).toString("hex")}/shared.webp`;
    const orderedPath = `products/${randomBytes(8).toString("hex")}/ordered.webp`;
    const otherCategoryPath = `products/${randomBytes(8).toString("hex")}/other-cat.webp`;
    const otherSupplierPath = `products/${randomBytes(8).toString("hex")}/other-supplier.webp`;
    const archivedPath = `products/${randomBytes(8).toString("hex")}/archived.webp`;
    const latePath = `products/${randomBytes(8).toString("hex")}/late.webp`;
    const draftDelete = await createProduct({
      token,
      status: "draft",
      images: [uniquePath, sharedPath],
    });
    const draftOrdered = await createProduct({
      token,
      status: "draft",
      images: [orderedPath],
    });
    await addOrder(draftOrdered);
    const activeKeep = await createProduct({
      token,
      status: "active",
      images: [sharedPath],
    });
    const draftOtherCategory = await createProduct({
      token,
      status: "draft",
      categoryId: null,
      images: [otherCategoryPath],
    });
    const draftOtherSupplier = await createProduct({
      token,
      status: "draft",
      supplierId: supplierBId,
      images: [otherSupplierPath],
    });
    const archivedKeep = await createProduct({
      token,
      status: "archived",
      images: [archivedPath],
    });
    const currentFilter = filter({
      search: token,
      supplierId: supplierAId,
      categoryId: categoryId,
    });
    const summary = await loadProductFilterSummary(database, currentFilter);

    expect(summary.currentFilter.drafts).toBe(2);
    expect(summary.currentFilter.deletableDrafts).toBe(1);
    expect(summary.currentFilter.draftsInOrders).toBe(1);

    const lateDelete = await createProduct({
      token,
      status: "draft",
      images: [latePath],
    });
    const removedPaths: string[] = [];
    const result = await deleteFilterDrafts(database, {
      adminId,
      filter: currentFilter,
      code: codeAt(testNow),
      authSecret: AUTH_SECRET,
      now: testNow,
      deleteFiles: async (paths) => {
        removedPaths.push(...paths);
      },
    });

    expect(result).toEqual({
      filter: {
        search: token,
        category_id: categoryId,
        supplier_id: supplierAId,
      },
      matchedDrafts: 3,
      deletedCount: 2,
      keptInOrdersCount: 1,
      counts: {
        matched: 3,
        deleted: 2,
        keptInOrders: 1,
        removedPhotoRows: 3,
        removedFiles: 2,
      },
    });
    expect(new Set(removedPaths)).toEqual(new Set([uniquePath, latePath]));

    const remaining = await database
      .select()
      .from(products)
      .where(
        inArray(products.id, [
          draftDelete.id,
          lateDelete.id,
          draftOrdered.id,
          activeKeep.id,
          draftOtherCategory.id,
          draftOtherSupplier.id,
          archivedKeep.id,
        ]),
      );
    const byId = new Map(remaining.map((row) => [row.id, row]));

    expect(byId.has(draftDelete.id)).toBe(false);
    expect(byId.has(lateDelete.id)).toBe(false);
    expect(byId.get(draftOrdered.id)?.status).toBe("draft");
    expect(byId.get(activeKeep.id)?.status).toBe("active");
    expect(byId.get(draftOtherCategory.id)?.status).toBe("draft");
    expect(byId.get(draftOtherSupplier.id)?.status).toBe("draft");
    expect(byId.get(archivedKeep.id)?.status).toBe("archived");

    const images = await database
      .select()
      .from(productImages)
      .where(
        inArray(productImages.productId, [
          draftDelete.id,
          lateDelete.id,
          draftOrdered.id,
          activeKeep.id,
        ]),
      );

    expect(
      images.filter(
        (image) =>
          image.productId === draftDelete.id ||
          image.productId === lateDelete.id,
      ),
    ).toHaveLength(0);
    expect(
      images.filter((image) => image.productId === draftOrdered.id),
    ).toHaveLength(1);
    expect(
      images.filter((image) => image.productId === activeKeep.id),
    ).toHaveLength(1);

    const audits = await database
      .select()
      .from(auditLog)
      .where(
        and(
          eq(auditLog.adminUserId, adminId),
          eq(auditLog.action, "product.draft_delete"),
        ),
      );

    expect(audits).toHaveLength(1);
    expect(audits[0].details).toMatchObject({
      filter: {
        search: token,
        category_id: categoryId,
        supplier_id: supplierAId,
      },
      matched_count: 3,
      deleted_count: 2,
      kept_in_orders_count: 1,
      removed_photo_rows: 3,
      removed_file_count: 2,
    });
  });

  it("respects the no-photo chip, rejects wrong and replayed codes, and never deletes published products", async () => {
    const token = uniqueLabel();
    const withPhoto = await createProduct({
      token,
      status: "draft",
      images: [`products/${randomBytes(8).toString("hex")}/with.webp`],
    });
    const noPhoto = await createProduct({
      token,
      status: "draft",
    });
    const activeNoPhoto = await createProduct({
      token,
      status: "active",
    });
    const currentFilter = filter({ search: token, noPhoto: true });
    const correctCode = codeAt(testNow);
    const wrongCode = correctCode === "000000" ? "111111" : "000000";

    await expect(
      deleteFilterDrafts(database, {
        adminId,
        filter: currentFilter,
        code: wrongCode,
        authSecret: AUTH_SECRET,
        now: testNow,
        deleteFiles: async () => undefined,
      }),
    ).rejects.toMatchObject({ status: 400 });

    const stillPresent = await database
      .select()
      .from(products)
      .where(inArray(products.id, [withPhoto.id, noPhoto.id, activeNoPhoto.id]));

    expect(stillPresent).toHaveLength(3);

    const result = await deleteFilterDrafts(database, {
      adminId,
      filter: currentFilter,
      code: correctCode,
      authSecret: AUTH_SECRET,
      now: testNow,
      deleteFiles: async () => undefined,
    });

    expect(result).toMatchObject({
      matchedDrafts: 1,
      deletedCount: 1,
      keptInOrdersCount: 0,
    });

    const remaining = await database
      .select()
      .from(products)
      .where(inArray(products.id, [withPhoto.id, noPhoto.id, activeNoPhoto.id]));
    const remainingIds = remaining.map((row) => row.id);

    expect(remainingIds).toContain(withPhoto.id);
    expect(remainingIds).not.toContain(noPhoto.id);
    expect(remainingIds).toContain(activeNoPhoto.id);

    const newDraft = await createProduct({ token, status: "draft" });

    await expect(
      deleteFilterDrafts(database, {
        adminId,
        filter: currentFilter,
        code: correctCode,
        authSecret: AUTH_SECRET,
        now: testNow,
        deleteFiles: async () => undefined,
      }),
    ).rejects.toMatchObject({ status: 409 });

    const [newDraftRow] = await database
      .select()
      .from(products)
      .where(eq(products.id, newDraft.id));

    expect(newDraftRow).toBeDefined();

    await expect(
      deleteFilterDrafts(database, {
        adminId,
        filter: filter({ search: token, status: "active" }),
        code: codeAt(new Date(testNow.getTime() + 60_000)),
        authSecret: AUTH_SECRET,
        now: new Date(testNow.getTime() + 60_000),
        deleteFiles: async () => undefined,
      }),
    ).rejects.toMatchObject({ status: 400 });

    const activeAfter = await database
      .select()
      .from(products)
      .where(eq(products.id, activeNoPhoto.id));

    expect(activeAfter[0]?.status).toBe("active");
  });
});
