import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { db } from "../db/client";
import { suppliers } from "../db/schema";
import {
  sendError,
  sendValidationError,
  writeAudit,
} from "../lib/adminCatalog";
import {
  SUPPLIER_NAME_MAX_LENGTH,
  findSupplierByName,
  listSuppliers,
  normalizeSupplierName,
  serializeSupplier,
} from "../lib/suppliers";
import {
  requireAdmin,
  requireRole,
} from "../middleware/requireAdmin";

const supplierCreateSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, "Supplier name is required.")
    .max(SUPPLIER_NAME_MAX_LENGTH),
});

export const adminSuppliersRouter = Router();

adminSuppliersRouter.use(requireAdmin);

adminSuppliersRouter.get(
  "/suppliers",
  async (_req: Request, res: Response) => {
    if (!db) {
      res.status(500).json({ error: "Database is not configured" });
      return;
    }

    try {
      const rows = await listSuppliers(db);
      res.json(rows.map(serializeSupplier));
    } catch (error) {
      sendError(res, error, "Failed to load suppliers");
    }
  },
);

adminSuppliersRouter.post(
  "/suppliers",
  requireRole("owner"),
  async (req: Request, res: Response) => {
    const parsed = supplierCreateSchema.safeParse(req.body);

    if (!parsed.success) {
      sendValidationError(res, parsed.error);
      return;
    }

    if (!db) {
      res.status(500).json({ error: "Database is not configured" });
      return;
    }

    const name = normalizeSupplierName(parsed.data.name);

    if (!name) {
      res.status(400).json({
        error: "Supplier name is required.",
        fields: { name: "Supplier name is required." },
      });
      return;
    }

    try {
      const result = await db.transaction(async (tx) => {
        const existing = await findSupplierByName(tx, name);

        if (existing) {
          return { supplier: existing, created: false };
        }

        const [supplier] = await tx
          .insert(suppliers)
          .values({ name })
          .returning();

        await writeAudit(tx, {
          adminUserId: req.admin!.id,
          action: "supplier.create",
          entity: "supplier",
          entityId: supplier.id,
          details: { name: supplier.name },
        });

        return { supplier, created: true };
      });

      res.status(result.created ? 201 : 200).json(serializeSupplier(result.supplier));
    } catch (error) {
      sendError(res, error, "Failed to create the supplier");
    }
  },
);
