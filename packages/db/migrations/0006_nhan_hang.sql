CREATE TYPE "public"."receipt_kind" AS ENUM('do_vehicle', 'do_parts', 'manual');--> statement-breakpoint
CREATE TABLE "receipt_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"receipt_id" uuid NOT NULL,
	"dms_do_no" text,
	"do_line_key" text,
	"product_code" text NOT NULL,
	"item_kind" text NOT NULL,
	"serial" text,
	"qty_expected" numeric(18, 3),
	"qty_received" numeric(18, 3) NOT NULL,
	"unit_cost" numeric(18, 0) NOT NULL,
	"value" numeric(18, 0) NOT NULL,
	"diff_reason" text,
	"stub" boolean DEFAULT false NOT NULL,
	"stub_resolved_at" timestamp with time zone,
	"stub_doc_id" uuid,
	"engine_no_scanned" text,
	"battery_scanned" text
);
--> statement-breakpoint
CREATE TABLE "receipts" (
	"id" uuid PRIMARY KEY NOT NULL,
	"branch_id" uuid NOT NULL,
	"warehouse_id" uuid NOT NULL,
	"kind" "receipt_kind" NOT NULL,
	"doc_id" uuid,
	"supplier" text,
	"note" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "receipt_lines" ADD CONSTRAINT "receipt_lines_receipt_id_receipts_id_fk" FOREIGN KEY ("receipt_id") REFERENCES "public"."receipts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "receipt_lines" ADD CONSTRAINT "receipt_lines_stub_doc_id_documents_id_fk" FOREIGN KEY ("stub_doc_id") REFERENCES "public"."documents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "receipts" ADD CONSTRAINT "receipts_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "public"."branches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "receipts" ADD CONSTRAINT "receipts_warehouse_id_warehouses_id_fk" FOREIGN KEY ("warehouse_id") REFERENCES "public"."warehouses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "receipts" ADD CONSTRAINT "receipts_doc_id_documents_id_fk" FOREIGN KEY ("doc_id") REFERENCES "public"."documents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "receipts" ADD CONSTRAINT "receipts_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "receipt_lines_receipt_idx" ON "receipt_lines" USING btree ("receipt_id");--> statement-breakpoint
CREATE UNIQUE INDEX "receipt_lines_do_line_uq" ON "receipt_lines" USING btree ("dms_do_no","do_line_key") WHERE "receipt_lines"."do_line_key" is not null;--> statement-breakpoint
CREATE INDEX "receipt_lines_serial_idx" ON "receipt_lines" USING btree ("serial");--> statement-breakpoint
CREATE INDEX "receipts_branch_idx" ON "receipts" USING btree ("branch_id","created_at");