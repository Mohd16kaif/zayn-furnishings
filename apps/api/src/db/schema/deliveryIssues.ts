import {
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";
import { adminUsers } from "./admin";
import { baseColumns } from "./common";
import {
  deliveryIssueResolutionEnum,
  deliveryIssueStatusEnum,
  deliveryIssueTypeEnum,
} from "./enums";
import { orders } from "./orders";

export const deliveryIssues = pgTable(
  "delivery_issues",
  {
    ...baseColumns(),
    orderId: uuid("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "cascade" }),
    type: deliveryIssueTypeEnum("type").notNull(),
    description: text("description").notNull(),
    resolution: deliveryIssueResolutionEnum("resolution")
      .default("not_decided")
      .notNull(),
    status: deliveryIssueStatusEnum("status").default("open").notNull(),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
    createdByAdminId: uuid("created_by_admin_id").references(
      () => adminUsers.id,
      { onDelete: "set null" },
    ),
  },
  (table) => [
    index("delivery_issues_order_id_idx").on(table.orderId),
    index("delivery_issues_status_idx").on(table.status),
    index("delivery_issues_created_at_idx").on(table.createdAt),
  ],
);

export const deliveryIssuePhotos = pgTable(
  "delivery_issue_photos",
  {
    ...baseColumns(),
    issueId: uuid("issue_id")
      .notNull()
      .references(() => deliveryIssues.id, { onDelete: "cascade" }),
    url: text("url").notNull(),
    storagePath: text("storage_path"),
    sortOrder: integer("sort_order").default(0).notNull(),
  },
  (table) => [
    index("delivery_issue_photos_issue_id_idx").on(table.issueId),
  ],
);

export type DeliveryIssue = typeof deliveryIssues.$inferSelect;
export type NewDeliveryIssue = typeof deliveryIssues.$inferInsert;
export type DeliveryIssuePhoto = typeof deliveryIssuePhotos.$inferSelect;
export type NewDeliveryIssuePhoto = typeof deliveryIssuePhotos.$inferInsert;
