# Chỗ DMS thật khác file 06 (rà soát 06/12/2026)

Rà soát DMS thật (chỉ xem) thấy 6 chỗ khác `06-quy-trinh-chuan.md`. Code đi theo DMS thật; file 06 chờ anh duyệt sửa.

| # | Chỗ | File 06 nói | DMS thật | Code đang làm |
|---|---|---|---|---|
| 1 | Bảo hành (QT-07) | ĐXBH lập một lần, ảnh tải một lần | Có thêm bước **Bản ghi kỹ thuật** tạo từ LSC; ảnh tải **theo từng bước sửa chữa** | Chưa làm (T11). Bảng chép ĐXBH phải có bước Bản ghi kỹ thuật và nhóm ảnh theo bước |
| 2 | Trạng thái LSC | Phát hành → Hoàn thành thanh toán | **Báo giá, Phát hành, Quyết toán, Hoàn thành thanh toán** | `LSC_STATUSES` trong `packages/dms/src/screens.ts`; cảnh báo `RO_DMS_NOT_CLOSED` nhắc cả Quyết toán |
| 3 | Phiếu thu xưởng | So phiếu thu xưởng mỗi thứ Hai | Phiếu thu xưởng **không bắt buộc** (trống dù 57 lệnh đã xong) | Thêm màn hình `work_order_lines` (Xuất chi tiết LSC) để so tiền; chưa dùng `payment_receipts` |
| 4 | Khối lượng LSC | — | Khoảng 3 lệnh/ngày; **42 lệnh treo ở Phát hành** | Cảnh báo "LSC chỉ có trên DMS" chỉ bật từ ngày `branches.dms_alerts_from` (để trống = chưa bật). Cột `repair_orders.template_code` cho gói mẫu nâng cấp pin, PDI |
| 5 | Đặt hàng (QT-01) | Đặt xe ở màn hình riêng | Phụ tùng, pin, xe tạo **chung một form** ở Bán hàng → Đơn mua XMĐ, Pin; chưa thấy ô đính ảnh duyệt quản lý vùng ở bước 1 | Chưa làm (T06). Cần xem lại form khi làm |
| 6 | Đối soát công nợ (QT-12) | So từng dòng | Chỉ **một dòng tổng mỗi PBU mỗi tháng** | Chưa làm (T13). Sẽ so tổng theo PBU |

Đã kiểm đúng: K1, K2 (file DO có Số khung), K3, K5, K6, tên màn hình QT-00. Chưa kiểm: K4, K7.
