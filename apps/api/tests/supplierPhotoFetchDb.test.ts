import { randomUUID } from "node:crypto";
import { eq, inArray, like } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import {
  afterAll,
  beforeAll,
  describe,
  expect,
  it,
} from "vitest";
import {
  adminUsers,
  productImages,
  products,
  supplierPageBreadcrumbs,
  supplierPhotoFetchItems,
  supplierPhotoFetchJobs,
} from "../src/db/schema";
import { createSupplierPhotoFetchJobService } from "../src/lib/supplierPhotoJob";
import { createSupplierPhotoFetchRepository } from "../src/lib/supplierPhotoJob";
import type { Database } from "../src/db/client";

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
const describeWithDatabase = TEST_DATABASE_URL ? describe : describe.skip;
const PREFIX = `PHOTO-FETCH-${randomUUID().slice(0, 8)}`;

let client: ReturnType<typeof postgres> | null = null;
let database: Database | null = null;
let adminId = "";
let productId = "";
const breadcrumbUrls: string[] = [];

async function waitForJob(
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
    max: 2,
    prepare: false,
    onnotice: () => {},
  });
  database = drizzle(client) as unknown as Database;

  const [admin] = await database
    .insert(adminUsers)
    .values({
      email: `${PREFIX.toLowerCase()}@example.com`,
      role: "owner",
      isActive: true,
    })
    .returning();
  adminId = admin.id;

  const [product] = await database
    .insert(products)
    .values({
      name: `${PREFIX} Chair`,
      slug: `${PREFIX.toLowerCase()}-chair`,
      sku: `${PREFIX}-CHAIR`,
      priceCents: 10000,
      description: null,
    })
    .returning();
  productId = product.id;
});

afterAll(async () => {
  if (!database) {
    return;
  }

  await database
    .delete(supplierPhotoFetchJobs)
    .where(eq(supplierPhotoFetchJobs.createdByAdminId, adminId));
  if (breadcrumbUrls.length > 0) {
    await database
      .delete(supplierPageBreadcrumbs)
      .where(inArray(supplierPageBreadcrumbs.pageUrl, breadcrumbUrls));
  }
  await database.delete(products).where(like(products.sku, `${PREFIX}%`));
  await database.delete(adminUsers).where(eq(adminUsers.id, adminId));
  await client?.end();
});

