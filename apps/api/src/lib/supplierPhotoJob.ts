import { and, asc, count, desc, eq, inArray, max, sql } from "drizzle-orm";
import { db, type Database } from "../db/client";
import {
  productImages,
  products,
  supplierPageBreadcrumbs,
  supplierPhotoFetchItems,
  supplierPhotoFetchJobs,
  type SupplierPhotoFetchJob,
} from "../db/schema";
import { HttpError } from "./adminCatalog";
import { DEFAULT_FOCAL_X, DEFAULT_FOCAL_Y } from "./focalPoints";
import { downloadImage } from "./imageDownload";
import {
  deleteImageObjects,
  detectImageType,
  processImage,
  uploadImageObject,
} from "./imagePipeline";
import { MAX_IMAGES_PER_PRODUCT } from "./productImageAttach";
import { fillEmptyProductPageUrls } from "./productImport";
import { fetchSupplierPage } from "./supplierPageFetch";
import {
  runSupplierPhotoFetchJob,
  type PhotoFetchImageWriter,
  type PhotoFetchRepository,
  type PhotoFetchRunSummary,
  type PhotoFetchRunnerDeps,
} from "./supplierPhotoFetch";

export const supplierPhotoWriter: PhotoFetchImageWriter = {
  async save(productId, buffer) {
    return uploadImageObject({
      folder: "products",
      ownerId: productId,
      buffer,
      errorMessage:
        "The downloaded photo could not be saved. Please try again.",
    });
  },
  async remove(paths) {
    await deleteImageObjects(paths, "supplier product photos");
  },
};

