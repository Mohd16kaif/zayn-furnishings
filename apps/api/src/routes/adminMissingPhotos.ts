import type { Request, Response } from "express";
import { Router } from "express";
import { z } from "zod";
import { db } from "../db/client";
import { sendError, sendValidationError } from "../lib/adminCatalog";
import {
  listImportFiles,
  listMissingPhotos,
  missingPhotosCsv,
} from "../lib/missingPhotos";
import { requireAdmin } from "../middleware/requireAdmin";

const optionalSupplierQuery = z
  .string()
  .uuid("Choose a valid supplier.")
  .optional();

const importFilesQuerySchema = z
  .object({
    supplier_id: optionalSupplierQuery,
  })
  .strict();

const missingPhotosQuerySchema = z
  .object({
    supplier_id: optionalSupplierQuery,
    file: z.string().trim().max(255).optional(),
    format: z.enum(["json", "csv"]).optional(),
  })
  .strict();

export const adminMissingPhotosRouter = Router();

adminMissingPhotosRouter.use(requireAdmin);

adminMissingPhotosRouter.get(
  "/products/import-files",
  async (req: Request, res: Response) => {
    const parsed = importFilesQuerySchema.safeParse(req.query);

    if (!parsed.success) {
      sendValidationError(res, parsed.error);
      return;
    }

    if (!db) {
      res.status(500).json({ error: "Database is not configured" });
      return;
    }

    try {
      const files = await listImportFiles(
        db,
        parsed.data.supplier_id ?? null,
      );

      res.json({ files });
    } catch (error) {
      sendError(res, error, "Failed to load import files");
    }
  },
);

adminMissingPhotosRouter.get(
  "/products/missing-photos",
  async (req: Request, res: Response) => {
    const parsed = missingPhotosQuerySchema.safeParse(req.query);

    if (!parsed.success) {
      sendValidationError(res, parsed.error);
      return;
    }

    if (!db) {
      res.status(500).json({ error: "Database is not configured" });
      return;
    }

    try {
      const items = await listMissingPhotos(db, {
        supplierId: parsed.data.supplier_id ?? null,
        file: parsed.data.file ?? null,
      });

      if (parsed.data.format === "csv") {
        res.setHeader("Content-Type", "text/csv; charset=utf-8");
        res.setHeader(
          "Content-Disposition",
          'attachment; filename="missing-photos.csv"',
        );
        res.send(missingPhotosCsv(items));
        return;
      }

      res.json({ items, total: items.length });
    } catch (error) {
      sendError(res, error, "Failed to load missing photos");
    }
  },
);
