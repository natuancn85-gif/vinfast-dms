CREATE TABLE "einvoice_adjustments" (
	"doc_id" uuid PRIMARY KEY NOT NULL,
	"branch_id" uuid NOT NULL,
	"invoice_no" text NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "einvoice_adjustments" ADD CONSTRAINT "einvoice_adjustments_doc_id_documents_id_fk" FOREIGN KEY ("doc_id") REFERENCES "public"."documents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "einvoice_adjustments" ADD CONSTRAINT "einvoice_adjustments_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "public"."branches"("id") ON DELETE no action ON UPDATE no action;