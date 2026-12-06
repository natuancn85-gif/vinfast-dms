CREATE TYPE "public"."ro_line_type" AS ENUM('labor', 'part');--> statement-breakpoint
CREATE TYPE "public"."ro_pay_type" AS ENUM('customer', 'warranty', 'internal');--> statement-breakpoint
CREATE TABLE "repair_order_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"ro_id" uuid NOT NULL,
	"line_no" integer NOT NULL,
	"line_type" "ro_line_type" NOT NULL,
	"product_code" text NOT NULL,
	"name" text NOT NULL,
	"pay_type" "ro_pay_type" NOT NULL,
	"qty" numeric(18, 3) NOT NULL,
	"unit_price" numeric(18, 0) NOT NULL,
	"discount" numeric(18, 0) NOT NULL,
	"amount" numeric(18, 0) NOT NULL,
	"vat_rate" integer NOT NULL,
	"qty_issued" numeric(18, 3) DEFAULT '0' NOT NULL,
	"qty_returned" numeric(18, 3) DEFAULT '0' NOT NULL,
	"cost" numeric(18, 0) DEFAULT '0' NOT NULL,
	"approved_by" uuid
);
--> statement-breakpoint
CREATE TABLE "ro_part_moves" (
	"id" uuid PRIMARY KEY NOT NULL,
	"ro_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"warehouse_id" uuid NOT NULL,
	"doc_id" uuid NOT NULL,
	"lines" jsonb NOT NULL,
	"approved_by" uuid,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ro_tech_logs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"ro_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"action" text NOT NULL,
	"photos" text[] NOT NULL,
	"at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "service_templates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"lines" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "repair_orders" ADD COLUMN "customer_id" uuid;--> statement-breakpoint
ALTER TABLE "repair_orders" ADD COLUMN "advisor_id" uuid;--> statement-breakpoint
ALTER TABLE "repair_orders" ADD COLUMN "odometer" integer;--> statement-breakpoint
ALTER TABLE "repair_orders" ADD COLUMN "service_type" text;--> statement-breakpoint
ALTER TABLE "repair_orders" ADD COLUMN "promised_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "repair_orders" ADD COLUMN "quoted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "repair_orders" ADD COLUMN "released_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "repair_orders" ADD COLUMN "done_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "repair_orders" ADD COLUMN "note" text;--> statement-breakpoint
ALTER TABLE "repair_orders" ADD COLUMN "customer_total" numeric(18, 0);--> statement-breakpoint
ALTER TABLE "repair_orders" ADD COLUMN "paid" numeric(18, 0);--> statement-breakpoint
ALTER TABLE "repair_orders" ADD COLUMN "debt" numeric(18, 0);--> statement-breakpoint
ALTER TABLE "repair_orders" ADD COLUMN "close_doc_id" uuid;--> statement-breakpoint
ALTER TABLE "repair_orders" ADD COLUMN "cancel_reason" text;--> statement-breakpoint
ALTER TABLE "repair_order_lines" ADD CONSTRAINT "repair_order_lines_ro_id_repair_orders_id_fk" FOREIGN KEY ("ro_id") REFERENCES "public"."repair_orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "repair_order_lines" ADD CONSTRAINT "repair_order_lines_approved_by_users_id_fk" FOREIGN KEY ("approved_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ro_part_moves" ADD CONSTRAINT "ro_part_moves_ro_id_repair_orders_id_fk" FOREIGN KEY ("ro_id") REFERENCES "public"."repair_orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ro_part_moves" ADD CONSTRAINT "ro_part_moves_warehouse_id_warehouses_id_fk" FOREIGN KEY ("warehouse_id") REFERENCES "public"."warehouses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ro_part_moves" ADD CONSTRAINT "ro_part_moves_doc_id_documents_id_fk" FOREIGN KEY ("doc_id") REFERENCES "public"."documents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ro_part_moves" ADD CONSTRAINT "ro_part_moves_approved_by_users_id_fk" FOREIGN KEY ("approved_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ro_part_moves" ADD CONSTRAINT "ro_part_moves_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ro_tech_logs" ADD CONSTRAINT "ro_tech_logs_ro_id_repair_orders_id_fk" FOREIGN KEY ("ro_id") REFERENCES "public"."repair_orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ro_tech_logs" ADD CONSTRAINT "ro_tech_logs_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_templates" ADD CONSTRAINT "service_templates_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "repair_order_lines_no_uq" ON "repair_order_lines" USING btree ("ro_id","line_no");--> statement-breakpoint
CREATE INDEX "ro_part_moves_ro_idx" ON "ro_part_moves" USING btree ("ro_id");--> statement-breakpoint
CREATE INDEX "ro_tech_logs_ro_idx" ON "ro_tech_logs" USING btree ("ro_id");--> statement-breakpoint
CREATE UNIQUE INDEX "service_templates_code_uq" ON "service_templates" USING btree ("company_id","code");