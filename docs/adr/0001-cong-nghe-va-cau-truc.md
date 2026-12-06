# ADR 0001 — Công nghệ và cấu trúc repo

Ngày 06/12/2026. Trạng thái: chấp nhận.

- Theo 00 mục 4: TypeScript, pnpm monorepo, NestJS, PostgreSQL + Drizzle, Redis + BullMQ, React + Vite + PWA.
- `packages/dms` (hồ sơ file DMS, đọc Excel, bộ ghép thuần) tách khỏi CSDL để test nhanh không cần Postgres.
- Cổng DMS không biết nghiệp vụ: nhận file → lưu ảnh chụp DMS → phát sự kiện `dms.<màn hình>.upserted` trong CÙNG giao dịch.
  Module nghiệp vụ (xưởng, bán xe, kho…) đăng ký bộ ghép ở thư mục `dms/` của mình. Bộ ghép lỗi → không nhận file (không nửa vời).
- Tiền: numeric(18,0) + decimal.js (00 mục 5). Bản nháp đầu dùng bigint, đã đổi trước khi gộp.
- Thả lại cùng một file (cùng SHA-256) không nhập lại.
