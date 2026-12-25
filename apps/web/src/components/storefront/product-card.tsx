"use client";

import Link from "next/link";
import { useState } from "react";
import { formatProductDisplayName } from "@zayn/shared";
import { SmartImage } from "@/components/design/smart-image";
import { WishlistHeart } from "@/components/design/wishlist-heart";
import { formatCents } from "@/lib/money";

export type ProductTone = 1 | 2 | 3 | 4 | 5 | 6;

const GRID_IMAGE_SIZES =
  "(max-width: 560px) calc(50vw - 25px), (max-width: 1023px) 45vw, (max-width: 1099px) 35vw, (max-width: 1535px) min(24vw, 313px), 230px";
const CAROUSEL_IMAGE_SIZES =
  "(max-width: 560px) calc(50vw - 25px), (max-width: 1035px) 300px, (max-width: 1310px) 29vw, 380px";

function canPreviewOnHover(): boolean {
  return (
    typeof window !== "undefined" &&
    window.matchMedia("(hover: hover) and (pointer: fine)").matches
  );
}

export type ProductCardData = {
  id: string;
  name: string;
  /** When present, the whole card links to /p/<slug>. */
  slug?: string | null;
  category?: string | null;
  description?: string | null;
  priceCents?: number;
  salePriceCents?: number | null;
  /** Pre-formatted price overrides. */
  priceLabel?: string;
  salePriceLabel?: string;
  inStock?: boolean;
  imageUrl?: string | null;
  secondaryImageUrl?: string | null;
  focalX?: number;
  focalY?: number;
  tone?: ProductTone;
};

export function ProductCard({
  product,
  headingLevel = 3,
  layout = "grid",
}: {
  product: ProductCardData;
  headingLevel?: 2 | 3;
  layout?: "grid" | "carousel";
}) {
  const imageSizes =
    layout === "carousel" ? CAROUSEL_IMAGE_SIZES : GRID_IMAGE_SIZES;
  const {
    name,
    slug,
    category,
    description,
    priceCents = 0,
    salePriceCents,
    priceLabel,
    salePriceLabel,
    inStock = true,
    imageUrl,
    secondaryImageUrl,
    focalX,
    focalY,
    tone = 1,
  } = product;

  const [secondaryRequested, setSecondaryRequested] = useState(false);
  const hasSecondaryImage = Boolean(secondaryImageUrl);

  function requestSecondaryImage() {
    if (!hasSecondaryImage || secondaryRequested || !canPreviewOnHover()) {
      return;
    }

    setSecondaryRequested(true);
  }

  const displayName = formatProductDisplayName(name, category);
  const onSale =
    salePriceLabel !== undefined ||
    (salePriceCents !== null && salePriceCents !== undefined);
  const effectivePrice = priceLabel ?? formatCents(priceCents);
  const effectiveSale = salePriceLabel ?? formatCents(salePriceCents);

  const contents = (
    <>
      <div className="zf-product__media">
        <SmartImage
          src={imageUrl ?? undefined}
          alt={`${displayName} product photo`}
          sizes={imageSizes}
          tone={tone}
          label="Product"
          focalX={focalX}
          focalY={focalY}
          fit="contain"
          className="zf-product__photo zf-product__photo--primary"
        />
        {hasSecondaryImage && secondaryRequested ? (
          <SmartImage
            src={secondaryImageUrl ?? undefined}
            alt=""
            sizes={imageSizes}
            tone={tone}
            label="Product"
            fit="contain"
            className="zf-product__photo zf-product__photo--secondary"
            loading="lazy"
            decoding="async"
          />
        ) : null}
        {inStock === false ? (
          <span className="zf-product__badge">Sold out</span>
        ) : onSale ? (
          <span className="zf-product__badge">Sale</span>
        ) : null}
      </div>
      <div className="zf-product__body">
        {category ? <span className="zf-product__meta">{category}</span> : null}
        {headingLevel === 2 ? (
          <h2 className="zf-product__name">{displayName}</h2>
        ) : (
          <h3 className="zf-product__name">{displayName}</h3>
        )}
        {description ? (
          <p className="zf-product__description">{description}</p>
        ) : null}
        <div
          className={`zf-product__price${
            onSale ? " zf-product__price--sale" : ""
          }`}
        >
          {onSale ? (
            <>
              <s>{effectivePrice}</s>
              <strong>{effectiveSale}</strong>
            </>
          ) : (
            <strong>{effectivePrice}</strong>
          )}
        </div>
      </div>
    </>
  );

  const className = `zf-product${
    hasSecondaryImage ? " zf-product--has-secondary" : ""
  }`;
  const heart = (
    <WishlistHeart
      productId={product.id}
      name={displayName}
      className="zf-wishlist-heart--card"
    />
  );

  if (slug) {
    return (
      <div className={className}>
        <Link
          className="zf-product__link"
          href={`/p/${slug}`}
          prefetch={false}
          onPointerEnter={requestSecondaryImage}
          onFocus={requestSecondaryImage}
        >
          {contents}
        </Link>
        {heart}
      </div>
    );
  }

  return (
    <div className={className} onPointerEnter={requestSecondaryImage}>
      {contents}
      {heart}
    </div>
  );
}
