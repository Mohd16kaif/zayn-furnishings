import type { Request, Response } from "express";
import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import { env } from "../config/env";
import { db } from "../db/client";
import { sendError, sendValidationError } from "../lib/adminCatalog";
import {
  deleteSupplierProducts,
  previewSupplierDelete,
} from "../lib/supplierDelete";
import {
  requireAdmin,
  requireRole,
} from "../middleware/requireAdmin";

const modeSchema = z.enum(["file", "all"]);

const previewSchema = z
  .object({
    supplier_id: z.string().uuid("Choose a valid supplier."),
    mode: modeSchema,
    file_name: z.string().trim().max(255).nullable().optional(),
  })
  .strict();

const deleteSchema = z
  .object({
    supplier_id: z.string().uuid("Choose a valid supplier."),
    mode: modeSchema,
    file_name: z.string().trim().max(255).nullable().optional(),
    supplier_name: z
      .string()
      .trim()
      .min(1, "Type the supplier name to confirm.")
      .max(120),
    code: z.string().trim().min(1, "Enter your authenticator code.").max(12),
  })
  .strict();

const confirmRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  keyGenerator: (req: Request) =>
    `supplier-delete:${req.admin?.id ?? "anonymous"}`,
  message: {
    error:
      "Too many delete attempts. Please wait a few minutes and try again.",
  },
});

export const adminSupplierDeleteRouter = Router();

adminSupplierDeleteRouter.use(requireAdmin);
adminSupplierDeleteRouter.use(requireRole("owner"));

adminSupplierDeleteRouter.post(
  "/products/supplier-delete/preview",
  async (req: Request, res: Response) => {
    const parsed = previewSchema.safeParse(req.body);

    if (!parsed.success) {
      sendValidationError(res, parsed.error);
      return;
    }

    if (!db) {
      res.status(500).json({ error: "Database is not configured" });
      return;
    }

    try {
      const preview = await previewSupplierDelete(db, {
        supplierId: parsed.data.supplier_id,
        mode: parsed.data.mode,
        fileName: parsed.data.file_name ?? null,
      });

      res.json(preview);
    } catch (error) {
      sendError(res, error, "Failed to preview supplier deletion");
    }
  },
);

adminSupplierDeleteRouter.post(
  "/products/supplier-delete",
  confirmRateLimiter,
  async (req: Request, res: Response) => {
    const parsed = deleteSchema.safeParse(req.body);

    if (!parsed.success) {
      sendValidationError(res, parsed.error);
      return;
    }

    if (!db) {
      res.status(500).json({ error: "Database is not configured" });
      return;
    }

    try {
      const result = await deleteSupplierProducts(db, {
        adminId: req.admin!.id,
        supplierId: parsed.data.supplier_id,
        mode: parsed.data.mode,
        fileName: parsed.data.file_name ?? null,
        confirmationName: parsed.data.supplier_name,
        code: parsed.data.code,
        authSecret: env.ADMIN_AUTH_SECRET,
      });

      res.json({ ok: true, ...result });
    } catch (error) {
      sendError(res, error, "Failed to delete supplier products");
    }
  },
);
