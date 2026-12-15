CREATE TABLE "finance_companies" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"name" text NOT NULL,
	"phone" text,
	"note" text,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "finance_receipt_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"receipt_id" uuid NOT NULL,
	"vehicle_sale_id" uuid NOT NULL,
	"amount" numeric(18, 0) NOT NULL
);
--> statement-breakpoint
CREATE TABLE "finance_receipts" (
	"id" uuid PRIMARY KEY NOT NULL,
	"branch_id" uuid NOT NULL,
	"finance_company_id" uuid NOT NULL,
	"amount" numeric(18, 0) NOT NULL,
	"bank_ref" text NOT NULL,
	"bank_account_id" uuid,
	"received_on" date NOT NULL,
	"note" text,
	"doc_id" uuid NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "vehicle_sales" ADD COLUMN "payment_mode" text DEFAULT 'full' NOT NULL;--> statement-breakpoint
ALTER TABLE "vehicle_sales" ADD COLUMN "finance_company_id" uuid;--> statement-breakpoint
ALTER TABLE "vehicle_sales" ADD COLUMN "finance_amount" numeric(18, 0) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "vehicle_sales" ADD COLUMN "finance_contract_no" text;--> statement-breakpoint
ALTER TABLE "finance_companies" ADD CONSTRAINT "finance_companies_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance_receipt_lines" ADD CONSTRAINT "finance_receipt_lines_receipt_id_finance_receipts_id_fk" FOREIGN KEY ("receipt_id") REFERENCES "public"."finance_receipts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance_receipt_lines" ADD CONSTRAINT "finance_receipt_lines_vehicle_sale_id_vehicle_sales_id_fk" FOREIGN KEY ("vehicle_sale_id") REFERENCES "public"."vehicle_sales"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance_receipts" ADD CONSTRAINT "finance_receipts_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "public"."branches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance_receipts" ADD CONSTRAINT "finance_receipts_finance_company_id_finance_companies_id_fk" FOREIGN KEY ("finance_company_id") REFERENCES "public"."finance_companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance_receipts" ADD CONSTRAINT "finance_receipts_bank_account_id_bank_accounts_id_fk" FOREIGN KEY ("bank_account_id") REFERENCES "public"."bank_accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance_receipts" ADD CONSTRAINT "finance_receipts_doc_id_documents_id_fk" FOREIGN KEY ("doc_id") REFERENCES "public"."documents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance_receipts" ADD CONSTRAINT "finance_receipts_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "finance_companies_name_uq" ON "finance_companies" USING btree ("company_id",lower("name"));--> statement-breakpoint
CREATE INDEX "finance_receipt_lines_sale_idx" ON "finance_receipt_lines" USING btree ("vehicle_sale_id");--> statement-breakpoint
CREATE UNIQUE INDEX "finance_receipt_lines_uq" ON "finance_receipt_lines" USING btree ("receipt_id","vehicle_sale_id");--> statement-breakpoint
CREATE INDEX "finance_receipts_branch_idx" ON "finance_receipts" USING btree ("branch_id","finance_company_id","received_on");--> statement-breakpoint
ALTER TABLE "vehicle_sales" ADD CONSTRAINT "vehicle_sales_finance_company_id_fk" FOREIGN KEY ("finance_company_id") REFERENCES "public"."finance_companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vehicle_sales" ADD CONSTRAINT "vehicle_sales_payment_mode_ck" CHECK ("payment_mode" in ('full', 'installment') and ("payment_mode" = 'full') = ("finance_company_id" is null) and ("payment_mode" = 'full') = ("finance_amount" = 0));--> statement-breakpoint
ALTER TABLE "finance_receipt_lines" ADD CONSTRAINT "finance_receipt_lines_amount_ck" CHECK ("amount" > 0);--> statement-breakpoint
ALTER TABLE "finance_receipts" ADD CONSTRAINT "finance_receipts_amount_ck" CHECK ("amount" > 0);
