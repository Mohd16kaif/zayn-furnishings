export type BulkPhotoBatchableItem = {
  productId: string | null;
  slot: number | null;
  filename: string;
  index: number;
};

export const BULK_PHOTO_BATCH_SIZE = 5;

export function sortBulkPhotoItems<T extends BulkPhotoBatchableItem>(
  items: readonly T[],
): T[] {
  return [...items].sort((left, right) => {
    const leftProduct = left.productId ?? "";
    const rightProduct = right.productId ?? "";

    if (leftProduct !== rightProduct) {
      return leftProduct.localeCompare(rightProduct);
    }

    const leftSlot = left.slot ?? -1;
    const rightSlot = right.slot ?? -1;

    if (leftSlot !== rightSlot) {
      return leftSlot - rightSlot;
    }

    const nameCompare = left.filename.localeCompare(right.filename, undefined, {
      sensitivity: "base",
    });

    return nameCompare || left.index - right.index;
  });
}

export function buildBulkPhotoBatches<T extends BulkPhotoBatchableItem>(
  items: readonly T[],
  batchSize = BULK_PHOTO_BATCH_SIZE,
): T[][] {
  const safeSize = Math.max(1, Math.floor(batchSize));
  const sorted = sortBulkPhotoItems(items);
  const batches: T[][] = [];

  for (let start = 0; start < sorted.length; start += safeSize) {
    batches.push(sorted.slice(start, start + safeSize));
  }

  return batches;
}
