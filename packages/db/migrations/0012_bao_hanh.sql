CREATE TYPE "public"."wty_bearer" AS ENUM('customer', 'dealer');--> statement-breakpoint
CREATE TABLE "warranty_policies" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"model_prefix" text NOT NULL,
	"months" integer NOT NULL,
	"max_km" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "wty_decisions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"branch_id" uuid NOT NULL,
	"ro_id" uuid NOT NULL,
	"dms_wc_no" text NOT NULL,
	"bearer" "wty_bearer" NOT NULL,
	"amount" numeric(18, 0) NOT NULL,
	"cost" numeric(18, 0) NOT NULL,
	"note" text,
	"doc_id" uuid,
	"decided_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "wty_parts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"ro_id" uuid NOT NULL,
	"ro_line_id" uuid NOT NULL,
	"product_code" text NOT NULL,
	"new_serial" text,
	"old_serial" text NOT NULL,
	"fault_code" text NOT NULL,
	"photos" text[] NOT NULL,
	"scrap_warehouse_id" uuid NOT NULL,
	"scrap_doc_id" uuid NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "items" ADD COLUMN "wty_excluded" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "repair_order_lines" ADD COLUMN "wty_approved_by" uuid;--> statement-breakpoint
ALTER TABLE "repair_order_lines" ADD COLUMN "wty_approval_reason" text;--> statement-breakpoint
ALTER TABLE "warranty_policies" ADD CONSTRAINT "warranty_policies_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wty_decisions" ADD CONSTRAINT "wty_decisions_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "public"."branches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wty_decisions" ADD CONSTRAINT "wty_decisions_ro_id_repair_orders_id_fk" FOREIGN KEY ("ro_id") REFERENCES "public"."repair_orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wty_decisions" ADD CONSTRAINT "wty_decisions_doc_id_documents_id_fk" FOREIGN KEY ("doc_id") REFERENCES "public"."documents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wty_decisions" ADD CONSTRAINT "wty_decisions_decided_by_users_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wty_parts" ADD CONSTRAINT "wty_parts_ro_id_repair_orders_id_fk" FOREIGN KEY ("ro_id") REFERENCES "public"."repair_orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wty_parts" ADD CONSTRAINT "wty_parts_ro_line_id_repair_order_lines_id_fk" FOREIGN KEY ("ro_line_id") REFERENCES "public"."repair_order_lines"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wty_parts" ADD CONSTRAINT "wty_parts_scrap_warehouse_id_warehouses_id_fk" FOREIGN KEY ("scrap_warehouse_id") REFERENCES "public"."warehouses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wty_parts" ADD CONSTRAINT "wty_parts_scrap_doc_id_documents_id_fk" FOREIGN KEY ("scrap_doc_id") REFERENCES "public"."documents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wty_parts" ADD CONSTRAINT "wty_parts_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "warranty_policies_prefix_uq" ON "warranty_policies" USING btree ("company_id","model_prefix");--> statement-breakpoint
CREATE INDEX "wty_decisions_ro_idx" ON "wty_decisions" USING btree ("ro_id");--> statement-breakpoint
CREATE INDEX "wty_parts_ro_idx" ON "wty_parts" USING btree ("ro_id");--> statement-breakpoint
CREATE UNIQUE INDEX "wty_parts_old_serial_uq" ON "wty_parts" USING btree ("product_code","old_serial");--> statement-breakpoint
ALTER TABLE "repair_order_lines" ADD CONSTRAINT "repair_order_lines_wty_approved_by_users_id_fk" FOREIGN KEY ("wty_approved_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;