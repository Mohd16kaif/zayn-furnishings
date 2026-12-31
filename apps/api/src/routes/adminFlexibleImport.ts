import type { NextFunction, Request, Response } from "express";
import { Router } from "express";
import { and, asc, eq, isNull, or } from "drizzle-orm";
import multer from "multer";
import { z } from "zod";
import { env } from "../config/env";
import { db } from "../db/client";
import {
  categories,
  productImportProfiles,
} from "../db/schema";
import {
  analyzeFlexibleFile,
  flexibleImportBlockingReasons,
  prepareFlexibleFile,
  previewFlexibleCsv,
  remapPreviewRows,
  type FlexibleCategoryOption,
} from "../lib/flexibleProductImport";
import {
  applyProductImport,
  ProductImportRowError,
} from "../lib/productImport";
import { pendingImageJob } from "../lib/pendingImageJob";
import {
  signProductImportPreview,
} from "../lib/productImportToken";
import {
  HttpError,
  sendError,
} from "../lib/adminCatalog";
import { requireSupplier } from "../lib/suppliers";
import { requireAdmin, requireRole } from "../middleware/requireAdmin";

const FLEXIBLE_MAX_BYTES = 20 * 1024 * 1024;
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const profileSchema = z.object({
  name: z.string().trim().min(1).max(100),
  headerFingerprint: z.string().trim().min(1).max(100),
  config: z.record(z.string(), z.unknown()),
});

const renameSchema = z.object({
  name: z.string().trim().min(1).max(100),
});

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: FLEXIBLE_MAX_BYTES, files: 3, fields: 5 },
});

function flexibleUploadMiddleware(
  req: Request,
  res: Response,
  next: NextFunction,
): void {
  upload.any()(req, res, (error) => {
    if (!error) {
      next();
      return;
    }

    if (error instanceof multer.MulterError) {
      if (error.code === "LIMIT_FILE_SIZE") {
        res.status(413).json({
          error: "The file must be 20 MB or smaller.",
        });
        return;
      }

      res.status(400).json({
        error: "Upload one CSV, TSV, XLSX or PDF file and its mapping.",
      });
      return;
    }

    next(error);
  });
}

function uploadedFile(req: Request): Express.Multer.File | null {
  const files = Array.isArray(req.files)
    ? (req.files as Express.Multer.File[])
    : [];

  return files.find((file) => file.fieldname === "file") ?? null;
}

function uploadedText(req: Request, field: string): string {
  const bodyValue = req.body?.[field];

  if (typeof bodyValue === "string") {
    return bodyValue;
  }

  const files = Array.isArray(req.files)
    ? (req.files as Express.Multer.File[])
    : [];
  const found = files.find((file) => file.fieldname === field);

  return found ? found.buffer.toString("utf8") : "";
}

function parseJson(value: string): unknown {
  if (!value.trim()) {
    return undefined;
  }

  try {
    return JSON.parse(value);
  } catch {
    throw new HttpError(400, "The mapping data is not valid JSON.");
  }
}

async function categoryOptions(): Promise<FlexibleCategoryOption[]> {
  if (!db) {
    return [];
  }

  const rows = await db
    .select({
      id: categories.id,
      slug: categories.slug,
      name: categories.name,
    })
    .from(categories)
    .orderBy(asc(categories.name));

  return rows;
}

function serializeProfile(row: typeof productImportProfiles.$inferSelect) {
  return {
    id: row.id,
    name: row.name,
    header_fingerprint: row.headerFingerprint,
    config: row.config,
    created_at: row.createdAt,
    updated_at: row.updatedAt,
  };
}

export const adminFlexibleImportRouter = Router();

adminFlexibleImportRouter.use(requireAdmin);

adminFlexibleImportRouter.get(
  "/products/import/profiles",
  requireRole("owner"),
  async (req: Request, res: Response) => {
    if (!db) {
      res.status(500).json({ error: "Database is not configured" });
      return;
    }

    try {
      const rows = await db
        .select()
        .from(productImportProfiles)
        .where(
          or(
            eq(productImportProfiles.ownerAdminId, req.admin!.id),
            isNull(productImportProfiles.ownerAdminId),
          ),
        )
        .orderBy(asc(productImportProfiles.name));

      res.json(rows.map(serializeProfile));
    } catch (error) {
      sendError(res, error, "Failed to load import profiles");
    }
  },
);

