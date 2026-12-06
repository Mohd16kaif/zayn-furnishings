import { asc, inArray } from "drizzle-orm";
import { productImages } from "../db/schema";
import type { Executor } from "./adminCatalog";
import { DEFAULT_FOCAL_X, DEFAULT_FOCAL_Y } from "./focalPoints";
import { resolveMediaUrl } from "./mediaUrls";

export type PrimaryProductImage = {
  url: string;
  focalX: number;
  focalY: number;
};

export async function primaryImagesByProduct(
  executor: Executor,
  productIds: string[],
): Promise<Map<string, PrimaryProductImage>> {
  const result = new Map<string, PrimaryProductImage>();

  if (productIds.length === 0) {
    return result;
  }

  const rows = await executor
    .select({
      productId: productImages.productId,
      url: productImages.url,
      storagePath: productImages.storagePath,
      focalX: productImages.focalX,
      focalY: productImages.focalY,
    })
    .from(productImages)
    .where(inArray(productImages.productId, productIds))
    .orderBy(asc(productImages.sortOrder), asc(productImages.createdAt));

  for (const row of rows) {
    if (!result.has(row.productId)) {
      result.set(row.productId, {
        url: resolveMediaUrl(row.storagePath, row.url) ?? row.url,
        focalX: row.focalX ?? DEFAULT_FOCAL_X,
        focalY: row.focalY ?? DEFAULT_FOCAL_Y,
      });
    }
  }

  return result;
}
