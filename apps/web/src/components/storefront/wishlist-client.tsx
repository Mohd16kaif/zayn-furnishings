"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import type { PublicProductCard } from "@zayn/shared";
import {
  ProductCard,
  type ProductTone,
} from "@/components/storefront/product-card";
import { EmptyState } from "@/components/storefront/empty-state";
import { Skeleton, SkeletonRegion } from "@/components/design/skeleton";
import {
  removeFromWishlist,
  useWishlistHydrated,
  useWishlistIds,
} from "@/components/design/wishlist-store";

const TONES: ReadonlyArray<ProductTone> = [1, 2, 3, 4, 5, 6];
const SKELETON_CARDS = [0, 1, 2, 3, 4, 5, 6, 7];
const MAX_IDS = 100;

type LoadResult = {
  key: string;
  items: PublicProductCard[];
  error: boolean;
};

export function WishlistClient() {
  const ids = useWishlistIds();
  const hydrated = useWishlistHydrated();
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<LoadResult | null>(null);
  const requestKey = `${attempt}|${ids.join(",")}`;
  const current = result?.key === requestKey ? result : null;

  useEffect(() => {
    if (!hydrated || ids.length === 0) {
      return;
    }

    let cancelled = false;

    async function load() {
      try {
        const search = new URLSearchParams({
          ids: ids.slice(0, MAX_IDS).join(","),
        });
        const response = await fetch(
          `/api/wishlist-products?${search.toString()}`,
          { cache: "no-store" },
        );

        if (!response.ok) {
          throw new Error("load failed");
        }

        const data: { items?: PublicProductCard[] } = await response
          .json()
          .catch(() => ({}));
        const items = Array.isArray(data.items) ? data.items : [];
        const byId = new Map(items.map((item) => [item.id, item]));
        const kept = ids
          .map((id) => byId.get(id))
          .filter((item): item is PublicProductCard => Boolean(item));
        const missing = ids.filter((id) => !byId.has(id));

        if (cancelled) {
          return;
        }

        setResult({ key: requestKey, items: kept, error: false });

        if (missing.length > 0) {
          removeFromWishlist(missing);
        }
      } catch {
        if (!cancelled) {
          setResult({ key: requestKey, items: [], error: true });
        }
      }
    }

    void load();

    return () => {
      cancelled = true;
    };
  }, [hydrated, ids, requestKey]);

  const showLoading = hydrated && ids.length > 0 && current === null;
  const showError = hydrated && current?.error === true;
  const showEmpty =
    hydrated &&
    (ids.length === 0 ||
      (current !== null && !current.error && current.items.length === 0));
  const showGrid =
    hydrated &&
    current !== null &&
    !current.error &&
    current.items.length > 0;

  return (
    <section className="zf-cart-page">
      <div className="zf-container">
        <div className="zf-cart-page__head">
          <h1 className="zf-cart-page__title">Wishlist</h1>
        </div>

        {showLoading ? (
          <SkeletonRegion active label="Loading wishlist">
            <div className="zf-product-grid" aria-hidden="true">
              {SKELETON_CARDS.map((index) => (
                <div className="zf-skeleton-card" key={index}>
                  <div className="zf-skeleton zf-skeleton-card__media" />
                  <div className="zf-skeleton-card__body">
                    <Skeleton className="zf-skeleton-line zf-skeleton-line--short" />
                    <Skeleton className="zf-skeleton-line" />
                    <Skeleton className="zf-skeleton-line zf-skeleton-line--short" />
                  </div>
                </div>
              ))}
            </div>
          </SkeletonRegion>
        ) : null}

        {showError ? (
          <div className="zf-empty" role="alert">
            <h2>We couldn&apos;t load your wishlist.</h2>
            <button
              type="button"
              className="zf-btn zf-btn--ghost"
              onClick={() => setAttempt((value) => value + 1)}
            >
              Try again
            </button>
          </div>
        ) : null}

        {showEmpty ? (
          <EmptyState
            title="Your wishlist is empty."
            body="Save pieces you love to find them here."
          >
            <Link className="zf-btn zf-btn--primary" href="/search">
              Browse the catalog
            </Link>
          </EmptyState>
        ) : null}

        {showGrid ? (
          <div className="zf-product-grid">
            {current.items.map((product, index) => (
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
        ) : null}
      </div>
    </section>
  );
}
