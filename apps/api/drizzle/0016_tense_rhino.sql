CREATE TYPE "public"."delivery_issue_resolution" AS ENUM('not_decided', 'repair', 'replacement_part', 're_delivery', 'partial_refund', 'full_refund', 'other');--> statement-breakpoint
CREATE TYPE "public"."delivery_issue_status" AS ENUM('open', 'resolved');--> statement-breakpoint
CREATE TYPE "public"."delivery_issue_type" AS ENUM('damaged', 'missing_part', 'wrong_item', 'late', 'other');--> statement-breakpoint
CREATE TABLE "delivery_issue_photos" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"issue_id" uuid NOT NULL,
	"url" text NOT NULL,
	"storage_path" text,
	"sort_order" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "delivery_issues" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"order_id" uuid NOT NULL,
	"type" "delivery_issue_type" NOT NULL,
	"description" text NOT NULL,
	"resolution" "delivery_issue_resolution" DEFAULT 'not_decided' NOT NULL,
	"status" "delivery_issue_status" DEFAULT 'open' NOT NULL,
	"resolved_at" timestamp with time zone,
	"created_by_admin_id" uuid
);
--> statement-breakpoint
ALTER TABLE "delivery_issue_photos" ADD CONSTRAINT "delivery_issue_photos_issue_id_delivery_issues_id_fk" FOREIGN KEY ("issue_id") REFERENCES "public"."delivery_issues"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "delivery_issues" ADD CONSTRAINT "delivery_issues_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "delivery_issues" ADD CONSTRAINT "delivery_issues_created_by_admin_id_admin_users_id_fk" FOREIGN KEY ("created_by_admin_id") REFERENCES "public"."admin_users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "delivery_issue_photos_issue_id_idx" ON "delivery_issue_photos" USING btree ("issue_id");--> statement-breakpoint
CREATE INDEX "delivery_issues_order_id_idx" ON "delivery_issues" USING btree ("order_id");--> statement-breakpoint
CREATE INDEX "delivery_issues_status_idx" ON "delivery_issues" USING btree ("status");--> statement-breakpoint
CREATE INDEX "delivery_issues_created_at_idx" ON "delivery_issues" USING btree ("created_at");