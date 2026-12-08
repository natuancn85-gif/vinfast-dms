CREATE TYPE "public"."lead_kind" AS ENUM('consult', 'test_ride', 'hold');--> statement-breakpoint
CREATE TYPE "public"."lead_status" AS ENUM('new', 'contacted', 'appointment', 'won', 'lost');--> statement-breakpoint
CREATE TABLE "online_leads" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"branch_id" uuid NOT NULL,
	"kind" "lead_kind" NOT NULL,
	"name" text NOT NULL,
	"phone" text NOT NULL,
	"product_code" text,
	"preferred_at" timestamp with time zone,
	"note" text,
	"consent_at" timestamp with time zone NOT NULL,
	"status" "lead_status" DEFAULT 'new' NOT NULL,
	"assigned_to" uuid,
	"contacted_at" timestamp with time zone,
	"appointment_at" timestamp with time zone,
	"closed_reason" text,
	"customer_id" uuid,
	"vehicle_sale_id" uuid,
	"source_hash" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "shop_listings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"product_code" text NOT NULL,
	"title" text NOT NULL,
	"description" text,
	"image_url" text,
	"published" boolean DEFAULT false NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "online_leads" ADD CONSTRAINT "online_leads_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "public"."branches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "online_leads" ADD CONSTRAINT "online_leads_assigned_to_users_id_fk" FOREIGN KEY ("assigned_to") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "online_leads" ADD CONSTRAINT "online_leads_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "online_leads" ADD CONSTRAINT "online_leads_vehicle_sale_id_vehicle_sales_id_fk" FOREIGN KEY ("vehicle_sale_id") REFERENCES "public"."vehicle_sales"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shop_listings" ADD CONSTRAINT "shop_listings_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shop_listings" ADD CONSTRAINT "shop_listings_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "online_leads_branch_idx" ON "online_leads" USING btree ("branch_id","status","created_at");--> statement-breakpoint
CREATE INDEX "online_leads_phone_idx" ON "online_leads" USING btree ("phone","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "shop_listings_code_uq" ON "shop_listings" USING btree ("company_id","product_code");