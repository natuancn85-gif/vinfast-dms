CREATE TYPE "public"."commission_kind" AS ENUM('pct', 'amount');--> statement-breakpoint
CREATE TABLE "commission_rules" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"table_id" uuid NOT NULL,
	"group_name" text,
	"product_code" text,
	"kind" "commission_kind" NOT NULL,
	"value" numeric(18, 2) NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "commission_rules_value_ck" CHECK ("commission_rules"."value" >= 0 and ("commission_rules"."kind" <> 'pct' or "commission_rules"."value" <= 100))
);
--> statement-breakpoint
CREATE TABLE "commission_tables" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"name" text NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "staff_commission" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"table_id" uuid NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "retail_sales" ADD COLUMN "seller_id" uuid;--> statement-breakpoint
ALTER TABLE "commission_rules" ADD CONSTRAINT "commission_rules_table_id_commission_tables_id_fk" FOREIGN KEY ("table_id") REFERENCES "public"."commission_tables"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commission_rules" ADD CONSTRAINT "commission_rules_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commission_tables" ADD CONSTRAINT "commission_tables_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "staff_commission" ADD CONSTRAINT "staff_commission_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "staff_commission" ADD CONSTRAINT "staff_commission_table_id_commission_tables_id_fk" FOREIGN KEY ("table_id") REFERENCES "public"."commission_tables"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "commission_rules_target_uq" ON "commission_rules" USING btree ("table_id",coalesce("group_name", ''),coalesce("product_code", ''));--> statement-breakpoint
ALTER TABLE "retail_sales" ADD CONSTRAINT "retail_sales_seller_id_users_id_fk" FOREIGN KEY ("seller_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;