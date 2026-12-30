import { sql } from "drizzle-orm";
import {
  pgTable,
  text,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { baseColumns } from "./common";

export const suppliers = pgTable(
  "suppliers",
  {
    ...baseColumns(),
    name: text("name").notNull(),
  },
  (table) => [
    uniqueIndex("suppliers_name_lower_idx").on(sql`lower(${table.name})`),
  ],
);

export type Supplier = typeof suppliers.$inferSelect;
export type NewSupplier = typeof suppliers.$inferInsert;
