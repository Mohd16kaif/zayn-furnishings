import { createHash, randomUUID } from "node:crypto";
import { mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { DEFAULT_FOCAL_X, DEFAULT_FOCAL_Y } from "./focalPoints";
import {
  DEFAULT_MAX_ATTEMPTS,
  DEFAULT_MAX_BYTES,
  DEFAULT_REQUEST_DELAY_MS,
  DEFAULT_RETRY_DELAY_MS,
  DEFAULT_TIMEOUT_MS,
  ImageDownloadError,
  downloadImage,
  normalizeHost,
  safeUrlLabel,
  validateImageUrl,
} from "./imageDownload";
import { detectImageType, processImage } from "./imagePipeline";

export const MAX_IMAGES_PER_PRODUCT = 4;
export const DEFAULT_CONCURRENCY = 3;
const PROGRESS_EVERY = 25;

export type PendingImageProduct = {
  id: string;
  sku: string;
  name: string;
  pendingImageUrls: string[];
};

export type PendingImageRepository = {
  listProducts(options: {
    limit?: number;
    sku?: string;
  }): Promise<PendingImageProduct[]>;
  saveImages(input: {
    productId: string;
    productName: string;
    images: Array<{ path: string; url: string }>;
  }): Promise<boolean>;
};

export type ProductImageWriter = {
  save(
    productId: string,
    buffer: Buffer,
  ): Promise<{ path: string; url: string }>;
  remove(paths: string[]): Promise<void>;
};

export type PendingImageFailure = {
  sku: string;
  url: string;
  reason: string;
};

export type PendingImageTiming = {
  sku: string;
  urlLabel: string;
  bytes: number;
  durationMs: number;
};

export type PendingImageRunSummary = {
  dryRun: boolean;
  productsConsidered: number;
  productsDone: number;
  productsFailed: number;
  productsSkipped: number;
  imagesSaved: number;
  bytesWritten: number;
  urlsFailed: number;
  urlsPlanned: number;
  failures: PendingImageFailure[];
  timings: PendingImageTiming[];
  stopped: "low-disk" | null;
  durationMs: number;
};

export type PendingImageRunOptions = {
  repository: PendingImageRepository;
  writer: ProductImageWriter;
  dryRun?: boolean;
  limit?: number;
  sku?: string;
  allowHosts?: readonly string[];
  concurrency?: number;
  timeoutMs?: number;
  maxBytes?: number;
  maxAttempts?: number;
  retryDelayMs?: number;
  delayMs?: number;
  logger?: (line: string) => void;
  verbose?: boolean;
  cacheRootDir?: string;
  transport?: {
    allowHttpForTests?: boolean;
    allowPrivateAddressesForTests?: boolean;
  };
};

export class LowDiskSpaceError extends Error {
  constructor(message = "Media disk is below MEDIA_MIN_FREE_MB.") {
    super(message);
    this.name = "LowDiskSpaceError";
  }
}

export function buildProductImageRows(
  productId: string,
  productName: string,
  images: Array<{ path: string; url: string }>,
): Array<{
  productId: string;
  url: string;
  storagePath: string;
  altText: string;
  focalX: number;
  focalY: number;
  sortOrder: number;
}> {
  return images.map((image, index) => ({
    productId,
    url: image.url,
    storagePath: image.path,
    altText: productName,
    focalX: DEFAULT_FOCAL_X,
    focalY: DEFAULT_FOCAL_Y,
    sortOrder: index,
  }));
}

export function collectHosts(urls: readonly string[]): string[] {
  const hosts = new Set<string>();

  for (const raw of urls) {
    try {
      const parsed = new URL(raw);
      const host = normalizeHost(parsed.hostname);

      if (host) {
        hosts.add(host);
      }
    } catch {
      // Invalid URLs are reported when the product is processed.
    }
  }

  return [...hosts].sort();
}

class UrlImageCache {
  private readonly rootDir: string;
  private readonly inFlight = new Map<string, Promise<Buffer>>();
  private directory: string | null = null;
  private directoryPromise: Promise<string | null> | null = null;

  constructor(rootDir: string) {
    this.rootDir = rootDir;
  }

  private ensureDirectory(): Promise<string | null> {
    if (!this.directoryPromise) {
      this.directoryPromise = mkdtemp(
        path.join(this.rootDir, "zayn-image-cache-"),
      )
        .then((directory) => {
          this.directory = directory;
          return directory;
        })
        .catch(() => null);
    }

    return this.directoryPromise;
  }

  private fileFor(url: string): string {
    const key = createHash("sha256").update(url).digest("hex");

    return path.join(this.directory ?? this.rootDir, `${key}.webp`);
  }

  async load(
    url: string,
    loader: () => Promise<Buffer>,
  ): Promise<Buffer> {
    const existing = this.inFlight.get(url);

    if (existing) {
      return existing;
    }

    const promise = (async () => {
      const directory = await this.ensureDirectory();

      if (directory) {
        const file = this.fileFor(url);

        try {
          return await readFile(file);
        } catch {
          // Cache miss.
        }
      }

      const processed = await loader();

      if (directory) {
        const file = this.fileFor(url);
        const temporary = path.join(
          directory,
          `.${randomUUID()}.tmp`,
        );

        try {
          await writeFile(temporary, processed, { mode: 0o600 });
          await rename(temporary, file);
        } catch {
          await rm(temporary, { force: true }).catch(() => undefined);
        }
      }

      return processed;
    })().finally(() => {
      this.inFlight.delete(url);
    });

    this.inFlight.set(url, promise);

    return promise;
  }

  async cleanup(): Promise<void> {
    if (this.directory) {
      await rm(this.directory, {
        recursive: true,
        force: true,
      }).catch(() => undefined);
    }
  }
}

function errorMessage(error: unknown): string {
  if (error instanceof Error && error.message) {
    return error.message;
  }

  return String(error);
}

type ProductOutcome = {
  done: boolean;
  images: number;
  bytes: number;
  failures: PendingImageFailure[];
  timings: PendingImageTiming[];
  lowDisk: boolean;
};

async function processProduct(
  product: PendingImageProduct,
  allowHosts: ReadonlySet<string>,
  options: Required<
    Pick<
      PendingImageRunOptions,
      | "concurrency"
      | "timeoutMs"
      | "maxBytes"
      | "maxAttempts"
      | "retryDelayMs"
      | "delayMs"
    >
  > &
    Pick<PendingImageRunOptions, "verbose" | "transport">,
  writer: ProductImageWriter,
  repository: PendingImageRepository,
  cache: UrlImageCache,
  logger: (line: string) => void,
): Promise<ProductOutcome> {
  const urls = product.pendingImageUrls.filter(
    (url) => typeof url === "string" && url.trim().length > 0,
  );
  const outcome: ProductOutcome = {
    done: false,
    images: 0,
    bytes: 0,
    failures: [],
    timings: [],
    lowDisk: false,
  };

  if (urls.length === 0) {
    return outcome;
  }

  if (urls.length > MAX_IMAGES_PER_PRODUCT) {
    outcome.failures.push({
      sku: product.sku,
      url: urls[0],
      reason: `product has ${urls.length} pending URLs; the maximum is ${MAX_IMAGES_PER_PRODUCT}`,
    });
    return outcome;
  }

  const saved: Array<{ path: string; url: string }> = [];
  const seenBytes = new Set<string>();
  const downloadOptions = {
    allowHosts,
    timeoutMs: options.timeoutMs,
    maxBytes: options.maxBytes,
    maxAttempts: options.maxAttempts,
    retryDelayMs: options.retryDelayMs,
    delayMs: options.delayMs,
    allowHttpForTests:
      options.transport?.allowHttpForTests === true,
    allowPrivateAddressesForTests:
      options.transport?.allowPrivateAddressesForTests === true,
  };

  try {
    for (const rawUrl of urls) {
      const startedAt = Date.now();
      let processed: Buffer;

      try {
        processed = await cache.load(rawUrl, async () => {
          const bytes = await downloadImage(rawUrl, downloadOptions);

          if (!detectImageType(bytes)) {
            throw new ImageDownloadError(
              "content is not a JPG, PNG or WebP image",
              { retryable: false },
            );
          }

          try {
            return await processImage(bytes);
          } catch {
            throw new ImageDownloadError(
              "image could not be decoded",
              { retryable: false },
            );
          }
        });
      } catch (error) {
        outcome.failures.push({
          sku: product.sku,
          url: rawUrl,
          reason: errorMessage(error),
        });
        break;
      }

      const hash = createHash("sha256")
        .update(processed)
        .digest("hex");

      if (seenBytes.has(hash)) {
        logger(
          `Skip duplicate image for ${product.sku} ${safeUrlLabel(rawUrl)}`,
        );
        continue;
      }

      seenBytes.add(hash);

      try {
        const stored = await writer.save(product.id, processed);
        saved.push(stored);
        outcome.images += 1;
        outcome.bytes += processed.length;
        outcome.timings.push({
          sku: product.sku,
          urlLabel: safeUrlLabel(rawUrl),
          bytes: processed.length,
          durationMs: Date.now() - startedAt,
        });

        if (options.verbose) {
          logger(
            `Saved ${product.sku} ${safeUrlLabel(rawUrl)} ` +
              `${processed.length} bytes in ` +
              `${Date.now() - startedAt} ms`,
          );
        }
      } catch (error) {
        if (error instanceof LowDiskSpaceError) {
          outcome.failures.push({
            sku: product.sku,
            url: rawUrl,
            reason: "stopped: media disk is below MEDIA_MIN_FREE_MB",
          });
          outcome.lowDisk = true;
          break;
        }

        outcome.failures.push({
          sku: product.sku,
          url: rawUrl,
          reason: `save failed: ${errorMessage(error)}`,
        });
        break;
      }
    }

    if (!outcome.lowDisk && outcome.failures.length === 0 && saved.length > 0) {
      const stored = await repository.saveImages({
        productId: product.id,
        productName: product.name,
        images: saved,
      });

      if (stored) {
        outcome.done = true;

        return outcome;
      }

      outcome.failures.push({
        sku: product.sku,
        url: urls[0],
        reason: "product already has images; skipped",
      });
    }
  } catch (error) {
    outcome.failures.push({
      sku: product.sku,
      url: urls[0],
      reason: errorMessage(error),
    });
  }

  if (saved.length > 0) {
    await writer.remove(saved.map((image) => image.path)).catch(
      (error: unknown) => {
        logger(
          `Could not clean up images for ${product.sku}: ${errorMessage(error)}`,
        );
      },
    );
  }

  outcome.images = 0;
  outcome.bytes = 0;
  outcome.timings = [];

  return outcome;
}

export async function runPendingImageDownload(
  options: PendingImageRunOptions,
): Promise<PendingImageRunSummary> {
  const startedAt = Date.now();
  const logger = options.logger ?? (() => undefined);
  const dryRun = options.dryRun === true;
  const candidates = await options.repository.listProducts({
    limit: options.limit,
    sku: options.sku,
  });

  const pendingUrls = candidates.flatMap(
    (product) => product.pendingImageUrls ?? [],
  );

  const explicitHosts = (options.allowHosts ?? [])
    .map(normalizeHost)
    .filter(Boolean);
  const allowHosts = new Set(
    explicitHosts.length > 0
      ? explicitHosts
      : collectHosts(pendingUrls),
  );

  const summary: PendingImageRunSummary = {
    dryRun,
    productsConsidered: candidates.length,
    productsDone: 0,
    productsFailed: 0,
    productsSkipped: 0,
    imagesSaved: 0,
    bytesWritten: 0,
    urlsFailed: 0,
    urlsPlanned: 0,
    failures: [],
    timings: [],
    stopped: null,
    durationMs: 0,
  };

  logger(`Products: ${candidates.length}`);
  logger(`Pending URLs: ${pendingUrls.length}`);
  logger(
    `Allowed hosts: ${[...allowHosts].sort().join(", ") || "(none)"}`,
  );
  logger(
    `Mode: ${
      dryRun
        ? "dry-run (nothing will be written)"
        : `live (concurrency ${Math.min(
            options.concurrency ?? DEFAULT_CONCURRENCY,
            Math.max(candidates.length, 1),
          )})`
    }`,
  );

  if (dryRun) {
    for (const product of candidates) {
      const urls = (product.pendingImageUrls ?? []).filter(Boolean);

      if (urls.length > MAX_IMAGES_PER_PRODUCT) {
        summary.urlsFailed += 1;
        logger(
          `Would fail ${product.sku}: ${urls.length} pending URLs (max ${MAX_IMAGES_PER_PRODUCT})`,
        );
        continue;
      }

      for (const url of urls) {
        try {
          validateImageUrl(url, {
            allowHosts,
            allowHttpForTests:
              options.transport?.allowHttpForTests === true,
            allowPrivateAddressesForTests:
              options.transport?.allowPrivateAddressesForTests === true,
          });
          summary.urlsPlanned += 1;
          logger(`Would download ${product.sku} ${safeUrlLabel(url)}`);
        } catch (error) {
          summary.urlsFailed += 1;
          summary.failures.push({
            sku: product.sku,
            url,
            reason: errorMessage(error),
          });
          logger(
            `Would fail ${product.sku} ${safeUrlLabel(url)}: ${errorMessage(error)}`,
          );
        }
      }
    }

    summary.durationMs = Date.now() - startedAt;

    return summary;
  }

  const resolvedOptions = {
    concurrency: Math.max(
      1,
      options.concurrency ?? DEFAULT_CONCURRENCY,
    ),
    timeoutMs: options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    maxBytes: options.maxBytes ?? DEFAULT_MAX_BYTES,
    maxAttempts: options.maxAttempts ?? DEFAULT_MAX_ATTEMPTS,
    retryDelayMs:
      options.retryDelayMs ?? DEFAULT_RETRY_DELAY_MS,
    delayMs: options.delayMs ?? DEFAULT_REQUEST_DELAY_MS,
    verbose: options.verbose === true,
    transport: options.transport,
  };

  const cache = new UrlImageCache(options.cacheRootDir ?? tmpdir());
  const queue = candidates;
  let nextIndex = 0;
  let completed = 0;

  async function worker(): Promise<void> {
    while (summary.stopped === null) {
      const index = nextIndex;
      nextIndex += 1;

      if (index >= queue.length) {
        return;
      }

      const outcome = await processProduct(
        queue[index],
        allowHosts,
        resolvedOptions,
        options.writer,
        options.repository,
        cache,
        logger,
      );

      summary.failures.push(...outcome.failures);
      summary.urlsFailed += outcome.failures.length;
      summary.timings.push(...outcome.timings);
      summary.imagesSaved += outcome.images;
      summary.bytesWritten += outcome.bytes;

      if (outcome.done) {
        summary.productsDone += 1;
      } else if (outcome.lowDisk) {
        summary.stopped = "low-disk";
        summary.productsFailed += 1;
      } else if (outcome.failures.length > 0) {
        summary.productsFailed += 1;
      } else {
        summary.productsSkipped += 1;
      }

      completed += 1;

      if (completed % PROGRESS_EVERY === 0) {
        logger(
          `Progress: ${completed}/${queue.length} products ` +
            `(${summary.imagesSaved} images saved)`,
        );
      }

      const failure = outcome.failures[0];

      if (failure && !outcome.done) {
        logger(
          `FAILED ${failure.sku} ${safeUrlLabel(failure.url)}: ${failure.reason}`,
        );
      }
    }
  }

  const workerCount = Math.min(
    resolvedOptions.concurrency,
    Math.max(queue.length, 1),
  );

  try {
    await Promise.all(
      Array.from({ length: workerCount }, () => worker()),
    );
  } finally {
    await cache.cleanup();
  }

  summary.durationMs = Date.now() - startedAt;

  return summary;
}
