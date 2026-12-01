import { defaultStoreOpen } from "@zayn/shared";
import { apiBaseUrl } from "./apiBaseUrl";
import { APP_ENV } from "./appEnv";

const API_TIMEOUT_MS = 2_500;
const STATUS_CACHE_MS = 5_000;

let cachedStatus: { storeOpen: boolean; expiresAt: number } | null = null;

/**
 * Read the live store-open flag.
 *
 * Returns null when the status could not be read. Callers that make a
 * security or indexing decision must treat null as closed (fail safe);
 * page rendering keeps the existing environment default through
 * `readStoreOpen`.
 */
export async function readStoreStatus(): Promise<boolean | null> {
  const now = Date.now();

  if (cachedStatus && cachedStatus.expiresAt > now) {
    return cachedStatus.storeOpen;
  }

  const base = apiBaseUrl();
  const key = process.env.STOREFRONT_API_KEY;

  try {
    const response = await fetch(`${base}/api/public/settings`, {
      headers: key ? { "x-storefront-key": key } : {},
      cache: "no-store",
      signal: AbortSignal.timeout(API_TIMEOUT_MS),
    });

    if (!response.ok) {
      return null;
    }

    const data: unknown = await response.json();
    const value =
      typeof data === "object" && data !== null
        ? (data as Record<string, unknown>).store_open
        : undefined;

    if (typeof value !== "boolean") {
      return null;
    }

    cachedStatus = { storeOpen: value, expiresAt: now + STATUS_CACHE_MS };

    return value;
  } catch {
    return null;
  }
}

export async function readStoreOpen(): Promise<boolean> {
  const status = await readStoreStatus();

  return status ?? defaultStoreOpen(APP_ENV);
}
