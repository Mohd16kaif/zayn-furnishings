import { PUBLIC_BRAND_NAME } from "@zayn/shared";

const NAME = PUBLIC_BRAND_NAME;
const SITE_URL_FALLBACK = "https://kandmfurniture.com";

export const BRAND = {
  name: NAME,
  siteUrl: (
    process.env.NEXT_PUBLIC_SITE_URL?.trim() || SITE_URL_FALLBACK
  ).replace(/\/+$/, ""),
  defaultDescription: `Shop furniture for the living room, bedroom, dining room, office, and more at ${NAME}.`,
} as const;
