CREATE TABLE "admin_password_tokens" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"admin_user_id" uuid NOT NULL,
	"purpose" text NOT NULL,
	"token_hash" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "admin_password_tokens_token_hash_unique" UNIQUE("token_hash"),
	CONSTRAINT "admin_password_tokens_purpose_valid" CHECK ("admin_password_tokens"."purpose" in ('set', 'reset'))
);
--> statement-breakpoint
ALTER TABLE "admin_users" ADD COLUMN "password_hash" text;--> statement-breakpoint
ALTER TABLE "admin_users" ADD COLUMN "password_set_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "admin_users" ADD COLUMN "failed_login_count" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "admin_users" ADD COLUMN "locked_until" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "admin_password_tokens" ADD CONSTRAINT "admin_password_tokens_admin_user_id_admin_users_id_fk" FOREIGN KEY ("admin_user_id") REFERENCES "public"."admin_users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "admin_password_tokens_admin_user_id_idx" ON "admin_password_tokens" USING btree ("admin_user_id");--> statement-breakpoint
CREATE INDEX "admin_password_tokens_expires_at_idx" ON "admin_password_tokens" USING btree ("expires_at");--> statement-breakpoint
ALTER TABLE "admin_password_tokens" ENABLE ROW LEVEL SECURITY;