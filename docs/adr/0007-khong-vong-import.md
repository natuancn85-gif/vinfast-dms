# ADR 0007 — Ranh giới module, không vòng import

Ngày 15/12/2026 (W51 vòng 7, tiêu chí 4.12). Trạng thái: chấp nhận.

## Quyết định
- Module máy chủ chỉ import module khác qua `modules/<tên>/index.ts` (luật ESLint `no-restricted-imports`).
- Không vòng import (CI chạy `pnpm vong-import` bằng madge cho API, web, packages).
- Khi hai module cần nhau, module thấp hơn khai một "cổng" (hàm đăng ký), module cao đăng ký vào.
  Ví dụ: hộp Chờ duyệt (alerts) cần giá trị lệch kiểm kê (inventory) qua `alerts/services/count-value.port.ts`,
  inventory đăng ký `countDiffValue` khi nạp.
- Hàm dùng chung trong một module tách file nền (`cash-base.ts`, `catalog/services/company.ts`), không import vòng.
