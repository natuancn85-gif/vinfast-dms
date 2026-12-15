ALTER TABLE "audit_log" ADD COLUMN "seq" bigint;--> statement-breakpoint
ALTER TABLE "audit_log" ADD COLUMN "prev_hash" text;--> statement-breakpoint
ALTER TABLE "audit_log" ADD COLUMN "hash" text;--> statement-breakpoint
CREATE UNIQUE INDEX "audit_log_seq_uq" ON "audit_log" USING btree ("seq");--> statement-breakpoint
-- W51 vòng 7 (tiêu chí 1.30): chuỗi băm nhật ký thao tác. Nội dung băm: mọi cột trừ seq / prev_hash / hash, dạng JSON (giờ theo micro giây UTC).
CREATE SEQUENCE IF NOT EXISTS audit_log_seq_seq;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION audit_log_content(r audit_log) RETURNS text LANGUAGE sql STABLE AS $$
  SELECT jsonb_build_array(r.id, floor(extract(epoch FROM r.at) * 1000000)::bigint, r.actor, r.action, r.entity, r.entity_id,
    r.before, r.after, r.user_id, r.branch_id, r.ip, r.user_agent)::text
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION audit_log_chain() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE last text;
BEGIN
  -- Một người ghi một lúc (khóa tới hết giao dịch): số thứ tự và băm trước luôn đúng thứ tự.
  PERFORM pg_advisory_xact_lock(hashtext('audit_log_chain'));
  SELECT hash INTO last FROM audit_log WHERE seq IS NOT NULL ORDER BY seq DESC LIMIT 1;
  NEW.seq := nextval('audit_log_seq_seq');
  NEW.prev_hash := coalesce(last, '');
  NEW.hash := encode(sha256(convert_to(NEW.prev_hash || audit_log_content(NEW), 'UTF8')), 'hex');
  RETURN NEW;
END $$;
--> statement-breakpoint
-- Nối chuỗi cho các dòng đã có (theo giờ ghi).
ALTER TABLE audit_log DISABLE TRIGGER audit_log_no_update_delete;
--> statement-breakpoint
DO $$
DECLARE r audit_log; last text := ''; h text;
BEGIN
  FOR r IN SELECT * FROM audit_log ORDER BY at, id LOOP
    h := encode(sha256(convert_to(last || audit_log_content(r), 'UTF8')), 'hex');
    UPDATE audit_log SET seq = nextval('audit_log_seq_seq'), prev_hash = last, hash = h WHERE id = r.id;
    last := h;
  END LOOP;
END $$;
--> statement-breakpoint
ALTER TABLE audit_log ENABLE TRIGGER audit_log_no_update_delete;
--> statement-breakpoint
CREATE TRIGGER audit_log_chain BEFORE INSERT ON audit_log FOR EACH ROW EXECUTE FUNCTION audit_log_chain();
