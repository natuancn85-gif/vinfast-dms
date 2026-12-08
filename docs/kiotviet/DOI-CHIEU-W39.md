# Đối chiếu app với cấu trúc KiotViet (anh gửi 08/12/2026)

Nguồn: 2 tài liệu anh gửi ("Hướng dẫn cấu trúc KiotViet để viết phần mềm bán hàng" và "Ghi chép thô KiotViet").
Bản tóm tắt cấu trúc nằm ở `docs/kiotviet/CAU-TRUC.md`. Không chép dữ liệu khách, số phiếu hay tên chi nhánh thật vào repo.

## Lõi đã đúng mô hình phần 7 (giữ nguyên)

| Tài liệu đề xuất | App đang có |
|---|---|
| `documents` khuôn chung cho mọi chứng từ | `documents` (doc_type, doc_no, branch_id, txn_time, created_by, payload) |
| `stock_ledger` (thẻ kho) | `stock_ledger` theo chi nhánh × kho × mã, có số khung |
| `debt_ledger` + `cash_ledger` | `money_ledger` một sổ kép: quỹ, ngân hàng, công nợ khách / VinFast, tổng mỗi chứng từ = 0 |
| Hủy = ghi bút đảo, không xóa | Chứng từ đảo `reverses_id`, chứng từ gốc `cancelled` |
| Không sửa thẳng số dư | Chỉ posting engine ghi sổ (quy tắc CLAUDE.md) |
| Danh mục chung, số liệu theo chi nhánh | Hàng, khách chung; tồn, chứng từ, quỹ theo chi nhánh; kho đồng bộ mọi chi nhánh (W36) |

## Chỗ thiếu, chia đợt

| Đợt | Phần | Thiếu so với tài liệu |
|---|---|---|
| 1 | Nhà cung cấp | Chưa có danh mục NCC (chỉ ghi tên tay). Cần: mã NCC tự sinh, tên*, SĐT, email, địa chỉ, khu vực, phường/xã, nhóm NCC, công ty, MST, CCCD, ghi chú, trạng thái; danh sách + lọc + công nợ NCC; phiếu nhập chọn NCC |
| 1 | Sổ quỹ | Loại thu / loại chi là danh mục (tạo nhanh) có cờ Hạch toán KQKD; Đối tượng nộp/nhận: Khách hàng / NCC / Nhân viên / Khác; cột và lọc Loại thu chi, Hạch toán, Người tạo, Đối tượng |
| 1 | Khách hàng | Người phụ trách, Facebook; lọc Người phụ trách, Nợ hiện tại từ–tới |
| 2 | Chứng từ kho | Phiếu tạm → Hoàn thành → Đã hủy dùng chung cho Nhập hàng, Xuất hủy, Xuất dùng nội bộ, Kiểm kho (Chuyển hàng đã có); nút Sao chép, In; Loại xuất (danh mục), Người nhận |
| 3 | Hàng hóa | Thương hiệu, Đơn vị tính + quy đổi, Mã vạch, định mức tồn min/max và trạng thái kinh doanh theo chi nhánh, chi nhánh kinh doanh, Lưu & tạo thêm |
| 4 | Nhân viên / Người dùng | Chi nhánh trả lương, chi nhánh làm việc, phòng ban, ngân hàng, CCCD; 3 cờ dữ liệu (xem giao dịch / khách của NV khác), nhóm hàng được phép, khung giờ truy cập |
| 5 | Thiết lập | Cho phép tồn âm, khóa sổ theo ngày, không cho đổi thời gian giao dịch theo loại chứng từ; ẩn/hiện cột lưu theo người dùng ở mọi danh sách; Xuất file |
| 6 | Đơn hàng, mua hàng | Đặt hàng (bán), Trả hàng bán, Đặt hàng nhập, Trả hàng nhập; phiếu thu phân bổ vào từng hóa đơn |

Phần riêng VinFast giữ nguyên: số khung, DMS (chỉ đọc), claim, bảo hành, công nợ VinFast.