export function createSupplierPhotoFetchRepository(
  database: Database,
): PhotoFetchRepository {
  return {
    async getJob(jobId) {
      const [row] = await database
        .select({
          id: supplierPhotoFetchJobs.id,
          fillDescription: supplierPhotoFetchJobs.fillDescription,
          cancelRequested: supplierPhotoFetchJobs.cancelRequested,
          status: supplierPhotoFetchJobs.status,
        })
        .from(supplierPhotoFetchJobs)
        .where(eq(supplierPhotoFetchJobs.id, jobId))
        .limit(1);

      return row ?? null;
    },

    async recoverProcessingItems(jobId) {
      await database
        .update(supplierPhotoFetchItems)
        .set({ status: "pending", updatedAt: new Date() })
        .where(
          and(
            eq(supplierPhotoFetchItems.jobId, jobId),
            eq(supplierPhotoFetchItems.status, "processing"),
          ),
        );
    },

    async claimNextItem(jobId) {
      return database.transaction(async (tx) => {
        const [item] = await tx
          .select({
            id: supplierPhotoFetchItems.id,
            jobId: supplierPhotoFetchItems.jobId,
            position: supplierPhotoFetchItems.position,
            sku: supplierPhotoFetchItems.sku,
            productPageUrl: supplierPhotoFetchItems.productPageUrl,
          })
          .from(supplierPhotoFetchItems)
          .where(
            and(
              eq(supplierPhotoFetchItems.jobId, jobId),
              eq(supplierPhotoFetchItems.status, "pending"),
            ),
          )
          .orderBy(asc(supplierPhotoFetchItems.position))
          .limit(1)
          .for("update");

        if (!item) {
          return null;
        }

        await tx
          .update(supplierPhotoFetchItems)
          .set({ status: "processing", updatedAt: new Date() })
          .where(eq(supplierPhotoFetchItems.id, item.id));

        return item;
      });
    },

    async hasPendingItems(jobId) {
      const [row] = await database
        .select({ id: supplierPhotoFetchItems.id })
        .from(supplierPhotoFetchItems)
        .where(
          and(
            eq(supplierPhotoFetchItems.jobId, jobId),
            eq(supplierPhotoFetchItems.status, "pending"),
          ),
        )
        .limit(1);

      return Boolean(row);
    },

    async isCancelRequested(jobId) {
      const [row] = await database
        .select({ cancelRequested: supplierPhotoFetchJobs.cancelRequested })
        .from(supplierPhotoFetchJobs)
        .where(eq(supplierPhotoFetchJobs.id, jobId))
        .limit(1);

      return row?.cancelRequested === true;
    },

    async updateItemResult(input) {
      const now = new Date();

      await database
        .update(supplierPhotoFetchItems)
        .set({
          status: input.status,
          reason: input.reason ? input.reason.slice(0, 500) : null,
          imagesAdded: input.imagesAdded,
          descriptionFilled: input.descriptionFilled,
          processedAt: now,
          updatedAt: now,
        })
        .where(eq(supplierPhotoFetchItems.id, input.itemId));
    },

    async skipRemainingItems(jobId, reason) {
      const now = new Date();

      await database
        .update(supplierPhotoFetchItems)
        .set({
          status: "skipped",
          reason: reason.slice(0, 500),
          processedAt: now,
          updatedAt: now,
        })
        .where(
          and(
            eq(supplierPhotoFetchItems.jobId, jobId),
            inArray(supplierPhotoFetchItems.status, [
              "pending",
              "processing",
            ]),
          ),
        );
    },

    async finishJob(jobId, status, lastError) {
      const now = new Date();

      await database
        .update(supplierPhotoFetchJobs)
        .set({
          status,
          lastError: lastError ? lastError.slice(0, 500) : null,
          finishedAt: now,
          updatedAt: now,
        })
        .where(eq(supplierPhotoFetchJobs.id, jobId));
    },

    async findTarget(sku) {
      const [product] = await database
        .select({
          id: products.id,
          name: products.name,
          description: products.description,
        })
        .from(products)
        .where(eq(products.sku, sku))
        .limit(1);

      if (!product) {
        return null;
      }

      const [existing] = await database
        .select({ value: count() })
        .from(productImages)
        .where(eq(productImages.productId, product.id));

      return {
        productId: product.id,
        productName: product.name,
        description: product.description ?? null,
        imageCount: Number(existing?.value ?? 0),
      };
    },

    async attachImages(input) {
      return database.transaction(async (tx) => {
        const [locked] = await tx
          .select({
            id: products.id,
            description: products.description,
          })
          .from(products)
          .where(eq(products.id, input.productId))
          .for("update");

        if (!locked) {
          return {
            status: "not_found",
            imagesAdded: 0,
            descriptionFilled: false,
          } as const;
        }

        const [existing] = await tx
          .select({ value: count() })
          .from(productImages)
          .where(eq(productImages.productId, input.productId));
        const existingCount = Number(existing?.value ?? 0);
        let descriptionFilled = false;
        const nextDescription = input.description?.trim() ?? "";

        if (
          input.fillDescription &&
          nextDescription &&
          (!locked.description || locked.description.trim() === "")
        ) {
          await tx
            .update(products)
            .set({
              description: nextDescription.slice(0, 5000),
              updatedAt: new Date(),
            })
            .where(eq(products.id, input.productId));
          descriptionFilled = true;
        }

        if (existingCount > 0) {
          return {
            status: descriptionFilled ? "attached" : "has_photos",
            imagesAdded: 0,
            descriptionFilled,
          } as const;
        }

        const toAttach = input.images.slice(
          0,
          Math.max(0, MAX_IMAGES_PER_PRODUCT - existingCount),
        );
        const [maxRow] = await tx
          .select({ value: max(productImages.sortOrder) })
          .from(productImages)
          .where(eq(productImages.productId, input.productId));
        const maxSort = maxRow?.value;
        const startOrder =
          maxSort === null || maxSort === undefined
            ? 0
            : Number(maxSort) + 1;

        if (toAttach.length > 0) {
          await tx.insert(productImages).values(
            toAttach.map((image, index) => ({
              productId: input.productId,
              url: image.url,
              storagePath: image.path,
              altText: input.productName,
              focalX: DEFAULT_FOCAL_X,
              focalY: DEFAULT_FOCAL_Y,
              sortOrder: startOrder + index,
            })),
          );
        }

        return {
          status: "attached",
          imagesAdded: toAttach.length,
          descriptionFilled,
        } as const;
      });
    },

    async saveBreadcrumb(pageUrl, breadcrumb) {
      const normalizedUrl = pageUrl.trim();

      if (!normalizedUrl) {
        return;
      }

      await database
        .insert(supplierPageBreadcrumbs)
        .values({
          pageUrl: normalizedUrl,
          titleLines: breadcrumb.titleLines,
          breadcrumbLines: breadcrumb.breadcrumbLines,
          breadcrumbTrail: breadcrumb.breadcrumbTrail,
        })
        .onConflictDoNothing({
          target: supplierPageBreadcrumbs.pageUrl,
        });
    },
  };
}

