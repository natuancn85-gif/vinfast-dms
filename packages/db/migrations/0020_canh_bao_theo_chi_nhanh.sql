DROP INDEX "alerts_open_uq";--> statement-breakpoint
-- Đóng cảnh báo mở trùng (cùng chi nhánh, mã, ref_id, dms_ref) trước khi tạo chỉ mục mới; giữ cái mở sớm nhất.
UPDATE "alerts" a SET "resolved_at" = now(), "resolved_by" = 'tự động (gộp cảnh báo trùng, W10b)'
WHERE a."resolved_at" IS NULL AND EXISTS (
  SELECT 1 FROM "alerts" b WHERE b."resolved_at" IS NULL AND b."id" <> a."id"
    AND coalesce(b."branch_id", '00000000-0000-0000-0000-000000000000'::uuid) = coalesce(a."branch_id", '00000000-0000-0000-0000-000000000000'::uuid)
    AND b."code" = a."code" AND coalesce(b."ref_id", '') = coalesce(a."ref_id", '') AND coalesce(b."dms_ref", '') = coalesce(a."dms_ref", '')
    AND (b."created_at", b."id") < (a."created_at", a."id")
);--> statement-breakpoint
DROP INDEX "dms_import_batches_sha_uq";--> statement-breakpoint
CREATE UNIQUE INDEX "alerts_open_key_uq" ON "alerts" USING btree (coalesce("branch_id", '00000000-0000-0000-0000-000000000000'::uuid),"code",coalesce("ref_id", ''),coalesce("dms_ref", '')) WHERE "alerts"."resolved_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "dms_import_batches_sha_branch_uq" ON "dms_import_batches" USING btree ("file_sha256",coalesce("branch_id", '00000000-0000-0000-0000-000000000000'::uuid));