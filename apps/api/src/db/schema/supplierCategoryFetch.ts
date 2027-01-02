import {
  boolean,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { adminUsers } from "./admin";
import { baseColumns } from "./common";
import { categories } from "./categories";
import { products } from "./products";
import { suppliers } from "./suppliers";

export const supplierCategoryFetchJobs = pgTable(
  "supplier_category_fetch_jobs",
  {
    ...baseColumns(),
    createdByAdminId: uuid("created_by_admin_id").references(
      () => adminUsers.id,
      { onDelete: "set null" },
    ),
    provider: text("provider").notNull(),
    status: text("status").default("running").notNull(),
    cancelRequested: boolean("cancel_requested")
      .default(false)
      .notNull(),
    startedAt: timestamp("started_at", { withTimezone: true }),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    lastError: text("last_error"),
  },
  (table) => [
    index("supplier_category_fetch_jobs_status_idx").on(table.status),
    index("supplier_category_fetch_jobs_created_at_idx").on(
      table.createdAt,
    ),
  ],
);

export const supplierCategoryFetchItems = pgTable(
  "supplier_category_fetch_items",
  {
    ...baseColumns(),
    jobId: uuid("job_id")
      .notNull()
      .references(() => supplierCategoryFetchJobs.id, {
        onDelete: "cascade",
      }),
    position: integer("position").notNull(),
    productId: uuid("product_id").references(() => products.id, {
      onDelete: "set null",
    }),
    sku: text("sku").notNull(),
    productPageUrl: text("product_page_url"),
    status: text("status").default("pending").notNull(),
    supplierCategory: text("supplier_category"),
    reason: text("reason"),
    processedAt: timestamp("processed_at", { withTimezone: true }),
  },
  (table) => [
    uniqueIndex("supplier_category_fetch_items_job_position_idx").on(
      table.jobId,
      table.position,
    ),
    index("supplier_category_fetch_items_job_status_idx").on(
      table.jobId,
      table.status,
    ),
    index("supplier_category_fetch_items_job_id_idx").on(table.jobId),
  ],
);

export const supplierPageBreadcrumbs = pgTable(
  "supplier_page_breadcrumbs",
  {
    pageUrl: text("page_url").primaryKey(),
    titleLines: text("title_lines").array().notNull(),
    breadcrumbLines: text("breadcrumb_lines").array().notNull(),
    breadcrumbTrail: text("breadcrumb_trail").array().notNull(),
    readAt: timestamp("read_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
);

export const supplierCategoryMappings = pgTable(
  "supplier_category_mappings",
  {
    ...baseColumns(),
    supplierId: uuid("supplier_id")
      .notNull()
      .references(() => suppliers.id, { onDelete: "cascade" }),
    supplierCategory: text("supplier_category").notNull(),
    categoryId: uuid("category_id").references(() => categories.id, {
      onDelete: "set null",
    }),
  },
  (table) => [
    uniqueIndex("supplier_category_mappings_supplier_category_idx").on(
      table.supplierId,
      table.supplierCategory,
    ),
  ],
);

export type SupplierCategoryFetchJob =
  typeof supplierCategoryFetchJobs.$inferSelect;
export type NewSupplierCategoryFetchJob =
  typeof supplierCategoryFetchJobs.$inferInsert;
export type SupplierCategoryFetchItem =
  typeof supplierCategoryFetchItems.$inferSelect;
export type NewSupplierCategoryFetchItem =
  typeof supplierCategoryFetchItems.$inferInsert;
export type SupplierPageBreadcrumb =
  typeof supplierPageBreadcrumbs.$inferSelect;
export type SupplierCategoryMappingRow =
  typeof supplierCategoryMappings.$inferSelect;