export type SupplierPhotoFetchJobSnapshot = {
  id: string;
  provider: string;
  status: string;
  fill_description: boolean;
  cancel_requested: boolean;
  created_at: string;
  started_at: string | null;
  finished_at: string | null;
  last_error: string | null;
  total_items: number;
  processed_items: number;
  done_items: number;
  already_done_items: number;
  skipped_items: number;
  failed_items: number;
  images_added: number;
  descriptions_filled: number;
};

export type SupplierPhotoFetchFailedItem = {
  sku: string;
  product_page_url: string | null;
  reason: string | null;
  processed_at: string | null;
};

type JobCounts = {
  total: number;
  processed: number;
  done: number;
  already_done: number;
  skipped: number;
  failed: number;
  images_added: number;
  descriptions_filled: number;
};

function serializeDate(value: Date | string | null | undefined): string | null {
  if (!value) {
    return null;
  }

  const date = value instanceof Date ? value : new Date(value);

  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

async function readJobCounts(
  database: Database,
  jobId: string,
): Promise<JobCounts> {
  const result = await database.execute(sql`
    select
      cast(count(*) as integer) as total,
      cast(count(*) filter (where status in ('done', 'already_done', 'skipped', 'failed')) as integer) as processed,
      cast(count(*) filter (where status = 'done') as integer) as done,
      cast(count(*) filter (where status = 'already_done') as integer) as already_done,
      cast(count(*) filter (where status = 'skipped') as integer) as skipped,
      cast(count(*) filter (where status = 'failed') as integer) as failed,
      cast(coalesce(sum(images_added), 0) as integer) as images_added,
      cast(count(*) filter (where description_filled) as integer) as descriptions_filled
    from supplier_photo_fetch_items
    where job_id = ${jobId}
  `);
  const rows = result as unknown as JobCounts[];
  const row = rows[0];

  return {
    total: Number(row?.total ?? 0),
    processed: Number(row?.processed ?? 0),
    done: Number(row?.done ?? 0),
    already_done: Number(row?.already_done ?? 0),
    skipped: Number(row?.skipped ?? 0),
    failed: Number(row?.failed ?? 0),
    images_added: Number(row?.images_added ?? 0),
    descriptions_filled: Number(row?.descriptions_filled ?? 0),
  };
}

async function serializeJob(
  database: Database,
  job: SupplierPhotoFetchJob,
): Promise<SupplierPhotoFetchJobSnapshot> {
  const counts = await readJobCounts(database, job.id);

  return {
    id: job.id,
    provider: job.provider,
    status: job.status,
    fill_description: job.fillDescription,
    cancel_requested: job.cancelRequested,
    created_at: serializeDate(job.createdAt) ?? "",
    started_at: serializeDate(job.startedAt),
    finished_at: serializeDate(job.finishedAt),
    last_error: job.lastError ?? null,
    total_items: counts.total,
    processed_items: counts.processed,
    done_items: counts.done,
    already_done_items: counts.already_done,
    skipped_items: counts.skipped,
    failed_items: counts.failed,
    images_added: counts.images_added,
    descriptions_filled: counts.descriptions_filled,
  };
}

export type SupplierPhotoFetchStartInput = {
  adminId: string;
  provider: string;
  fillDescription: boolean;
  items: Array<{ sku: string; productPageUrl: string | null }>;
};

export type SupplierPhotoFetchJobOverrides = {
  writer?: PhotoFetchImageWriter;
  fetchPage?: PhotoFetchRunnerDeps["fetchPage"];
  downloadImage?: PhotoFetchRunnerDeps["downloadImage"];
  detectImageType?: PhotoFetchRunnerDeps["detectImageType"];
  processImage?: PhotoFetchRunnerDeps["processImage"];
  sleep?: (ms: number) => Promise<void>;
  random?: () => number;
  autoLaunch?: boolean;
};

export function createSupplierPhotoFetchJobService(
  database: Database | null,
  overrides: SupplierPhotoFetchJobOverrides = {},
) {
  const activeRuns = new Map<string, Promise<PhotoFetchRunSummary | null>>();
  const repository = database
    ? createSupplierPhotoFetchRepository(database)
    : null;

  function requireDatabase(): Database {
    if (!database) {
      throw new HttpError(500, "Database is not configured");
    }

    return database;
  }

  function launch(jobId: string): Promise<PhotoFetchRunSummary | null> {
    const existing = activeRuns.get(jobId);

    if (existing) {
      return existing;
    }

    if (!database || !repository) {
      return Promise.resolve(null);
    }

    const promise = runSupplierPhotoFetchJob(jobId, {
      repository,
      writer: overrides.writer ?? supplierPhotoWriter,
      fetchPage:
        overrides.fetchPage ??
        (async (url, provider) => {
          const result = await fetchSupplierPage(url, { provider });

          return { finalUrl: result.finalUrl, html: result.html };
        }),
      downloadImage:
        overrides.downloadImage ??
        ((url, options) =>
          downloadImage(url, {
            allowHosts: options.allowHosts,
            maxAttempts: 2,
            retryDelayMs: 500,
            delayMs: 150,
            timeoutMs: 20_000,
          })),
      detectImageType: overrides.detectImageType ?? detectImageType,
      processImage: overrides.processImage ?? processImage,
      sleep:
        overrides.sleep ??
        ((ms) => new Promise((resolve) => setTimeout(resolve, ms))),
      random: overrides.random ?? Math.random,
      logger: (line) => console.log(`[photo-fetch] ${line}`),
    }).finally(() => {
      activeRuns.delete(jobId);
    });

    activeRuns.set(jobId, promise);

    return promise;
  }

  async function getSnapshot(
    jobId?: string,
  ): Promise<SupplierPhotoFetchJobSnapshot | null> {
    const current = requireDatabase();
    const [job] = jobId
      ? await current
          .select()
          .from(supplierPhotoFetchJobs)
          .where(eq(supplierPhotoFetchJobs.id, jobId))
          .limit(1)
      : await current
          .select()
          .from(supplierPhotoFetchJobs)
          .orderBy(desc(supplierPhotoFetchJobs.createdAt))
          .limit(1);

    return job ? serializeJob(current, job) : null;
  }

  async function start(input: SupplierPhotoFetchStartInput): Promise<{
    started: boolean;
    job: SupplierPhotoFetchJobSnapshot;
  }> {
    const current = requireDatabase();
    const result = await current.transaction(
      async (
        tx,
      ): Promise<{
        started: boolean;
        jobId: string;
        pendingCount?: number;
      }> => {
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtext('supplier_photo_fetch_start'))`,
      );
      const [active] = await tx
        .select({ id: supplierPhotoFetchJobs.id })
        .from(supplierPhotoFetchJobs)
        .where(
          inArray(supplierPhotoFetchJobs.status, [
            "pending",
            "running",
          ]),
        )
        .orderBy(desc(supplierPhotoFetchJobs.createdAt))
        .limit(1);

      if (active) {
        return { started: false, jobId: active.id };
      }

      await fillEmptyProductPageUrls(tx, input.items);

      const productStateBySku = new Map<
        string,
        { description: string | null; imageCount: number }
      >();
      const skus = [...new Set(input.items.map((item) => item.sku))];
      const stateChunkSize = 500;

      for (
        let startIndex = 0;
        startIndex < skus.length;
        startIndex += stateChunkSize
      ) {
        const chunk = skus.slice(
          startIndex,
          startIndex + stateChunkSize,
        );
        const rows = await tx
          .select({
            id: products.id,
            sku: products.sku,
            description: products.description,
          })
          .from(products)
          .where(inArray(products.sku, chunk));
        const productIds = rows.map((row) => row.id);
        const imageRows =
          productIds.length > 0
            ? await tx
                .select({
                  productId: productImages.productId,
                  value: count(),
                })
                .from(productImages)
                .where(
                  inArray(productImages.productId, productIds),
                )
                .groupBy(productImages.productId)
            : [];
        const imageCountByProductId = new Map(
          imageRows.map((row) => [
            row.productId,
            Number(row.value ?? 0),
          ]),
        );

        for (const row of rows) {
          if (row.sku) {
            productStateBySku.set(row.sku, {
              description: row.description ?? null,
              imageCount:
                imageCountByProductId.get(row.id) ?? 0,
            });
          }
        }
      }

      const now = new Date();
      const [job] = await tx
        .insert(supplierPhotoFetchJobs)
        .values({
          createdByAdminId: input.adminId,
          provider: input.provider,
          fillDescription: input.fillDescription,
          status: "running",
          startedAt: now,
        })
        .returning({ id: supplierPhotoFetchJobs.id });
      const chunkSize = 500;
      let pendingCount = 0;

      for (
        let startIndex = 0;
        startIndex < input.items.length;
        startIndex += chunkSize
      ) {
        const chunk = input.items.slice(
          startIndex,
          startIndex + chunkSize,
        );

        await tx.insert(supplierPhotoFetchItems).values(
          chunk.map((item, index) => {
            const state = productStateBySku.get(item.sku);
            const needsDescription =
              input.fillDescription &&
              !(state?.description ?? "").trim();
            const alreadyDone = Boolean(
              state &&
                state.imageCount > 0 &&
                !needsDescription,
            );

            if (!alreadyDone) {
              pendingCount += 1;
            }

            return {
              jobId: job.id,
              position: startIndex + index,
              sku: item.sku,
              productPageUrl: item.productPageUrl,
              status: alreadyDone ? "already_done" : "pending",
              reason: alreadyDone
                ? "Product already has photos."
                : null,
              processedAt: alreadyDone ? now : null,
            };
          }),
        );
      }

      if (pendingCount === 0) {
        await tx
          .update(supplierPhotoFetchJobs)
          .set({
            status: "completed",
            finishedAt: now,
            updatedAt: now,
          })
          .where(eq(supplierPhotoFetchJobs.id, job.id));
      }

      return { started: true, jobId: job.id, pendingCount };
    });
    const jobId = result.jobId;

    if (
      result.started &&
      (result.pendingCount ?? 0) > 0 &&
      overrides.autoLaunch !== false
    ) {
      void launch(jobId).catch((error) => {
        console.error(
          "Supplier photo fetch job failed:",
          error instanceof Error ? error.message : error,
        );
      });
    }

    const job = await getSnapshot(jobId);

    if (!job) {
      throw new HttpError(500, "Photo fetch job was not created.");
    }

    return { started: result.started, job };
  }

  async function cancel(jobId: string): Promise<SupplierPhotoFetchJobSnapshot> {
    const current = requireDatabase();

    await current
      .update(supplierPhotoFetchJobs)
      .set({ cancelRequested: true, updatedAt: new Date() })
      .where(
        and(
          eq(supplierPhotoFetchJobs.id, jobId),
          inArray(supplierPhotoFetchJobs.status, [
            "pending",
            "running",
          ]),
        ),
      );
    const job = await getSnapshot(jobId);

    if (!job) {
      throw new HttpError(404, "Photo fetch job not found.");
    }

    return job;
  }

  async function listFailed(
    jobId: string,
  ): Promise<SupplierPhotoFetchFailedItem[]> {
    const current = requireDatabase();
    const [job] = await current
      .select({ id: supplierPhotoFetchJobs.id })
      .from(supplierPhotoFetchJobs)
      .where(eq(supplierPhotoFetchJobs.id, jobId))
      .limit(1);

    if (!job) {
      throw new HttpError(404, "Photo fetch job not found.");
    }

    const rows = await current
      .select({
        sku: supplierPhotoFetchItems.sku,
        productPageUrl: supplierPhotoFetchItems.productPageUrl,
        reason: supplierPhotoFetchItems.reason,
        processedAt: supplierPhotoFetchItems.processedAt,
      })
      .from(supplierPhotoFetchItems)
      .where(
        and(
          eq(supplierPhotoFetchItems.jobId, jobId),
          eq(supplierPhotoFetchItems.status, "failed"),
        ),
      )
      .orderBy(asc(supplierPhotoFetchItems.position));

    return rows.map((row) => ({
      sku: row.sku,
      product_page_url: row.productPageUrl ?? null,
      reason: row.reason ?? null,
      processed_at: serializeDate(row.processedAt),
    }));
  }

  async function resumeOnStartup(): Promise<void> {
    if (!database || !repository) {
      return;
    }

    try {
      const active = await database
        .select({ id: supplierPhotoFetchJobs.id })
        .from(supplierPhotoFetchJobs)
        .where(
          inArray(supplierPhotoFetchJobs.status, [
            "pending",
            "running",
          ]),
        )
        .orderBy(asc(supplierPhotoFetchJobs.createdAt));

      if (active.length === 0) {
        return;
      }

      void (async () => {
        for (const job of active) {
          await launch(job.id);
        }
      })().catch((error) => {
        console.error(
          "Could not resume the supplier photo fetch job:",
          error instanceof Error ? error.message : error,
        );
      });
    } catch (error) {
      console.error(
        "Could not find supplier photo fetch jobs to resume:",
        error instanceof Error ? error.message : error,
      );
    }
  }

  return {
    start,
    cancel,
    getSnapshot,
    listFailed,
    resumeOnStartup,
  };
}

export const supplierPhotoFetchJob = createSupplierPhotoFetchJobService(db);
