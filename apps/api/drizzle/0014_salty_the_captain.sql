ALTER TABLE "customers" DROP CONSTRAINT "customers_auth_user_id_unique";--> statement-breakpoint
ALTER TABLE "customers" DROP COLUMN "auth_user_id";