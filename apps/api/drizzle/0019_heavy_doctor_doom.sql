ALTER TABLE "products" ADD COLUMN "key_features" text[];--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN "dimensions_text" text;--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN "style" text;--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN "assembly_required" boolean;--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN "pending_image_urls" text[];