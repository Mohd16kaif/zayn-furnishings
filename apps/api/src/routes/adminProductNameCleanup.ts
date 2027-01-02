import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { db } from "../db/client";
import { sendError, sendValidationError } from "../lib/adminCatalog";
import {
  applyProductNameCleanup,
  listProductNameCleanupBatches,
  previewProductNameCleanup,
  undoProductNameCleanupBatch,
  type ProductNameCleanupPreview,
} from "../lib/productNameCleanup";
import { requireAdmin, requireRole } from "../middleware/requireAdmin";

const supplierIdSchema = z
  .string()
  .trim()
  .uuid("Choose a valid supplier.");
const previewSchema = z
  .object({ supplier_id: supplierIdSchema })
  .strict();
const rowSchema = z
  .object({
    product_id: z.string().trim().uuid("Choose a valid product."),
    name: z.string().trim().min(1, "Product name is required.").max(200).optional(),
    description: z.string().trim().max(5000).nullable().optional(),
    seo_title: z.string().trim().max(200).nullable().optional(),
    seo_description: z.string().trim().max(500).nullable().optional(),
    key_features: z
      .array(z.string().trim().min(1).max(200))
      .max(8)
      .nullable()
      .optional(),
  })
  .strict();
const applySchema = z
  .object({
    supplier_id: supplierIdSchema,
    rows: z
      .array(rowSchema)
      .min(1, "Choose at least one product to clean.")
      .max(5000),
  })
  .strict();

function serializePreview(preview: ProductNameCleanupPreview) {
  return {
    supplier_id: preview.supplierId,
    supplier_name: preview.supplierName,
    rows: preview.rows.map((row) => ({
      product_id: row.productId,
      sku: row.sku,
      old_name: row.oldName,
      new_name: row.newName,
      old_description: row.oldDescription,
      new_description: row.newDescription,
      old_seo_title: row.oldSeoTitle,
      new_seo_title: row.newSeoTitle,
      old_seo_description: row.oldSeoDescription,
      new_seo_description: row.newSeoDescription,
      old_key_features: row.oldKeyFeatures,
      new_key_features: row.newKeyFeatures,
      status: row.status,
      review_issues: row.reviewIssues,
    })),
    counts: {
      total: preview.counts.total,
      changed: preview.counts.changed,
      needs_review: preview.counts.needsReview,
      unchanged: preview.counts.unchanged,
    },
    review_groups: preview.reviewGroups.map((group) => ({
      reason: group.reason,
      count: group.count,
      examples: group.examples,
    })),
  };
}

export const adminProductNameCleanupRouter = Router();

adminProductNameCleanupRouter.use(requireAdmin);
adminProductNameCleanupRouter.use(requireRole("owner"));

adminProductNameCleanupRouter.post(
  "/products/name-cleanup/preview",
  async (req: Request, res: Response) => {
    const parsed = previewSchema.safeParse(req.body ?? {});

    if (!parsed.success) {
      sendValidationError(res, parsed.error);
      return;
    }

    if (!db) {
      res.status(500).json({ error: "Database is not configured" });
      return;
    }

    try {
      const preview = await previewProductNameCleanup(db, {
        supplierId: parsed.data.supplier_id,
      });

      res.json(serializePreview(preview));
    } catch (error) {
      sendError(res, error, "Failed to preview the name cleanup");
    }
  },
);

adminProductNameCleanupRouter.post(
  "/products/name-cleanup/apply",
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
      const result = await applyProductNameCleanup(db, {
        adminId: req.admin!.id,
        supplierId: parsed.data.supplier_id,
        rows: parsed.data.rows.map((row) => ({
          productId: row.product_id,
          name: row.name,
          description: row.description,
          seoTitle: row.seo_title,
          seoDescription: row.seo_description,
          keyFeatures: row.key_features,
        })),
      });

      res.json({
        id: result.batch.id,
        supplier_id: result.supplierId,
        supplier_name: result.supplierName,
        item_count: result.updatedCount,
        updated_count: result.updatedCount,
        unchanged_count: result.unchangedCount,
        created_at: result.batch.createdAt,
      });
    } catch (error) {
      sendError(res, error, "Failed to apply the name cleanup");
    }
  },
);

adminProductNameCleanupRouter.get(
  "/products/name-cleanup/batches",
  async (_req: Request, res: Response) => {
    if (!db) {
      res.status(500).json({ error: "Database is not configured" });
      return;
    }

    try {
      res.json(await listProductNameCleanupBatches(db));
    } catch (error) {
      sendError(res, error, "Failed to load name cleanups");
    }
  },
);

adminProductNameCleanupRouter.post(
  "/products/name-cleanup/batches/:id/undo",
  async (req: Request, res: Response) => {
    const id = z.string().uuid().safeParse(req.params.id);

    if (!id.success) {
      res.status(400).json({ error: "A valid name cleanup id is required." });
      return;
    }

    if (!db) {
      res.status(500).json({ error: "Database is not configured" });
      return;
    }

    try {
      res.json(
        await undoProductNameCleanupBatch(db, {
          adminId: req.admin!.id,
          batchId: id.data,
        }),
      );
    } catch (error) {
      sendError(res, error, "Failed to undo the name cleanup");
    }
  },
);
