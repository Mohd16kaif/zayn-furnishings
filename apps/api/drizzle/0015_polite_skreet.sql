ALTER TABLE "orders" ADD COLUMN "stripe_tax_calculation_id" text;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "stripe_tax_transaction_id" text;