import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { db } from "../db/client";
import { sendError, sendValidationError } from "../lib/adminCatalog";
import {
  applyBulkPublish,
  applyBulkUnpublish,
  previewBulkPublish,
  undoBulkPublish,
} from "../lib/bulkPublish";
import {
  requireAdmin,
  requireRole,
} from "../middleware/requireAdmin";

const supplierIdSchema = z
  .string()
  .uuid("Choose a valid supplier.")
  .nullable()
  .optional();

const applySchema = z
  .object({
    supplier_id: supplierIdSchema,
    include_without_photo: z.boolean().optional().default(false),
    confirmation: z.string().trim().max(40).optional(),
  })
  .strict();

const unpublishSchema = z
  .object({
    supplier_id: supplierIdSchema,
    confirmation: z.string().trim().max(40).optional(),
  })
  .strict();

const undoSchema = z
  .object({
    confirmation: z.string().trim().max(40).optional(),
  })
  .strict();

const previewQuerySchema = z
  .object({
    supplier_id: z.string().uuid("Choose a valid supplier.").optional(),
  })
  .strict();

function serializeCounts(
  counts: Awaited<ReturnType<typeof previewBulkPublish>>["counts"],
) {
  return {
    draft_total: counts.draftTotal,
    ready: counts.ready,
    not_ready: counts.notReady,
    missing_price: counts.missingPrice,
    price_not_above_cost: counts.priceNotAboveCost,
    missing_image: counts.missingImage,
    missing_category: counts.missingCategory,
    missing_name_sku: counts.missingNameSku,
    active_total: counts.activeTotal,
  };
}

export const adminBulkPublishRouter = Router();

adminBulkPublishRouter.use(requireAdmin);
adminBulkPublishRouter.use(requireRole("owner"));

adminBulkPublishRouter.get(
  "/preview",
  async (req: Request, res: Response) => {
    const parsed = previewQuerySchema.safeParse(req.query);

    if (!parsed.success) {
      sendValidationError(res, parsed.error);
      return;
    }

    if (!db) {
      res.status(500).json({ error: "Database is not configured" });
      return;
    }

    try {
      const preview = await previewBulkPublish(
        db,
        parsed.data.supplier_id ?? null,
      );

      res.json({
        counts: serializeCounts(preview.counts),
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

adminBulkPublishRouter.get(
  "/unpublish/preview",
  async (req: Request, res: Response) => {
    const parsed = previewQuerySchema.safeParse(req.query);

    if (!parsed.success) {
      sendValidationError(res, parsed.error);
      return;
    }

    if (!db) {
      res.status(500).json({ error: "Database is not configured" });
      return;
    }

    try {
      const preview = await previewBulkPublish(
        db,
        parsed.data.supplier_id ?? null,
      );

      res.json({ active_total: preview.counts.activeTotal });
    } catch (error) {
      sendError(res, error, "Failed to preview unpublishing products");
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
        supplierId: parsed.data.supplier_id ?? null,
        confirmation: parsed.data.confirmation,
      });

      res.json({
        batch_id: result.batchId,
        published_count: result.publishedCount,
        counts: serializeCounts(result.counts),
      });
    } catch (error) {
      sendError(res, error, "Failed to publish products");
    }
  },
);

adminBulkPublishRouter.post(
  "/unpublish",
  async (req: Request, res: Response) => {
    const parsed = unpublishSchema.safeParse(req.body ?? {});

    if (!parsed.success) {
      sendValidationError(res, parsed.error);
      return;
    }

    if (!db) {
      res.status(500).json({ error: "Database is not configured" });
      return;
    }

    try {
      const result = await applyBulkUnpublish(db, {
        adminId: req.admin!.id,
        supplierId: parsed.data.supplier_id ?? null,
        confirmation: parsed.data.confirmation,
      });

      res.json({
        batch_id: result.batchId,
        unpublished_count: result.unpublishedCount,
      });
    } catch (error) {
      sendError(res, error, "Failed to unpublish products");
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
