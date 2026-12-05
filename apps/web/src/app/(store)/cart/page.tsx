import type { Metadata } from "next";
import { BRAND } from "@/config/brand";
import { getCategories, getSettings } from "@/lib/publicApi";
import { buildPageMetadata } from "@/lib/pageMetadata";
import { CartPageClient } from "./cart-page-client";

export const instant = false;

export const metadata: Metadata = buildPageMetadata({
  title: "Cart",
  description:
    `Review items in your ${BRAND.name} cart and continue to checkout.`,
  path: "/cart",
  noindex: true,
});

export default async function CartPage() {
  const [{ data: categories }, { data: settings }] = await Promise.all([
    getCategories(),
    getSettings(),
  ]);

  return (
    <CartPageClient
      categories={categories}
      leadTimeText={settings.lead_time_text}
    />
  );
}
