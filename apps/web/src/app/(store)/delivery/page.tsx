import type { Metadata } from "next";
import { PlaceholderPage } from "@/components/storefront/placeholder-page";
import { BRAND } from "@/config/brand";
import { placeholderPageMetadata } from "@/lib/pageMetadata";

export const instant = false;

export const metadata: Metadata = placeholderPageMetadata(
  "delivery",
  "Delivery",
  `Delivery information for ${BRAND.name} is being prepared and will be published when available.`,
);

export default function DeliveryPage() {
  return <PlaceholderPage title="Delivery" />;
}
