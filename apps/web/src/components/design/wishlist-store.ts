"use client";

import { useSyncExternalStore } from "react";
import {
  readWishlist,
  removeWishlistIds as removeFromList,
  toggleWishlistId,
  WISHLIST_STORAGE_KEY,
  writeWishlist,
  type WishlistStorage,
} from "@/lib/wishlistStorage";

const WISHLIST_CHANGE_EVENT = "zf-wishlist-change";
const EMPTY_IDS: string[] = [];

function noopSubscribe() {
  return () => undefined;
}

function getHydratedSnapshot() {
  return true;
}

function getServerHydratedSnapshot() {
  return false;
}

let cachedIds: string[] = EMPTY_IDS;
let hasSnapshot = false;

function storage(): WishlistStorage | null {
  if (typeof window === "undefined") {
    return null;
  }

  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function sameIds(left: readonly string[], right: readonly string[]) {
  return (
    left.length === right.length &&
    left.every((id, index) => id === right[index])
  );
}

function getSnapshot(): string[] {
  const next = readWishlist(storage());

  if (!hasSnapshot || !sameIds(next, cachedIds)) {
    cachedIds = next;
    hasSnapshot = true;
  }

  return cachedIds;
}

function getServerSnapshot(): string[] {
  return EMPTY_IDS;
}

function broadcast() {
  window.dispatchEvent(new Event(WISHLIST_CHANGE_EVENT));
}

function subscribe(callback: () => void) {
  function onStorage(event: StorageEvent) {
    if (event.key === WISHLIST_STORAGE_KEY) {
      callback();
    }
  }

  window.addEventListener("storage", onStorage);
  window.addEventListener(WISHLIST_CHANGE_EVENT, callback);

  return () => {
    window.removeEventListener("storage", onStorage);
    window.removeEventListener(WISHLIST_CHANGE_EVENT, callback);
  };
}

export function useWishlistIds(): string[] {
  return useSyncExternalStore(
    subscribe,
    getSnapshot,
    getServerSnapshot,
  );
}

/** False during the server render and the hydration pass, then true. */
export function useWishlistHydrated(): boolean {
  return useSyncExternalStore(
    noopSubscribe,
    getHydratedSnapshot,
    getServerHydratedSnapshot,
  );
}

export function useIsWishlisted(productId: string): boolean {
  return useWishlistIds().includes(productId);
}

export function toggleWishlist(productId: string) {
  const target = storage();
  const next = toggleWishlistId(readWishlist(target), productId);

  writeWishlist(target, next);
  broadcast();
}

export function removeFromWishlist(productIds: readonly string[]) {
  const target = storage();
  const current = readWishlist(target);
  const next = removeFromList(current, productIds);

  if (sameIds(current, next)) {
    return;
  }

  writeWishlist(target, next);
  broadcast();
}
