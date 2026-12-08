CREATE TYPE "public"."doc_status" AS ENUM('posted', 'cancelled');--> statement-breakpoint
CREATE TYPE "public"."stock_item_kind" AS ENUM('vehicle', 'battery', 'part');--> statement-breakpoint
CREATE TABLE "doc_counters" (
	"branch_id" uuid NOT NULL,
	"doc_type" text NOT NULL,
	"period" text NOT NULL,
	"last_no" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "doc_counters_branch_id_doc_type_period_pk" PRIMARY KEY("branch_id","doc_type","period")
);
--> statement-breakpoint
CREATE TABLE "documents" (
	"id" uuid PRIMARY KEY NOT NULL,
	"doc_type" text NOT NULL,
	"doc_no" text NOT NULL,
	"branch_id" uuid NOT NULL,
	"status" "doc_status" DEFAULT 'posted' NOT NULL,
	"txn_time" timestamp with time zone NOT NULL,
	"created_by" uuid,
	"reason" text,
	"reverses_id" uuid,
	"payload" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "documents_doc_no_unique" UNIQUE("doc_no"),
	CONSTRAINT "documents_reversal_reason_ck" CHECK ("documents"."reverses_id" is null or "documents"."reason" is not null)
);
--> statement-breakpoint
CREATE TABLE "money_ledger" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"doc_id" uuid NOT NULL,
	"line_no" integer NOT NULL,
	"branch_id" uuid NOT NULL,
	"account" text NOT NULL,
	"partner" text,
	"amount" numeric(18, 0) NOT NULL,
	"dms_ref" text,
	"memo" text,
	"txn_time" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "roles" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"permissions" text[] DEFAULT '{}'::text[] NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "roles_code_unique" UNIQUE("code")
);
--> statement-breakpoint
CREATE TABLE "stock_ledger" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"doc_id" uuid NOT NULL,
	"line_no" integer NOT NULL,
	"branch_id" uuid NOT NULL,
	"warehouse_id" uuid NOT NULL,
	"location_id" uuid,
	"item_kind" "stock_item_kind" NOT NULL,
	"product_code" text NOT NULL,
	"serial" text,
	"qty" numeric(18, 3) NOT NULL,
	"value" numeric(18, 0) NOT NULL,
	"txn_time" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "user_branch_roles" (
	"user_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"role_id" uuid NOT NULL,
	CONSTRAINT "user_branch_roles_user_id_branch_id_role_id_pk" PRIMARY KEY("user_id","branch_id","role_id")
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"username" text NOT NULL,
	"full_name" text NOT NULL,
	"password_hash" text NOT NULL,
	"must_change_password" boolean DEFAULT true NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "users_username_unique" UNIQUE("username")
);
--> statement-breakpoint
ALTER TABLE "doc_counters" ADD CONSTRAINT "doc_counters_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "public"."branches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "documents" ADD CONSTRAINT "documents_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "public"."branches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "documents" ADD CONSTRAINT "documents_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "money_ledger" ADD CONSTRAINT "money_ledger_doc_id_documents_id_fk" FOREIGN KEY ("doc_id") REFERENCES "public"."documents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "money_ledger" ADD CONSTRAINT "money_ledger_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "public"."branches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_ledger" ADD CONSTRAINT "stock_ledger_doc_id_documents_id_fk" FOREIGN KEY ("doc_id") REFERENCES "public"."documents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_ledger" ADD CONSTRAINT "stock_ledger_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "public"."branches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_ledger" ADD CONSTRAINT "stock_ledger_warehouse_id_warehouses_id_fk" FOREIGN KEY ("warehouse_id") REFERENCES "public"."warehouses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_ledger" ADD CONSTRAINT "stock_ledger_location_id_locations_id_fk" FOREIGN KEY ("location_id") REFERENCES "public"."locations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_branch_roles" ADD CONSTRAINT "user_branch_roles_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_branch_roles" ADD CONSTRAINT "user_branch_roles_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "public"."branches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_branch_roles" ADD CONSTRAINT "user_branch_roles_role_id_roles_id_fk" FOREIGN KEY ("role_id") REFERENCES "public"."roles"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "documents_reverses_uq" ON "documents" USING btree ("reverses_id");--> statement-breakpoint
CREATE INDEX "documents_branch_type_idx" ON "documents" USING btree ("branch_id","doc_type","txn_time");--> statement-breakpoint
CREATE UNIQUE INDEX "money_ledger_doc_line_uq" ON "money_ledger" USING btree ("doc_id","line_no");--> statement-breakpoint
CREATE INDEX "money_ledger_account_idx" ON "money_ledger" USING btree ("branch_id","account","txn_time");--> statement-breakpoint
CREATE INDEX "money_ledger_partner_idx" ON "money_ledger" USING btree ("partner","account");--> statement-breakpoint
CREATE UNIQUE INDEX "stock_ledger_doc_line_uq" ON "stock_ledger" USING btree ("doc_id","line_no");--> statement-breakpoint
CREATE INDEX "stock_ledger_item_idx" ON "stock_ledger" USING btree ("branch_id","product_code","txn_time");--> statement-breakpoint
CREATE INDEX "stock_ledger_serial_idx" ON "stock_ledger" USING btree ("serial");