import type { Metadata } from "next";
import { CheckoutClient } from "@/components/storefront/checkout-client";
import { BRAND } from "@/config/brand";
import { buildPageMetadata } from "@/lib/pageMetadata";
import { getSettings } from "@/lib/publicApi";

export const instant = false;

export const metadata: Metadata = buildPageMetadata({
  title: "Checkout",
  description:
    `Complete your ${BRAND.name} order and review delivery details.`,
  path: "/checkout",
  noindex: true,
});

export default async function CheckoutPage() {
  const { data: settings } = await getSettings();

  return <CheckoutClient leadTimeText={settings.lead_time_text} />;
}
