import type { NextFunction, Request, Response } from "express";
import { Router } from "express";
import { ipKeyGenerator, rateLimit } from "express-rate-limit";
import multer from "multer";
import { env } from "../config/env";
import { db } from "../db/client";
import { sendError } from "../lib/adminCatalog";
import {
  ProductImportRowError,
  PRODUCT_IMPORT_MAX_BYTES,
  applyProductImport,
  previewProductImport,
  type ProductImportRow,
} from "../lib/productImport";
import { pendingImageJob } from "../lib/pendingImageJob";
import { signProductImportPreview } from "../lib/productImportToken";
import { requireSupplier } from "../lib/suppliers";
import {
  requireAdmin,
  requireRole,
} from "../middleware/requireAdmin";

const RATE_LIMIT_WINDOW_MS = 5 * 60 * 1000;
const PREVIEW_RATE_LIMIT = 60;
const APPLY_RATE_LIMIT = 20;

const RATE_LIMIT_MESSAGE = {
  error:
    "Too many product import requests. Please wait a few minutes and try again.",
};

function adminKey(req: Request): string {
  return req.admin?.id ?? ipKeyGenerator(req.ip ?? "");
}

const previewRateLimiter = rateLimit({
  windowMs: RATE_LIMIT_WINDOW_MS,
  limit: PREVIEW_RATE_LIMIT,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  keyGenerator: adminKey,
  message: RATE_LIMIT_MESSAGE,
});

const applyRateLimiter = rateLimit({
  windowMs: RATE_LIMIT_WINDOW_MS,
  limit: APPLY_RATE_LIMIT,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  keyGenerator: adminKey,
  message: RATE_LIMIT_MESSAGE,
});

const uploadCsv = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: PRODUCT_IMPORT_MAX_BYTES,
    files: 1,
  },
}).single("file");

function csvUploadMiddleware(
  req: Request,
  res: Response,
  next: NextFunction,
): void {
  uploadCsv(req, res, (error) => {
    if (!error) {
      next();
      return;
    }

    if (error instanceof multer.MulterError) {
      if (error.code === "LIMIT_FILE_SIZE") {
        res.status(413).json({
          error: "The CSV must be 5 MB or smaller.",
        });
        return;
      }

      res.status(400).json({
        error: 'Upload one CSV file using the "file" field.',
      });
      return;
    }

    next(error);
  });
}

function serializeImportRow(row: ProductImportRow) {
  return {
    line: row.line,
    sku: row.sku,
    name: row.name,
    status: row.status,
    reason: row.reason,
    warnings: row.warnings,
    category_slug: row.values?.categorySlug ?? null,
    blocking: row.status === "error",
  };
}

function serializeImportRows(rows: ProductImportRow[]) {
  return rows.map(serializeImportRow);
}

export const adminProductImportRouter = Router();

adminProductImportRouter.post(
  "/products/import/preview",
  requireAdmin,
  requireRole("owner"),
  previewRateLimiter,
  csvUploadMiddleware,
  async (req: Request, res: Response) => {
    if (!db) {
      res.status(500).json({ error: "Database is not configured" });
      return;
    }

    const file = req.file;

    if (!file) {
      res.status(400).json({
        error: 'Choose a CSV file to preview using the "file" field.',
      });
      return;
    }

    try {
      const supplier = await requireSupplier(db, req.body?.supplier_id);
      const preview = await previewProductImport(db, file.buffer, {
        allowHttpImageUrls:
          env.APP_ENV === "development" &&
          env.IMAGE_DOWNLOAD_ALLOW_LOCAL_HTTP,
      });
      const previewToken = signProductImportPreview({
        fileHash: preview.fileHash,
        supplierId: supplier.id,
        secret: env.ADMIN_AUTH_SECRET,
      });

      res.json({
        rows: serializeImportRows(preview.rows),
        totals: {
          ...preview.totals,
          blocking: preview.totals.error,
        },
        warnings: preview.warnings,
        preview_token: previewToken,
        file_hash: preview.fileHash,
        supplier_id: supplier.id,
        supplier_name: supplier.name,
      });
    } catch (error) {
      sendError(res, error, "Failed to preview the product import");
    }
  },
);

adminProductImportRouter.post(
  "/products/import/apply",
  requireAdmin,
  requireRole("owner"),
  applyRateLimiter,
  csvUploadMiddleware,
  async (req: Request, res: Response) => {
    if (!db) {
      res.status(500).json({ error: "Database is not configured" });
      return;
    }

    const file = req.file;

    if (!file) {
      res.status(400).json({
        error: 'Choose the same CSV file using the "file" field.',
      });
      return;
    }

    const previewToken =
      typeof req.body?.preview_token === "string"
        ? req.body.preview_token.trim()
        : "";

    if (!previewToken) {
      res.status(400).json({
        error: "Preview the file again before importing.",
      });
      return;
    }

    try {
      const supplier = await requireSupplier(db, req.body?.supplier_id);
      const result = await applyProductImport(db, {
        adminId: req.admin!.id,
        buffer: file.buffer,
        previewToken,
        supplierId: supplier.id,
        sourceFileName: file.originalname,
        secret: env.ADMIN_AUTH_SECRET,
        allowHttpImageUrls:
          env.APP_ENV === "development" &&
          env.IMAGE_DOWNLOAD_ALLOW_LOCAL_HTTP,
      });
      let photoDownloadStarted = false;

      if (result.pendingImages > 0 && env.PHOTO_DOWNLOAD_AUTO_START) {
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
        created: result.created,
        skipped: result.skipped,
        errors: result.errors,
        warnings: result.warnings,
        rows: serializeImportRows(result.rows),
        file_hash: result.fileHash,
        supplier_id: supplier.id,
        supplier_name: supplier.name,
        pending_images: result.pendingImages,
        photo_download_started: photoDownloadStarted,
      });
    } catch (error) {
      if (error instanceof ProductImportRowError) {
        res.status(422).json({
          error: error.message,
          rows: serializeImportRows(error.rows),
        });
        return;
      }

      sendError(res, error, "Failed to apply the product import");
    }
  },
);
