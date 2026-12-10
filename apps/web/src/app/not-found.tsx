import type { Metadata } from "next";
import { StoreNotFound } from "@/components/storefront/store-not-found";
import { StoreShell } from "@/components/storefront/store-shell";
import { BRAND } from "@/config/brand";
import { buildPageMetadata } from "@/lib/pageMetadata";
import { getSettings } from "@/lib/publicApi";
import "@/styles/theme.css";

// The shell reads live store settings, so this boundary is allowed to block
// instead of failing the production build when the API is unreachable.
export const instant = false;

export const metadata: Metadata = buildPageMetadata({
  title: "Page not found",
  description:
    `The page you requested could not be found at ${BRAND.name}.`,
  path: "/404",
  noindex: true,
});

export default async function NotFound() {
  const { data: settings } = await getSettings();

  return (
    <StoreShell settings={settings} customer={null}>
      <StoreNotFound />
    </StoreShell>
  );
}
