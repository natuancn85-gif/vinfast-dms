-- W51 (tiêu chí 4.3): tìm hàng theo một đoạn mã / tên (ilike '%...%') dùng chỉ mục trigram, nhanh với hàng chục nghìn mã.
CREATE EXTENSION IF NOT EXISTS pg_trgm;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "items_name_trgm_idx" ON "items" USING gin ("name" gin_trgm_ops);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "items_code_trgm_idx" ON "items" USING gin ("product_code" gin_trgm_ops);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "customers_name_trgm_idx" ON "customers" USING gin ("name" gin_trgm_ops);
