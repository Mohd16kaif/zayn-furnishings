import { sql } from "drizzle-orm";
import {
  check,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";
import { adminUsers } from "./admin";
import { products } from "./products";
import { suppliers } from "./suppliers";

export const productNameCleanupBatches = pgTable(
  "product_name_cleanup_batches",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    adminUserId: uuid("admin_user_id")
      .notNull()
      .references(() => adminUsers.id, { onDelete: "restrict" }),
    supplierId: uuid("supplier_id").references(() => suppliers.id, {
      onDelete: "set null",
    }),
    itemCount: integer("item_count").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    undoneAt: timestamp("undone_at", { withTimezone: true }),
    undoneByAdminUserId: uuid("undone_by_admin_user_id").references(
      () => adminUsers.id,
      { onDelete: "set null" },
    ),
  },
  (table) => [
    index("product_name_cleanup_batches_admin_user_id_idx").on(
      table.adminUserId,
    ),
    index("product_name_cleanup_batches_supplier_id_idx").on(
      table.supplierId,
    ),
    index("product_name_cleanup_batches_created_at_idx").on(
      table.createdAt,
    ),
    check(
      "product_name_cleanup_batches_item_count_positive",
      sql`${table.itemCount} > 0`,
    ),
  ],
);

export const productNameCleanupItems = pgTable(
  "product_name_cleanup_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    batchId: uuid("batch_id")
      .notNull()
      .references(() => productNameCleanupBatches.id, {
        onDelete: "cascade",
      }),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    oldName: text("old_name").notNull(),
    newName: text("new_name").notNull(),
    oldDescription: text("old_description"),
    newDescription: text("new_description"),
    oldSeoTitle: text("old_seo_title"),
    newSeoTitle: text("new_seo_title"),
    oldSeoDescription: text("old_seo_description"),
    newSeoDescription: text("new_seo_description"),
    oldKeyFeatures: text("old_key_features").array(),
    newKeyFeatures: text("new_key_features").array(),
  },
  (table) => [
    index("product_name_cleanup_items_batch_id_idx").on(table.batchId),
    index("product_name_cleanup_items_product_id_idx").on(
      table.productId,
    ),
  ],
);

export type ProductNameCleanupBatch =
  typeof productNameCleanupBatches.$inferSelect;
export type NewProductNameCleanupBatch =
  typeof productNameCleanupBatches.$inferInsert;
export type ProductNameCleanupItem =
  typeof productNameCleanupItems.$inferSelect;
export type NewProductNameCleanupItem =
  typeof productNameCleanupItems.$inferInsert;
