const NAME = "K&M Furniture";
const SITE_URL_FALLBACK = "https://kandmfurniture.com";

export const BRAND = {
  name: NAME,
  wordmarkTop: "K&M",
  wordmarkBottom: "FURNITURE",
  siteUrl: (
    process.env.NEXT_PUBLIC_SITE_URL?.trim() || SITE_URL_FALLBACK
  ).replace(/\/+$/, ""),
  defaultDescription: `Shop furniture for the living room, bedroom, dining room, office, and more at ${NAME}.`,
} as const;
