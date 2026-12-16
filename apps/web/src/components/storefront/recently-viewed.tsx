"use client";

import { useEffect, useState } from "react";
import type { PublicProductCard } from "@zayn/shared";
import {
  ProductCard,
  type ProductTone,
} from "@/components/storefront/product-card";
import {
  readRecentlyViewed,
  recordRecentlyViewed,
  RECENTLY_VIEWED_MAX_ITEMS,
  type RecentlyViewedStorage,
} from "@/lib/recentlyViewedStorage";

const TONES: ReadonlyArray<ProductTone> = [1, 2, 3, 4, 5, 6];

function browserStorage(): RecentlyViewedStorage | null {
  if (typeof window === "undefined") {
    return null;
  }

  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function RecentlyViewed({ productId }: { productId: string }) {
  const [items, setItems] = useState<PublicProductCard[]>([]);

  useEffect(() => {
    let cancelled = false;
    let otherIds: string[] = [];

    try {
      const storage = browserStorage();
      const before = readRecentlyViewed(storage);
      recordRecentlyViewed(storage, productId);
      otherIds = before.filter((id) => id !== productId);
    } catch {
      return;
    }

    if (otherIds.length < 4) {
      return;
    }

    const requestedIds = otherIds.slice(0, RECENTLY_VIEWED_MAX_ITEMS);

    async function load() {
      try {
        const search = new URLSearchParams({
          ids: requestedIds.join(","),
        });
        const response = await fetch(
          `/api/wishlist-products?${search.toString()}`,
          { cache: "no-store" },
        );

        if (!response.ok) {
          return;
        }

        const data: { items?: PublicProductCard[] } = await response
          .json()
          .catch(() => ({}));
        const list = Array.isArray(data.items) ? data.items : [];
        const byId = new Map(list.map((item) => [item.id, item]));
        const ordered = requestedIds
          .map((id) => byId.get(id))
          .filter((item): item is PublicProductCard => Boolean(item))
          .filter((item) => item.id !== productId);

        if (!cancelled && ordered.length >= 4) {
          setItems(ordered);
        }
      } catch {
        // Recently viewed is optional; keep the section hidden on failure.
      }
    }

    void load();

    return () => {
      cancelled = true;
    };
  }, [productId]);

  if (items.length < 4) {
    return null;
  }

  return (
    <section
      className="zf-related zf-recently-viewed"
      aria-labelledby="recently-viewed-title"
    >
      <div className="zf-container">
        <div className="zf-section-head zf-related__head">
          <div className="zf-section-head__copy">
            <span className="zf-eyebrow">Continue browsing</span>
            <h2 className="zf-heading" id="recently-viewed-title">
              Recently viewed.
            </h2>
          </div>
        </div>

        <div className="zf-product-grid">
          {items.map((product, index) => (
            <ProductCard
              key={product.id}
              headingLevel={2}
              product={{
                id: product.id,
                name: product.name,
                slug: product.slug,
                category: product.category_name,
                description: product.short_description,
                priceCents: product.price_cents,
                salePriceCents: product.sale_price_cents,
                inStock: product.in_stock,
                imageUrl: product.primary_image_url,
                secondaryImageUrl: product.secondary_image_url,
                focalX: product.primary_image_focal_x,
                focalY: product.primary_image_focal_y,
                tone: TONES[index % TONES.length],
              }}
            />
          ))}
        </div>
      </div>
    </section>
  );
}
