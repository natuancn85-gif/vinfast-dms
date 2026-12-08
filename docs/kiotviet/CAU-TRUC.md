# Cấu trúc KiotViet làm khuôn cho PM (tóm tắt tài liệu anh gửi 08/12/2026)

Chỉ ghi cấu trúc (menu, trường, quy tắc). Không ghi dữ liệu khách, số phiếu, tên chi nhánh thật.

## Nguyên tắc chung mọi chứng từ
- Danh sách: ô tìm (mã; tên, SĐT nếu là đối tác), cột lọc trái (mặc định chi nhánh đang chọn + Tháng này), bảng ẩn/hiện cột (lưu theo người dùng), nút Tạo mới, Import, Xuất file.
- Bấm dòng: mở chi tiết ngay dưới dòng, có tab con và nút Hủy, Sao chép, Chỉnh sửa, In.
- Trạng thái: Phiếu tạm (chưa ghi kho / quỹ) → Hoàn thành (ghi thẻ kho, công nợ, quỹ) → Đã hủy (đảo). Nút Lưu tạm, Hoàn thành.
- Mã tự sinh theo tiền tố (HD, TT, KH...), ô mã trống = Tự động.
- Mọi chứng từ ghi: chi nhánh, thời gian giao dịch, thời gian tạo, ngày cập nhật, người tạo, người thực hiện, ghi chú.
- Hai kiểu form: hộp thoại cho danh mục (hàng, NCC, khách, NV, phiếu thu chi); màn hai cột cho chứng từ nhiều dòng (trái: tìm hàng F3, import, lưới; phải: người, thời gian, mã, trạng thái, tổng, ghi chú, Lưu tạm / Hoàn thành).

## Danh mục (thứ tự dựng)
Chi nhánh → Tài khoản quỹ (phạm vi: toàn hệ thống / chi nhánh) → Vai trò, Người dùng → Đơn vị tính, Nhóm hàng (cây), Thương hiệu, Thuộc tính, Vị trí → Bảng giá chung → Hàng hóa → Nhóm KH, Nhóm NCC → Khách hàng, NCC.
Danh mục phụ tạo nhanh tại chỗ: loại thu / loại chi (cờ hạch toán KQKD), loại xuất nội bộ, kênh bán, phòng ban, chức danh.

## Form chính
- Hàng hóa: mã (tự động), mã vạch, tên*, nhóm*, thương hiệu, ảnh; giá vốn, giá bán; serial có/không, tồn ban đầu, định mức min/max; vị trí, trọng lượng; ĐVT cơ bản + quy đổi; thuộc tính → biến thể; mô tả; chi nhánh kinh doanh; Bán trực tiếp; Lưu / Lưu & tạo thêm. Chi tiết: Thông tin, Mô tả, Thẻ kho, Tồn kho từng chi nhánh (tồn, đặt NCC, KH đặt, định mức, trạng thái kinh doanh riêng từng CN).
- Bảng giá: tên*, hiệu lực từ–đến, trạng thái, công thức (giá gốc ± VND / %), quy tắc khi lên đơn, phạm vi: chi nhánh, nhóm KH, người tạo giao dịch.
- NCC: tên*, mã (tự động), SĐT, email, địa chỉ, khu vực, phường/xã, nhóm, ghi chú; xuất HĐ: công ty, MST, CCCD.
- Khách hàng: tên*, mã, SĐT 1, 2, sinh nhật, giới tính, email, Facebook, ảnh; địa chỉ, khu vực, phường/xã; nhóm, người phụ trách, ghi chú; xuất HĐ: loại (cá nhân / doanh nghiệp), MST, CCCD, tên đơn vị, người mua... Chi tiết có tab Nợ cần thu (mã phiếu, thời gian, loại, giá trị, dư nợ; Thanh toán, Điều chỉnh).
- Nhân viên (hồ sơ, tách khỏi Người dùng, nối qua Tài khoản đăng nhập): tên*, mã, SĐT*, chi nhánh trả lương (1), chi nhánh làm việc (nhiều), phòng ban, chức danh, ngày vào làm, ngân hàng, CCCD, ngày sinh, giới tính, địa chỉ; thiết lập lương.
- Người dùng: tên hiển thị*, SĐT, email, tên đăng nhập*, mật khẩu* ×2; nhiều dòng [chi nhánh + vai trò]; 3 cờ (xem thông tin chung; xem/sửa giao dịch NV khác; xem khách của NV khác); nhóm hàng được phép; khung giờ.
- Phiếu thu / chi: mã (tự động), thời gian, loại thu/chi, người thu, đối tượng (KH / NCC / NV / Khác), tên người nộp/nhận, số tiền, ghi chú, Hạch toán KQKD; ngân hàng có tài khoản nhận; Lưu & In / Lưu.

## Liên kết sổ khi Hoàn thành
| Chứng từ | Thẻ kho | Công nợ | Quỹ |
|---|---|---|---|
| Hóa đơn bán | − SL | KH + (cần trả − đã trả) | phiếu thu tự động = tiền khách trả |
| Đặt hàng bán | chỉ tăng Khách đặt | — | cọc → phiếu thu |
| Trả hàng bán | + SL | KH − | phiếu chi nếu hoàn tiền |
| Đặt hàng nhập | chỉ tăng Đặt NCC | — | trả trước → phiếu chi |
| Nhập hàng | + SL, tính lại giá vốn bình quân | NCC + (cần trả − đã trả) | phiếu chi tự động |
| Trả hàng nhập | − SL | NCC − | phiếu thu nếu NCC hoàn tiền |
| Chuyển hàng | − CN gửi khi chuyển, + CN nhận khi nhận (lệch → Không khớp) | — | — |
| Kiểm kho | ± lệch | — | — |
| Xuất hủy, xuất nội bộ | − SL theo giá vốn | — | — |
| Phiếu thu/chi tay | — | ± nếu chọn Tính vào công nợ | ± quỹ / tài khoản, cờ KQKD |
| Hủy bất kỳ | đảo | đảo | hủy phiếu đã sinh |
Lưu liên kết mã để truy ngược: hóa đơn ↔ đặt hàng ↔ trả hàng; nhập ↔ đặt nhập ↔ trả nhập; phiếu thu ↔ các hóa đơn được phân bổ.

## Phân quyền
Vai trò = cây Module → Chức năng → Hành động (Xem, Tạo, Sửa, Xóa + riêng: xem giá vốn, giá nhập, sửa giá trên đơn, đổi thời gian giao dịch, hủy phiếu đã hoàn thành, xuất file...). Người dùng có nhiều dòng [chi nhánh → vai trò]; danh sách luôn lọc theo chi nhánh được gán và các cờ phạm vi; mọi thao tác ghi Lịch sử thao tác.

## Chi nhánh và nhất quán
Danh mục dùng chung; tồn, chứng từ, quỹ theo chi nhánh; công nợ gộp theo đối tác. Thiết lập: cho phép tồn âm, khóa sổ trước ngày, không cho đổi thời gian giao dịch theo loại chứng từ, giá vốn bình quân. Hủy / sửa chứng từ đã hoàn thành = đảo bút cũ (+ ghi bút mới).
