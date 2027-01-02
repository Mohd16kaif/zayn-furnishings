import { createHash } from "node:crypto";
import { MAX_IMAGES_PER_PRODUCT } from "./productImageAttach";
import {
  checkSupplierPageModel,
  resolveProviderForPageUrl,
  unsupportedPageUrlReason,
  validateSupplierImageUrl,
  type SupplierPhotoProvider,
} from "./supplierPhotoProviders";

export const PHOTO_FETCH_PAUSE_MIN_MS = 2_000;
export const PHOTO_FETCH_PAUSE_MAX_MS = 3_000;

export type PhotoFetchJobRow = {
  id: string;
  fillDescription: boolean;
  cancelRequested: boolean;
  status: string;
};

export type PhotoFetchItemRow = {
  id: string;
  jobId: string;
  position: number;
  sku: string;
  productPageUrl: string | null;
};

export type PhotoFetchTarget = {
  productId: string;
  productName: string;
  description: string | null;
  imageCount: number;
};

export type PhotoFetchAttachResult = {
  status: "attached" | "has_photos" | "not_found";
  imagesAdded: number;
  descriptionFilled: boolean;
};

export type PhotoFetchItemStatus =
  | "pending"
  | "processing"
  | "done"
  | "skipped"
  | "already_done"
  | "failed";

export type SupplierPageBreadcrumbData = {
  titleLines: string[];
  breadcrumbLines: string[];
  breadcrumbTrail: string[];
};

export type PhotoFetchItemOutcome = {
  status: "done" | "skipped" | "failed";
  reason: string | null;
  imagesAdded: number;
  descriptionFilled: boolean;
};

export type PhotoFetchRepository = {
  getJob(jobId: string): Promise<PhotoFetchJobRow | null>;
  recoverProcessingItems(jobId: string): Promise<void>;
  claimNextItem(jobId: string): Promise<PhotoFetchItemRow | null>;
  hasPendingItems(jobId: string): Promise<boolean>;
  isCancelRequested(jobId: string): Promise<boolean>;
  updateItemResult(input: {
    itemId: string;
    status: PhotoFetchItemOutcome["status"];
    reason: string | null;
    imagesAdded: number;
    descriptionFilled: boolean;
  }): Promise<void>;
  skipRemainingItems(jobId: string, reason: string): Promise<void>;
  finishJob(
    jobId: string,
    status: "completed" | "cancelled" | "failed",
    lastError: string | null,
  ): Promise<void>;
  findTarget(sku: string): Promise<PhotoFetchTarget | null>;
  attachImages(input: {
    productId: string;
    productName: string;
    images: Array<{ path: string; url: string }>;
    fillDescription: boolean;
    description: string | null;
  }): Promise<PhotoFetchAttachResult>;
  saveBreadcrumb?(
    pageUrl: string,
    breadcrumb: SupplierPageBreadcrumbData,
  ): Promise<void>;
};

export type PhotoFetchImageWriter = {
  save(
    productId: string,
    buffer: Buffer,
  ): Promise<{ path: string; url: string }>;
  remove(paths: string[]): Promise<void>;
};

export type PhotoFetchPageResult = {
  finalUrl: string;
  html: string;
};

export type PhotoFetchRunnerDeps = {
  repository: PhotoFetchRepository;
  writer: PhotoFetchImageWriter;
  fetchPage: (
    url: string,
    provider: SupplierPhotoProvider,
  ) => Promise<PhotoFetchPageResult>;
  downloadImage: (
    url: string,
    options: { allowHosts: ReadonlySet<string> },
  ) => Promise<Buffer>;
  detectImageType: (buffer: Buffer) => unknown;
  processImage: (buffer: Buffer) => Promise<Buffer>;
  sleep: (ms: number) => Promise<void>;
  random: () => number;
  logger?: (line: string) => void;
};

function errorMessage(error: unknown): string {
  return error instanceof Error && error.message
    ? error.message
    : String(error);
}

function failed(reason: string): PhotoFetchItemOutcome {
  return {
    status: "failed",
    reason,
    imagesAdded: 0,
    descriptionFilled: false,
  };
}

