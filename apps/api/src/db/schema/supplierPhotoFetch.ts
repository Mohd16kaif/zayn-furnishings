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

export const supplierPhotoFetchJobs = pgTable(
  "supplier_photo_fetch_jobs",
  {
    ...baseColumns(),
    createdByAdminId: uuid("created_by_admin_id").references(
      () => adminUsers.id,
      { onDelete: "set null" },
    ),
    provider: text("provider").notNull(),
    fillDescription: boolean("fill_description")
      .default(false)
      .notNull(),
    status: text("status").default("running").notNull(),
    cancelRequested: boolean("cancel_requested")
      .default(false)
      .notNull(),
    startedAt: timestamp("started_at", { withTimezone: true }),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    lastError: text("last_error"),
  },
  (table) => [
    index("supplier_photo_fetch_jobs_status_idx").on(table.status),
    index("supplier_photo_fetch_jobs_created_at_idx").on(
      table.createdAt,
    ),
  ],
);

export const supplierPhotoFetchItems = pgTable(
  "supplier_photo_fetch_items",
  {
    ...baseColumns(),
    jobId: uuid("job_id")
      .notNull()
      .references(() => supplierPhotoFetchJobs.id, {
        onDelete: "cascade",
      }),
    position: integer("position").notNull(),
    sku: text("sku").notNull(),
    productPageUrl: text("product_page_url"),
    status: text("status").default("pending").notNull(),
    reason: text("reason"),
    imagesAdded: integer("images_added").default(0).notNull(),
    descriptionFilled: boolean("description_filled")
      .default(false)
      .notNull(),
    processedAt: timestamp("processed_at", { withTimezone: true }),
  },
  (table) => [
    uniqueIndex("supplier_photo_fetch_items_job_position_idx").on(
      table.jobId,
      table.position,
    ),
    index("supplier_photo_fetch_items_job_status_idx").on(
      table.jobId,
      table.status,
    ),
    index("supplier_photo_fetch_items_job_id_idx").on(table.jobId),
  ],
);

export type SupplierPhotoFetchJob =
  typeof supplierPhotoFetchJobs.$inferSelect;
export type NewSupplierPhotoFetchJob =
  typeof supplierPhotoFetchJobs.$inferInsert;
export type SupplierPhotoFetchItem =
  typeof supplierPhotoFetchItems.$inferSelect;
export type NewSupplierPhotoFetchItem =
  typeof supplierPhotoFetchItems.$inferInsert;
