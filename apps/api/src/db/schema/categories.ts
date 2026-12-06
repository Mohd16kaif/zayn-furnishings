import { sql } from "drizzle-orm";
import {
  type AnyPgColumn,
  boolean,
  check,
  index,
  integer,
  pgTable,
  text,
  uuid,
} from "drizzle-orm/pg-core";
import { baseColumns } from "./common";

export const categories = pgTable(
  "categories",
  {
    ...baseColumns(),
    name: text("name").notNull(),
    slug: text("slug").notNull().unique(),
    parentId: uuid("parent_id").references(
      (): AnyPgColumn => categories.id,
      { onDelete: "set null" },
    ),
    imageUrl: text("image_url"),
    imageStoragePath: text("image_storage_path"),
    focalX: integer("focal_x").default(50).notNull(),
    focalY: integer("focal_y").default(50).notNull(),
    description: text("description"),
    sortOrder: integer("sort_order").default(0).notNull(),
    isActive: boolean("is_active").default(true).notNull(),
    seoTitle: text("seo_title"),
    seoDescription: text("seo_description"),
  },
  (table) => [
    check(
      "categories_focal_x_range",
      sql`${table.focalX} between 0 and 100`,
    ),
    check(
      "categories_focal_y_range",
      sql`${table.focalY} between 0 and 100`,
    ),
    index("categories_parent_id_idx").on(table.parentId),
    index("categories_is_active_idx").on(table.isActive),
  ],
);

export type Category = typeof categories.$inferSelect;
export type NewCategory = typeof categories.$inferInsert;
