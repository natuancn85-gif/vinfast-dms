ALTER TABLE "branches" ADD COLUMN "cash_handover_method" text DEFAULT 'cash' NOT NULL;--> statement-breakpoint
ALTER TABLE "cash_shifts" ADD COLUMN "handed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "cash_shifts" ADD COLUMN "handed_by" uuid;--> statement-breakpoint
ALTER TABLE "cash_shifts" ADD COLUMN "handover_method" text;--> statement-breakpoint
ALTER TABLE "cash_shifts" ADD COLUMN "handover_doc_id" uuid;--> statement-breakpoint
ALTER TABLE "cash_shifts" ADD COLUMN "handover_bank_ref" text;--> statement-breakpoint
ALTER TABLE "cash_shifts" ADD CONSTRAINT "cash_shifts_handed_by_users_id_fk" FOREIGN KEY ("handed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cash_shifts" ADD CONSTRAINT "cash_shifts_handover_doc_id_documents_id_fk" FOREIGN KEY ("handover_doc_id") REFERENCES "public"."documents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
-- W40: ca kết trước khi có quy tắc nộp kế toán coi như đã nộp (không bật cảnh báo cho ca cũ).
UPDATE "cash_shifts" SET "handed_at" = "closed_at", "handover_method" = 'cash' WHERE "status" <> 'open' AND "handed_at" IS NULL;
