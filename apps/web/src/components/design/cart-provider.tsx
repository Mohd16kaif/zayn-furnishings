"use client";

import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { MAX_ORDER_QTY } from "@zayn/shared";
import { insertItemAt } from "@/lib/optimistic";

const STORAGE_KEY = "zf-cart";
const CHANGE_EVENT = "zf-cart-change";
const MAX_QUANTITY = MAX_ORDER_QTY;

export type CartItem = {
  productId: string;
  slug: string;
  name: string;
  category_name?: string | null;
  price_cents: number;
  image_url: string | null;
  quantity: number;
};

export type AddToCartResult = {
  added: number;
  quantity: number;
  capped: boolean;
};

export type RemovedCartItem = {
  item: CartItem;
  index: number;
};

export type CartContextValue = {
  items: CartItem[];
  count: number;
  add: (
    item: Omit<CartItem, "quantity">,
    quantity?: number,
    maxQuantity?: number,
  ) => AddToCartResult;
  remove: (productId: string) => RemovedCartItem | null;
  restore: (item: CartItem, index: number) => boolean;
  setQuantity: (productId: string, quantity: number) => void;
  clear: () => void;
};

const CartContext = createContext<CartContextValue | null>(null);

const EMPTY_CART: CartItem[] = [];

let cachedRaw: string | null | undefined;
let cachedItems: CartItem[] = EMPTY_CART;

function clampQuantity(quantity: number): number {
  if (!Number.isFinite(quantity)) {
    return 1;
  }

  return Math.min(MAX_QUANTITY, Math.max(1, Math.round(quantity)));
}

function wholeQuantity(value: number): number {
  return Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0;
}

export function capCartQuantity(
  currentQuantity: number,
  requestedQuantity: number,
  maxQuantity: number,
): { quantity: number; capped: boolean } {
  const current = wholeQuantity(currentQuantity);
  const requested = wholeQuantity(requestedQuantity);
  const limit = Math.min(MAX_QUANTITY, wholeQuantity(maxQuantity));

  if (limit === 0) {
    return { quantity: current, capped: requested > 0 };
  }

  const desired = current + requested;
  const quantity = Math.min(limit, desired);

  return { quantity, capped: desired > quantity };
}

function parseCart(raw: string | null): CartItem[] {
  if (!raw) {
    return EMPTY_CART;
  }

  try {
    const parsed: unknown = JSON.parse(raw);

    if (!Array.isArray(parsed)) {
      return EMPTY_CART;
    }

    const items: CartItem[] = [];

    for (const entry of parsed) {
      if (typeof entry !== "object" || entry === null) {
        continue;
      }

      const record = entry as Record<string, unknown>;

      if (
        typeof record.productId !== "string" ||
        typeof record.slug !== "string" ||
        typeof record.name !== "string" ||
        typeof record.price_cents !== "number" ||
        !Number.isFinite(record.price_cents)
      ) {
        continue;
      }

      items.push({
        productId: record.productId,
        slug: record.slug,
        name: record.name,
        category_name:
          typeof record.category_name === "string"
            ? record.category_name
            : null,
        price_cents: record.price_cents,
        image_url:
          typeof record.image_url === "string" ? record.image_url : null,
        quantity: clampQuantity(
          typeof record.quantity === "number" ? record.quantity : 1,
        ),
      });
    }

    return items.length > 0 ? items : EMPTY_CART;
  } catch {
    return EMPTY_CART;
  }
}

function getSnapshot(): CartItem[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);

    if (raw !== cachedRaw) {
      cachedRaw = raw;
      cachedItems = parseCart(raw);
    }

    return cachedItems;
  } catch {
    return cachedItems;
  }
}

function getServerSnapshot(): CartItem[] {
  return EMPTY_CART;
}

function subscribe(callback: () => void) {
  window.addEventListener("storage", callback);
  window.addEventListener(CHANGE_EVENT, callback);

  return () => {
    window.removeEventListener("storage", callback);
    window.removeEventListener(CHANGE_EVENT, callback);
  };
}

function writeCart(items: CartItem[]): boolean {
  let stored = false;

  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(items));
    stored = true;
  } catch {
    // Storage can be unavailable (private mode/quota); the change is
    // dropped safely instead of breaking the page.
  } finally {
    window.dispatchEvent(new Event(CHANGE_EVENT));
  }

  return stored;
}

export function CartProvider({ children }: { children: ReactNode }) {
  const items = useSyncExternalStore(
    subscribe,
    getSnapshot,
    getServerSnapshot,
  );

  const add = useCallback(
    (
      item: Omit<CartItem, "quantity">,
      quantity = 1,
      maxQuantity = MAX_QUANTITY,
    ): AddToCartResult => {
      const current = getSnapshot();
      const existing = current.find(
        (entry) => entry.productId === item.productId,
      );
      const currentQuantity = existing?.quantity ?? 0;
      const result = capCartQuantity(
        currentQuantity,
        quantity,
        maxQuantity,
      );
      const added = result.quantity - currentQuantity;

      if (result.quantity <= 0 || added === 0) {
        return { ...result, added: 0 };
      }

      const next = existing
        ? current.map((entry) =>
            entry.productId === item.productId
              ? { ...entry, quantity: result.quantity }
              : entry,
          )
        : [...current, { ...item, quantity: result.quantity }];

      writeCart(next);

      return { ...result, added };
    },
    [],
  );

  const remove = useCallback((productId: string) => {
    const current = getSnapshot();
    const index = current.findIndex(
      (entry) => entry.productId === productId,
    );

    if (index < 0) {
      return null;
    }

    const next = current.filter((entry) => entry.productId !== productId);

    if (!writeCart(next)) {
      return null;
    }

    return { item: current[index], index };
  }, []);

  const restore = useCallback((item: CartItem, index: number) => {
    const withoutItem = getSnapshot().filter(
      (entry) => entry.productId !== item.productId,
    );

    return writeCart(insertItemAt(withoutItem, item, index));
  }, []);

  const setQuantity = useCallback((productId: string, quantity: number) => {
    if (!Number.isFinite(quantity) || quantity <= 0) {
      writeCart(
        getSnapshot().filter((entry) => entry.productId !== productId),
      );
      return;
    }

    writeCart(
      getSnapshot().map((entry) =>
        entry.productId === productId
          ? { ...entry, quantity: clampQuantity(quantity) }
          : entry,
      ),
    );
  }, []);

  const clear = useCallback(() => {
    writeCart([]);
  }, []);

  const count = useMemo(
    () => items.reduce((total, item) => total + item.quantity, 0),
    [items],
  );

  const value = useMemo<CartContextValue>(
    () => ({ items, count, add, remove, restore, setQuantity, clear }),
    [items, count, add, remove, restore, setQuantity, clear],
  );

  return (
    <CartContext.Provider value={value}>{children}</CartContext.Provider>
  );
}

export function useCart(): CartContextValue {
  const context = useContext(CartContext);

  if (!context) {
    throw new Error("useCart must be used within a CartProvider");
  }

  return context;
}

export function useCartCount(): number {
  const context = useContext(CartContext);

  return context?.count ?? 0;
}
