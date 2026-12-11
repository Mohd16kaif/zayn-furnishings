ALTER TABLE "products" ADD COLUMN "image_download_failure_code" text;--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN "image_download_failure_message" text;--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN "image_download_failed_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "products_image_download_failure_code_idx" ON "products" USING btree ("image_download_failure_code");