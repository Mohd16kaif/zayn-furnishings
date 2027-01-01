import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { db } from "../db/client";
import {
  HttpError,
  sendError,
  sendValidationError,
  serializeProductImage,
} from "../lib/adminCatalog";
import { previewBulkPhotos } from "../lib/bulkPhotos";
import {
  createImageUploadLimiter,
  createImageUploadMiddleware,
} from "../lib/imagePipeline";
import {
  attachProductImages,
} from "../lib/productImageAttach";
import { requireAdmin } from "../middleware/requireAdmin";

const MAX_FILES_PER_BULK_REQUEST = 5;
const MAX_PREVIEW_FILES = 5000;

const bulkPhotoUploadLimiter = createImageUploadLimiter(
  "Too many photo uploads. Please wait a few minutes and try again.",
  600,
);

const uploadBulkPhotos = createImageUploadMiddleware({
  field: "files",
  maxFiles: MAX_FILES_PER_BULK_REQUEST,
  fileSizeMessage: "Each photo must be 8 MB or smaller.",
  countMessage:
    'You can upload up to 5 photos at a time using the "files" field.',
  genericMessage:
    "The photos could not be uploaded. Please try again.",
});

const previewSchema = z
  .object({
    files: z
      .array(
        z
          .object({
            filename: z.string().trim().min(1).max(255),
            size: z.number().int().nonnegative().optional(),
          })
          .strict(),
      )
      .min(1, "Choose at least one photo.")
      .max(MAX_PREVIEW_FILES, "Choose at most 5000 photos at a time."),
  })
  .strict();

export const adminProductBulkPhotosRouter = Router();

adminProductBulkPhotosRouter.use(requireAdmin);

adminProductBulkPhotosRouter.post(
  "/products/bulk-photos/preview",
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
      const preview = await previewBulkPhotos(db, parsed.data.files);

      res.json(preview);
    } catch (error) {
      sendError(res, error, "Failed to preview the product photos");
    }
  },
);

adminProductBulkPhotosRouter.post(
  "/products/bulk-photos/attach",
  bulkPhotoUploadLimiter,
  uploadBulkPhotos,
  async (req: Request, res: Response) => {
    const files = Array.isArray(req.files) ? req.files : [];

    if (files.length === 0) {
      res.status(400).json({ error: "Choose at least one photo to upload." });
      return;
    }

    if (!db) {
      res.status(500).json({ error: "Database is not configured" });
      return;
    }

    try {
      const preview = await previewBulkPhotos(
        db,
        files.map((file) => ({
          filename: file.originalname,
          size: file.buffer.length,
        })),
      );
      const results: Array<Record<string, unknown>> = [];

      for (let index = 0; index < files.length; index += 1) {
        const file = files[index];
        const info = preview.files[index];

        if (info.status !== "matched" || !info.product_id) {
          results.push({
            filename: file.originalname,
            status: "unmatched",
            reason: info.reason,
            message: info.message,
            product_id: info.product_id,
            product_name: info.product_name,
            product_sku: info.product_sku,
          });
          continue;
        }

        try {
          const [image] = await attachProductImages(db, {
            adminId: req.admin!.id,
            productId: info.product_id,
            files: [
              {
                buffer: file.buffer,
                originalname: file.originalname,
              },
            ],
          });

          results.push({
            filename: file.originalname,
            status: "attached",
            reason: null,
            message: null,
            product_id: info.product_id,
            product_name: info.product_name,
            product_sku: info.product_sku,
            image: serializeProductImage(image),
          });
        } catch (error) {
          if (error instanceof HttpError) {
            results.push({
              filename: file.originalname,
              status: "error",
              reason:
                error.status === 409
                  ? "full"
                  : error.status === 400
                    ? "invalid_image"
                    : "storage_error",
              message: error.message,
              product_id: info.product_id,
              product_name: info.product_name,
              product_sku: info.product_sku,
            });
            continue;
          }

          throw error;
        }
      }

      const attachedCount = results.filter(
        (result) => result.status === "attached",
      ).length;

      res.json({
        results,
        attached_count: attachedCount,
        failed_count: results.length - attachedCount,
      });
    } catch (error) {
      sendError(res, error, "Failed to upload product photos");
    }
  },
);
