export const WISHLIST_STORAGE_KEY = "zf-wishlist";
export const WISHLIST_MAX_ITEMS = 100;

export type WishlistStorage = {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
};

/**
 * Keeps only string ids, trims them, removes duplicates and caps the list.
 * Anything that is not an array of strings becomes an empty list.
 */
export function normalizeWishlistIds(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return [];
  }

  const ids: string[] = [];

  for (const item of value) {
    if (typeof item !== "string") {
      continue;
    }

    const id = item.trim();

    if (!id || ids.includes(id)) {
      continue;
    }

    ids.push(id);

    if (ids.length >= WISHLIST_MAX_ITEMS) {
      break;
    }
  }

  return ids;
}

export function parseWishlistValue(value: string | null): string[] {
  if (!value) {
    return [];
  }

  try {
    return normalizeWishlistIds(JSON.parse(value));
  } catch {
    return [];
  }
}

export function readWishlist(
  storage: WishlistStorage | null | undefined,
): string[] {
  if (!storage) {
    return [];
  }

  try {
    return parseWishlistValue(storage.getItem(WISHLIST_STORAGE_KEY));
  } catch {
    return [];
  }
}

export function writeWishlist(
  storage: WishlistStorage | null | undefined,
  ids: readonly string[],
): string[] {
  const normalized = normalizeWishlistIds(ids);

  if (!storage) {
    return normalized;
  }

  try {
    storage.setItem(
      WISHLIST_STORAGE_KEY,
      JSON.stringify(normalized),
    );
  } catch {
    // Storage can be full or blocked; the in-memory result still applies.
  }

  return normalized;
}

/** Newest first; adding past the cap keeps the newest 100 ids. */
export function toggleWishlistId(
  ids: readonly string[],
  id: string,
): string[] {
  const normalized = normalizeWishlistIds(ids);

  if (normalized.includes(id)) {
    return normalized.filter((entry) => entry !== id);
  }

  return normalizeWishlistIds([id, ...normalized]);
}

export function removeWishlistIds(
  ids: readonly string[],
  removeIds: readonly string[],
): string[] {
  const removed = new Set(removeIds);

  return normalizeWishlistIds(ids).filter((id) => !removed.has(id));
}
