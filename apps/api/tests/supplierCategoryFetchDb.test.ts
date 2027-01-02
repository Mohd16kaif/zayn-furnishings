import { randomBytes, randomUUID } from "node:crypto";
import { eq, inArray } from "drizzle-orm";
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
  productImages,
  products,
  supplierCategoryFetchItems,
  supplierCategoryFetchJobs,
  supplierPhotoFetchJobs,
} from "../src/db/schema";
import {
  applySupplierCategoryApply,
  previewSupplierCategoryApply,
} from "../src/lib/supplierCategoryApply";
import {
  runSupplierCategoryFetchJob,
  type CategoryFetchRepository,
} from "../src/lib/supplierCategoryFetch";
import {
  createSupplierCategoryFetchJobService,
  createSupplierCategoryFetchRepository,
  type SupplierCategoryFetchJobSnapshot,
} from "../src/lib/supplierCategoryJob";
import { createSupplierPhotoFetchJobService } from "../src/lib/supplierPhotoJob";

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
const describeWithDatabase = TEST_DATABASE_URL ? describe : describe.skip;

let client: ReturnType<typeof postgres> | null = null;
let database: Database;
let adminId = "";
const productIds: string[] = [];
const categoryIds: string[] = [];

function uniqueLabel(): string {
  return `${Date.now()}-${randomBytes(4).toString("hex")}`;
}

async function createCategory(name: string, parentId: string | null = null) {
  const label = uniqueLabel();
  const [category] = await database
    .insert(categories)
    .values({
      name: `${name} ${label}`,
      slug: `category-${label}`,
      parentId,
      isActive: true,
    })
    .returning();

  categoryIds.push(category.id);

  return category;
}

async function createProduct(options: {
  sku: string;
  status?: "draft" | "active" | "archived";
  categoryId?: string | null;
  withPhoto?: boolean;
  productPageUrl?: string | null;
}) {
  const label = uniqueLabel();
  const [product] = await database
    .insert(products)
    .values({
      name: `Category product ${label}`,
      slug: `category-product-${label}`,
      sku: options.sku,
      priceCents: 2000,
      status: options.status ?? "draft",
      categoryId: options.categoryId ?? null,
      productPageUrl: options.productPageUrl ?? null,
    })
    .returning();

  productIds.push(product.id);

  if (options.withPhoto) {
    await database.insert(productImages).values({
      productId: product.id,
      url: `/media/${label}.jpg`,
      storagePath: `products/${label}.jpg`,
      altText: `Category product ${label}`,
    });
  }

  return product;
}

function fixturePage(model: string, breadcrumbHtml: string): string {
  return `<!doctype html><html><head><title>${model} -- Accent Chair</title></head><body>
    ${breadcrumbHtml}
    <main class="product-detail">
      <h1>${model}</h1>
      <div id="picture_show_div" class="zoom-section">
        <a class="cloud-zoom-gallery" href="/u/HMLG/${model}-main_l1.jpg">
          <img src="/u/HMLG/${model}-main_s.jpg" alt="Accent Chair">
        </a>
      </div>
    </main>
  </body></html>`;
}

function listBreadcrumb(model: string, path: string[]): string {
  const parts = [
    '<li><a href="/">Home</a></li>',
    ...path.map(
      (part) => `<li><a href="/${part.toLowerCase()}">${part}</a></li>`,
    ),
    `<li>${model}</li>`,
  ].join("");

  return `<nav aria-label="breadcrumb"><ol class="breadcrumb">${parts}</ol></nav>`;
}

async function waitForJob(
  service: ReturnType<typeof createSupplierCategoryFetchJobService>,
  jobId: string,
): Promise<SupplierCategoryFetchJobSnapshot> {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const snapshot = await service.getSnapshot(jobId);

    if (
      snapshot &&
      snapshot.status !== "running" &&
      snapshot.status !== "pending"
    ) {
      return snapshot;
    }

    await new Promise((resolve) => setTimeout(resolve, 20));
  }

  throw new Error("Timed out waiting for the category fetch job.");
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
      email: `category-fetch-${uniqueLabel()}@example.com`,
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
    .delete(supplierCategoryFetchJobs)
    .where(eq(supplierCategoryFetchJobs.createdByAdminId, adminId));
  await database
    .delete(supplierPhotoFetchJobs)
    .where(eq(supplierPhotoFetchJobs.createdByAdminId, adminId));

  if (productIds.length > 0) {
    await database
      .delete(products)
      .where(inArray(products.id, productIds));
    productIds.length = 0;
  }

  if (categoryIds.length > 0) {
    await database
      .delete(categories)
      .where(inArray(categories.id, categoryIds));
    categoryIds.length = 0;
  }

  await database
    .delete(auditLog)
    .where(eq(auditLog.adminUserId, adminId));
});

