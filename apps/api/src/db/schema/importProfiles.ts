import { index, jsonb, pgTable, text, uuid } from "drizzle-orm/pg-core";
import { adminUsers } from "./admin";
import { baseColumns } from "./common";

export const productImportProfiles = pgTable(
  "product_import_profiles",
  {
    ...baseColumns(),
    name: text("name").notNull(),
    ownerAdminId: uuid("owner_admin_id").references(
      () => adminUsers.id,
      { onDelete: "set null" },
    ),
    headerFingerprint: text("header_fingerprint").notNull(),
    config: jsonb("config").notNull(),
  },
  (table) => [
    index("product_import_profiles_owner_idx").on(
      table.ownerAdminId,
    ),
    index("product_import_profiles_fingerprint_idx").on(
      table.headerFingerprint,
    ),
  ],
);

export type ProductImportProfile =
  typeof productImportProfiles.$inferSelect;
export type NewProductImportProfile =
  typeof productImportProfiles.$inferInsert;
