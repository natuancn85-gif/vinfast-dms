CREATE TYPE "public"."dms_batch_status" AS ENUM('received', 'parsed', 'failed');--> statement-breakpoint
CREATE TYPE "public"."repair_order_status" AS ENUM('draft', 'quoted', 'in_progress', 'done', 'closed', 'cancelled');--> statement-breakpoint
CREATE TABLE "dms_delivery_order_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"branch_id" uuid,
	"dms_do_no" text NOT NULL,
	"line_key" text NOT NULL,
	"dms_poso_no" text,
	"dms_po_no" text,
	"dms_issue_no" text,
	"dms_sap_doc_no" text,
	"dms_einvoice_no" text,
	"pgi_at" timestamp with time zone,
	"category" text,
	"product_code" text NOT NULL,
	"product_name" text,
	"uom" text,
	"qty_delivered" integer NOT NULL,
	"vin" text,
	"wholesale_price" numeric(18, 0),
	"dms_status" text,
	"received_at" timestamp with time zone,
	"last_batch_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "dms_import_batches" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"screen" text,
	"branch_id" uuid,
	"file_name" text NOT NULL,
	"file_sha256" text NOT NULL,
	"status" "dms_batch_status" DEFAULT 'received' NOT NULL,
	"row_count" integer DEFAULT 0 NOT NULL,
	"error_row_count" integer DEFAULT 0 NOT NULL,
	"notes" jsonb,
	"uploaded_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "dms_import_rows" (
	"batch_id" uuid NOT NULL,
	"row_no" integer NOT NULL,
	"raw" jsonb NOT NULL,
	"errors" jsonb DEFAULT '[]'::jsonb NOT NULL,
	CONSTRAINT "dms_import_rows_batch_id_row_no_pk" PRIMARY KEY("batch_id","row_no")
);
--> statement-breakpoint
CREATE TABLE "dms_sales_orders" (
	"dms_so_code" text PRIMARY KEY NOT NULL,
	"branch_id" uuid,
	"dms_status" text NOT NULL,
	"dms_created_at" timestamp with time zone,
	"customer_name" text,
	"customer_phone" text,
	"salesperson" text,
	"model" text NOT NULL,
	"product_code" text,
	"exterior_color" text,
	"vin" text,
	"battery_service" text,
	"deposit" numeric(18, 0),
	"dealer_discount" numeric(18, 0),
	"total_amount" numeric(18, 0),
	"invoiced_at" timestamp with time zone,
	"delivered_at" timestamp with time zone,
	"last_batch_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "dms_work_order_lines" (
	"dms_ro_no" text NOT NULL,
	"line_key" text NOT NULL,
	"line_type" text,
	"item_code" text NOT NULL,
	"item_name" text,
	"pay_type" text NOT NULL,
	"qty" text,
	"qty_issued" integer,
	"qty_returned" integer,
	"unit_price" numeric(18, 0),
	"discount" numeric(18, 0),
	"line_amount" numeric(18, 0),
	"last_batch_id" uuid,
	CONSTRAINT "dms_work_order_lines_dms_ro_no_line_key_pk" PRIMARY KEY("dms_ro_no","line_key")
);
--> statement-breakpoint
CREATE TABLE "dms_work_orders" (
	"dms_ro_no" text PRIMARY KEY NOT NULL,
	"branch_id" uuid,
	"dms_status" text NOT NULL,
	"vin" text NOT NULL,
	"plate_no" text,
	"service_type" text,
	"opened_at" timestamp with time zone NOT NULL,
	"settled_at" timestamp with time zone,
	"completed_at" timestamp with time zone,
	"total_amount" numeric(18, 0),
	"last_batch_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "repair_orders" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"ro_no" text NOT NULL,
	"branch_id" uuid NOT NULL,
	"vin" text NOT NULL,
	"plate_no" text,
	"opened_at" timestamp with time zone NOT NULL,
	"closed_at" timestamp with time zone,
	"status" "repair_order_status" DEFAULT 'draft' NOT NULL,
	"template_code" text,
	"total_amount" numeric(18, 0),
	"dms_ro_no" text,
	"dms_status" text,
	"idempotency_key" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "repair_orders_ro_no_unique" UNIQUE("ro_no"),
	CONSTRAINT "repair_orders_dms_ro_no_unique" UNIQUE("dms_ro_no"),
	CONSTRAINT "repair_orders_idempotency_key_unique" UNIQUE("idempotency_key")
);
--> statement-breakpoint
ALTER TABLE "dms_delivery_order_lines" ADD CONSTRAINT "dms_delivery_order_lines_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "public"."branches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dms_delivery_order_lines" ADD CONSTRAINT "dms_delivery_order_lines_last_batch_id_dms_import_batches_id_fk" FOREIGN KEY ("last_batch_id") REFERENCES "public"."dms_import_batches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dms_import_batches" ADD CONSTRAINT "dms_import_batches_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "public"."branches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dms_import_rows" ADD CONSTRAINT "dms_import_rows_batch_id_dms_import_batches_id_fk" FOREIGN KEY ("batch_id") REFERENCES "public"."dms_import_batches"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dms_sales_orders" ADD CONSTRAINT "dms_sales_orders_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "public"."branches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dms_sales_orders" ADD CONSTRAINT "dms_sales_orders_last_batch_id_dms_import_batches_id_fk" FOREIGN KEY ("last_batch_id") REFERENCES "public"."dms_import_batches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dms_work_order_lines" ADD CONSTRAINT "dms_work_order_lines_last_batch_id_dms_import_batches_id_fk" FOREIGN KEY ("last_batch_id") REFERENCES "public"."dms_import_batches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dms_work_orders" ADD CONSTRAINT "dms_work_orders_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "public"."branches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dms_work_orders" ADD CONSTRAINT "dms_work_orders_last_batch_id_dms_import_batches_id_fk" FOREIGN KEY ("last_batch_id") REFERENCES "public"."dms_import_batches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "repair_orders" ADD CONSTRAINT "repair_orders_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "public"."branches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "dms_do_lines_key_uq" ON "dms_delivery_order_lines" USING btree ("dms_do_no","line_key");--> statement-breakpoint
CREATE INDEX "dms_do_lines_vin_idx" ON "dms_delivery_order_lines" USING btree ("vin");--> statement-breakpoint
CREATE UNIQUE INDEX "dms_import_batches_sha_uq" ON "dms_import_batches" USING btree ("file_sha256");--> statement-breakpoint
CREATE INDEX "dms_import_batches_screen_idx" ON "dms_import_batches" USING btree ("screen","created_at");--> statement-breakpoint
CREATE INDEX "dms_sales_orders_phone_idx" ON "dms_sales_orders" USING btree ("customer_phone");--> statement-breakpoint
CREATE INDEX "dms_sales_orders_vin_idx" ON "dms_sales_orders" USING btree ("vin");--> statement-breakpoint
CREATE INDEX "dms_work_orders_vin_idx" ON "dms_work_orders" USING btree ("vin","opened_at");--> statement-breakpoint
CREATE INDEX "repair_orders_vin_idx" ON "repair_orders" USING btree ("vin","opened_at");