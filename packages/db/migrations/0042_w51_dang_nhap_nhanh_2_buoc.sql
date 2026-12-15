CREATE TABLE "trusted_devices" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"secret_hash" text NOT NULL,
	"pin_hash" text NOT NULL,
	"password_stamp" text NOT NULL,
	"failed_pins" integer DEFAULT 0 NOT NULL,
	"user_agent" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_used_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"revoked_by" text,
	CONSTRAINT "trusted_devices_failed_ck" CHECK ("trusted_devices"."failed_pins" >= 0)
);
--> statement-breakpoint
ALTER TABLE "user_sessions" ADD COLUMN "refresh_hash" text;--> statement-breakpoint
ALTER TABLE "user_sessions" ADD COLUMN "device_id" uuid;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "totp_secret" text;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "totp_enabled_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "totp_last_step" integer;--> statement-breakpoint
ALTER TABLE "trusted_devices" ADD CONSTRAINT "trusted_devices_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "trusted_devices_user_idx" ON "trusted_devices" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "user_sessions_refresh_uq" ON "user_sessions" USING btree ("refresh_hash");--> statement-breakpoint
-- W51 (tiêu chí 2.4): sổ kho, sổ tiền chỉ ghi thêm; chứng từ không xóa, chỉ được đổi trạng thái "đã ghi" → "đã hủy" (khi ghi chứng từ đảo).
CREATE OR REPLACE FUNCTION ledger_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Sổ kho / sổ tiền chỉ ghi thêm, không sửa, không xóa (%). Sửa sai bằng chứng từ đảo.', TG_TABLE_NAME;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER stock_ledger_no_update_delete BEFORE UPDATE OR DELETE ON "stock_ledger" FOR EACH ROW EXECUTE FUNCTION ledger_append_only();
--> statement-breakpoint
CREATE TRIGGER money_ledger_no_update_delete BEFORE UPDATE OR DELETE ON "money_ledger" FOR EACH ROW EXECUTE FUNCTION ledger_append_only();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION documents_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Chứng từ đã ghi không xóa được (%). Hủy bằng chứng từ đảo.', OLD.doc_no;
  END IF;
  IF NEW.status <> OLD.status AND NOT (OLD.status = 'posted' AND NEW.status = 'cancelled') THEN
    RAISE EXCEPTION 'Chứng từ % chỉ đổi được từ đã ghi sang đã hủy.', OLD.doc_no;
  END IF;
  IF (NEW.id, NEW.doc_type, NEW.doc_no, NEW.branch_id, NEW.txn_time, NEW.created_by, NEW.reason, NEW.reverses_id, NEW.payload, NEW.created_at)
     IS DISTINCT FROM (OLD.id, OLD.doc_type, OLD.doc_no, OLD.branch_id, OLD.txn_time, OLD.created_by, OLD.reason, OLD.reverses_id, OLD.payload, OLD.created_at) THEN
    RAISE EXCEPTION 'Chứng từ % đã ghi không sửa được nội dung.', OLD.doc_no;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER documents_no_edit_delete BEFORE UPDATE OR DELETE ON "documents" FOR EACH ROW EXECUTE FUNCTION documents_guard();
