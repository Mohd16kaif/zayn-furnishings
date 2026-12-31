export * from "./appEnv";
export * from "./store";
export * from "./public";
export * from "./delivery";
export * from "./deliveryArea";
export * from "./pricing";
export * from "./bulkPriceChange";
export * from "./bulkPublish";
export * from "./phone";
export * from "./tokens";
export * from "./zipCoverage";
export * from "./zipState";
export * from "./content";
export * from "./announcement";
export * from "./orderTransitions";
export * from "./orderIdempotency";
export * from "./adminDelivery";
export * from "./adminDashboard";
export * from "./deliveryEmails";
export * from "./orderTexts";
export * from "./productImport";
export * from "./flexibleImport";
export * from "./productDisplayName";

export const PUBLIC_BRAND_NAME = "K&M Furniture Gallery";
export const API_NAME = "zayn-furnishings-api";

export interface HealthResponse {
  status: "ok";
  db: boolean;
  time: string;
}

export interface ProductSummary {
  id: string;
  name: string;
  slug: string;
  priceCents: number;
  currency: "USD";
}
