CREATE TYPE "public"."vehicle_sale_status" AS ENUM('ordered', 'vin_matched', 'delivered', 'cancelled');--> statement-breakpoint
CREATE TABLE "vehicle_sales" (
	"id" uuid PRIMARY KEY NOT NULL,
	"branch_id" uuid NOT NULL,
	"customer_id" uuid NOT NULL,
	"salesperson_id" uuid,
	"status" "vehicle_sale_status" DEFAULT 'ordered' NOT NULL,
	"product_code" text NOT NULL,
	"model" text NOT NULL,
	"color" text,
	"battery_service" text NOT NULL,
	"battery_product_code" text,
	"price_date" date NOT NULL,
	"list_price" numeric(18, 0) NOT NULL,
	"battery_price" numeric(18, 0) DEFAULT '0' NOT NULL,
	"discount" numeric(18, 0) DEFAULT '0' NOT NULL,
	"total" numeric(18, 0) NOT NULL,
	"vat_rate" integer NOT NULL,
	"paid" numeric(18, 0) DEFAULT '0' NOT NULL,
	"due_date" date,
	"needs_approval" boolean DEFAULT false NOT NULL,
	"approved_by" uuid,
	"vin" text,
	"vin_matched_at" timestamp with time zone,
	"warehouse_id" uuid,
	"handover" jsonb,
	"delivered_at" timestamp with time zone,
	"delivery_doc_id" uuid,
	"cost" numeric(18, 0),
	"cancel_reason" text,
	"dms_so_code" text,
	"dms_status" text,
	"dms_invoiced_at" timestamp with time zone,
	"dms_delivered_at" timestamp with time zone,
	"dms_seen_at" timestamp with time zone,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "customers" ADD COLUMN "id_no" text;--> statement-breakpoint
ALTER TABLE "customers" ADD COLUMN "birth_date" date;--> statement-breakpoint
ALTER TABLE "customers" ADD COLUMN "gender" text;--> statement-breakpoint
ALTER TABLE "vehicle_sales" ADD CONSTRAINT "vehicle_sales_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "public"."branches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vehicle_sales" ADD CONSTRAINT "vehicle_sales_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vehicle_sales" ADD CONSTRAINT "vehicle_sales_salesperson_id_users_id_fk" FOREIGN KEY ("salesperson_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vehicle_sales" ADD CONSTRAINT "vehicle_sales_approved_by_users_id_fk" FOREIGN KEY ("approved_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vehicle_sales" ADD CONSTRAINT "vehicle_sales_warehouse_id_warehouses_id_fk" FOREIGN KEY ("warehouse_id") REFERENCES "public"."warehouses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vehicle_sales" ADD CONSTRAINT "vehicle_sales_delivery_doc_id_documents_id_fk" FOREIGN KEY ("delivery_doc_id") REFERENCES "public"."documents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vehicle_sales" ADD CONSTRAINT "vehicle_sales_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "vehicle_sales_branch_idx" ON "vehicle_sales" USING btree ("branch_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "vehicle_sales_vin_uq" ON "vehicle_sales" USING btree ("vin") WHERE "vehicle_sales"."vin" is not null and "vehicle_sales"."status" <> 'cancelled';--> statement-breakpoint
CREATE UNIQUE INDEX "vehicle_sales_dms_so_uq" ON "vehicle_sales" USING btree ("dms_so_code") WHERE "vehicle_sales"."dms_so_code" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "customers_company_id_no_uq" ON "customers" USING btree ("company_id","id_no") WHERE "customers"."id_no" is not null;