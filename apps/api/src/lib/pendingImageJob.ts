import { and, asc, count, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { env } from "../config/env";
import { db, type Database } from "../db/client";
import { productImages, products } from "../db/schema";
import { HttpError } from "./adminCatalog";
import {
  deleteImageObjects,
  uploadImageObject,
} from "./imagePipeline";
import {
  LowDiskSpaceError,
  buildProductImageRows,
  runPendingImageDownload,
  type PendingImageProductResult,
  type PendingImageRepository,
  type PendingImageRunSummary,
  type ProductImageWriter,
} from "./pendingImageDownloader";

export type ProductImageWriterFactory = () => ProductImageWriter;

export const productImageWriter: ProductImageWriter = {
  async save(productId, buffer) {
    try {
      return await uploadImageObject({
        folder: "products",
        ownerId: productId,
        buffer,
        errorMessage:
          "The downloaded photo could not be saved. Please try again.",
      });
    } catch (error) {
      if (error instanceof HttpError && error.status === 507) {
        throw new LowDiskSpaceError(error.message);
      }

      throw error;
    }
  },
  async remove(paths) {
    await deleteImageObjects(paths, "downloaded product images");
  },
};

export function createPendingImageRepository(
  database: Database,
): PendingImageRepository {
  return {
    async listProducts({ limit, sku, productIds, skipFailed }) {
      if (productIds && productIds.length === 0) {
        return [];
      }

      const conditions = [
        isNotNull(products.pendingImageUrls),
        sql`cardinality(${products.pendingImageUrls}) > 0`,
        sql`not exists (
          select 1 from ${productImages}
          where ${productImages.productId} = ${products.id}
        )`,
      ];

      if (sku) {
        conditions.push(sql`lower(${products.sku}) = lower(${sku})`);
      }

      if (skipFailed) {
        conditions.push(isNull(products.imageDownloadFailureCode));
      }

      if (productIds) {
        conditions.push(inArray(products.id, [...productIds]));
      }

      let query = database
        .select({
          id: products.id,
          sku: products.sku,
          name: products.name,
          pendingImageUrls: products.pendingImageUrls,
        })
        .from(products)
        .where(and(...conditions))
        .orderBy(asc(products.createdAt), asc(products.sku));

      if (limit !== undefined) {
        query = query.limit(limit) as typeof query;
      }

      const rows = await query;

      return rows.map((row) => ({
        id: row.id,
        sku: row.sku ?? "",
        name: row.name,
        pendingImageUrls: row.pendingImageUrls ?? [],
      }));
    },

    async saveImages({ productId, productName, images }) {
      return database.transaction(async (tx) => {
        const [locked] = await tx
          .select({ id: products.id })
          .from(products)
          .where(eq(products.id, productId))
          .for("update");

        if (!locked) {
          return false;
        }

        const [existing] = await tx
          .select({ value: count() })
          .from(productImages)
          .where(eq(productImages.productId, productId));

        if (Number(existing?.value ?? 0) > 0) {
          return false;
        }

        await tx
          .insert(productImages)
          .values(buildProductImageRows(productId, productName, images));

        await tx
          .update(products)
          .set({
            pendingImageUrls: null,
            imageDownloadFailureCode: null,
            imageDownloadFailureMessage: null,
            imageDownloadFailedAt: null,
          })
          .where(eq(products.id, productId));

        return true;
      });
    },

    async markFailure({ productId, code, message, failedAt }) {
      await database
        .update(products)
        .set({
          imageDownloadFailureCode: code,
          imageDownloadFailureMessage: message.slice(0, 500),
          imageDownloadFailedAt: failedAt,
        })
        .where(eq(products.id, productId));
    },

    async clearFailure(productId) {
      await database
        .update(products)
        .set({
          imageDownloadFailureCode: null,
          imageDownloadFailureMessage: null,
          imageDownloadFailedAt: null,
        })
        .where(eq(products.id, productId));
    },
  };
}

export type PendingImageJobSnapshot = {
  running: boolean;
  startedAt: string | null;
  finishedAt: string | null;
  startedBy: string | null;
  totalProducts: number;
  processedProducts: number;
  imagesSaved: number;
  failures: number;
  stopped: "low-disk" | null;
  lastError: string | null;
  queued: boolean;
};

export type PendingImageJobStartInput = {
  adminId: string;
  productIds?: readonly string[];
  clearFailuresFor?: readonly string[];
  skipFailed?: boolean;
  queueIfRunning?: boolean;
};

export type PendingImageJobStartResult = {
  started: boolean;
  reason: "started" | "running";
  snapshot: PendingImageJobSnapshot;
};

export type PendingImageJobRunOptions = {
  productIds?: readonly string[];
  clearFailuresFor?: readonly string[];
  skipFailed?: boolean;
  onStarted: (totalProducts: number) => void;
  onProductFinished: (result: PendingImageProductResult) => void;
  logger: (line: string) => void;
};

export type PendingImageJobRunner = (
  options: PendingImageJobRunOptions,
) => Promise<PendingImageRunSummary>;

export type PendingImageJobLock = {
  tryAcquire(): Promise<boolean>;
  release(): Promise<void>;
};

const LOCK_KEY = "zayn_pending_image_download";

export function createPostgresPendingImageJobLock(): PendingImageJobLock {
  return {
    async tryAcquire() {
      if (!db) {
        return false;
      }

      const result = await db.execute(
        sql`select pg_try_advisory_lock(hashtext(${LOCK_KEY})) as locked`,
      );
      const rows = result as unknown as Array<{ locked?: unknown }>;

      return rows[0]?.locked === true || rows[0]?.locked === "t";
    },
    async release() {
      if (!db) {
        return;
      }

      await db.execute(
        sql`select pg_advisory_unlock(hashtext(${LOCK_KEY}))`,
      );
    },
  };
}

function initialSnapshot(): PendingImageJobSnapshot {
  return {
    running: false,
    startedAt: null,
    finishedAt: null,
    startedBy: null,
    totalProducts: 0,
    processedProducts: 0,
    imagesSaved: 0,
    failures: 0,
    stopped: null,
    lastError: null,
    queued: false,
  };
}

export function createPendingImageJobController(deps: {
  lock: PendingImageJobLock;
  run: PendingImageJobRunner;
  logger?: (line: string) => void;
}) {
  let snapshot = initialSnapshot();
  let queuedInput: PendingImageJobStartInput | null = null;

  function getSnapshot(): PendingImageJobSnapshot {
    return { ...snapshot };
  }

  async function execute(input: PendingImageJobStartInput): Promise<void> {
    try {
      const summary = await deps.run({
        productIds: input.productIds,
        clearFailuresFor: input.clearFailuresFor,
        skipFailed: input.skipFailed,
        onStarted: (totalProducts) => {
          snapshot.totalProducts = totalProducts;
        },
        onProductFinished: (result) => {
          snapshot.processedProducts += 1;
          snapshot.imagesSaved += result.images;
          snapshot.failures += result.failures.length;
        },
        logger: deps.logger ?? (() => undefined),
      });

      snapshot.stopped = summary.stopped;
      snapshot.imagesSaved = summary.imagesSaved;
      snapshot.failures = summary.urlsFailed;
    } catch (error) {
      snapshot.lastError =
        error instanceof Error ? error.message : String(error);
    } finally {
      snapshot.running = false;
      snapshot.finishedAt = new Date().toISOString();

      try {
        await deps.lock.release();
      } catch (error) {
        deps.logger?.(
          `Could not release the photo download lock: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      }

      if (queuedInput) {
        const next = queuedInput;
        queuedInput = null;
        snapshot.queued = false;
        await start({ ...next, queueIfRunning: false });
      }
    }
  }

  async function start(
    input: PendingImageJobStartInput,
  ): Promise<PendingImageJobStartResult> {
    if (snapshot.running) {
      if (input.queueIfRunning) {
        queuedInput = { ...input, queueIfRunning: false };
        snapshot.queued = true;
      }

      return {
        started: false,
        reason: "running",
        snapshot: getSnapshot(),
      };
    }

    const locked = await deps.lock.tryAcquire();

    if (!locked) {
      return {
        started: false,
        reason: "running",
        snapshot: getSnapshot(),
      };
    }

    snapshot = {
      ...initialSnapshot(),
      running: true,
      startedAt: new Date().toISOString(),
      startedBy: input.adminId,
    };

    void execute(input);

    return {
      started: true,
      reason: "started",
      snapshot: getSnapshot(),
    };
  }

  return { start, getSnapshot };
}

export function createPendingImageJobRunner(): PendingImageJobRunner {
  return async (options) => {
    if (!db) {
      throw new Error("Database is not configured");
    }

    if (!env.MEDIA_DIR || !env.MEDIA_PUBLIC_BASE_URL) {
      throw new Error("MEDIA_DIR and MEDIA_PUBLIC_BASE_URL are required.");
    }

    const repository = createPendingImageRepository(db);

    if (options.clearFailuresFor && options.clearFailuresFor.length > 0) {
      for (const productId of options.clearFailuresFor) {
        await repository.clearFailure?.(productId);
      }
    }

    const allowLocalHttp =
      env.APP_ENV === "development" &&
      env.IMAGE_DOWNLOAD_ALLOW_LOCAL_HTTP === true;

    return runPendingImageDownload({
      repository,
      writer: productImageWriter,
      productIds: options.productIds,
      skipFailed: options.skipFailed,
      onStarted: options.onStarted,
      onProductFinished: options.onProductFinished,
      transport: allowLocalHttp
        ? {
            allowHttpForTests: true,
            allowPrivateAddressesForTests: true,
          }
        : undefined,
    });
  };
}

export const pendingImageJob = createPendingImageJobController({
  lock: createPostgresPendingImageJobLock(),
  run: createPendingImageJobRunner(),
  logger: (line) => console.log(`[photo-download] ${line}`),
});
