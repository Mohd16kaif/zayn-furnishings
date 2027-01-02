import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { db } from "../db/client";
import { sendError, sendValidationError } from "../lib/adminCatalog";
import {
  applySupplierCategoryApply,
  previewSupplierCategoryApply,
} from "../lib/supplierCategoryApply";
import { supplierCategoryFetchJob } from "../lib/supplierCategoryJob";
import { requireAdmin, requireRole } from "../middleware/requireAdmin";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const mappingSchema = z.record(
  z.string().trim().min(1).max(300),
  z.string().uuid("Choose a valid category.").nullable(),
);
const productMappingSchema = z.record(
  z.string().trim().uuid("Choose a valid product."),
  z.string().uuid("Choose a valid category.").nullable(),
);
const mappingBodySchema = z
  .object({
    mapping: mappingSchema,
    product_mapping: productMappingSchema.optional(),
  })
  .strict();

function validJobId(req: Request, res: Response): string | null {
  const jobId = String(req.params.jobId ?? "");

  if (!UUID_PATTERN.test(jobId)) {
    res.status(400).json({ error: "A valid job id is required." });
    return null;
  }

  return jobId;
}

function serializePreview(result: {
  jobId: string;
  updates: Array<{
    supplierCategory: string;
    categoryId: string;
    categoryName: string;
    count: number;
  }>;
  totalProducts: number;
  skippedIneligible: number;
  manualCount: number;
  unmappedProducts: number;
}) {
  return {
    job_id: result.jobId,
    updates: result.updates.map((update) => ({
      supplier_category: update.supplierCategory,
      category_id: update.categoryId,
      category_name: update.categoryName,
      count: update.count,
    })),
    total_products: result.totalProducts,
    skipped_ineligible_items: result.skippedIneligible,
    manual_count: result.manualCount,
    unmapped_products: result.unmappedProducts,
  };
}

export const adminSupplierCategoryFetchRouter = Router();

adminSupplierCategoryFetchRouter.use(requireAdmin);

adminSupplierCategoryFetchRouter.post(
  "/products/category-fetch/start",
  requireRole("owner"),
  async (req: Request, res: Response) => {
    if (!db) {
      res.status(500).json({ error: "Database is not configured" });
      return;
    }

    try {
      const result = await supplierCategoryFetchJob.start({
        adminId: req.admin!.id,
      });

      if (!result.started) {
        res.status(409).json({
          error: "A category fetch is already running.",
          job: result.job,
        });
        return;
      }

      res.status(202).json({ job: result.job });
    } catch (error) {
      sendError(res, error, "Failed to start the supplier category fetch");
    }
  },
);

adminSupplierCategoryFetchRouter.get(
  "/products/category-fetch/latest",
  requireRole("owner"),
  async (_req: Request, res: Response) => {
    if (!db) {
      res.status(500).json({ error: "Database is not configured" });
      return;
    }

    try {
      res.json({ job: await supplierCategoryFetchJob.getSnapshot() });
    } catch (error) {
      sendError(res, error, "Failed to load the category fetch job");
    }
  },
);

adminSupplierCategoryFetchRouter.get(
  "/products/category-fetch/:jobId",
  requireRole("owner"),
  async (req: Request, res: Response) => {
    const jobId = validJobId(req, res);

    if (!jobId) {
      return;
    }

    if (!db) {
      res.status(500).json({ error: "Database is not configured" });
      return;
    }

    try {
      const job = await supplierCategoryFetchJob.getSnapshot(jobId);

      if (!job) {
        res.status(404).json({ error: "Category fetch job not found." });
        return;
      }

      res.json({ job });
    } catch (error) {
      sendError(res, error, "Failed to load the category fetch job");
    }
  },
);

adminSupplierCategoryFetchRouter.post(
  "/products/category-fetch/:jobId/cancel",
  requireRole("owner"),
  async (req: Request, res: Response) => {
    const jobId = validJobId(req, res);

    if (!jobId) {
      return;
    }

    if (!db) {
      res.status(500).json({ error: "Database is not configured" });
      return;
    }

    try {
      const job = await supplierCategoryFetchJob.cancel(jobId);

      res.json({ job });
    } catch (error) {
      sendError(res, error, "Failed to cancel the category fetch");
    }
  },
);

adminSupplierCategoryFetchRouter.get(
  "/products/category-fetch/:jobId/results",
  requireRole("owner"),
  async (req: Request, res: Response) => {
    const jobId = validJobId(req, res);

    if (!jobId) {
      return;
    }

    if (!db) {
      res.status(500).json({ error: "Database is not configured" });
      return;
    }

    try {
      res.json(await supplierCategoryFetchJob.getResults(jobId));
    } catch (error) {
      sendError(res, error, "Failed to load the category fetch results");
    }
  },
);

adminSupplierCategoryFetchRouter.post(
  "/products/category-fetch/:jobId/preview",
  requireRole("owner"),
  async (req: Request, res: Response) => {
    const jobId = validJobId(req, res);

    if (!jobId) {
      return;
    }

    const parsed = mappingBodySchema.safeParse(req.body ?? {});

    if (!parsed.success) {
      sendValidationError(res, parsed.error);
      return;
    }

    if (!db) {
      res.status(500).json({ error: "Database is not configured" });
      return;
    }

    try {
      const result = await previewSupplierCategoryApply(db, {
        jobId,
        mapping: parsed.data.mapping,
        productMapping: parsed.data.product_mapping,
      });

      res.json(serializePreview(result));
    } catch (error) {
      sendError(res, error, "Failed to preview the category changes");
    }
  },
);

adminSupplierCategoryFetchRouter.post(
  "/products/category-fetch/:jobId/apply",
  requireRole("owner"),
  async (req: Request, res: Response) => {
    const jobId = validJobId(req, res);

    if (!jobId) {
      return;
    }

    const parsed = mappingBodySchema.safeParse(req.body ?? {});

    if (!parsed.success) {
      sendValidationError(res, parsed.error);
      return;
    }

    if (!db) {
      res.status(500).json({ error: "Database is not configured" });
      return;
    }

    try {
      const result = await applySupplierCategoryApply(db, {
        adminId: req.admin!.id,
        jobId,
        mapping: parsed.data.mapping,
        productMapping: parsed.data.product_mapping,
      });

      res.json({
        job_id: result.jobId,
        updated_count: result.updatedCount,
        skipped_ineligible_items: result.skippedIneligible,
        manual_count: result.manualCount,
        unmapped_products: result.unmappedProducts,
        updates: result.updates.map((update) => ({
          supplier_category: update.supplierCategory,
          category_id: update.categoryId,
          category_name: update.categoryName,
          updated_count: update.updatedCount,
        })),
      });
    } catch (error) {
      sendError(res, error, "Failed to apply the category changes");
    }
  },
);
