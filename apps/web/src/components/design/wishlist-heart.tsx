"use client";

import { HeartIcon } from "./icons";
import { toggleWishlist, useIsWishlisted } from "./wishlist-store";

export function WishlistHeart({
  productId,
  name,
  className,
}: {
  productId: string;
  name: string;
  className?: string;
}) {
  const saved = useIsWishlisted(productId);
  const label = saved
    ? `Remove ${name} from wishlist`
    : `Save ${name} to wishlist`;

  return (
    <button
      type="button"
      className={`zf-wishlist-heart${className ? ` ${className}` : ""}`}
      aria-pressed={saved}
      aria-label={label}
      onClick={(event) => {
        event.preventDefault();
        event.stopPropagation();
        toggleWishlist(productId);
      }}
      onPointerDown={(event) => event.stopPropagation()}
    >
      <HeartIcon />
    </button>
  );
}
