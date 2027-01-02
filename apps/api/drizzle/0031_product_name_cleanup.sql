CREATE TABLE "product_name_cleanup_batches" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"admin_user_id" uuid NOT NULL,
	"supplier_id" uuid,
	"item_count" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"undone_at" timestamp with time zone,
	"undone_by_admin_user_id" uuid
);
--> statement-breakpoint
CREATE TABLE "product_name_cleanup_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"batch_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"old_name" text NOT NULL,
	"new_name" text NOT NULL,
	"old_description" text,
	"new_description" text,
	"old_seo_title" text,
	"new_seo_title" text,
	"old_seo_description" text,
	"new_seo_description" text,
	"old_key_features" text[],
	"new_key_features" text[]
);
--> statement-breakpoint
ALTER TABLE "product_name_cleanup_batches" ADD CONSTRAINT "product_name_cleanup_batches_admin_user_id_admin_users_id_fk" FOREIGN KEY ("admin_user_id") REFERENCES "public"."admin_users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_name_cleanup_batches" ADD CONSTRAINT "product_name_cleanup_batches_supplier_id_suppliers_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."suppliers"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_name_cleanup_batches" ADD CONSTRAINT "product_name_cleanup_batches_undone_by_admin_user_id_admin_users_id_fk" FOREIGN KEY ("undone_by_admin_user_id") REFERENCES "public"."admin_users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_name_cleanup_items" ADD CONSTRAINT "product_name_cleanup_items_batch_id_product_name_cleanup_batches_id_fk" FOREIGN KEY ("batch_id") REFERENCES "public"."product_name_cleanup_batches"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_name_cleanup_items" ADD CONSTRAINT "product_name_cleanup_items_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "product_name_cleanup_batches_admin_user_id_idx" ON "product_name_cleanup_batches" USING btree ("admin_user_id");--> statement-breakpoint
CREATE INDEX "product_name_cleanup_batches_supplier_id_idx" ON "product_name_cleanup_batches" USING btree ("supplier_id");--> statement-breakpoint
CREATE INDEX "product_name_cleanup_batches_created_at_idx" ON "product_name_cleanup_batches" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "product_name_cleanup_items_batch_id_idx" ON "product_name_cleanup_items" USING btree ("batch_id");--> statement-breakpoint
CREATE INDEX "product_name_cleanup_items_product_id_idx" ON "product_name_cleanup_items" USING btree ("product_id");--> statement-breakpoint
ALTER TABLE "product_name_cleanup_batches" ADD CONSTRAINT "product_name_cleanup_batches_item_count_positive" CHECK ("item_count" > 0);--> statement-breakpoint
ALTER TABLE "product_name_cleanup_batches" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "product_name_cleanup_items" ENABLE ROW LEVEL SECURITY;
