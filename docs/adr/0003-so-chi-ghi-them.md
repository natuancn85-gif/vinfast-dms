# ADR 0003 — Sổ chỉ ghi thêm, hủy là đảo

Ngày 15/12/2026 (W51 vòng 7, ghi lại quyết định từ T02). Trạng thái: chấp nhận.

## Bối cảnh
Tồn kho, quỹ, công nợ phải truy được nguồn gốc; sửa hay xóa chứng từ cũ làm mất dấu và mở đường gian lận.

## Quyết định
- Ba bảng lõi `documents`, `stock_ledger`, `money_ledger` chỉ do bộ ghi sổ (`modules/ledger`, inject `POSTING_ENGINE`) ghi.
- Mỗi chứng từ: dòng kho và dòng tiền ghi cùng giao dịch, dòng tiền cân (Nợ = Có, `validatePlan`).
- Không xóa, không sửa: hủy = chứng từ đảo (`reverses_id`), có lý do; khóa sổ chặn ghi vào kỳ đã khóa.
- Lệnh tạo chứng từ có `Idempotency-Key`, dùng làm mã chứng từ: gửi lại không ghi trùng (test 2.19 dò mọi đường dẫn).
- Tồn, quỹ, công nợ là tổng từ sổ; đối chiếu cuối tháng (`GET /reports/month-close`) kiểm lại các tổng này.

## Hệ quả
- Báo cáo nào cũng tính lại được từ sổ, kiểm toán dễ.
- Bảng sổ lớn dần, cần chỉ mục theo chi nhánh, thời gian (đã có, test tốc độ W51).
