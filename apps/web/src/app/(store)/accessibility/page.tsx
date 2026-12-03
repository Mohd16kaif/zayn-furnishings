import type { Metadata } from "next";
import { PlaceholderPage } from "@/components/storefront/placeholder-page";
import { BRAND } from "@/config/brand";
import { placeholderPageMetadata } from "@/lib/pageMetadata";

export const instant = false;

export const metadata: Metadata = placeholderPageMetadata(
  "accessibility",
  "Accessibility",
  `Accessibility information for ${BRAND.name} is being prepared and will be published when available.`,
);

export default function AccessibilityPage() {
  return <PlaceholderPage title="Accessibility" />;
}
