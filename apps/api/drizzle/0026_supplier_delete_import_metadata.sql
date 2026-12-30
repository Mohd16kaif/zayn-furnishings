ALTER TABLE "products" ADD COLUMN "source_file_name" text;--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN "source_row_number" integer;--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN "imported_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "admin_users" ADD COLUMN "danger_totp_last_step" bigint;--> statement-breakpoint
ALTER TABLE "products" ADD CONSTRAINT "products_source_row_number_positive" CHECK ("products"."source_row_number" is null or "products"."source_row_number" >= 1);