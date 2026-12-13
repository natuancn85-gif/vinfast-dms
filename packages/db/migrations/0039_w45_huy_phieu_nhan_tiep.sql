DROP INDEX "receipt_lines_do_line_uq";--> statement-breakpoint
ALTER TABLE "dms_import_batches" ADD COLUMN "file_modified_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "stock_issues" ADD COLUMN "cancelled_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "stock_issues" ADD COLUMN "cancelled_by" uuid;--> statement-breakpoint
ALTER TABLE "stock_issues" ADD COLUMN "cancel_reason" text;--> statement-breakpoint
ALTER TABLE "receipt_lines" ADD COLUMN "voided" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "receipts" ADD COLUMN "cancelled_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "receipts" ADD COLUMN "cancelled_by" uuid;--> statement-breakpoint
ALTER TABLE "receipts" ADD COLUMN "cancel_reason" text;--> statement-breakpoint
ALTER TABLE "stock_issues" ADD CONSTRAINT "stock_issues_cancelled_by_users_id_fk" FOREIGN KEY ("cancelled_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "receipts" ADD CONSTRAINT "receipts_cancelled_by_users_id_fk" FOREIGN KEY ("cancelled_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "receipt_lines_do_serial_uq" ON "receipt_lines" USING btree ("dms_do_no","do_line_key") WHERE "receipt_lines"."do_line_key" is not null and "receipt_lines"."serial" is not null and "receipt_lines"."voided" = false;--> statement-breakpoint
CREATE UNIQUE INDEX "receipt_lines_do_receipt_uq" ON "receipt_lines" USING btree ("receipt_id","dms_do_no","do_line_key") WHERE "receipt_lines"."do_line_key" is not null and "receipt_lines"."serial" is null;