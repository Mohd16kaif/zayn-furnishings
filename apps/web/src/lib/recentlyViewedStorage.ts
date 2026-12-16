export const RECENTLY_VIEWED_STORAGE_KEY = "zf-recently-viewed";
export const RECENTLY_VIEWED_MAX_ITEMS = 12;

export type RecentlyViewedStorage = {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
};

export function normalizeRecentlyViewedIds(value: unknown): string[] {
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

    if (ids.length >= RECENTLY_VIEWED_MAX_ITEMS) {
      break;
    }
  }

  return ids;
}

export function parseRecentlyViewedValue(value: string | null): string[] {
  if (!value) {
    return [];
  }

  try {
    return normalizeRecentlyViewedIds(JSON.parse(value));
  } catch {
    return [];
  }
}

export function readRecentlyViewed(
  storage: RecentlyViewedStorage | null | undefined,
): string[] {
  if (!storage) {
    return [];
  }

  try {
    return parseRecentlyViewedValue(
      storage.getItem(RECENTLY_VIEWED_STORAGE_KEY),
    );
  } catch {
    return [];
  }
}

export function writeRecentlyViewed(
  storage: RecentlyViewedStorage | null | undefined,
  ids: readonly string[],
): string[] {
  const normalized = normalizeRecentlyViewedIds(ids);

  if (!storage) {
    return normalized;
  }

  try {
    storage.setItem(
      RECENTLY_VIEWED_STORAGE_KEY,
      JSON.stringify(normalized),
    );
  } catch {
    // Storage can be full or blocked; the in-memory result still applies.
  }

  return normalized;
}

export function recordRecentlyViewed(
  storage: RecentlyViewedStorage | null | undefined,
  id: string,
): string[] {
  const trimmed = id.trim();

  if (!trimmed) {
    return readRecentlyViewed(storage);
  }

  const next = normalizeRecentlyViewedIds([
    trimmed,
    ...readRecentlyViewed(storage).filter((entry) => entry !== trimmed),
  ]);

  return writeRecentlyViewed(storage, next);
}
