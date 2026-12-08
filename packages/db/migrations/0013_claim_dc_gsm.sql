CREATE TYPE "public"."claim_batch_status" AS ENUM('draft', 'built', 'sent', 'rejected', 'approved', 'cancelled');--> statement-breakpoint
CREATE TYPE "public"."claim_file_kind" AS ENUM('invoice', 'thanks');--> statement-breakpoint
CREATE TABLE "claim_batch_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"batch_id" uuid NOT NULL,
	"vehicle_sale_id" uuid NOT NULL,
	"policy_id" uuid,
	"included" boolean DEFAULT true NOT NULL,
	"position" integer NOT NULL,
	"vin" text NOT NULL,
	"dms_so_code" text,
	"invoice_no" text,
	"invoiced_at" timestamp with time zone,
	"amount" numeric(18, 0) NOT NULL,
	"problems" text[] DEFAULT '{}'::text[] NOT NULL
);
--> statement-breakpoint
CREATE TABLE "claim_batches" (
	"id" uuid PRIMARY KEY NOT NULL,
	"branch_id" uuid NOT NULL,
	"batch_no" text NOT NULL,
	"status" "claim_batch_status" DEFAULT 'draft' NOT NULL,
	"up_to" date NOT NULL,
	"total" numeric(18, 0) DEFAULT '0' NOT NULL,
	"note" text,
	"built_at" timestamp with time zone,
	"dossier" text,
	"sent_at" timestamp with time zone,
	"sent_by" uuid,
	"sent_doc_id" uuid,
	"send_count" integer DEFAULT 0 NOT NULL,
	"dms_dc_no" text,
	"dms_status" text,
	"dms_reason" text,
	"reopen_reason" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "claim_files" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"branch_id" uuid NOT NULL,
	"kind" "claim_file_kind" NOT NULL,
	"vehicle_sale_id" uuid,
	"invoice_no" text,
	"vin" text,
	"file_name" text NOT NULL,
	"sha256" text NOT NULL,
	"bytes" integer NOT NULL,
	"content" "bytea" NOT NULL,
	"uploaded_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "claim_policies" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"model_prefix" text,
	"amount" numeric(18, 0) NOT NULL,
	"valid_from" date NOT NULL,
	"valid_to" date,
	"needs_thanks" boolean DEFAULT true NOT NULL,
	"note" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "dms_claim_orders" (
	"dms_so_code" text PRIMARY KEY NOT NULL,
	"branch_id" uuid,
	"vin" text,
	"program_name" text,
	"claim_amount" numeric(18, 0),
	"claim_status" text NOT NULL,
	"dms_dc_no" text,
	"dms_einvoice_no" text,
	"invoiced_at" timestamp with time zone,
	"last_batch_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "gsm_bookings" (
	"dms_gsm_no" text PRIMARY KEY NOT NULL,
	"branch_id" uuid NOT NULL,
	"amount" numeric(18, 0) NOT NULL,
	"doc_id" uuid NOT NULL,
	"booked_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "claim_batch_lines" ADD CONSTRAINT "claim_batch_lines_batch_id_claim_batches_id_fk" FOREIGN KEY ("batch_id") REFERENCES "public"."claim_batches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "claim_batch_lines" ADD CONSTRAINT "claim_batch_lines_vehicle_sale_id_vehicle_sales_id_fk" FOREIGN KEY ("vehicle_sale_id") REFERENCES "public"."vehicle_sales"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "claim_batch_lines" ADD CONSTRAINT "claim_batch_lines_policy_id_claim_policies_id_fk" FOREIGN KEY ("policy_id") REFERENCES "public"."claim_policies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "claim_batches" ADD CONSTRAINT "claim_batches_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "public"."branches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "claim_batches" ADD CONSTRAINT "claim_batches_sent_by_users_id_fk" FOREIGN KEY ("sent_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "claim_batches" ADD CONSTRAINT "claim_batches_sent_doc_id_documents_id_fk" FOREIGN KEY ("sent_doc_id") REFERENCES "public"."documents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "claim_batches" ADD CONSTRAINT "claim_batches_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "claim_files" ADD CONSTRAINT "claim_files_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "public"."branches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "claim_files" ADD CONSTRAINT "claim_files_vehicle_sale_id_vehicle_sales_id_fk" FOREIGN KEY ("vehicle_sale_id") REFERENCES "public"."vehicle_sales"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "claim_files" ADD CONSTRAINT "claim_files_uploaded_by_users_id_fk" FOREIGN KEY ("uploaded_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "claim_policies" ADD CONSTRAINT "claim_policies_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "claim_policies" ADD CONSTRAINT "claim_policies_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dms_claim_orders" ADD CONSTRAINT "dms_claim_orders_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "public"."branches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dms_claim_orders" ADD CONSTRAINT "dms_claim_orders_last_batch_id_dms_import_batches_id_fk" FOREIGN KEY ("last_batch_id") REFERENCES "public"."dms_import_batches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gsm_bookings" ADD CONSTRAINT "gsm_bookings_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "public"."branches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gsm_bookings" ADD CONSTRAINT "gsm_bookings_doc_id_documents_id_fk" FOREIGN KEY ("doc_id") REFERENCES "public"."documents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gsm_bookings" ADD CONSTRAINT "gsm_bookings_booked_by_users_id_fk" FOREIGN KEY ("booked_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "claim_batch_lines_uq" ON "claim_batch_lines" USING btree ("batch_id","vehicle_sale_id");--> statement-breakpoint
CREATE INDEX "claim_batch_lines_sale_idx" ON "claim_batch_lines" USING btree ("vehicle_sale_id");--> statement-breakpoint
CREATE UNIQUE INDEX "claim_batches_no_uq" ON "claim_batches" USING btree ("branch_id","batch_no");--> statement-breakpoint
CREATE UNIQUE INDEX "claim_files_sha_uq" ON "claim_files" USING btree ("branch_id","kind","sha256");--> statement-breakpoint
CREATE INDEX "claim_files_sale_idx" ON "claim_files" USING btree ("vehicle_sale_id");--> statement-breakpoint
CREATE UNIQUE INDEX "claim_policies_code_uq" ON "claim_policies" USING btree ("company_id","code");--> statement-breakpoint
CREATE INDEX "dms_claim_orders_dc_idx" ON "dms_claim_orders" USING btree ("dms_dc_no");--> statement-breakpoint
-- T12B: quyền làm claim cho vai trò có sẵn (seed chỉ chạy lúc dựng mới).
UPDATE "roles" SET "permissions" = array_append("permissions", 'claims.manage') WHERE "code" IN ('manager', 'accountant') AND NOT ('claims.manage' = ANY("permissions"));