adminFlexibleImportRouter.post(
  "/products/import/profiles",
  requireRole("owner"),
  async (req: Request, res: Response) => {
    if (!db) {
      res.status(500).json({ error: "Database is not configured" });
      return;
    }

    const parsed = profileSchema.safeParse(req.body);

    if (!parsed.success) {
      res.status(422).json({
        error: "Give the profile a name and save a full mapping.",
      });
      return;
    }

    try {
      const [row] = await db
        .insert(productImportProfiles)
        .values({
          name: parsed.data.name,
          ownerAdminId: req.admin!.id,
          headerFingerprint: parsed.data.headerFingerprint,
          config: parsed.data.config,
        })
        .returning();

      res.status(201).json(serializeProfile(row));
    } catch (error) {
      sendError(res, error, "Failed to save the import profile");
    }
  },
);

adminFlexibleImportRouter.patch(
  "/products/import/profiles/:id",
  requireRole("owner"),
  async (req: Request, res: Response) => {
    if (!db) {
      res.status(500).json({ error: "Database is not configured" });
      return;
    }

    if (!UUID_PATTERN.test(String(req.params.id))) {
      res.status(400).json({ error: "A valid profile id is required." });
      return;
    }

    const parsed = renameSchema.safeParse(req.body);

    if (!parsed.success) {
      res.status(422).json({ error: "Give the profile a name." });
      return;
    }

    try {
      const [row] = await db
        .update(productImportProfiles)
        .set({ name: parsed.data.name })
        .where(
          and(
            eq(productImportProfiles.id, String(req.params.id)),
            eq(productImportProfiles.ownerAdminId, req.admin!.id),
          ),
        )
        .returning();

      if (!row) {
        res.status(404).json({ error: "Profile not found." });
        return;
      }

      res.json(serializeProfile(row));
    } catch (error) {
      sendError(res, error, "Failed to rename the import profile");
    }
  },
);

adminFlexibleImportRouter.delete(
  "/products/import/profiles/:id",
  requireRole("owner"),
  async (req: Request, res: Response) => {
    if (!db) {
      res.status(500).json({ error: "Database is not configured" });
      return;
    }

    if (!UUID_PATTERN.test(String(req.params.id))) {
      res.status(400).json({ error: "A valid profile id is required." });
      return;
    }

    try {
      const [row] = await db
        .delete(productImportProfiles)
        .where(
          and(
            eq(productImportProfiles.id, String(req.params.id)),
            eq(productImportProfiles.ownerAdminId, req.admin!.id),
          ),
        )
        .returning({ id: productImportProfiles.id });

      if (!row) {
        res.status(404).json({ error: "Profile not found." });
        return;
      }

      res.json({ deleted: true });
    } catch (error) {
      sendError(res, error, "Failed to delete the import profile");
    }
  },
);

adminFlexibleImportRouter.post(
  "/products/import/flexible/analyze",
  requireRole("owner"),
  flexibleUploadMiddleware,
  async (req: Request, res: Response) => {
    if (!db) {
      res.status(500).json({ error: "Database is not configured" });
      return;
    }

    const file = uploadedFile(req);

    if (!file) {
      res.status(400).json({
        error:
          'Choose a CSV, TSV, XLSX or PDF file using the "file" field.',
      });
      return;
    }

    try {
      const configInput = parseJson(uploadedText(req, "config"));
      const options = await categoryOptions();
      const analysis = await analyzeFlexibleFile(
        file.buffer,
        file.originalname,
        options,
        configInput,
      );
      const profiles = await db
        .select()
        .from(productImportProfiles)
        .where(
          or(
            eq(productImportProfiles.ownerAdminId, req.admin!.id),
            isNull(productImportProfiles.ownerAdminId),
          ),
        )
        .orderBy(asc(productImportProfiles.name));
      const exact = profiles.find(
        (profile) =>
          profile.headerFingerprint === analysis.fingerprint,
      );
      let closest: (typeof profiles)[number] | null = null;
      let closestMatched = 0;

      for (const profile of profiles) {
        const config = profile.config as {
          columnMapping?: Record<string, unknown>;
        };
        const mapped = Object.keys(config.columnMapping ?? {});
        const matched = mapped.filter((header) =>
          analysis.headers.includes(header),
        ).length;

        if (matched > closestMatched) {
          closest = profile;
          closestMatched = matched;
        }
      }

      res.json({
        ...analysis,
        exact_profile: exact ? serializeProfile(exact) : null,
        closest_profile:
          closest && closest.id !== exact?.id
            ? {
                profile: serializeProfile(closest),
                matched_headers: closestMatched,
                new_headers: analysis.headers.filter(
                  (header) =>
                    !Object.prototype.hasOwnProperty.call(
                      (closest?.config as {
                        columnMapping?: Record<string, unknown>;
                      }).columnMapping ?? {},
                      header,
                    ),
                ),
              }
            : null,
      });
    } catch (error) {
      sendError(res, error, "Failed to analyze the file");
    }
  },
);

