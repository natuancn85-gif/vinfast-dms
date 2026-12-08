CREATE TYPE "public"."purchase_status" AS ENUM('draft', 'exported', 'matched', 'cancelled');--> statement-breakpoint
CREATE TYPE "public"."purchase_type" AS ENUM('reserve', 'urgent');--> statement-breakpoint
CREATE TABLE "dms_poso_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"branch_id" uuid,
	"dms_po_no" text NOT NULL,
	"dms_poso_no" text,
	"line_key" text NOT NULL,
	"dms_created_at" timestamp with time zone,
	"order_type" text,
	"category" text,
	"product_code" text NOT NULL,
	"product_name" text,
	"qty_ordered" integer NOT NULL,
	"qty_confirmed" integer,
	"wholesale_price" numeric(18, 0),
	"desired_date" timestamp with time zone,
	"dms_status" text,
	"last_batch_id" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "purchase_order_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"order_id" uuid NOT NULL,
	"product_code" text NOT NULL,
	"qty" integer NOT NULL,
	"suggested_qty" integer,
	"pm_suggested_qty" numeric(18, 3)
);
--> statement-breakpoint
CREATE TABLE "purchase_orders" (
	"id" uuid PRIMARY KEY NOT NULL,
	"branch_id" uuid NOT NULL,
	"status" "purchase_status" DEFAULT 'draft' NOT NULL,
	"order_type" "purchase_type" NOT NULL,
	"dms_ro_no" text,
	"desired_date" timestamp with time zone,
	"dms_po_no" text,
	"note" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"exported_at" timestamp with time zone,
	"matched_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "dms_poso_lines" ADD CONSTRAINT "dms_poso_lines_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "public"."branches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dms_poso_lines" ADD CONSTRAINT "dms_poso_lines_last_batch_id_dms_import_batches_id_fk" FOREIGN KEY ("last_batch_id") REFERENCES "public"."dms_import_batches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_order_lines" ADD CONSTRAINT "purchase_order_lines_order_id_purchase_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."purchase_orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "public"."branches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "dms_poso_lines_key_uq" ON "dms_poso_lines" USING btree ("dms_po_no","line_key");--> statement-breakpoint
CREATE INDEX "dms_poso_lines_branch_idx" ON "dms_poso_lines" USING btree ("branch_id");--> statement-breakpoint
CREATE INDEX "purchase_order_lines_order_idx" ON "purchase_order_lines" USING btree ("order_id");--> statement-breakpoint
CREATE INDEX "purchase_orders_branch_idx" ON "purchase_orders" USING btree ("branch_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "purchase_orders_po_uq" ON "purchase_orders" USING btree ("dms_po_no");