describeWithDatabase("supplier photo fetch job persistence", () => {
  it("saves empty product page URLs from the file for exact SKU matches", async () => {
    if (!database) {
      throw new Error("Database is not configured.");
    }

    const suffix = randomUUID().slice(0, 8);
    const sku = `${PREFIX}-LINK-${suffix}`;
    const keepSku = `${sku}-KEEP`;
    const nearSku = `${sku}-EXTRA`;
    const url =
      "https://nj.homelegance.com/seat_accentchairs/swivel-chair/1014lg-1/";
    const ownerUrl =
      "https://nj.homelegance.com/seat_accentchairs/swivel-chair/keep-1/";
    const [target] = await database
      .insert(products)
      .values({
        name: `${PREFIX} Link Chair`,
        slug: `${PREFIX.toLowerCase()}-link-${suffix}`,
        sku,
        priceCents: 10000,
        productPageUrl: null,
      })
      .returning();
    const [keep] = await database
      .insert(products)
      .values({
        name: `${PREFIX} Keep Chair`,
        slug: `${PREFIX.toLowerCase()}-keep-${suffix}`,
        sku: keepSku,
        priceCents: 10000,
        productPageUrl: ownerUrl,
      })
      .returning();
    const [near] = await database
      .insert(products)
      .values({
        name: `${PREFIX} Near Chair`,
        slug: `${PREFIX.toLowerCase()}-near-${suffix}`,
        sku: nearSku,
        priceCents: 10000,
        productPageUrl: null,
      })
      .returning();
    const service = createSupplierPhotoFetchJobService(database, {
      autoLaunch: false,
    });
    const started = await service.start({
      adminId,
      provider: "homelegance",
      fillDescription: false,
      items: [
        { sku, productPageUrl: `  ${url}  ` },
        { sku: keepSku, productPageUrl: url },
      ],
    });

    expect(started.started).toBe(true);

    const rows = await database
      .select()
      .from(products)
      .where(
        inArray(products.id, [target.id, keep.id, near.id]),
      );
    const byId = new Map(rows.map((row) => [row.id, row]));

    expect(byId.get(target.id)).toMatchObject({
      ...target,
      productPageUrl: url,
      updatedAt: expect.any(Date),
    });
    expect(byId.get(keep.id)).toEqual(keep);
    expect(byId.get(near.id)).toEqual(near);

    await database
      .update(supplierPhotoFetchJobs)
      .set({ status: "completed", finishedAt: new Date() })
      .where(eq(supplierPhotoFetchJobs.id, started.job.id));
  });

  it("marks already-done products at start with no page request or pause", async () => {
    if (!database) {
      throw new Error("Database is not configured.");
    }

    const suffix = randomUUID().slice(0, 8);
    const sku = `${PREFIX}-DONE-${suffix}`;
    const url =
      `https://nj.homelegance.com/seat_accentchairs/swivel-chair/${suffix}/`;
    const [product] = await database
      .insert(products)
      .values({
        name: `${PREFIX} Done Chair`,
        slug: `${PREFIX.toLowerCase()}-done-${suffix}`,
        sku,
        priceCents: 10000,
        description: "Owner description.",
        productPageUrl: url,
      })
      .returning();

    await database.insert(productImages).values({
      productId: product.id,
      url: `https://media.example.test/${suffix}.webp`,
      storagePath: `products/${product.id}/${suffix}.webp`,
      altText: product.name,
    });
    const fetched: string[] = [];
    const slept: number[] = [];
    const service = createSupplierPhotoFetchJobService(database, {
      fetchPage: async (pageUrl) => {
        fetched.push(pageUrl);
        throw new Error("fetch should not run");
      },
      sleep: async (ms) => {
        slept.push(ms);
      },
      random: () => 0.5,
    });
    const started = await service.start({
      adminId,
      provider: "homelegance",
      fillDescription: false,
      items: [{ sku, productPageUrl: url }],
    });

    expect(started.started).toBe(true);
    expect(started.job).toMatchObject({
      total_items: 1,
      processed_items: 1,
      done_items: 0,
      already_done_items: 1,
      skipped_items: 0,
      failed_items: 0,
    });

    const snapshot = await waitForJob(service, started.job.id);

    expect(snapshot).toMatchObject({
      status: "completed",
      total_items: 1,
      processed_items: 1,
      already_done_items: 1,
    });
    expect(fetched).toEqual([]);
    expect(slept).toEqual([]);

    const [unchanged] = await database
      .select()
      .from(products)
      .where(eq(products.id, product.id));

    expect(unchanged).toEqual(product);
  });

  it("makes no page request or pause on a repeat photo fetch", async () => {
    if (!database) {
      throw new Error("Database is not configured.");
    }

    const suffix = randomUUID().slice(0, 8);
    const sku = `${PREFIX}-REPEAT-${suffix}`;
    const url =
      `https://nj.homelegance.com/seat_accentchairs/swivel-chair/${suffix}/`;
    const [product] = await database
      .insert(products)
      .values({
        name: `${PREFIX} Repeat Chair`,
        slug: `${PREFIX.toLowerCase()}-repeat-${suffix}`,
        sku,
        priceCents: 10000,
        description: "Owner description.",
        productPageUrl: url,
      })
      .returning();
    const fetched: string[] = [];
    const slept: number[] = [];
    let saved = 0;
    const service = createSupplierPhotoFetchJobService(database, {
      writer: {
        async save(productId) {
          saved += 1;
          return {
            path: `products/${productId}/${saved}.webp`,
            url: `https://media.example.test/${saved}.webp`,
          };
        },
        async remove() {},
      },
      fetchPage: async (pageUrl) => {
        fetched.push(pageUrl);
        return {
          finalUrl: pageUrl,
          html: `<!doctype html><html><head><title>${sku} -- Chair</title></head><body>
            <nav aria-label="breadcrumb"><ol class="breadcrumb">
              <li><a href="/">Home</a></li>
              <li><a href="/seat/">Seating</a></li>
              <li>${sku}</li>
            </ol></nav>
            <main class="product-detail">
              <h1>${sku}</h1>
              <div id="picture_show_div" class="zoom-section">
                <a class="cloud-zoom-gallery" href="/u/HMLG/${suffix}-main_l1.jpg">
                  <img src="/u/HMLG/${suffix}-main_s.jpg" alt="Chair">
                </a>
              </div>
            </main></body></html>`,
        };
      },
      downloadImage: async () => Buffer.from("image"),
      detectImageType: () => "png",
      processImage: async (buffer) => buffer,
      sleep: async (ms) => {
        slept.push(ms);
      },
      random: () => 0.5,
    });
    const first = await service.start({
      adminId,
      provider: "homelegance",
      fillDescription: false,
      items: [{ sku, productPageUrl: url }],
    });

    expect(first.started).toBe(true);

    const firstSnapshot = await waitForJob(service, first.job.id);

    expect(firstSnapshot).toMatchObject({
      status: "completed",
      done_items: 1,
      images_added: 1,
    });
    expect(fetched).toEqual([url]);
    expect(slept).toEqual([]);

    const second = await service.start({
      adminId,
      provider: "homelegance",
      fillDescription: false,
      items: [{ sku, productPageUrl: url }],
    });

    expect(second.started).toBe(true);

    const secondSnapshot = await waitForJob(service, second.job.id);

    expect(secondSnapshot).toMatchObject({
      status: "completed",
      total_items: 1,
      processed_items: 1,
      done_items: 0,
      already_done_items: 1,
      skipped_items: 0,
      failed_items: 0,
    });
    expect(fetched).toEqual([url]);
    expect(slept).toEqual([]);

    const storedImages = await database
      .select()
      .from(productImages)
      .where(eq(productImages.productId, product.id));

    expect(storedImages).toHaveLength(1);
  });

  it("keeps photo products pending when the description still needs filling", async () => {
    if (!database) {
      throw new Error("Database is not configured.");
    }

    const suffix = randomUUID().slice(0, 8);
    const sku = `${PREFIX}-DESC-${suffix}`;
    const url =
      `https://nj.homelegance.com/seat_accentchairs/swivel-chair/${suffix}/`;
    const [product] = await database
      .insert(products)
      .values({
        name: `${PREFIX} Desc Chair`,
        slug: `${PREFIX.toLowerCase()}-desc-${suffix}`,
        sku,
        priceCents: 10000,
        description: null,
        productPageUrl: url,
      })
      .returning();

    await database.insert(productImages).values({
      productId: product.id,
      url: `https://media.example.test/${suffix}.webp`,
      storagePath: `products/${product.id}/${suffix}.webp`,
      altText: product.name,
    });
    const service = createSupplierPhotoFetchJobService(database, {
      autoLaunch: false,
    });
    const started = await service.start({
      adminId,
      provider: "homelegance",
      fillDescription: true,
      items: [{ sku, productPageUrl: url }],
    });

    expect(started.started).toBe(true);

    const [item] = await database
      .select()
      .from(supplierPhotoFetchItems)
      .where(eq(supplierPhotoFetchItems.jobId, started.job.id));

    expect(item.status).toBe("pending");
    expect(started.job.already_done_items).toBe(0);

    await database
      .update(supplierPhotoFetchJobs)
      .set({ status: "completed", finishedAt: new Date() })
      .where(eq(supplierPhotoFetchJobs.id, started.job.id));
  });

  it("recovers, attaches once, fills empty descriptions and reports counts", async () => {
    if (!database) {
      throw new Error("Database is not configured.");
    }

    const repo = createSupplierPhotoFetchRepository(database);
    const service = createSupplierPhotoFetchJobService(database);
    const [job] = await database
      .insert(supplierPhotoFetchJobs)
      .values({
        createdByAdminId: adminId,
        provider: "homelegance",
        fillDescription: true,
        status: "running",
        startedAt: new Date(),
      })
      .returning();
    const baseUrl =
      "https://nj.homelegance.com/seat_accentchairs/swivel-chair/chair/";

    await database.insert(supplierPhotoFetchItems).values([
      {
        jobId: job.id,
        position: 0,
        sku: `${PREFIX}-CHAIR`,
        productPageUrl: baseUrl,
        status: "processing",
      },
      {
        jobId: job.id,
        position: 1,
        sku: `${PREFIX}-MISSING`,
        productPageUrl: baseUrl,
        status: "failed",
        reason: "No product matches this SKU.",
        processedAt: new Date(),
      },
      {
        jobId: job.id,
        position: 2,
        sku: `${PREFIX}-PENDING`,
        productPageUrl: baseUrl,
        status: "pending",
      },
    ]);

    await repo.recoverProcessingItems(job.id);
    const found = await repo.findTarget(`${PREFIX}-CHAIR`);

    expect(found).toMatchObject({
      productId,
      imageCount: 0,
    });

    const attached = await repo.attachImages({
      productId,
      productName: `${PREFIX} Chair`,
      images: [
        {
          path: `products/${productId}/${randomUUID()}.webp`,
          url: `https://media.example.test/a.webp`,
        },
        {
          path: `products/${productId}/${randomUUID()}.webp`,
          url: `https://media.example.test/b.webp`,
        },
      ],
      fillDescription: true,
      description: "Supplier description.",
    });

    expect(attached).toEqual({
      status: "attached",
      imagesAdded: 2,
      descriptionFilled: true,
    });

    const secondAttach = await repo.attachImages({
      productId,
      productName: `${PREFIX} Chair`,
      images: [
        {
          path: `products/${productId}/${randomUUID()}.webp`,
          url: "https://media.example.test/c.webp",
        },
      ],
      fillDescription: true,
      description: "Should not replace.",
    });

    expect(secondAttach).toEqual({
      status: "has_photos",
      imagesAdded: 0,
      descriptionFilled: false,
    });

    const storedImages = await database
      .select({ url: productImages.url })
      .from(productImages)
      .where(eq(productImages.productId, productId));
    const [storedProduct] = await database
      .select({ description: products.description })
      .from(products)
      .where(eq(products.id, productId));

    expect(storedImages).toHaveLength(2);
    expect(storedProduct.description).toBe("Supplier description.");

    const claimed = await repo.claimNextItem(job.id);
    expect(claimed?.sku).toBe(`${PREFIX}-CHAIR`);

    await repo.updateItemResult({
      itemId: claimed!.id,
      status: "done",
      reason: null,
      imagesAdded: 2,
      descriptionFilled: true,
    });
    await repo.skipRemainingItems(job.id, "Cancelled");

    const snapshot = await service.getSnapshot(job.id);

    expect(snapshot).toMatchObject({
      id: job.id,
      provider: "homelegance",
      fill_description: true,
      total_items: 3,
      processed_items: 3,
      done_items: 1,
      skipped_items: 1,
      failed_items: 1,
      images_added: 2,
      descriptions_filled: 1,
    });

    const failed = await service.listFailed(job.id);

    expect(failed).toEqual([
      expect.objectContaining({
        sku: `${PREFIX}-MISSING`,
        reason: "No product matches this SKU.",
      }),
    ]);

    await repo.finishJob(job.id, "completed", null);
    expect((await service.getSnapshot(job.id))?.status).toBe(
      "completed",
    );
  });
});
