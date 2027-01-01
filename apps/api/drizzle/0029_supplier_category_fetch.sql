CREATE TABLE "supplier_category_fetch_jobs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by_admin_id" uuid,
	"provider" text NOT NULL,
	"status" text DEFAULT 'running' NOT NULL,
	"cancel_requested" boolean DEFAULT false NOT NULL,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"last_error" text
);
--> statement-breakpoint
CREATE TABLE "supplier_category_fetch_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"job_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"product_id" uuid,
	"sku" text NOT NULL,
	"product_page_url" text,
	"status" text DEFAULT 'pending' NOT NULL,
	"supplier_category" text,
	"reason" text,
	"processed_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "supplier_category_fetch_items" ADD CONSTRAINT "supplier_category_fetch_items_job_id_supplier_category_fetch_jobs_id_fk" FOREIGN KEY ("job_id") REFERENCES "public"."supplier_category_fetch_jobs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_category_fetch_jobs" ADD CONSTRAINT "supplier_category_fetch_jobs_created_by_admin_id_admin_users_id_fk" FOREIGN KEY ("created_by_admin_id") REFERENCES "public"."admin_users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_category_fetch_items" ADD CONSTRAINT "supplier_category_fetch_items_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "supplier_category_fetch_items_job_position_idx" ON "supplier_category_fetch_items" USING btree ("job_id","position");--> statement-breakpoint
CREATE INDEX "supplier_category_fetch_items_job_status_idx" ON "supplier_category_fetch_items" USING btree ("job_id","status");--> statement-breakpoint
CREATE INDEX "supplier_category_fetch_items_job_id_idx" ON "supplier_category_fetch_items" USING btree ("job_id");--> statement-breakpoint
CREATE INDEX "supplier_category_fetch_jobs_status_idx" ON "supplier_category_fetch_jobs" USING btree ("status");--> statement-breakpoint
CREATE INDEX "supplier_category_fetch_jobs_created_at_idx" ON "supplier_category_fetch_jobs" USING btree ("created_at");--> statement-breakpoint
ALTER TABLE "supplier_category_fetch_items" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "supplier_category_fetch_jobs" ENABLE ROW LEVEL SECURITY;
