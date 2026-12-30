import {
  bigint,
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
} from "drizzle-orm/pg-core";
import { baseColumns } from "./common";
import { adminRoleEnum } from "./enums";

export const adminUsers = pgTable(
  "admin_users",
  {
    ...baseColumns(),
    email: text("email").notNull().unique(),
    name: text("name"),
    role: adminRoleEnum("role").default("staff").notNull(),
    isActive: boolean("is_active").default(true).notNull(),
    passwordHash: text("password_hash"),
    passwordSetAt: timestamp("password_set_at", { withTimezone: true }),
    failedLoginCount: integer("failed_login_count").default(0).notNull(),
    lockedUntil: timestamp("locked_until", { withTimezone: true }),
    totpSecretEncrypted: text("totp_secret_encrypted"),
    totpEnabledAt: timestamp("totp_enabled_at", { withTimezone: true }),
    totpLastStep: bigint("totp_last_step", { mode: "number" }),
    dangerTotpLastStep: bigint("danger_totp_last_step", { mode: "number" }),
  },
  (table) => [index("admin_users_is_active_idx").on(table.isActive)],
);

export const storeSettings = pgTable("store_settings", {
  ...baseColumns(),
  key: text("key").notNull().unique(),
  value: jsonb("value").notNull(),
});

export type AdminUser = typeof adminUsers.$inferSelect;
export type NewAdminUser = typeof adminUsers.$inferInsert;
export type StoreSetting = typeof storeSettings.$inferSelect;
export type NewStoreSetting = typeof storeSettings.$inferInsert;
