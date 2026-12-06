CREATE TABLE "dms_dc_claims" (
	"dms_dc_no" text PRIMARY KEY NOT NULL,
	"branch_id" uuid,
	"dms_status" text NOT NULL,
	"txn_date" timestamp with time zone,
	"dms_created_at" timestamp with time zone,
	"claim_total" numeric(18, 0) NOT NULL,
	"ocr_status" text,
	"last_approved_at" timestamp with time zone,
	"reason" text,
	"last_batch_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "dms_gsm_claims" (
	"dms_gsm_no" text PRIMARY KEY NOT NULL,
	"branch_id" uuid,
	"dms_status" text NOT NULL,
	"payment_period" text,
	"dms_ro_no" text,
	"dms_created_at" timestamp with time zone,
	"amount_pre_vat" numeric(18, 0),
	"amount" numeric(18, 0) NOT NULL,
	"invoice_no_to_vf" text,
	"dms_sap_fi_doc" text,
	"last_batch_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "dms_warranty_claims" (
	"dms_wc_no" text PRIMARY KEY NOT NULL,
	"branch_id" uuid,
	"dms_status" text NOT NULL,
	"dms_ro_no" text,
	"vin" text,
	"dms_created_at" timestamp with time zone,
	"warranty_type" text,
	"claim_type" text,
	"labor_amount_requested" numeric(18, 0),
	"parts_amount_requested" numeric(18, 0),
	"total_requested" numeric(18, 0) NOT NULL,
	"approved_amount" numeric(18, 0),
	"approved_at" timestamp with time zone,
	"locked" text,
	"reason" text,
	"dms_wcs_no" text,
	"last_batch_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "dms_wcs" (
	"dms_wcs_no" text PRIMARY KEY NOT NULL,
	"branch_id" uuid,
	"settlement_period" text NOT NULL,
	"dms_created_at" timestamp with time zone,
	"labor_total" numeric(18, 0),
	"parts_total" numeric(18, 0),
	"request_status" text NOT NULL,
	"lock_status" text,
	"last_batch_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "dms_dc_claims" ADD CONSTRAINT "dms_dc_claims_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "public"."branches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dms_dc_claims" ADD CONSTRAINT "dms_dc_claims_last_batch_id_dms_import_batches_id_fk" FOREIGN KEY ("last_batch_id") REFERENCES "public"."dms_import_batches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dms_gsm_claims" ADD CONSTRAINT "dms_gsm_claims_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "public"."branches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dms_gsm_claims" ADD CONSTRAINT "dms_gsm_claims_last_batch_id_dms_import_batches_id_fk" FOREIGN KEY ("last_batch_id") REFERENCES "public"."dms_import_batches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dms_warranty_claims" ADD CONSTRAINT "dms_warranty_claims_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "public"."branches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dms_warranty_claims" ADD CONSTRAINT "dms_warranty_claims_last_batch_id_dms_import_batches_id_fk" FOREIGN KEY ("last_batch_id") REFERENCES "public"."dms_import_batches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dms_wcs" ADD CONSTRAINT "dms_wcs_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "public"."branches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dms_wcs" ADD CONSTRAINT "dms_wcs_last_batch_id_dms_import_batches_id_fk" FOREIGN KEY ("last_batch_id") REFERENCES "public"."dms_import_batches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "dms_warranty_claims_wcs_idx" ON "dms_warranty_claims" USING btree ("dms_wcs_no");--> statement-breakpoint
CREATE INDEX "dms_warranty_claims_ro_idx" ON "dms_warranty_claims" USING btree ("dms_ro_no");