afterAll(async () => {
  if (!client) {
    return;
  }

  if (adminId) {
    await database.delete(adminUsers).where(eq(adminUsers.id, adminId));
  }

  await client.end();
});

describeWithDatabase("supplier category fetch and apply", () => {
  it("collects categories for existing drafts with photos and no category", async () => {
    const token = uniqueLabel();
    const urlA =
      `https://nj.homelegance.com/seat_accentchairs/swivel-chair/${token}-a/`;
    const urlB =
      `https://nj.homelegance.com/seat_accentchairs/swivel-chair/${token}-b/`;
    const draftCategory = await createProduct({
      sku: `${token}-A*`,
      withPhoto: true,
      productPageUrl: urlA,
    });
    const draftManual = await createProduct({
      sku: `${token}-B*9`,
      withPhoto: true,
      productPageUrl: urlB,
    });
    await createProduct({
      sku: `${token}-ACTIVE`,
      status: "active",
      withPhoto: true,
      productPageUrl: urlA,
    });
    const parent = await createCategory("Existing");
    await createProduct({
      sku: `${token}-CATEGORIZED`,
      categoryId: parent.id,
      withPhoto: true,
      productPageUrl: urlA,
    });
    await createProduct({
      sku: `${token}-NOPHOTO`,
      withPhoto: false,
      productPageUrl: urlA,
    });
    await createProduct({
      sku: `${token}-UNSUPPORTED`,
      withPhoto: true,
      productPageUrl: "https://example.test/item/1/",
    });
    await createProduct({
      sku: `${token}-NOURL`,
      withPhoto: true,
      productPageUrl: null,
    });

    const service = createSupplierCategoryFetchJobService(database, {
      fetchPage: async (url) => ({
        finalUrl: url,
        html:
          url === urlA
            ? fixturePage(`${token}-A*`, listBreadcrumb(`${token}-A*`, ["Bedroom", "King Beds"]))
            : fixturePage(
                `${token}-B*9`,
                `<nav aria-label="breadcrumb">Home &gt; ${token}-B*9</nav>`,
              ),
      }),
      sleep: async () => undefined,
      random: () => 0.5,
    });
    const started = await service.start({ adminId: adminId });

    expect(started.started).toBe(true);
    expect(started.job.total_items).toBe(2);

    const snapshot = await waitForJob(service, started.job.id);

    expect(snapshot).toMatchObject({
      status: "completed",
      total_items: 2,
      processed_items: 2,
      done_items: 1,
      manual_items: 1,
      skipped_items: 0,
      failed_items: 0,
    });

    const items = await database
      .select()
      .from(supplierCategoryFetchItems)
      .where(eq(supplierCategoryFetchItems.jobId, started.job.id));

    expect(items.map((item) => item.productId).sort()).toEqual(
      [draftCategory.id, draftManual.id].sort(),
    );

    const results = await service.getResults(started.job.id);

    expect(results.categories).toEqual([
      { supplier_category: "Bedroom > King Beds", count: 1 },
    ]);
    expect(results.manual_items).toEqual([
      {
        product_id: draftManual.id,
        sku: `${token}-B*9`,
        name: draftManual.name,
        reason: expect.stringContaining("Home > SKU"),
      },
    ]);
    expect(results.failed_items).toEqual([]);
  });

  it("includes drafts whose empty product link was saved by photo fetch", async () => {
    const token = uniqueLabel();
    const url =
      `https://nj.homelegance.com/seat_accentchairs/swivel-chair/${token}/`;
    const product = await createProduct({
      sku: `${token}-LINKED`,
      withPhoto: true,
    });
    const photoService = createSupplierPhotoFetchJobService(database, {
      autoLaunch: false,
    });
    const startedPhoto = await photoService.start({
      adminId,
      provider: "homelegance",
      fillDescription: false,
      items: [{ sku: product.sku!, productPageUrl: url }],
    });

    expect(startedPhoto.started).toBe(true);

    const [updated] = await database
      .select()
      .from(products)
      .where(eq(products.id, product.id));

    expect(updated.productPageUrl).toBe(url);

    const categoryService = createSupplierCategoryFetchJobService(database, {
      autoLaunch: false,
    });
    const startedCategory = await categoryService.start({ adminId });

    expect(startedCategory.started).toBe(true);
    expect(startedCategory.job.total_items).toBe(1);

    const items = await database
      .select()
      .from(supplierCategoryFetchItems)
      .where(eq(supplierCategoryFetchItems.jobId, startedCategory.job.id));

    expect(items.map((item) => item.productId)).toEqual([product.id]);
  });

  it("recovers a processing item when resumed", async () => {
    const token = uniqueLabel();
    const url =
      `https://nj.homelegance.com/seat_accentchairs/swivel-chair/${token}/`;
    const product = await createProduct({
      sku: `${token}-RESUME`,
      withPhoto: true,
      productPageUrl: url,
    });
    const service = createSupplierCategoryFetchJobService(database, {
      autoLaunch: false,
    });
    const started = await service.start({ adminId });
    const [item] = await database
      .select()
      .from(supplierCategoryFetchItems)
      .where(eq(supplierCategoryFetchItems.jobId, started.job.id));

    await database
      .update(supplierCategoryFetchItems)
      .set({ status: "processing" })
      .where(eq(supplierCategoryFetchItems.id, item.id));
    const repository: CategoryFetchRepository =
      createSupplierCategoryFetchRepository(database);
    const summary = await runSupplierCategoryFetchJob(started.job.id, {
      repository,
      fetchPage: async (pageUrl) => ({
        finalUrl: pageUrl,
        html: fixturePage(product.sku!, listBreadcrumb(product.sku!, ["Dining"])),
      }),
      sleep: async () => undefined,
      random: () => 0.5,
    });

    expect(summary).toMatchObject({
      status: "completed",
      processed: 1,
      done: 1,
    });

    const snapshot = await service.getSnapshot(started.job.id);

    expect(snapshot).toMatchObject({
      status: "completed",
      processed_items: 1,
      done_items: 1,
    });

    const [updated] = await database
      .select()
      .from(supplierCategoryFetchItems)
      .where(eq(supplierCategoryFetchItems.id, item.id));

    expect(updated.status).toBe("done");
    expect(updated.supplierCategory).toBe("Dining");
  });

  it("cancels a pending job and marks remaining items skipped", async () => {
    const token = uniqueLabel();
    const url =
      `https://nj.homelegance.com/seat_accentchairs/swivel-chair/${token}/`;
    await createProduct({
      sku: `${token}-CANCEL`,
      withPhoto: true,
      productPageUrl: url,
    });
    const service = createSupplierCategoryFetchJobService(database, {
      autoLaunch: false,
    });
    const started = await service.start({ adminId });
    const cancelled = await service.cancel(started.job.id);

    expect(cancelled.cancel_requested).toBe(true);

    const repository = createSupplierCategoryFetchRepository(database);
    const summary = await runSupplierCategoryFetchJob(started.job.id, {
      repository,
      fetchPage: async () => {
        throw new Error("fetch should not run");
      },
      sleep: async () => undefined,
      random: () => 0.5,
    });

    expect(summary?.status).toBe("cancelled");
    expect((await service.getSnapshot(started.job.id))?.status).toBe(
      "cancelled",
    );
    expect((await service.getSnapshot(started.job.id))?.skipped_items).toBe(
      1,
    );
  });

  it("previews and applies mappings only to drafts with no category", async () => {
    const parent = await createCategory("Store Bedroom");
    const child = await createCategory("Store King Beds", parent.id);
    const existingCategory = await createCategory("Existing Store Category");
    const token = uniqueLabel();
    const draftOne = await createProduct({ sku: `${token}-1` });
    const draftTwo = await createProduct({ sku: `${token}-2` });
    const draftExisting = await createProduct({
      sku: `${token}-3`,
      categoryId: existingCategory.id,
    });
    const activeNoCategory = await createProduct({
      sku: `${token}-4`,
      status: "active",
    });
    const draftManual = await createProduct({ sku: `${token}-5` });
    const draftUnmapped = await createProduct({ sku: `${token}-6` });
    const [job] = await database
      .insert(supplierCategoryFetchJobs)
      .values({
        createdByAdminId: adminId,
        provider: "homelegance",
        status: "completed",
        startedAt: new Date(),
        finishedAt: new Date(),
      })
      .returning();

    await database.insert(supplierCategoryFetchItems).values([
      {
        jobId: job.id,
        position: 0,
        productId: draftOne.id,
        sku: draftOne.sku!,
        status: "done",
        supplierCategory: "Bedroom > King Beds",
      },
      {
        jobId: job.id,
        position: 1,
        productId: draftTwo.id,
        sku: draftTwo.sku!,
        status: "done",
        supplierCategory: "Bedroom > King Beds",
      },
      {
        jobId: job.id,
        position: 2,
        productId: draftExisting.id,
        sku: draftExisting.sku!,
        status: "done",
        supplierCategory: "Bedroom > King Beds",
      },
      {
        jobId: job.id,
        position: 3,
        productId: activeNoCategory.id,
        sku: activeNoCategory.sku!,
        status: "done",
        supplierCategory: "Bedroom > King Beds",
      },
      {
        jobId: job.id,
        position: 4,
        productId: draftManual.id,
        sku: draftManual.sku!,
        status: "manual",
        reason: "The breadcrumb is only Home > SKU; choose a category manually.",
      },
      {
        jobId: job.id,
        position: 5,
        productId: draftUnmapped.id,
        sku: draftUnmapped.sku!,
        status: "done",
        supplierCategory: "Dining",
      },
    ]);

    const mapping = {
      "Bedroom > King Beds": child.id,
      Dining: null,
    };
    const preview = await previewSupplierCategoryApply(database, {
      jobId: job.id,
      mapping,
    });

    expect(preview).toEqual({
      jobId: job.id,
      updates: [
        {
          supplierCategory: "Bedroom > King Beds",
          categoryId: child.id,
          categoryName: child.name,
          count: 2,
        },
      ],
      totalProducts: 2,
      skippedIneligible: 2,
      manualCount: 1,
      unmappedProducts: 1,
    });

    await expect(
      previewSupplierCategoryApply(database, {
        jobId: job.id,
        mapping: { "Bedroom > King Beds": randomUUID() },
      }),
    ).rejects.toMatchObject({ status: 400 });

    const applied = await applySupplierCategoryApply(database, {
      adminId,
      jobId: job.id,
      mapping,
    });

    expect(applied).toEqual({
      jobId: job.id,
      updatedCount: 2,
      skippedIneligible: 2,
      manualCount: 1,
      unmappedProducts: 1,
      updates: [
        {
          supplierCategory: "Bedroom > King Beds",
          categoryId: child.id,
          categoryName: child.name,
          updatedCount: 2,
        },
      ],
    });

    const rows = await database
      .select()
      .from(products)
      .where(
        inArray(products.id, [
          draftOne.id,
          draftTwo.id,
          draftExisting.id,
          activeNoCategory.id,
          draftManual.id,
          draftUnmapped.id,
        ]),
      );
    const byId = new Map(rows.map((row) => [row.id, row]));

    expect(byId.get(draftOne.id)?.categoryId).toBe(child.id);
    expect(byId.get(draftTwo.id)?.categoryId).toBe(child.id);
    expect(byId.get(draftExisting.id)?.categoryId).toBe(
      existingCategory.id,
    );
    expect(byId.get(activeNoCategory.id)?.categoryId).toBeNull();
    expect(byId.get(draftManual.id)?.categoryId).toBeNull();
    expect(byId.get(draftUnmapped.id)?.categoryId).toBeNull();

    const audits = await database
      .select()
      .from(auditLog)
      .where(eq(auditLog.adminUserId, adminId));

    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({
      action: "product.category.supplier_fill",
      entity: "product_batch",
      entityId: job.id,
    });
    expect(audits[0].details).toMatchObject({
      updated_count: 2,
      skipped_ineligible_items: 2,
      manual_count: 1,
      unmapped_products: 1,
    });

    await database
      .update(products)
      .set({ categoryId: parent.id })
      .where(eq(products.id, draftOne.id));

    const secondApply = await applySupplierCategoryApply(database, {
      adminId,
      jobId: job.id,
      mapping,
    });

    expect(secondApply.updatedCount).toBe(0);
    expect(secondApply.updates).toEqual([]);

    const afterSecond = await database
      .select()
      .from(products)
      .where(inArray(products.id, [draftOne.id, draftTwo.id]));
    const afterById = new Map(
      afterSecond.map((row) => [row.id, row]),
    );

    expect(afterById.get(draftOne.id)?.categoryId).toBe(parent.id);
    expect(afterById.get(draftTwo.id)?.categoryId).toBe(child.id);

    const [runningJob] = await database
      .insert(supplierCategoryFetchJobs)
      .values({
        createdByAdminId: adminId,
        provider: "homelegance",
        status: "running",
      })
      .returning();

    await expect(
      previewSupplierCategoryApply(database, {
        jobId: runningJob.id,
        mapping: {},
      }),
    ).rejects.toMatchObject({ status: 409 });
  });
});
