CREATE TABLE "product_import_profiles" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"name" text NOT NULL,
	"owner_admin_id" uuid,
	"header_fingerprint" text NOT NULL,
	"config" jsonb NOT NULL
);
--> statement-breakpoint
ALTER TABLE "product_import_profiles" ADD CONSTRAINT "product_import_profiles_owner_admin_id_admin_users_id_fk" FOREIGN KEY ("owner_admin_id") REFERENCES "public"."admin_users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "product_import_profiles_owner_idx" ON "product_import_profiles" USING btree ("owner_admin_id");--> statement-breakpoint
CREATE INDEX "product_import_profiles_fingerprint_idx" ON "product_import_profiles" USING btree ("header_fingerprint");