// Types for the public read-only API (apps/api /api/public routes).
// Shared between the API and the web app so both stay in sync.

import type { AnnouncementBarConfig } from "./announcement";

export const MAX_ORDER_QTY = 10;

export function maxOrderQty(stockQty: number): number {
  if (!Number.isFinite(stockQty)) {
    return 0;
  }

  return Math.min(Math.max(0, Math.floor(stockQty)), MAX_ORDER_QTY);
}

export function maxPurchasableQty(
  stockQty: number,
  madeToOrder: boolean,
): number {
  return madeToOrder ? MAX_ORDER_QTY : maxOrderQty(stockQty);
}

export interface PublicCategoryNode {
  id: string;
  name: string;
  slug: string;
  image_url: string | null;
  focal_x: number;
  focal_y: number;
  description: string | null;
  product_count: number;
  children: PublicCategoryNode[];
}

export interface PublicStoreSettings {
  store_name: string;
  phone: string;
  email: string;
  free_delivery_threshold_cents: number | null;
  delivery_fee_cents: number | null;
  show_financing: boolean;
  store_open: boolean;
  lead_time_text: string;
  announcement: AnnouncementBarConfig | null;
}

export interface PublicContentBlock {
  id: string;
  type: string;
  title: string | null;
  subtitle: string | null;
  body: string | null;
  image_url: string | null;
  focal_x: number;
  focal_y: number;
  button_text: string | null;
  link_url: string | null;
  sort_order: number;
}

export type PublicHomeContent = Record<string, PublicContentBlock[]>;

export interface PublicProductCard {
  id: string;
  name: string;
  slug: string;
  price_cents: number;
  sale_price_cents: number | null;
  in_stock: boolean;
  primary_image_url: string | null;
  secondary_image_url: string | null;
  primary_image_focal_x: number;
  primary_image_focal_y: number;
  category_name: string | null;
  category_slug: string | null;
  material: string | null;
  color: string | null;
  short_description?: string | null;
}

export interface PublicProductFacets {
  min_price: number | null;
  max_price: number | null;
  materials: string[];
  colors: string[];
}

export interface PublicProductList {
  items: PublicProductCard[];
  total: number;
  page: number;
  page_size: number;
  facets: PublicProductFacets;
}

export interface PublicProductImage {
  id: string;
  url: string;
  alt_text: string | null;
  focal_x: number;
  focal_y: number;
  sort_order: number;
}

export interface PublicProductDetail {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  key_features: string[];
  price_cents: number;
  sale_price_cents: number | null;
  in_stock: boolean;
  max_order_qty: number;
  made_to_order: boolean;
  material: string | null;
  color: string | null;
  style: string | null;
  assembly_required: boolean | null;
  dimensions: {
    width_in: number | null;
    depth_in: number | null;
    height_in: number | null;
    weight_lb: number | null;
    text: string | null;
  };
  images: PublicProductImage[];
  category: { name: string; slug: string } | null;
  breadcrumb: Array<{ name: string; slug: string }>;
  seo_title: string | null;
  seo_description: string | null;
  related_products: PublicProductCard[];
}

export interface PublicCartValidateItem {
  product_id: string;
  quantity: number;
}

export interface PublicCartValidatedItem {
  id: string;
  slug: string;
  name: string;
  category_name: string | null;
  price_cents: number;
  sale_price_cents: number | null;
  effective_price_cents: number;
  primary_image_url: string | null;
  primary_image_focal_x: number;
  primary_image_focal_y: number;
  in_stock: boolean;
  made_to_order: boolean;
  available: true;
  max_qty: number;
  clamped_qty: number;
  qty_adjusted: boolean;
}

export interface PublicCartValidation {
  items: PublicCartValidatedItem[];
  unavailable: string[];
  subtotal_cents: number;
  delivery: PublicDeliveryCheck | null;
}

export interface PublicDeliveryZone {
  name: string;
  zip_start: string;
  zip_end: string;
  fee_cents: number;
  free_over_cents: number | null;
}

export interface PublicDeliveryCheck {
  available: boolean;
  zone: PublicDeliveryZone | null;
  subtotal_cents: number;
  fee_cents: number | null;
  is_free: boolean;
  free_over_cents: number | null;
  amount_to_free_cents: number | null;
}
