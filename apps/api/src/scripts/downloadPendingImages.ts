import { mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { and, asc, count, eq, isNotNull, sql } from "drizzle-orm";
import { env } from "../config/env";
import { connection, db } from "../db/client";
import { productImages, products } from "../db/schema";
import { HttpError } from "../lib/adminCatalog";
import {
  deleteImageObjects,
  uploadImageObject,
} from "../lib/imagePipeline";
import { normalizeHost } from "../lib/imageDownload";
import {
  LowDiskSpaceError,
  buildProductImageRows,
  runPendingImageDownload,
  type PendingImageRepository,
  type ProductImageWriter,
} from "../lib/pendingImageDownloader";

type CliOptions = {
  dryRun: boolean;
  confirm: boolean;
  verbose: boolean;
  help: boolean;
  limit?: number;
  sku?: string;
  allowHosts: string[];
  failuresFile: string;
};

const USAGE = `Usage: node dist/scripts/downloadPendingImages.js [options]

Downloads products.pending_image_urls and creates normal product_images rows
through the existing image pipeline. Products without pending URLs, or that
already have images, are skipped.

Options:
  --dry-run              List what would be downloaded; write nothing.
  --limit N              Process at most N products.
  --sku SKU              Process one SKU only.
  --confirm              Required when NODE_ENV=production.
  --allow-host HOST      Allow this host (repeatable, comma separated).
                         Default: the hosts found in the selected URLs.
  --failures-file PATH   JSON file for URL failures.
                         Default: an os temp file.
  --verbose              Also print each saved image.
  --help                 Show this help.`;

function defaultFailuresFile(): string {
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");

  return path.join(
    tmpdir(),
    `zayn-image-download-failures-${stamp}.json`,
  );
}

function parseCli(argv: string[]): CliOptions | string {
  const options: CliOptions = {
    dryRun: false,
    confirm: false,
    verbose: false,
    help: false,
    allowHosts: [],
    failuresFile: defaultFailuresFile(),
  };

  const allowHosts = new Set<string>();

  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];

    function valueFor(name: string): string | null {
      if (argument === name) {
        const next = argv[index + 1];

        if (next === undefined) {
          return null;
        }

        index += 1;
        return next;
      }

      const prefix = `${name}=`;

      if (argument.startsWith(prefix)) {
        return argument.slice(prefix.length);
      }

      return null;
    }

    if (argument === "--help" || argument === "-h") {
      options.help = true;
      continue;
    }

    if (argument === "--dry-run") {
      options.dryRun = true;
      continue;
    }

    if (argument === "--confirm") {
      options.confirm = true;
      continue;
    }

    if (argument === "--verbose") {
      options.verbose = true;
      continue;
    }

    const limit = valueFor("--limit");

    if (limit !== null) {
      const parsed = Number(limit);

      if (!Number.isInteger(parsed) || parsed < 1) {
        return "--limit must be a positive whole number.";
      }

      options.limit = parsed;
      continue;
    }

    const sku = valueFor("--sku");

    if (sku !== null) {
      if (!sku.trim()) {
        return "--sku must not be empty.";
      }

      options.sku = sku.trim();
      continue;
    }

    const host = valueFor("--allow-host");

    if (host !== null) {
      for (const part of host.split(",")) {
        const normalized = normalizeHost(part);

        if (!normalized) {
          return "--allow-host must be a hostname, not an empty value.";
        }

        allowHosts.add(normalized);
      }

      continue;
    }

    const failuresFile = valueFor("--failures-file");

    if (failuresFile !== null) {
      if (!failuresFile.trim()) {
        return "--failures-file must not be empty.";
      }

      options.failuresFile = path.resolve(failuresFile.trim());
      continue;
    }

    return `Unknown option: ${argument}`;
  }

  options.allowHosts = [...allowHosts];

  return options;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) {
    return `${bytes} B`;
  }

  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }

  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatDuration(ms: number): string {
  if (ms < 1000) {
    return `${ms} ms`;
  }

  return `${(ms / 1000).toFixed(1)} s`;
}

function errorMessage(error: unknown): string {
  if (error instanceof Error && error.message) {
    return error.message;
  }

  return String(error);
}

