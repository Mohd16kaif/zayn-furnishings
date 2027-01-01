import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  index,
  integer,
  numeric,
  pgTable,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";
import { categories } from "./categories";
import { baseColumns } from "./common";
import { productStatusEnum } from "./enums";
import { suppliers } from "./suppliers";

export const products = pgTable(
  "products",
  {
    ...baseColumns(),
    name: text("name").notNull(),
    slug: text("slug").notNull().unique(),
    description: text("description"),
    keyFeatures: text("key_features").array(),
    priceCents: integer("price_cents").notNull(),
    salePriceCents: integer("sale_price_cents"),
    supplierCostCents: integer("supplier_cost_cents"),
    sku: text("sku").unique(),
    supplierId: uuid("supplier_id").references(() => suppliers.id, {
      onDelete: "set null",
    }),
    stockQty: integer("stock_qty").default(0).notNull(),
    madeToOrder: boolean("made_to_order").default(false).notNull(),
    lowStockThreshold: integer("low_stock_threshold").default(2).notNull(),
    widthIn: numeric("width_in", { precision: 6, scale: 2 }),
    depthIn: numeric("depth_in", { precision: 6, scale: 2 }),
    heightIn: numeric("height_in", { precision: 6, scale: 2 }),
    dimensionsText: text("dimensions_text"),
    weightLb: numeric("weight_lb", { precision: 7, scale: 2 }),
    material: text("material"),
    color: text("color"),
    style: text("style"),
    assemblyRequired: boolean("assembly_required"),
    status: productStatusEnum("status").default("draft").notNull(),
    categoryId: uuid("category_id").references(() => categories.id, {
      onDelete: "set null",
    }),
    isFeatured: boolean("is_featured").default(false).notNull(),
    seoTitle: text("seo_title"),
    seoDescription: text("seo_description"),
    pendingImageUrls: text("pending_image_urls").array(),
    productPageUrl: text("product_page_url"),
    imageDownloadFailureCode: text("image_download_failure_code"),
    imageDownloadFailureMessage: text("image_download_failure_message"),
    imageDownloadFailedAt: timestamp("image_download_failed_at", {
      withTimezone: true,
    }),
    sourceFileName: text("source_file_name"),
    sourceRowNumber: integer("source_row_number"),
    importedAt: timestamp("imported_at", { withTimezone: true }),
  },
  (table) => [
    check("products_stock_qty_non_negative", sql`${table.stockQty} >= 0`),
    check(
      "products_sale_price_less_than_price",
      sql`${table.salePriceCents} is null or ${table.salePriceCents} < ${table.priceCents}`,
    ),
    check(
      "products_supplier_cost_cents_non_negative",
      sql`${table.supplierCostCents} is null or ${table.supplierCostCents} >= 0`,
    ),
    check(
      "products_source_row_number_positive",
      sql`${table.sourceRowNumber} is null or ${table.sourceRowNumber} >= 1`,
    ),
    index("products_category_id_idx").on(table.categoryId),
    index("products_supplier_id_idx").on(table.supplierId),
    index("products_status_idx").on(table.status),
    index("products_is_featured_idx").on(table.isFeatured),
    index("products_image_download_failure_code_idx").on(
      table.imageDownloadFailureCode,
    ),
  ],
);

export const productImages = pgTable(
  "product_images",
  {
    ...baseColumns(),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    url: text("url").notNull(),
    storagePath: text("storage_path"),
    altText: text("alt_text"),
    focalX: integer("focal_x").default(50).notNull(),
    focalY: integer("focal_y").default(50).notNull(),
    sortOrder: integer("sort_order").default(0).notNull(),
  },
  (table) => [
    check(
      "product_images_focal_x_range",
      sql`${table.focalX} between 0 and 100`,
    ),
    check(
      "product_images_focal_y_range",
      sql`${table.focalY} between 0 and 100`,
    ),
    index("product_images_product_id_idx").on(table.productId),
  ],
);

export type Product = typeof products.$inferSelect;
export type NewProduct = typeof products.$inferInsert;
export type ProductImage = typeof productImages.$inferSelect;
export type NewProductImage = typeof productImages.$inferInsert;
