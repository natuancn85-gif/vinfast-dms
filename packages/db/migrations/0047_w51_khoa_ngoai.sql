-- W51 vòng 7 (tiêu chí 3.14): khóa ngoại cho các cột *_id còn thiếu. Thêm NOT VALID (không khóa bảng lâu, không hỏng khi dữ liệu cũ
-- có dòng lệch), rồi thử VALIDATE: dữ liệu cũ đúng hết thì khóa đầy đủ; có dòng lệch thì giữ NOT VALID (dòng mới vẫn bị kiểm) và báo NOTICE.
ALTER TABLE "repair_orders" ADD CONSTRAINT "repair_orders_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE no action ON UPDATE no action NOT VALID;
--> statement-breakpoint
ALTER TABLE "repair_orders" ADD CONSTRAINT "repair_orders_advisor_id_users_id_fk" FOREIGN KEY ("advisor_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action NOT VALID;
--> statement-breakpoint
ALTER TABLE "repair_orders" ADD CONSTRAINT "repair_orders_close_doc_id_documents_id_fk" FOREIGN KEY ("close_doc_id") REFERENCES "public"."documents"("id") ON DELETE no action ON UPDATE no action NOT VALID;
--> statement-breakpoint
ALTER TABLE "documents" ADD CONSTRAINT "documents_reverses_id_documents_id_fk" FOREIGN KEY ("reverses_id") REFERENCES "public"."documents"("id") ON DELETE no action ON UPDATE no action NOT VALID;
--> statement-breakpoint
ALTER TABLE "user_sessions" ADD CONSTRAINT "user_sessions_device_id_trusted_devices_id_fk" FOREIGN KEY ("device_id") REFERENCES "public"."trusted_devices"("id") ON DELETE no action ON UPDATE no action NOT VALID;
--> statement-breakpoint
ALTER TABLE "receipts" ADD CONSTRAINT "receipts_supplier_id_suppliers_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."suppliers"("id") ON DELETE no action ON UPDATE no action NOT VALID;
--> statement-breakpoint
DO $$
BEGIN
  BEGIN
    ALTER TABLE "repair_orders" VALIDATE CONSTRAINT "repair_orders_customer_id_customers_id_fk";
  EXCEPTION WHEN foreign_key_violation THEN
    RAISE NOTICE 'Khóa ngoại repair_orders_customer_id_customers_id_fk: dữ liệu cũ có dòng lệch, giữ NOT VALID (xem docs/huong-dan/van-hanh.md).';
  END;
  BEGIN
    ALTER TABLE "repair_orders" VALIDATE CONSTRAINT "repair_orders_advisor_id_users_id_fk";
  EXCEPTION WHEN foreign_key_violation THEN
    RAISE NOTICE 'Khóa ngoại repair_orders_advisor_id_users_id_fk: dữ liệu cũ có dòng lệch, giữ NOT VALID (xem docs/huong-dan/van-hanh.md).';
  END;
  BEGIN
    ALTER TABLE "repair_orders" VALIDATE CONSTRAINT "repair_orders_close_doc_id_documents_id_fk";
  EXCEPTION WHEN foreign_key_violation THEN
    RAISE NOTICE 'Khóa ngoại repair_orders_close_doc_id_documents_id_fk: dữ liệu cũ có dòng lệch, giữ NOT VALID (xem docs/huong-dan/van-hanh.md).';
  END;
  BEGIN
    ALTER TABLE "documents" VALIDATE CONSTRAINT "documents_reverses_id_documents_id_fk";
  EXCEPTION WHEN foreign_key_violation THEN
    RAISE NOTICE 'Khóa ngoại documents_reverses_id_documents_id_fk: dữ liệu cũ có dòng lệch, giữ NOT VALID (xem docs/huong-dan/van-hanh.md).';
  END;
  BEGIN
    ALTER TABLE "user_sessions" VALIDATE CONSTRAINT "user_sessions_device_id_trusted_devices_id_fk";
  EXCEPTION WHEN foreign_key_violation THEN
    RAISE NOTICE 'Khóa ngoại user_sessions_device_id_trusted_devices_id_fk: dữ liệu cũ có dòng lệch, giữ NOT VALID (xem docs/huong-dan/van-hanh.md).';
  END;
  BEGIN
    ALTER TABLE "receipts" VALIDATE CONSTRAINT "receipts_supplier_id_suppliers_id_fk";
  EXCEPTION WHEN foreign_key_violation THEN
    RAISE NOTICE 'Khóa ngoại receipts_supplier_id_suppliers_id_fk: dữ liệu cũ có dòng lệch, giữ NOT VALID (xem docs/huong-dan/van-hanh.md).';
  END;
END $$;