function skipped(reason: string): PhotoFetchItemOutcome {
  return {
    status: "skipped",
    reason,
    imagesAdded: 0,
    descriptionFilled: false,
  };
}

async function processPhotoFetchItem(
  item: PhotoFetchItemRow,
  fillDescription: boolean,
  deps: PhotoFetchRunnerDeps,
): Promise<PhotoFetchItemOutcome> {
  const target = await deps.repository.findTarget(item.sku);

  if (!target) {
    return failed("No product matches this SKU.");
  }

  const needsDescription =
    fillDescription && !(target.description ?? "").trim();

  if (target.imageCount > 0 && !needsDescription) {
    return skipped("Product already has photos.");
  }

  const pageUrl = (item.productPageUrl ?? "").trim();

  if (!pageUrl) {
    return failed("No product page URL.");
  }

  const provider = resolveProviderForPageUrl(pageUrl);

  if (!provider) {
    return failed(unsupportedPageUrlReason());
  }

  let page: PhotoFetchPageResult;

  try {
    page = await deps.fetchPage(pageUrl, provider);
  } catch (error) {
    return failed(errorMessage(error));
  }

  const parsed = provider.parseProductPage(page.html, page.finalUrl);

  if (parsed.blockedReason) {
    return failed(parsed.blockedReason);
  }

  const modelCheck = checkSupplierPageModel(parsed, item.sku);

  if (!modelCheck.ok) {
    return failed(modelCheck.reason);
  }

  await deps.repository.saveBreadcrumb?.(pageUrl, {
    titleLines: parsed.titleLines,
    breadcrumbLines: parsed.breadcrumbLines,
    breadcrumbTrail: parsed.breadcrumbTrail,
  });

  const uploaded: Array<{ path: string; url: string }> = [];

  if (target.imageCount === 0) {
    if (parsed.galleryImageCandidates.length === 0) {
      return failed("No photos were found in the main product gallery.");
    }

    const seenUrls = new Set<string>();
    const seenHashes = new Set<string>();
    const allowHosts = new Set(provider.imageHosts);

    for (const urls of parsed.galleryImageCandidates) {
      if (uploaded.length >= MAX_IMAGES_PER_PRODUCT) {
        break;
      }

      for (const rawUrl of urls) {
        if (uploaded.length >= MAX_IMAGES_PER_PRODUCT) {
          break;
        }

        const allowed = validateSupplierImageUrl(rawUrl, provider);

        if (!allowed || seenUrls.has(allowed.href)) {
          continue;
        }

        seenUrls.add(allowed.href);

        let bytes: Buffer;

        try {
          bytes = await deps.downloadImage(allowed.href, { allowHosts });
        } catch {
          continue;
        }

        if (!deps.detectImageType(bytes)) {
          continue;
        }

        let processed: Buffer;

        try {
          processed = await deps.processImage(bytes);
        } catch {
          continue;
        }

        const hash = createHash("sha256").update(processed).digest("hex");

        if (seenHashes.has(hash)) {
          continue;
        }

        seenHashes.add(hash);

        try {
          uploaded.push(await deps.writer.save(target.productId, processed));
        } catch (error) {
          await deps.writer
            .remove(uploaded.map((image) => image.path))
            .catch(() => undefined);

          return failed(`Could not save the photo: ${errorMessage(error)}`);
        }

        break;
      }
    }

    if (uploaded.length === 0) {
      return failed("No full-size product photos were found.");
    }
  }

  const description = fillDescription
    ? parsed.description?.trim().slice(0, 5000) || null
    : null;

  if (target.imageCount > 0 && needsDescription && !description) {
    return skipped("No description was found on the product page.");
  }

  let attachResult: PhotoFetchAttachResult;

  try {
    attachResult = await deps.repository.attachImages({
      productId: target.productId,
      productName: target.productName,
      images: uploaded,
      fillDescription,
      description,
    });
  } catch (error) {
    await deps.writer
      .remove(uploaded.map((image) => image.path))
      .catch(() => undefined);

    return failed(`Could not attach the photos: ${errorMessage(error)}`);
  }

  if (attachResult.status !== "attached") {
    await deps.writer
      .remove(uploaded.map((image) => image.path))
      .catch(() => undefined);

    return attachResult.status === "has_photos"
      ? skipped("Product already has photos.")
      : failed("Product no longer exists.");
  }

  return {
    status: "done",
    reason: null,
    imagesAdded: attachResult.imagesAdded,
    descriptionFilled: attachResult.descriptionFilled,
  };
}

