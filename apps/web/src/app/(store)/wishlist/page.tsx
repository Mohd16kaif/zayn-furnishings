import type { Metadata } from "next";
import { BRAND } from "@/config/brand";
import { WishlistClient } from "@/components/storefront/wishlist-client";
import { buildPageMetadata } from "@/lib/pageMetadata";

export const metadata: Metadata = buildPageMetadata({
  title: "Wishlist",
  description:
    `Save favorite ${BRAND.name} pieces to a wishlist for later.`,
  path: "/wishlist",
  noindex: true,
});

export default function WishlistPage() {
  return <WishlistClient />;
}
