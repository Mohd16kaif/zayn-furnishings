import { count, inArray, sql } from "drizzle-orm";
import { productImages, products } from "../db/schema";
import type { Executor } from "./adminCatalog";
import { parseBulkPhotoFilename } from "./bulkPhotoNames";
import { MAX_IMAGE_BYTES } from "./imagePipeline";
import { MAX_IMAGES_PER_PRODUCT } from "./productImageAttach";

export type BulkPhotoUnmatchedReason =
  | "unsupported_type"
  | "too_large"
  | "no_product"
  | "full";

export type BulkPhotoPreviewFile = {
  filename: string;
  status: "matched" | "unmatched";
  reason: BulkPhotoUnmatchedReason | null;
  message: string | null;
  product_id: string | null;
  product_name: string | null;
  product_sku: string | null;
  slot: number | null;
  existing_images: number | null;
};

export type BulkPhotoPreview = {
  files: BulkPhotoPreviewFile[];
  matched_count: number;
  unmatched_count: number;
  max_images: number;
};

export type BulkPhotoPreviewInput = {
  filename: string;
  size?: number | null;
};

type Candidate = {
  index: number;
  originalFilename: string;
  parsed: ReturnType<typeof parseBulkPhotoFilename>;
  product: { id: string; name: string; sku: string | null } | null;
  slot: number | null;
  existingImages: number | null;
  matched: boolean;
  reason: BulkPhotoUnmatchedReason | null;
  message: string | null;
};

function unmatched(
  candidate: Candidate,
  reason: BulkPhotoUnmatchedReason,
  message: string,
): void {
  candidate.matched = false;
  candidate.reason = reason;
  candidate.message = message;
}

export async function previewBulkPhotos(
  executor: Executor,
  files: BulkPhotoPreviewInput[],
): Promise<BulkPhotoPreview> {
  const candidates: Candidate[] = files.map((file, index) => {
    const parsed = parseBulkPhotoFilename(file.filename);
    const candidate: Candidate = {
      index,
      originalFilename: file.filename,
      parsed,
      product: null,
      slot: parsed?.slot ?? null,
      existingImages: null,
      matched: false,
      reason: null,
      message: null,
    };

    if (!parsed) {
      unmatched(
        candidate,
        "unsupported_type",
        "Use a JPG, PNG, or WebP photo named by SKU.",
      );
      return candidate;
    }

    if (
      file.size !== undefined &&
      file.size !== null &&
      file.size > MAX_IMAGE_BYTES
    ) {
      unmatched(candidate, "too_large", "This photo is larger than 8 MB.");
      return candidate;
    }

    candidate.matched = true;
    return candidate;
  });

  const skuCandidates = new Set<string>();

  for (const candidate of candidates) {
    if (!candidate.parsed || !candidate.matched) {
      continue;
    }

    skuCandidates.add(candidate.parsed.exactSku.toLowerCase());

    if (candidate.parsed.baseSku) {
      skuCandidates.add(candidate.parsed.baseSku.toLowerCase());
    }
  }

  if (skuCandidates.size > 0) {
    const rows = await executor
      .select({
        id: products.id,
        name: products.name,
        sku: products.sku,
      })
      .from(products)
      .where(
        inArray(
          sql`lower(btrim(${products.sku}))`,
          [...skuCandidates],
        ),
      );
    const productBySku = new Map<
      string,
      { id: string; name: string; sku: string | null }
    >();

    for (const row of rows) {
      if (!row.sku) {
        continue;
      }

      const key = row.sku.trim().toLowerCase();

      if (key && !productBySku.has(key)) {
        productBySku.set(key, row);
      }
    }

    for (const candidate of candidates) {
      if (!candidate.parsed || !candidate.matched) {
        continue;
      }

      const { parsed } = candidate;
      const exact = productBySku.get(parsed.exactSku.toLowerCase());

      if (exact) {
        candidate.product = exact;
        candidate.slot = null;
        candidate.matched = true;
        continue;
      }

      if (parsed.baseSku && parsed.slot !== null) {
        const base = productBySku.get(parsed.baseSku.toLowerCase());

        if (base) {
          candidate.product = base;
          candidate.slot = parsed.slot;
          candidate.matched = true;
          continue;
        }
      }

      unmatched(
        candidate,
        "no_product",
        `No product matches SKU "${parsed.baseSku ?? parsed.exactSku}".`,
      );
    }
  }

  const matchedProductIds = [
    ...new Set(
      candidates
        .filter((candidate) => candidate.matched && candidate.product)
        .map((candidate) => candidate.product!.id),
    ),
  ];
  const existingByProduct = new Map<string, number>();

  if (matchedProductIds.length > 0) {
    const countRows = await executor
      .select({
        productId: productImages.productId,
        value: count(),
      })
      .from(productImages)
      .where(inArray(productImages.productId, matchedProductIds))
      .groupBy(productImages.productId);

    for (const row of countRows) {
      existingByProduct.set(row.productId, Number(row.value ?? 0));
    }
  }

  const byProduct = new Map<string, Candidate[]>();

  for (const candidate of candidates) {
    if (!candidate.matched || !candidate.product) {
      continue;
    }

    const list = byProduct.get(candidate.product.id) ?? [];
    list.push(candidate);
    byProduct.set(candidate.product.id, list);
  }

  for (const [productId, list] of byProduct) {
    const existing = existingByProduct.get(productId) ?? 0;
    const remaining = Math.max(
      0,
      MAX_IMAGES_PER_PRODUCT - existing,
    );

    list.sort((left, right) => {
      const leftSlot = left.slot ?? -1;
      const rightSlot = right.slot ?? -1;

      if (leftSlot !== rightSlot) {
        return leftSlot - rightSlot;
      }

      const nameCompare = (
        left.parsed?.filename ?? left.originalFilename
      ).localeCompare(
        right.parsed?.filename ?? right.originalFilename,
        undefined,
        { sensitivity: "base" },
      );

      return nameCompare || left.index - right.index;
    });

    let used = 0;

    for (const candidate of list) {
      candidate.existingImages = existing;

      if (used < remaining) {
        used += 1;
        continue;
      }

      unmatched(
        candidate,
        "full",
        remaining === 0
          ? `This product already has ${MAX_IMAGES_PER_PRODUCT} photos.`
          : `Only ${remaining} photo slot${
              remaining === 1 ? "" : "s"
            } left for this product.`,
      );
    }
  }

  const results = candidates.map((candidate) => ({
    filename: candidate.originalFilename,
    status: candidate.matched
      ? ("matched" as const)
      : ("unmatched" as const),
    reason: candidate.matched ? null : candidate.reason,
    message: candidate.matched ? null : candidate.message,
    product_id: candidate.product?.id ?? null,
    product_name: candidate.product?.name ?? null,
    product_sku: candidate.product?.sku ?? null,
    slot: candidate.slot,
    existing_images: candidate.existingImages,
  }));
  const matchedCount = results.filter(
    (result) => result.status === "matched",
  ).length;

  return {
    files: results,
    matched_count: matchedCount,
    unmatched_count: results.length - matchedCount,
    max_images: MAX_IMAGES_PER_PRODUCT,
  };
}