adminFlexibleImportRouter.post(
  "/products/import/flexible/preview",
  requireRole("owner"),
  flexibleUploadMiddleware,
  async (req: Request, res: Response) => {
    if (!db) {
      res.status(500).json({ error: "Database is not configured" });
      return;
    }

    const file = uploadedFile(req);

    if (!file) {
      res.status(400).json({
        error:
          'Choose a CSV, TSV, XLSX or PDF file using the "file" field.',
      });
      return;
    }

    try {
      const supplier = await requireSupplier(
        db,
        uploadedText(req, "supplier_id").trim(),
      );
      const config = parseJson(uploadedText(req, "config"));
      const { preview, prepared } = await previewFlexibleCsv(
        db,
        file.buffer,
        config,
        {
          filename: file.originalname,
          allowHttpImageUrls:
            env.APP_ENV === "development" &&
            env.IMAGE_DOWNLOAD_ALLOW_LOCAL_HTTP,
        },
      );
      const previewToken = signProductImportPreview({
        fileHash: prepared.virtualHash,
        supplierId: supplier.id,
        secret: env.ADMIN_AUTH_SECRET,
      });

      res.json({
        ...preview,
        preview_token: previewToken,
        supplier_id: supplier.id,
        supplier_name: supplier.name,
      });
    } catch (error) {
      sendError(res, error, "Failed to preview the product import");
    }
  },
);

adminFlexibleImportRouter.post(
  "/products/import/flexible/apply",
  requireRole("owner"),
  flexibleUploadMiddleware,
  async (req: Request, res: Response) => {
    if (!db) {
      res.status(500).json({ error: "Database is not configured" });
      return;
    }

    const file = uploadedFile(req);
    const previewToken = uploadedText(req, "preview_token").trim();

    if (!file) {
      res.status(400).json({
        error:
          'Choose a CSV, TSV, XLSX or PDF file using the "file" field.',
      });
      return;
    }

    if (!previewToken) {
      res.status(400).json({
        error: "Preview the file again before importing.",
      });
      return;
    }

    try {
      const supplier = await requireSupplier(
        db,
        uploadedText(req, "supplier_id").trim(),
      );
      const config = parseJson(uploadedText(req, "config"));
      const prepared = await prepareFlexibleFile(
        file.buffer,
        file.originalname,
        config,
      );
      const blockingReasons = flexibleImportBlockingReasons(prepared);

      if (blockingReasons.length > 0) {
        throw new HttpError(
          422,
          `Import blocked. ${blockingReasons.join(" ")}`,
        );
      }

      const result = await applyProductImport(db, {
        adminId: req.admin!.id,
        buffer: prepared.buffer,
        previewToken,
        supplierId: supplier.id,
        sourceFileName: file.originalname,
        sourceRowNumbers: prepared.meta.map((meta) => meta.sourceLine),
        skipErrorRows: true,
        secret: env.ADMIN_AUTH_SECRET,
        allowHttpImageUrls:
          env.APP_ENV === "development" &&
          env.IMAGE_DOWNLOAD_ALLOW_LOCAL_HTTP,
        maxBytes: 80 * 1024 * 1024,
        maxRows: 5000,
        includeBlankRows: true,
      });
      let photoDownloadStarted = false;

      if (
        result.pendingImages > 0 &&
        env.PHOTO_DOWNLOAD_AUTO_START
      ) {
        try {
          const job = await pendingImageJob.start({
            adminId: req.admin!.id,
            skipFailed: true,
            queueIfRunning: true,
          });
          photoDownloadStarted = job.started;
        } catch (error) {
          console.error(
            "Could not start the photo download job after import:",
            error instanceof Error ? error.message : error,
          );
        }
      }

      res.json({
        ...result,
        rows: remapPreviewRows(result.rows, prepared.meta),
        file_hash: prepared.sourceHash,
        supplier_id: supplier.id,
        supplier_name: supplier.name,
        pending_images: result.pendingImages,
        photo_download_started: photoDownloadStarted,
      });
    } catch (error) {
      if (error instanceof ProductImportRowError) {
        res.status(422).json({
          error: error.message,
          rows: error.rows,
        });
        return;
      }

      sendError(res, error, "Failed to apply the product import");
    }
  },
);
