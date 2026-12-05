/**
 * The storefront sells and delivers in the United States only. Customer-facing
 * address forms do not ask for a country; this is the single source for the
 * value wherever the code needs it.
 */
export const STORE_COUNTRY = "US" as const;

export type StoreCountry = typeof STORE_COUNTRY;
