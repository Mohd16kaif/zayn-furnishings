ALTER TABLE "orders" ADD COLUMN "ready_for_delivery_text_status" text;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "ready_for_delivery_text_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "ready_for_delivery_text_error" text;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "out_for_delivery_text_status" text;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "out_for_delivery_text_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "out_for_delivery_text_error" text;