function createRepository(
  database: NonNullable<typeof db>,
): PendingImageRepository {
  return {
    async listProducts({ limit, sku }) {
      const conditions = [
        isNotNull(products.pendingImageUrls),
        sql`cardinality(${products.pendingImageUrls}) > 0`,
        sql`not exists (
          select 1 from ${productImages}
          where ${productImages.productId} = ${products.id}
        )`,
      ];

      if (sku) {
        conditions.push(sql`lower(${products.sku}) = lower(${sku})`);
      }

      let query = database
        .select({
          id: products.id,
          sku: products.sku,
          name: products.name,
          pendingImageUrls: products.pendingImageUrls,
        })
        .from(products)
        .where(and(...conditions))
        .orderBy(asc(products.createdAt), asc(products.sku));

      if (limit !== undefined) {
        query = query.limit(limit) as typeof query;
      }

      const rows = await query;

      return rows.map((row) => ({
        id: row.id,
        sku: row.sku ?? "",
        name: row.name,
        pendingImageUrls: row.pendingImageUrls ?? [],
      }));
    },

    async saveImages({ productId, productName, images }) {
      return database.transaction(async (tx) => {
        const [locked] = await tx
          .select({ id: products.id })
          .from(products)
          .where(eq(products.id, productId))
          .for("update");

        if (!locked) {
          return false;
        }

        const [existing] = await tx
          .select({ value: count() })
          .from(productImages)
          .where(eq(productImages.productId, productId));

        if (Number(existing?.value ?? 0) > 0) {
          return false;
        }

        await tx
          .insert(productImages)
          .values(buildProductImageRows(productId, productName, images));

        await tx
          .update(products)
          .set({ pendingImageUrls: null })
          .where(eq(products.id, productId));

        return true;
      });
    },
  };
}

const writer: ProductImageWriter = {
  async save(productId, buffer) {
    try {
      return await uploadImageObject({
        folder: "products",
        ownerId: productId,
        buffer,
        errorMessage:
          "The downloaded photo could not be saved. Please try again.",
      });
    } catch (error) {
      if (error instanceof HttpError && error.status === 507) {
        throw new LowDiskSpaceError(error.message);
      }

      throw error;
    }
  },
  async remove(paths) {
    await deleteImageObjects(paths, "downloaded product images");
  },
};

async function runCli(): Promise<number> {
  const parsed = parseCli(process.argv.slice(2));

  if (typeof parsed === "string") {
    console.error(parsed);
    console.error(USAGE);
    return 1;
  }

  if (parsed.help) {
    console.log(USAGE);
    return 0;
  }

  if (process.env.NODE_ENV === "production" && !parsed.confirm) {
    console.error(
      "Refusing to download images in production without the --confirm flag.",
    );
    return 1;
  }

  if (!db) {
    console.error("DATABASE_URL is required.");
    return 1;
  }

  if (!env.MEDIA_DIR || !env.MEDIA_PUBLIC_BASE_URL) {
    console.error(
      "MEDIA_DIR and MEDIA_PUBLIC_BASE_URL are required.",
    );
    return 1;
  }

  console.log("Pending product image download");
  console.log(`Media directory: ${env.MEDIA_DIR}`);
  console.log(`Failures file: ${parsed.failuresFile}`);

  const summary = await runPendingImageDownload({
    repository: createRepository(db),
    writer,
    dryRun: parsed.dryRun,
    limit: parsed.limit,
    sku: parsed.sku,
    allowHosts: parsed.allowHosts,
    verbose: parsed.verbose,
    logger: (line) => console.log(line),
  });

  if (summary.failures.length > 0 && !summary.dryRun) {
    await mkdir(path.dirname(parsed.failuresFile), {
      recursive: true,
    });
    await writeFile(
      parsed.failuresFile,
      `${JSON.stringify(summary.failures, null, 2)}\n`,
      "utf8",
    );
  }

  console.log("");
  console.log("Summary");
  console.log(
    `  Products: ${summary.productsDone} done, ` +
      `${summary.productsFailed} failed, ` +
      `${summary.productsSkipped} skipped ` +
      `(${summary.productsConsidered} considered)`,
  );
  console.log(`  Images saved: ${summary.imagesSaved}`);
  console.log(`  URLs failed: ${summary.urlsFailed}`);
  console.log(`  Bytes written: ${formatBytes(summary.bytesWritten)}`);
  console.log(`  Time: ${formatDuration(summary.durationMs)}`);

  if (summary.dryRun) {
    console.log(
      `  Dry run: ${summary.urlsPlanned} URLs would be downloaded; nothing was written.`,
    );
  }

  if (summary.stopped === "low-disk") {
    console.log(
      "  Stopped early: media disk is below MEDIA_MIN_FREE_MB.",
    );
  }

  if (summary.failures.length > 0) {
    console.log("");
    console.log("Failures");

    for (const failure of summary.failures) {
      const label = failure.url.length > 8
        ? failure.url.slice(-8)
        : failure.url;
      const host = (() => {
        try {
          return new URL(failure.url).hostname;
        } catch {
          return "invalid-url";
        }
      })();

      console.log(
        `  ${failure.sku} ${host}...${label}: ${failure.reason}`,
      );
    }

    if (!summary.dryRun) {
      console.log(
        `  Full URLs (with query tokens) are in ${parsed.failuresFile}`,
      );
    }
  }

  if (
    summary.stopped !== null ||
    summary.productsFailed > 0 ||
    summary.urlsFailed > 0
  ) {
    return 1;
  }

  return 0;
}

runCli()
  .then((code) => {
    process.exitCode = code;
  })
  .catch((error) => {
    console.error(
      "Pending image download failed:",
      errorMessage(error),
    );
    process.exitCode = 1;
  })
  .finally(async () => {
    await connection?.end();
  });
