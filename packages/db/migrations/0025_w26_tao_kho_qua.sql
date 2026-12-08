-- W26: đổi tên kho cho rõ mục đích (anh dặn mỗi chi nhánh 3 kho: xe, phụ tùng, quà tặng).
-- Kho quà tặng (kind 'gift') được PM tự tạo lần đầu cần dùng (không tạo ở đây: giá trị enum mới chưa dùng được trong cùng giao dịch migration).
UPDATE "warehouses" SET "name" = 'Kho phụ tùng' WHERE "kind" = 'main' AND "name" = 'Kho chính';--> statement-breakpoint
UPDATE "warehouses" SET "name" = 'Kho xe' WHERE "kind" = 'showroom' AND "name" = 'Trưng bày';