export async function waitDuringPause(
  ms: number,
  sleep: (ms: number) => Promise<void>,
  isCancelled: () => Promise<boolean>,
): Promise<boolean> {
  let remaining = Math.max(0, Math.round(ms));

  while (remaining > 0) {
    const step = Math.min(250, remaining);

    await sleep(step);
    remaining -= step;

    if (await isCancelled()) {
      return true;
    }
  }

  return false;
}

export type PhotoFetchRunSummary = {
  status: "completed" | "cancelled" | "failed";
  processed: number;
  done: number;
  skipped: number;
  failed: number;
  imagesAdded: number;
};

export async function runSupplierPhotoFetchJob(
  jobId: string,
  deps: PhotoFetchRunnerDeps,
): Promise<PhotoFetchRunSummary | null> {
  const logger = deps.logger ?? (() => undefined);
  const job = await deps.repository.getJob(jobId);

  if (!job) {
    return null;
  }

  const summary: PhotoFetchRunSummary = {
    status: "completed",
    processed: 0,
    done: 0,
    skipped: 0,
    failed: 0,
    imagesAdded: 0,
  };
  const finish = async (
    status: PhotoFetchRunSummary["status"],
    lastError: string | null,
  ): Promise<PhotoFetchRunSummary> => {
    summary.status = status;
    await deps.repository.finishJob(jobId, status, lastError);
    return summary;
  };

  try {
    await deps.repository.recoverProcessingItems(jobId);

    if (await deps.repository.isCancelRequested(jobId)) {
      await deps.repository.skipRemainingItems(jobId, "Cancelled");
      return finish("cancelled", null);
    }

    while (true) {
      if (await deps.repository.isCancelRequested(jobId)) {
        await deps.repository.skipRemainingItems(jobId, "Cancelled");
        return finish("cancelled", null);
      }

      const item = await deps.repository.claimNextItem(jobId);

      if (!item) {
        break;
      }

      let outcome: PhotoFetchItemOutcome;

      try {
        outcome = await processPhotoFetchItem(
          item,
          job.fillDescription,
          deps,
        );
      } catch (error) {
        outcome = failed(`Unexpected error: ${errorMessage(error)}`);
      }

      await deps.repository.updateItemResult({
        itemId: item.id,
        status: outcome.status,
        reason: outcome.reason,
        imagesAdded: outcome.imagesAdded,
        descriptionFilled: outcome.descriptionFilled,
      });

      summary.processed += 1;
      summary[outcome.status] += 1;
      summary.imagesAdded += outcome.imagesAdded;
      logger(
        `[${item.position + 1}] ${item.sku}: ${outcome.status}${
          outcome.reason ? ` - ${outcome.reason}` : ""
        }`,
      );

      if (await deps.repository.isCancelRequested(jobId)) {
        await deps.repository.skipRemainingItems(jobId, "Cancelled");
        return finish("cancelled", null);
      }

      if (await deps.repository.hasPendingItems(jobId)) {
        const pauseMs =
          PHOTO_FETCH_PAUSE_MIN_MS +
          Math.floor(
            deps.random() *
              (PHOTO_FETCH_PAUSE_MAX_MS - PHOTO_FETCH_PAUSE_MIN_MS + 1),
          );
        const cancelled = await waitDuringPause(
          pauseMs,
          deps.sleep,
          () => deps.repository.isCancelRequested(jobId),
        );

        if (cancelled) {
          await deps.repository.skipRemainingItems(jobId, "Cancelled");
          return finish("cancelled", null);
        }
      }
    }

    return finish("completed", null);
  } catch (error) {
    const message = errorMessage(error);

    logger(`Job failed: ${message}`);

    try {
      return await finish("failed", message);
    } catch {
      return { ...summary, status: "failed" };
    }
  }
}
