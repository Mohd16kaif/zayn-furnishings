"use client";

import { useDelayedVisible } from "@/components/design/skeleton";

const SKELETON_CARDS = Array.from({ length: 8 }, (_, index) => index);

type CatalogSkeletonVariant = "category" | "search" | "catalog";

export function CatalogSkeleton({
  variant = "category",
}: {
  variant?: CatalogSkeletonVariant;
}) {
  const visible = useDelayedVisible(true);
  const isSearch = variant === "search";
  const isCatalog = variant === "catalog";

  return (
    <section className="zf-catalog" aria-busy="true" aria-live="polite">
      <div
        className={`zf-container${visible ? "" : " zf-skeleton-pending"}`}
        aria-hidden={visible ? undefined : "true"}
      >
        <header className="zf-catalog__header">
          <div className="zf-skeleton-breadcrumb" aria-hidden="true">
            <div className="zf-skeleton zf-skeleton--crumb" />
          </div>
          <div
            className={`zf-skeleton-title-row${
              isSearch ? " zf-skeleton-title-row--single" : ""
            }`}
            aria-hidden="true"
          >
            <div className="zf-skeleton zf-skeleton--title" />
          </div>
          {isCatalog ? (
            <div className="zf-skeleton-description" aria-hidden="true">
              <div className="zf-skeleton zf-skeleton-line" />
              <div className="zf-skeleton zf-skeleton-line zf-skeleton-line--short" />
            </div>
          ) : null}
          {variant === "category" ? (
            <div className="zf-skeleton-subcategories" aria-hidden="true">
              <div className="zf-skeleton zf-skeleton--chip" />
              <div className="zf-skeleton zf-skeleton--chip" />
              <div className="zf-skeleton zf-skeleton--chip" />
            </div>
          ) : null}
        </header>

        <div className="zf-catalog__layout">
          <div className="zf-catalog__aside">
            <div
              className="zf-filters-toggle zf-skeleton-filters-toggle"
              aria-hidden="true"
            >
              <span className="zf-skeleton zf-skeleton-toggle-bar" />
            </div>
            <div className="zf-catalog__sidebar" aria-hidden="true">
              <div className="zf-skeleton zf-skeleton--sidebar" />
            </div>
          </div>

          <div className="zf-catalog__results">
            <div
              className="zf-catalog__showing zf-skeleton-showing"
              aria-hidden="true"
            >
              <span className="zf-skeleton zf-skeleton-showing-bar" />
            </div>
            <div className="zf-product-grid">
              {SKELETON_CARDS.map((index) => (
                <div
                  className="zf-product zf-skeleton-card"
                  key={index}
                  aria-hidden="true"
                >
                  <div className="zf-product__media">
                    <div className="zf-skeleton zf-skeleton-card__media" />
                  </div>
                  <div className="zf-product__body">
                    <div className="zf-skeleton zf-skeleton-card__meta" />
                    <div className="zf-skeleton zf-skeleton-card__title" />
                    <div className="zf-skeleton zf-skeleton-card__desc" />
                    <div className="zf-skeleton zf-skeleton-card__price" />
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      <span className="zf-sr-only">Loading collection</span>
    </section>
  );
}
