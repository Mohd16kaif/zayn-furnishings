import type { NextFunction, Request, Response } from "express";
import { Router } from "express";
import multer from "multer";
import { db } from "../db/client";
import { HttpError, sendError } from "../lib/adminCatalog";
import { prepareFlexibleFile } from "../lib/flexibleProductImport";
import {
  resolveProviderForPageUrl,
  unsupportedPageUrlReason,
} from "../lib/supplierPhotoProviders";
import { supplierPhotoFetchJob } from "../lib/supplierPhotoJob";
import { requireAdmin, requireRole } from "../middleware/requireAdmin";

const MAX_BYTES = 20 * 1024 * 1024;
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_BYTES, files: 3, fields: 10 },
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

function parseBoolean(value: string): boolean {
  const normalized = value.trim().toLowerCase();

  return normalized === "true" || normalized === "1";
}

export const adminSupplierPhotoFetchRouter = Router();

adminSupplierPhotoFetchRouter.use(requireAdmin);

adminSupplierPhotoFetchRouter.post(
  "/products/import/photo-fetch/start",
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
      const config = parseJson(uploadedText(req, "config"));
      const prepared = await prepareFlexibleFile(
        file.buffer,
        file.originalname,
        config,
      );
      const itemsBySku = new Map<
        string,
        { sku: string; productPageUrl: string | null }
      >();

      for (const meta of prepared.meta) {
        const sku = meta.sku.trim();

        if (!sku) {
          continue;
        }

        const pageUrl = meta.productPageUrl.trim() || null;
        const existing = itemsBySku.get(sku);

        if (!existing) {
          itemsBySku.set(sku, { sku, productPageUrl: pageUrl });
        } else if (!existing.productPageUrl && pageUrl) {
          existing.productPageUrl = pageUrl;
        }
      }

      const items = [...itemsBySku.values()];

      if (items.length === 0) {
        throw new HttpError(
          400,
          "The file has no product rows with a SKU.",
        );
      }

      const urls = items
        .map((item) => item.productPageUrl)
        .filter((url): url is string => Boolean(url));

      if (urls.length === 0) {
        throw new HttpError(
          400,
          "This file has no product page URLs. Check the hyperlink or map a Product page URL column.",
        );
      }

      let provider = null;

      for (const url of urls) {
        provider = resolveProviderForPageUrl(url);

        if (provider) {
          break;
        }
      }

      if (!provider) {
        throw new HttpError(400, unsupportedPageUrlReason());
      }

      const result = await supplierPhotoFetchJob.start({
        adminId: req.admin!.id,
        provider: provider.id,
        fillDescription: parseBoolean(
          uploadedText(req, "fill_description"),
        ),
        items,
      });

      if (!result.started) {
        res.status(409).json({
          error: "A photo fetch is already running.",
          job: result.job,
        });
        return;
      }

      res.status(202).json({ job: result.job });
    } catch (error) {
      sendError(res, error, "Failed to start the supplier photo fetch");
    }
  },
);

adminSupplierPhotoFetchRouter.get(
  "/products/import/photo-fetch/latest",
  requireRole("owner"),
  async (_req: Request, res: Response) => {
    if (!db) {
      res.status(500).json({ error: "Database is not configured" });
      return;
    }

    try {
      res.json({ job: await supplierPhotoFetchJob.getSnapshot() });
    } catch (error) {
      sendError(res, error, "Failed to load the photo fetch job");
    }
  },
);

adminSupplierPhotoFetchRouter.get(
  "/products/import/photo-fetch/:jobId",
  requireRole("owner"),
  async (req: Request, res: Response) => {
    if (!db) {
      res.status(500).json({ error: "Database is not configured" });
      return;
    }

    if (!UUID_PATTERN.test(String(req.params.jobId))) {
      res.status(400).json({ error: "A valid job id is required." });
      return;
    }

    try {
      const job = await supplierPhotoFetchJob.getSnapshot(
        String(req.params.jobId),
      );

      if (!job) {
        res.status(404).json({ error: "Photo fetch job not found." });
        return;
      }

      res.json({ job });
    } catch (error) {
      sendError(res, error, "Failed to load the photo fetch job");
    }
  },
);

adminSupplierPhotoFetchRouter.post(
  "/products/import/photo-fetch/:jobId/cancel",
  requireRole("owner"),
  async (req: Request, res: Response) => {
    if (!db) {
      res.status(500).json({ error: "Database is not configured" });
      return;
    }

    if (!UUID_PATTERN.test(String(req.params.jobId))) {
      res.status(400).json({ error: "A valid job id is required." });
      return;
    }

    try {
      const job = await supplierPhotoFetchJob.cancel(
        String(req.params.jobId),
      );

      res.json({ job });
    } catch (error) {
      sendError(res, error, "Failed to cancel the photo fetch");
    }
  },
);

adminSupplierPhotoFetchRouter.get(
  "/products/import/photo-fetch/:jobId/failed",
  requireRole("owner"),
  async (req: Request, res: Response) => {
    if (!db) {
      res.status(500).json({ error: "Database is not configured" });
      return;
    }

    if (!UUID_PATTERN.test(String(req.params.jobId))) {
      res.status(400).json({ error: "A valid job id is required." });
      return;
    }

    try {
      const items = await supplierPhotoFetchJob.listFailed(
        String(req.params.jobId),
      );

      res.json({ items });
    } catch (error) {
      sendError(res, error, "Failed to load the failed photo list");
    }
  },
);
