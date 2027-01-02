CREATE TABLE "supplier_page_breadcrumbs" (
	"page_url" text PRIMARY KEY NOT NULL,
	"title_lines" text[] NOT NULL,
	"breadcrumb_lines" text[] NOT NULL,
	"breadcrumb_trail" text[] NOT NULL,
	"read_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "supplier_category_mappings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"supplier_id" uuid NOT NULL,
	"supplier_category" text NOT NULL,
	"category_id" uuid
);
--> statement-breakpoint
ALTER TABLE "supplier_category_mappings" ADD CONSTRAINT "supplier_category_mappings_supplier_id_suppliers_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."suppliers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_category_mappings" ADD CONSTRAINT "supplier_category_mappings_category_id_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."categories"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "supplier_category_mappings_supplier_category_idx" ON "supplier_category_mappings" USING btree ("supplier_id","supplier_category");--> statement-breakpoint
ALTER TABLE "supplier_page_breadcrumbs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "supplier_category_mappings" ENABLE ROW LEVEL SECURITY;
