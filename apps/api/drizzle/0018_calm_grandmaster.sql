ALTER TABLE "categories" ADD COLUMN "focal_x" integer DEFAULT 50 NOT NULL;--> statement-breakpoint
ALTER TABLE "categories" ADD COLUMN "focal_y" integer DEFAULT 50 NOT NULL;--> statement-breakpoint
ALTER TABLE "product_images" ADD COLUMN "focal_x" integer DEFAULT 50 NOT NULL;--> statement-breakpoint
ALTER TABLE "product_images" ADD COLUMN "focal_y" integer DEFAULT 50 NOT NULL;--> statement-breakpoint
ALTER TABLE "content_blocks" ADD COLUMN "focal_x" integer DEFAULT 50 NOT NULL;--> statement-breakpoint
ALTER TABLE "content_blocks" ADD COLUMN "focal_y" integer DEFAULT 50 NOT NULL;--> statement-breakpoint
ALTER TABLE "categories" ADD CONSTRAINT "categories_focal_x_range" CHECK ("categories"."focal_x" between 0 and 100);--> statement-breakpoint
ALTER TABLE "categories" ADD CONSTRAINT "categories_focal_y_range" CHECK ("categories"."focal_y" between 0 and 100);--> statement-breakpoint
ALTER TABLE "product_images" ADD CONSTRAINT "product_images_focal_x_range" CHECK ("product_images"."focal_x" between 0 and 100);--> statement-breakpoint
ALTER TABLE "product_images" ADD CONSTRAINT "product_images_focal_y_range" CHECK ("product_images"."focal_y" between 0 and 100);--> statement-breakpoint
ALTER TABLE "content_blocks" ADD CONSTRAINT "content_blocks_focal_x_range" CHECK ("content_blocks"."focal_x" between 0 and 100);--> statement-breakpoint
ALTER TABLE "content_blocks" ADD CONSTRAINT "content_blocks_focal_y_range" CHECK ("content_blocks"."focal_y" between 0 and 100);