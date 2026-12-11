import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { db } from "../db/client";
import { sendError, sendValidationError } from "../lib/adminCatalog";
import {
  applyBulkPublish,
  previewBulkPublish,
  undoBulkPublish,
} from "../lib/bulkPublish";
import {
  requireAdmin,
  requireRole,
} from "../middleware/requireAdmin";

const applySchema = z
  .object({
    include_without_photo: z.boolean().default(false),
    confirmation: z.string().trim().max(40).optional(),
  })
  .strict();

const undoSchema = z
  .object({
    confirmation: z.string().trim().max(40).optional(),
  })
  .strict();

export const adminBulkPublishRouter = Router();

adminBulkPublishRouter.use(requireAdmin);
adminBulkPublishRouter.use(requireRole("owner"));

adminBulkPublishRouter.get(
  "/preview",
  async (_req: Request, res: Response) => {
    if (!db) {
      res.status(500).json({ error: "Database is not configured" });
      return;
    }

    try {
      const preview = await previewBulkPublish(db);

      res.json({
        counts: {
          draft_total: preview.counts.draftTotal,
          ready: preview.counts.ready,
          not_ready: preview.counts.notReady,
          missing_price: preview.counts.missingPrice,
          missing_image: preview.counts.missingImage,
          missing_category: preview.counts.missingCategory,
          ready_without_photo: preview.counts.readyWithoutPhoto,
        },
        last_batch: preview.lastBatch
          ? {
              id: preview.lastBatch.id,
              product_count: preview.lastBatch.productCount,
              created_at: preview.lastBatch.createdAt,
              undone: preview.lastBatch.undone,
            }
          : null,
      });
    } catch (error) {
      sendError(res, error, "Failed to preview publishing products");
    }
  },
);

adminBulkPublishRouter.post(
  "/",
  async (req: Request, res: Response) => {
    const parsed = applySchema.safeParse(req.body ?? {});

    if (!parsed.success) {
      sendValidationError(res, parsed.error);
      return;
    }

    if (!db) {
      res.status(500).json({ error: "Database is not configured" });
      return;
    }

    try {
      const result = await applyBulkPublish(db, {
        adminId: req.admin!.id,
        includeWithoutPhoto: parsed.data.include_without_photo,
        confirmation: parsed.data.confirmation,
      });

      res.json({
        batch_id: result.batchId,
        published_count: result.publishedCount,
      });
    } catch (error) {
      sendError(res, error, "Failed to publish products");
    }
  },
);

adminBulkPublishRouter.post(
  "/undo",
  async (req: Request, res: Response) => {
    const parsed = undoSchema.safeParse(req.body ?? {});

    if (!parsed.success) {
      sendValidationError(res, parsed.error);
      return;
    }

    if (!db) {
      res.status(500).json({ error: "Database is not configured" });
      return;
    }

    try {
      const result = await undoBulkPublish(db, {
        adminId: req.admin!.id,
        confirmation: parsed.data.confirmation,
      });

      res.json({
        batch_id: result.batchId,
        restored_count: result.restoredCount,
      });
    } catch (error) {
      sendError(res, error, "Failed to undo the bulk publish");
    }
  },
);
