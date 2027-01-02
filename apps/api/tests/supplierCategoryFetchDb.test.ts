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
  supplierCategoryMappings,
  supplierPageBreadcrumbs,
  suppliers,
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
const supplierIds: string[] = [];
const pageUrls: string[] = [];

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

async function ensureCategory(name: string, slug: string) {
  const [existing] = await database
    .select()
    .from(categories)
    .where(eq(categories.slug, slug))
    .limit(1);

  if (existing) {
    return existing;
  }

  const [category] = await database
    .insert(categories)
    .values({
      name,
      slug,
      parentId: null,
      isActive: true,
    })
    .returning();

  categoryIds.push(category.id);

  return category;
}

async function createSupplier(name: string) {
  const label = uniqueLabel();
  const [supplier] = await database
    .insert(suppliers)
    .values({ name: `${name} ${label}` })
    .returning();

  supplierIds.push(supplier.id);

  return supplier;
}

async function createProduct(options: {
  sku: string;
  name?: string;
  status?: "draft" | "active" | "archived";
  categoryId?: string | null;
  withPhoto?: boolean;
  productPageUrl?: string | null;
  supplierId?: string | null;
}) {
  const label = uniqueLabel();
  const [product] = await database
    .insert(products)
    .values({
      name: options.name ?? `Category product ${label}`,
      slug: `category-product-${label}`,
      sku: options.sku,
      priceCents: 2000,
      status: options.status ?? "draft",
      categoryId: options.categoryId ?? null,
      productPageUrl: options.productPageUrl ?? null,
      supplierId: options.supplierId ?? null,
    })
    .returning();

  productIds.push(product.id);

  if (options.productPageUrl) {
    pageUrls.push(options.productPageUrl);
  }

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

async function waitForPhotoJob(
  service: ReturnType<typeof createSupplierPhotoFetchJobService>,
  jobId: string,
) {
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

  throw new Error("Timed out waiting for the photo fetch job.");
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

  if (pageUrls.length > 0) {
    await database
      .delete(supplierPageBreadcrumbs)
      .where(inArray(supplierPageBreadcrumbs.pageUrl, pageUrls));
    pageUrls.length = 0;
  }

  if (supplierIds.length > 0) {
    await database
      .delete(supplierCategoryMappings)
      .where(
        inArray(supplierCategoryMappings.supplierId, supplierIds),
      );
  }

  if (categoryIds.length > 0) {
    await database
      .delete(categories)
      .where(inArray(categories.id, categoryIds));
    categoryIds.length = 0;
  }

  if (supplierIds.length > 0) {
    await database
      .delete(suppliers)
      .where(inArray(suppliers.id, supplierIds));
    supplierIds.length = 0;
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

  it("reuses saved breadcrumbs and pauses only for real page requests", async () => {
    const token = uniqueLabel();
    const urlA =
      `https://nj.homelegance.com/seat_accentchairs/swivel-chair/${token}-a/`;
    const urlB =
      `https://nj.homelegance.com/seat_accentchairs/swivel-chair/${token}-b/`;
    const skuA = `${token}-A`;
    const skuB = `${token}-B`;

    await createProduct({
      sku: skuA,
      withPhoto: true,
      productPageUrl: urlA,
    });
    await createProduct({
      sku: skuB,
      withPhoto: true,
      productPageUrl: urlB,
    });
    const pages = new Map([
      [urlA, fixturePage(skuA, listBreadcrumb(skuA, ["Bedroom", "King Beds"]))],
      [urlB, fixturePage(skuB, listBreadcrumb(skuB, ["Dining"]))],
    ]);
    const fetched: string[] = [];
    const slept: number[] = [];
    const service = createSupplierCategoryFetchJobService(database, {
      fetchPage: async (url) => {
        fetched.push(url);
        return { finalUrl: url, html: pages.get(url) ?? "" };
      },
      sleep: async (ms) => {
        slept.push(ms);
      },
      random: () => 0.5,
    });
    const first = await service.start({ adminId });

    expect(first.started).toBe(true);
    expect(first.job.total_items).toBe(2);

    const firstSnapshot = await waitForJob(service, first.job.id);

    expect(firstSnapshot).toMatchObject({
      status: "completed",
      total_items: 2,
      processed_items: 2,
      done_items: 2,
    });
    expect([...fetched].sort()).toEqual([urlA, urlB].sort());
    expect(slept.reduce((total, ms) => total + ms, 0)).toBe(2500);

    const second = await service.start({ adminId });

    expect(second.started).toBe(true);
    expect(second.job.total_items).toBe(2);

    const secondSnapshot = await waitForJob(service, second.job.id);

    expect(secondSnapshot).toMatchObject({
      status: "completed",
      processed_items: 2,
      done_items: 2,
    });
    expect(fetched).toHaveLength(2);
    expect(slept.reduce((total, ms) => total + ms, 0)).toBe(2500);
  });

  it("saves breadcrumbs from photo fetch and reuses them for categories", async () => {
    const token = uniqueLabel();
    const url =
      `https://nj.homelegance.com/seat_accentchairs/swivel-chair/${token}/`;
    const sku = `${token}-PHOTO`;
    const product = await createProduct({
      sku,
      withPhoto: true,
      productPageUrl: url,
    });
    const photoFetched: string[] = [];
    const photoService = createSupplierPhotoFetchJobService(database, {
      fetchPage: async (pageUrl) => {
        photoFetched.push(pageUrl);
        return {
          finalUrl: pageUrl,
          html: fixturePage(
            sku,
            listBreadcrumb(sku, ["Bedroom", "King Beds"]),
          ).replace(
            "</head>",
            '<meta name="description" content="Supplier description."></head>',
          ),
        };
      },
      sleep: async () => undefined,
      random: () => 0.5,
    });
    const startedPhoto = await photoService.start({
      adminId,
      provider: "homelegance",
      fillDescription: true,
      items: [{ sku, productPageUrl: url }],
    });

    expect(startedPhoto.started).toBe(true);

    const photoSnapshot = await waitForPhotoJob(
      photoService,
      startedPhoto.job.id,
    );

    expect(photoSnapshot).toMatchObject({
      status: "completed",
      done_items: 1,
    });
    expect(photoFetched).toEqual([url]);

    const [updated] = await database
      .select()
      .from(products)
      .where(eq(products.id, product.id));

    expect(updated.description).toBe("Supplier description.");

    const categoryFetched: string[] = [];
    const categoryService = createSupplierCategoryFetchJobService(database, {
      fetchPage: async (pageUrl) => {
        categoryFetched.push(pageUrl);
        throw new Error("cached breadcrumb should be reused");
      },
      sleep: async () => undefined,
      random: () => 0.5,
    });
    const startedCategory = await categoryService.start({ adminId });

    expect(startedCategory.job.total_items).toBe(1);

    const categorySnapshot = await waitForJob(
      categoryService,
      startedCategory.job.id,
    );

    expect(categorySnapshot).toMatchObject({
      status: "completed",
      done_items: 1,
    });
    expect(categoryFetched).toEqual([]);

    const results = await categoryService.getResults(
      startedCategory.job.id,
    );

    expect(results.categories).toEqual([
      { supplier_category: "Bedroom > King Beds", count: 1 },
    ]);
  });

  it("retries pages that failed before", async () => {
    const token = uniqueLabel();
    const url =
      `https://nj.homelegance.com/seat_accentchairs/swivel-chair/${token}/`;
    const sku = `${token}-RETRY`;
    let fail = true;
    const fetched: string[] = [];

    await createProduct({
      sku,
      withPhoto: true,
      productPageUrl: url,
    });
    const service = createSupplierCategoryFetchJobService(database, {
      fetchPage: async (pageUrl) => {
        fetched.push(pageUrl);

        if (fail) {
          throw new Error("temporary network error");
        }

        return {
          finalUrl: pageUrl,
          html: fixturePage(sku, listBreadcrumb(sku, ["Dining"])),
        };
      },
      sleep: async () => undefined,
      random: () => 0.5,
    });
    const first = await service.start({ adminId });
    const firstSnapshot = await waitForJob(service, first.job.id);

    expect(firstSnapshot).toMatchObject({
      status: "completed",
      failed_items: 1,
    });
    expect(fetched).toEqual([url]);

    fail = false;
    const second = await service.start({ adminId });
    const secondSnapshot = await waitForJob(service, second.job.id);

    expect(secondSnapshot).toMatchObject({
      status: "completed",
      done_items: 1,
    });
    expect(fetched).toEqual([url, url]);
  });

  it("reuses stored results from earlier category jobs", async () => {
    const token = uniqueLabel();
    const url =
      `https://nj.homelegance.com/seat_accentchairs/swivel-chair/${token}/`;
    const sku = `${token}-OLDER`;
    const product = await createProduct({
      sku,
      withPhoto: true,
      productPageUrl: url,
    });
    const [previousJob] = await database
      .insert(supplierCategoryFetchJobs)
      .values({
        createdByAdminId: adminId,
        provider: "homelegance",
        status: "completed",
        startedAt: new Date(),
        finishedAt: new Date(),
      })
      .returning();

    await database.insert(supplierCategoryFetchItems).values({
      jobId: previousJob.id,
      position: 0,
      productId: product.id,
      sku,
      productPageUrl: url,
      status: "done",
      supplierCategory: "Bedroom > King Beds",
      processedAt: new Date(),
    });

    const service = createSupplierCategoryFetchJobService(database, {
      fetchPage: async () => {
        throw new Error("stored category should be reused");
      },
      sleep: async () => undefined,
      random: () => 0.5,
    });
    const started = await service.start({ adminId });
    const snapshot = await waitForJob(service, started.job.id);

    expect(snapshot).toMatchObject({
      status: "completed",
      done_items: 1,
    });

    const results = await service.getResults(started.job.id);

    expect(results.categories).toEqual([
      { supplier_category: "Bedroom > King Beds", count: 1 },
    ]);
  });

  it("remembers category mappings per supplier for next time", async () => {
    const supplierA = await createSupplier("Supplier A");
    const supplierB = await createSupplier("Supplier B");
    const categoryA = await createCategory("Store A");
    const categoryB = await createCategory("Store B");
    const token = uniqueLabel();
    const productA = await createProduct({
      sku: `${token}-A`,
      supplierId: supplierA.id,
    });
    const productB = await createProduct({
      sku: `${token}-B`,
      supplierId: supplierB.id,
    });
    const [jobA] = await database
      .insert(supplierCategoryFetchJobs)
      .values({
        createdByAdminId: adminId,
        provider: "homelegance",
        status: "completed",
        startedAt: new Date(),
        finishedAt: new Date(),
      })
      .returning();
    const [jobB] = await database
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
        jobId: jobA.id,
        position: 0,
        productId: productA.id,
        sku: productA.sku!,
        status: "done",
        supplierCategory: "Shared > Path",
      },
      {
        jobId: jobB.id,
        position: 0,
        productId: productB.id,
        sku: productB.sku!,
        status: "done",
        supplierCategory: "Shared > Path",
      },
    ]);

    await applySupplierCategoryApply(database, {
      adminId,
      jobId: jobA.id,
      mapping: { "Shared > Path": categoryA.id },
    });
    await applySupplierCategoryApply(database, {
      adminId,
      jobId: jobB.id,
      mapping: { "Shared > Path": categoryB.id },
    });

    const service = createSupplierCategoryFetchJobService(database, {
      autoLaunch: false,
    });
    const resultsA = await service.getResults(jobA.id);
    const resultsB = await service.getResults(jobB.id);

    expect(resultsA.saved_mapping).toEqual({
      "Shared > Path": categoryA.id,
    });
    expect(resultsB.saved_mapping).toEqual({
      "Shared > Path": categoryB.id,
    });

    await applySupplierCategoryApply(database, {
      adminId,
      jobId: jobA.id,
      mapping: { "Shared > Path": null },
    });

    expect((await service.getResults(jobA.id)).saved_mapping).toEqual({});
    expect((await service.getResults(jobB.id)).saved_mapping).toEqual({
      "Shared > Path": categoryB.id,
    });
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

  it("suggests supplier categories and groups name based products", async () => {
    const loveseats = await ensureCategory("Loveseats", "loveseats");
    const reclining = await ensureCategory(
      "Reclining Furniture",
      "reclining-furniture",
    );
    const bedroomSets = await ensureCategory(
      "Bedroom Sets",
      "bedroom-sets",
    );
    const diningSets = await ensureCategory("Dining Sets", "dining-sets");
    const endTables = await ensureCategory("End Tables", "end-tables");
    const accentChairs = await ensureCategory(
      "Accent Chairs",
      "accent-chairs",
    );
    const savedCategory = await createCategory("Saved Store");
    const supplier = await createSupplier("Suggestion supplier");
    const token = uniqueLabel();
    const loveProduct = await createProduct({
      sku: `${token}-LOVE`,
      name: "Loveseats",
      supplierId: supplier.id,
    });
    const reclinerProduct = await createProduct({
      sku: `${token}-REC`,
      name: "Recliner",
      supplierId: supplier.id,
    });
    const bedroomSetProduct = await createProduct({
      sku: `${token}-SET`,
      name: "QB + NS + DR + MR",
      supplierId: supplier.id,
    });
    const diningSetProduct = await createProduct({
      sku: `${token}-DIN`,
      name: "TB+4S",
      supplierId: supplier.id,
    });
    const unclearProduct = await createProduct({
      sku: `${token}-MYSTERY`,
      name: "Mystery Item",
      supplierId: supplier.id,
    });
    const manualEndProduct = await createProduct({
      sku: `${token}-END`,
      name: "End Table",
      supplierId: supplier.id,
    });
    const manualChairProduct = await createProduct({
      sku: `${token}-CHAIR`,
      name: "Chair",
      supplierId: supplier.id,
    });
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
        productId: loveProduct.id,
        sku: loveProduct.sku!,
        status: "done",
        supplierCategory: "Love Seats",
      },
      {
        jobId: job.id,
        position: 1,
        productId: reclinerProduct.id,
        sku: reclinerProduct.sku!,
        status: "done",
        supplierCategory: "Recliners",
      },
      {
        jobId: job.id,
        position: 2,
        productId: bedroomSetProduct.id,
        sku: bedroomSetProduct.sku!,
        status: "done",
        supplierCategory: "New Arrival",
      },
      {
        jobId: job.id,
        position: 3,
        productId: diningSetProduct.id,
        sku: diningSetProduct.sku!,
        status: "done",
        supplierCategory: "New Arrival",
      },
      {
        jobId: job.id,
        position: 4,
        productId: unclearProduct.id,
        sku: unclearProduct.sku!,
        status: "done",
        supplierCategory: "Specialty",
      },
      {
        jobId: job.id,
        position: 5,
        productId: manualEndProduct.id,
        sku: manualEndProduct.sku!,
        status: "manual",
        reason: "The breadcrumb is only Home > SKU; choose a category manually.",
      },
      {
        jobId: job.id,
        position: 6,
        productId: manualChairProduct.id,
        sku: manualChairProduct.sku!,
        status: "manual",
        reason: "The breadcrumb is only Home > SKU; choose a category manually.",
      },
    ]);
    await database.insert(supplierCategoryMappings).values({
      supplierId: supplier.id,
      supplierCategory: "Love Seats",
      categoryId: savedCategory.id,
    });

    const service = createSupplierCategoryFetchJobService(database, {
      autoLaunch: false,
    });
    const results = await service.getResults(job.id);

    expect(results.saved_mapping).toEqual({
      "Love Seats": savedCategory.id,
    });
    expect(results.suggested_mapping).toEqual({
      "Love Seats": loveseats.id,
      Recliners: reclining.id,
    });
    expect(results.suggested_mapping["New Arrival"]).toBeUndefined();

    const groupsByName = new Map(
      results.name_suggestions.map((group) => [
        group.category_name ?? "__skip__",
        group,
      ]),
    );

    expect(groupsByName.get("Bedroom Sets")).toMatchObject({
      category_id: bedroomSets.id,
      count: 1,
      items: [
        {
          product_id: bedroomSetProduct.id,
          supplier_category: "New Arrival",
        },
      ],
    });
    expect(groupsByName.get("Dining Sets")).toMatchObject({
      category_id: diningSets.id,
      count: 1,
      items: [{ product_id: diningSetProduct.id }],
    });
    expect(groupsByName.get("End Tables")).toMatchObject({
      category_id: endTables.id,
      count: 1,
      items: [{ product_id: manualEndProduct.id, supplier_category: null }],
    });
    expect(groupsByName.get("Accent Chairs")).toMatchObject({
      category_id: accentChairs.id,
      count: 1,
      items: [{ product_id: manualChairProduct.id }],
    });
    expect(groupsByName.get("__skip__")).toMatchObject({
      category_id: null,
      count: 1,
      items: [
        {
          product_id: unclearProduct.id,
          supplier_category: "Specialty",
        },
      ],
    });

    const mapping = {
      "Love Seats": loveseats.id,
      Recliners: reclining.id,
    };
    const productMapping = {
      [bedroomSetProduct.id]: bedroomSets.id,
      [diningSetProduct.id]: diningSets.id,
      [unclearProduct.id]: null,
      [manualEndProduct.id]: endTables.id,
      [manualChairProduct.id]: null,
    };
    const preview = await previewSupplierCategoryApply(database, {
      jobId: job.id,
      mapping,
      productMapping,
    });

    expect(preview.totalProducts).toBe(5);
    expect(preview.manualCount).toBe(1);
    expect(preview.unmappedProducts).toBe(1);
    expect(preview.skippedIneligible).toBe(0);
    expect(preview.updates).toEqual(
      expect.arrayContaining([
        {
          supplierCategory: "Love Seats",
          categoryId: loveseats.id,
          categoryName: loveseats.name,
          count: 1,
        },
        {
          supplierCategory: "Recliners",
          categoryId: reclining.id,
          categoryName: reclining.name,
          count: 1,
        },
        {
          supplierCategory: "New Arrival",
          categoryId: bedroomSets.id,
          categoryName: bedroomSets.name,
          count: 1,
        },
        {
          supplierCategory: "New Arrival",
          categoryId: diningSets.id,
          categoryName: diningSets.name,
          count: 1,
        },
        {
          supplierCategory: "Home > SKU",
          categoryId: endTables.id,
          categoryName: endTables.name,
          count: 1,
        },
      ]),
    );

    const applied = await applySupplierCategoryApply(database, {
      adminId,
      jobId: job.id,
      mapping,
      productMapping,
    });

    expect(applied.updatedCount).toBe(5);
    expect(applied.manualCount).toBe(1);
    expect(applied.unmappedProducts).toBe(1);

    const rows = await database
      .select()
      .from(products)
      .where(
        inArray(products.id, [
          loveProduct.id,
          reclinerProduct.id,
          bedroomSetProduct.id,
          diningSetProduct.id,
          unclearProduct.id,
          manualEndProduct.id,
          manualChairProduct.id,
        ]),
      );
    const byId = new Map(rows.map((row) => [row.id, row]));

    expect(byId.get(loveProduct.id)?.categoryId).toBe(loveseats.id);
    expect(byId.get(reclinerProduct.id)?.categoryId).toBe(reclining.id);
    expect(byId.get(bedroomSetProduct.id)?.categoryId).toBe(
      bedroomSets.id,
    );
    expect(byId.get(diningSetProduct.id)?.categoryId).toBe(
      diningSets.id,
    );
    expect(byId.get(unclearProduct.id)?.categoryId).toBeNull();
    expect(byId.get(manualEndProduct.id)?.categoryId).toBe(endTables.id);
    expect(byId.get(manualChairProduct.id)?.categoryId).toBeNull();
  });

  it("applies manual product mappings only to drafts without a category", async () => {
    const endTables = await ensureCategory("End Tables", "end-tables");
    const existingCategory = await createCategory("Existing Manual");
    const token = uniqueLabel();
    const supplier = await createSupplier("Manual supplier");
    const draft = await createProduct({
      sku: `${token}-DRAFT`,
      name: "End Table",
      supplierId: supplier.id,
    });
    const categorized = await createProduct({
      sku: `${token}-CAT`,
      name: "End Table",
      supplierId: supplier.id,
      categoryId: existingCategory.id,
    });
    const active = await createProduct({
      sku: `${token}-ACTIVE`,
      name: "End Table",
      supplierId: supplier.id,
      status: "active",
    });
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

    await database.insert(supplierCategoryFetchItems).values(
      [draft, categorized, active].map((product, index) => ({
        jobId: job.id,
        position: index,
        productId: product.id,
        sku: product.sku!,
        status: "manual",
        reason: "The breadcrumb is only Home > SKU; choose a category manually.",
      })),
    );

    const service = createSupplierCategoryFetchJobService(database, {
      autoLaunch: false,
    });
    const results = await service.getResults(job.id);
    const productMapping = {
      [draft.id]: endTables.id,
      [categorized.id]: endTables.id,
      [active.id]: endTables.id,
    };

    expect(results.name_suggestions).toEqual([
      {
        category_id: endTables.id,
        category_name: endTables.name,
        count: 3,
        items: expect.arrayContaining([
          expect.objectContaining({ product_id: draft.id }),
          expect.objectContaining({ product_id: categorized.id }),
          expect.objectContaining({ product_id: active.id }),
        ]),
      },
    ]);

    const preview = await previewSupplierCategoryApply(database, {
      jobId: job.id,
      mapping: {},
      productMapping,
    });

    expect(preview.totalProducts).toBe(1);
    expect(preview.skippedIneligible).toBe(2);
    expect(preview.manualCount).toBe(0);

    const applied = await applySupplierCategoryApply(database, {
      adminId,
      jobId: job.id,
      mapping: {},
      productMapping,
    });

    expect(applied.updatedCount).toBe(1);
    expect(applied.skippedIneligible).toBe(2);

    const rows = await database
      .select()
      .from(products)
      .where(
        inArray(products.id, [draft.id, categorized.id, active.id]),
      );
    const byId = new Map(rows.map((row) => [row.id, row]));

    expect(byId.get(draft.id)?.categoryId).toBe(endTables.id);
    expect(byId.get(categorized.id)?.categoryId).toBe(
      existingCategory.id,
    );
    expect(byId.get(active.id)?.categoryId).toBeNull();
  });
});
