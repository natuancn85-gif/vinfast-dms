-- W41: Lịch sử thao tác chỉ ghi thêm (append-only): không sửa, không xóa dòng nào, kể cả chủ đại lý.
CREATE OR REPLACE FUNCTION audit_log_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Lịch sử thao tác chỉ ghi thêm, không sửa, không xóa (audit_log)';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER audit_log_no_update_delete BEFORE UPDATE OR DELETE ON "audit_log" FOR EACH ROW EXECUTE FUNCTION audit_log_append_only();
