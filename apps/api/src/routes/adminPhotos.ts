import type { Request, Response } from "express";
import { Router } from "express";
import {
  and,
  count,
  countDistinct,
  desc,
  inArray,
  isNotNull,
  sql,
} from "drizzle-orm";
import { db } from "../db/client";
import { productImages, products } from "../db/schema";
import {
  IMAGE_FAILURE_CODES,
  isRetriableImageFailureCode,
} from "../lib/pendingImageDownloader";
import {
  pendingImageJob,
  type PendingImageJobSnapshot,
} from "../lib/pendingImageJob";
import { sendError } from "../lib/adminCatalog";
import { requireAdmin, requireRole } from "../middleware/requireAdmin";

const RETRIABLE_CODES = IMAGE_FAILURE_CODES.filter(
  isRetriableImageFailureCode,
);

function serializeJob(snapshot: PendingImageJobSnapshot) {
  return {
    running: snapshot.running,
    started_at: snapshot.startedAt,
    finished_at: snapshot.finishedAt,
    started_by: snapshot.startedBy,
    total_products: snapshot.totalProducts,
    processed_products: snapshot.processedProducts,
    images_saved: snapshot.imagesSaved,
    failures: snapshot.failures,
    stopped: snapshot.stopped,
    last_error: snapshot.lastError,
    queued: snapshot.queued,
  };
}

const waitingCondition = and(
  isNotNull(products.pendingImageUrls),
  sql`cardinality(${products.pendingImageUrls}) > 0`,
  sql`${products.imageDownloadFailureCode} is null`,
  sql`not exists (
    select 1 from ${productImages}
    where ${productImages.productId} = ${products.id}
  )`,
);

const noSavedPhotoCondition = sql`not exists (
  select 1 from ${productImages}
  where ${productImages.productId} = ${products.id}
)`;

export const adminPhotosRouter = Router();

adminPhotosRouter.use(requireAdmin);

adminPhotosRouter.get(
  "/products/photos",
  requireRole("owner"),
  async (_req: Request, res: Response) => {
    if (!db) {
      res.status(500).json({ error: "Database is not configured" });
      return;
    }

    try {
      const [withPhotos, waiting, withoutLink, failureRows] =
        await Promise.all([
          db
            .select({ value: countDistinct(productImages.productId) })
            .from(productImages),
          db
            .select({ value: count() })
            .from(products)
            .where(waitingCondition),
          db
            .select({ value: count() })
            .from(products)
            .where(
              and(
                noSavedPhotoCondition,
                sql`(${products.pendingImageUrls} is null or cardinality(${products.pendingImageUrls}) = 0)`,
              ),
            ),
          db
            .select({
              code: products.imageDownloadFailureCode,
              value: count(),
            })
            .from(products)
            .where(isNotNull(products.imageDownloadFailureCode))
            .groupBy(products.imageDownloadFailureCode),
        ]);

      const failuresByReason: Record<string, number> = {};

      for (const row of failureRows) {
        if (row.code) {
          failuresByReason[row.code] = Number(row.value);
        }
      }

      const failedRetriable = Object.entries(failuresByReason)
        .filter(([code]) => isRetriableImageFailureCode(code))
        .reduce((total, [, value]) => total + value, 0);

      res.json({
        products_with_photos: Number(withPhotos[0]?.value ?? 0),
        products_waiting: Number(waiting[0]?.value ?? 0),
        products_without_image_link: Number(
          withoutLink[0]?.value ?? 0,
        ),
        failures_by_reason: failuresByReason,
        failed_retriable: failedRetriable,
        job: serializeJob(pendingImageJob.getSnapshot()),
      });
    } catch (error) {
      sendError(res, error, "Failed to load photo download status");
    }
  },
);

adminPhotosRouter.post(
  "/products/photos/start",
  requireRole("owner"),
  async (req: Request, res: Response) => {
    if (!db) {
      res.status(500).json({ error: "Database is not configured" });
      return;
    }

    try {
      const result = await pendingImageJob.start({
        adminId: req.admin!.id,
        skipFailed: true,
      });

      if (!result.started) {
        res.status(409).json({
          error: "A photo download is already running.",
          job: serializeJob(result.snapshot),
        });
        return;
      }

      res.status(202).json({ job: serializeJob(result.snapshot) });
    } catch (error) {
      sendError(res, error, "Failed to start the photo download");
    }
  },
);

adminPhotosRouter.post(
  "/products/photos/retry",
  requireRole("owner"),
  async (req: Request, res: Response) => {
    if (!db) {
      res.status(500).json({ error: "Database is not configured" });
      return;
    }

    try {
      const failed = await db
        .select({ id: products.id })
        .from(products)
        .where(
          and(
            inArray(products.imageDownloadFailureCode, [...RETRIABLE_CODES]),
            isNotNull(products.pendingImageUrls),
            sql`cardinality(${products.pendingImageUrls}) > 0`,
          ),
        );
      const productIds = failed.map((row) => row.id);

      if (productIds.length === 0) {
        res.json({ retried: 0, job: serializeJob(pendingImageJob.getSnapshot()) });
        return;
      }

      const result = await pendingImageJob.start({
        adminId: req.admin!.id,
        productIds,
        clearFailuresFor: productIds,
      });

      if (!result.started) {
        res.status(409).json({
          error: "A photo download is already running.",
          job: serializeJob(result.snapshot),
        });
        return;
      }

      res.status(202).json({
        retried: productIds.length,
        job: serializeJob(result.snapshot),
      });
    } catch (error) {
      sendError(res, error, "Failed to retry the photo downloads");
    }
  },
);

adminPhotosRouter.get(
  "/products/photos/failed",
  requireRole("owner"),
  async (req: Request, res: Response) => {
    if (!db) {
      res.status(500).json({ error: "Database is not configured" });
      return;
    }

    try {
      const rawLimit = Number(req.query.limit);
      const limit = Number.isFinite(rawLimit)
        ? Math.min(1000, Math.max(1, Math.round(rawLimit)))
        : 500;
      const rows = await db
        .select({
          sku: products.sku,
          name: products.name,
          code: products.imageDownloadFailureCode,
          message: products.imageDownloadFailureMessage,
          failedAt: products.imageDownloadFailedAt,
        })
        .from(products)
        .where(isNotNull(products.imageDownloadFailureCode))
        .orderBy(desc(products.imageDownloadFailedAt))
        .limit(limit);

      res.json({
        items: rows.map((row) => ({
          sku: row.sku,
          name: row.name,
          reason: row.code,
          message: row.message,
          failed_at: row.failedAt,
          retriable: isRetriableImageFailureCode(row.code),
        })),
      });
    } catch (error) {
      sendError(res, error, "Failed to load the failed photo list");
    }
  },
);
