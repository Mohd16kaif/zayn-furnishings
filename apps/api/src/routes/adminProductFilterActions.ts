import type { Request, Response } from "express";
import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import { env } from "../config/env";
import { db } from "../db/client";
import { sendError, sendValidationError } from "../lib/adminCatalog";
import {
  applyFilterPublish,
  deleteFilterDrafts,
  loadProductFilterSummary,
} from "../lib/productFilterActions";
import {
  normalizeProductFilter,
  productFilterBodySchema,
  productFilterQuerySchema,
} from "../lib/productFilters";
import {
  requireAdmin,
  requireRole,
} from "../middleware/requireAdmin";

const filterPublishSchema = z
  .object({
    filter: productFilterBodySchema.optional().default({}),
    confirmation: z.string().trim().max(40).optional(),
  })
  .strict();

const filterDeleteSchema = z
  .object({
    filter: productFilterBodySchema.optional().default({}),
    code: z.string().trim().min(1, "Enter your authenticator code.").max(12),
  })
  .strict();

const confirmRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  keyGenerator: (req: Request) =>
    `draft-delete:${req.admin?.id ?? "anonymous"}`,
  message: {
    error:
      "Too many delete attempts. Please wait a few minutes and try again.",
  },
});

function serializeReasons(reasons: {
  missingPrice: number;
  priceNotAboveCost: number;
  missingImage: number;
  missingCategory: number;
  missingNameSku: number;
}) {
  return {
    missing_price: reasons.missingPrice,
    price_not_above_cost: reasons.priceNotAboveCost,
    missing_image: reasons.missingImage,
    missing_category: reasons.missingCategory,
    missing_name_sku: reasons.missingNameSku,
  };
}

export const adminProductFilterActionsRouter = Router();

adminProductFilterActionsRouter.use(requireAdmin);

adminProductFilterActionsRouter.get(
  "/products/filter-summary",
  async (req: Request, res: Response) => {
    const parsed = productFilterQuerySchema.safeParse(req.query);

    if (!parsed.success) {
      sendValidationError(res, parsed.error);
      return;
    }

    if (!db) {
      res.status(500).json({ error: "Database is not configured" });
      return;
    }

    try {
      const summary = await loadProductFilterSummary(
        db,
        normalizeProductFilter(parsed.data),
      );

      res.json({
        live_on_website: {
          total: summary.liveWebsite.total,
          with_photos: summary.liveWebsite.withPhotos,
          without_photos: summary.liveWebsite.withoutPhotos,
          failed_photos: summary.liveWebsite.failedPhotos,
        },
        current_filter: {
          total: summary.currentFilter.total,
          live: summary.currentFilter.live,
          drafts: summary.currentFilter.drafts,
          with_photos: summary.currentFilter.withPhotos,
          no_photo: summary.currentFilter.noPhoto,
          ready_to_publish: summary.currentFilter.readyToPublish,
          not_ready: summary.currentFilter.notReady,
          drafts_in_orders: summary.currentFilter.draftsInOrders,
          deletable_drafts: summary.currentFilter.deletableDrafts,
          ...serializeReasons(summary.currentFilter),
        },
      });
    } catch (error) {
      sendError(res, error, "Failed to load product filter summary");
    }
  },
);

adminProductFilterActionsRouter.post(
  "/products/filter-publish",
  requireRole("owner"),
  async (req: Request, res: Response) => {
    const parsed = filterPublishSchema.safeParse(req.body ?? {});

    if (!parsed.success) {
      sendValidationError(res, parsed.error);
      return;
    }

    if (!db) {
      res.status(500).json({ error: "Database is not configured" });
      return;
    }

    try {
      const result = await applyFilterPublish(db, {
        adminId: req.admin!.id,
        filter: normalizeProductFilter(parsed.data.filter),
        confirmation: parsed.data.confirmation,
      });

      res.json({
        published_count: result.publishedCount,
        matched_drafts: result.matchedDrafts,
        skipped_not_ready: result.skippedNotReady,
        reasons: serializeReasons(result.reasons),
      });
    } catch (error) {
      sendError(res, error, "Failed to publish filtered products");
    }
  },
);

adminProductFilterActionsRouter.post(
  "/products/filter-delete",
  requireRole("owner"),
  confirmRateLimiter,
  async (req: Request, res: Response) => {
    const parsed = filterDeleteSchema.safeParse(req.body ?? {});

    if (!parsed.success) {
      sendValidationError(res, parsed.error);
      return;
    }

    if (!db) {
      res.status(500).json({ error: "Database is not configured" });
      return;
    }

    try {
      const result = await deleteFilterDrafts(db, {
        adminId: req.admin!.id,
        filter: normalizeProductFilter(parsed.data.filter),
        code: parsed.data.code,
        authSecret: env.ADMIN_AUTH_SECRET,
      });

      res.json({
        ok: true,
        filter: result.filter,
        matched_drafts: result.matchedDrafts,
        deleted_count: result.deletedCount,
        kept_in_orders_count: result.keptInOrdersCount,
        counts: {
          matched: result.counts.matched,
          deleted: result.counts.deleted,
          kept_in_orders: result.counts.keptInOrders,
          removed_photo_rows: result.counts.removedPhotoRows,
          removed_files: result.counts.removedFiles,
        },
      });
    } catch (error) {
      sendError(res, error, "Failed to delete draft products");
    }
  },
);
