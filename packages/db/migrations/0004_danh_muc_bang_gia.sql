CREATE TYPE "public"."catalog_source" AS ENUM('dms', 'manual');--> statement-breakpoint
CREATE TYPE "public"."item_kind" AS ENUM('vehicle', 'battery', 'part', 'accessory', 'external', 'labor');--> statement-breakpoint
CREATE TYPE "public"."item_tracking" AS ENUM('serial', 'qty', 'none');--> statement-breakpoint
CREATE TYPE "public"."price_kind" AS ENUM('retail', 'wholesale');--> statement-breakpoint
ALTER TYPE "public"."stock_item_kind" ADD VALUE 'accessory';--> statement-breakpoint
ALTER TYPE "public"."stock_item_kind" ADD VALUE 'external';--> statement-breakpoint
CREATE TABLE "dms_minmax" (
	"branch_id" uuid NOT NULL,
	"product_code" text NOT NULL,
	"product_name" text,
	"min_qty" integer,
	"max_qty" integer,
	"stock_qty" integer,
	"on_ro_qty" integer,
	"on_order_qty" integer,
	"avg_monthly_sales" text,
	"reorder_point" integer,
	"suggested_order_qty" integer NOT NULL,
	"retail_price" numeric(18, 0),
	"last_batch_id" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "dms_minmax_branch_id_product_code_pk" PRIMARY KEY("branch_id","product_code")
);
--> statement-breakpoint
CREATE TABLE "dms_parts_stock" (
	"branch_id" uuid NOT NULL,
	"product_code" text NOT NULL,
	"product_name" text NOT NULL,
	"category" text,
	"uom" text,
	"stock_qty" integer NOT NULL,
	"retail_price" numeric(18, 0),
	"last_batch_id" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "dms_parts_stock_branch_id_product_code_pk" PRIMARY KEY("branch_id","product_code")
);
--> statement-breakpoint
CREATE TABLE "item_prices" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"item_id" uuid NOT NULL,
	"kind" "price_kind" NOT NULL,
	"branch_id" uuid,
	"price" numeric(18, 0) NOT NULL,
	"effective_from" timestamp with time zone NOT NULL,
	"source" "catalog_source" NOT NULL,
	"dms_batch_id" uuid,
	"note" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "item_prices_price_ck" CHECK ("item_prices"."price" >= 0)
);
--> statement-breakpoint
CREATE TABLE "items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"kind" "item_kind" NOT NULL,
	"product_code" text NOT NULL,
	"name" text NOT NULL,
	"dms_name" text,
	"dms_category" text,
	"uom" text,
	"tracking" "item_tracking" NOT NULL,
	"model" text,
	"barcodes" text[] DEFAULT '{}'::text[] NOT NULL,
	"vat_rate" integer,
	"source" "catalog_source" NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "items_vat_rate_ck" CHECK ("items"."vat_rate" is null or "items"."vat_rate" between 0 and 100)
);
--> statement-breakpoint
ALTER TABLE "dms_minmax" ADD CONSTRAINT "dms_minmax_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "public"."branches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dms_minmax" ADD CONSTRAINT "dms_minmax_last_batch_id_dms_import_batches_id_fk" FOREIGN KEY ("last_batch_id") REFERENCES "public"."dms_import_batches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dms_parts_stock" ADD CONSTRAINT "dms_parts_stock_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "public"."branches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dms_parts_stock" ADD CONSTRAINT "dms_parts_stock_last_batch_id_dms_import_batches_id_fk" FOREIGN KEY ("last_batch_id") REFERENCES "public"."dms_import_batches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "item_prices" ADD CONSTRAINT "item_prices_item_id_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "item_prices" ADD CONSTRAINT "item_prices_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "public"."branches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "item_prices" ADD CONSTRAINT "item_prices_dms_batch_id_dms_import_batches_id_fk" FOREIGN KEY ("dms_batch_id") REFERENCES "public"."dms_import_batches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "item_prices" ADD CONSTRAINT "item_prices_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "items" ADD CONSTRAINT "items_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "item_prices_lookup_idx" ON "item_prices" USING btree ("item_id","kind","effective_from");--> statement-breakpoint
CREATE UNIQUE INDEX "items_company_code_uq" ON "items" USING btree ("company_id","product_code");--> statement-breakpoint
CREATE INDEX "items_barcodes_idx" ON "items" USING gin ("barcodes");