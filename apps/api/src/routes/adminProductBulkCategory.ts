import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { db } from "../db/client";
import { sendError, sendValidationError } from "../lib/adminCatalog";
import {
  applyBulkCategory,
  previewBulkCategory,
  type BulkCategoryTarget,
} from "../lib/bulkCategory";
import { requireAdmin } from "../middleware/requireAdmin";

const targetSchema = z.union([
  z
    .object({
      type: z.literal("selected"),
      product_ids: z
        .array(z.string().uuid("Choose a valid product."))
        .min(1, "Select at least one product.")
        .max(5000),
    })
    .strict(),
  z
    .object({
      type: z.literal("filter"),
      search: z.string().trim().max(200).optional().default(""),
      supplier_id: z
        .string()
        .uuid("Choose a valid supplier.")
        .nullable()
        .optional(),
    })
    .strict(),
]);

const bodySchema = z
  .object({
    category_id: z.string().uuid("Choose a valid category."),
    target: targetSchema,
  })
  .strict();

function toTarget(
  target: z.infer<typeof targetSchema>,
): BulkCategoryTarget {
  if (target.type === "selected") {
    return {
      type: "selected",
      productIds: [...new Set(target.product_ids)],
    };
  }

  return {
    type: "filter",
    search: target.search.trim(),
    supplierId: target.supplier_id ?? null,
  };
}

function serialize(result: {
  categoryId: string;
  categoryName: string;
  matchedCount: number;
  updatedCount: number;
  unchangedCount: number;
}) {
  return {
    category_id: result.categoryId,
    category_name: result.categoryName,
    matched_count: result.matchedCount,
    updated_count: result.updatedCount,
    unchanged_count: result.unchangedCount,
  };
}

export const adminProductBulkCategoryRouter = Router();

adminProductBulkCategoryRouter.use(requireAdmin);

adminProductBulkCategoryRouter.post(
  "/products/bulk-category/preview",
  async (req: Request, res: Response) => {
    const parsed = bodySchema.safeParse(req.body ?? {});

    if (!parsed.success) {
      sendValidationError(res, parsed.error);
      return;
    }

    if (!db) {
      res.status(500).json({ error: "Database is not configured" });
      return;
    }

    try {
      const result = await previewBulkCategory(db, {
        categoryId: parsed.data.category_id,
        target: toTarget(parsed.data.target),
      });

      res.json(serialize(result));
    } catch (error) {
      sendError(res, error, "Failed to preview the category change");
    }
  },
);

adminProductBulkCategoryRouter.post(
  "/products/bulk-category",
  async (req: Request, res: Response) => {
    const parsed = bodySchema.safeParse(req.body ?? {});

    if (!parsed.success) {
      sendValidationError(res, parsed.error);
      return;
    }

    if (!db) {
      res.status(500).json({ error: "Database is not configured" });
      return;
    }

    try {
      const result = await applyBulkCategory(db, {
        adminId: req.admin!.id,
        categoryId: parsed.data.category_id,
        target: toTarget(parsed.data.target),
      });

      res.json(serialize(result));
    } catch (error) {
      sendError(res, error, "Failed to set the product category");
    }
  },
);
