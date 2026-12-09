# Giao diện theo "Cẩm nang thiết kế UI rút gọn" (12/2026)

Anh dặn: viết lại giao diện theo cẩm nang (một màn một câu hỏi, cắt bớt, thứ bậc 1–vài–ẩn, lời người dùng, số có nghĩa, tôn trọng).

## Đã làm

- `apps/web/src/styles.css`: bộ token mới ở đầu file (một màu nhấn, 3 cấp xám chữ 100/60/40%, lưới 8pt, bo góc 14/20/24 + viên thuốc, 4 cỡ chữ 13/15/20/48).
  Chuẩn hóa cả file: mọi mã màu cũ đổi về token, chỉ còn độ đậm 400/600, bỏ chữ viết hoa ở nhãn nhóm, bỏ bóng, kính mờ, dải màu.
  Lớp cuối "Cẩm nang UI": tầng bằng màu nền (nền xám → thẻ trắng → thành phần nổi có bóng nhẹ), không viền, thẻ con trong thẻ thành vùng lõm,
  nút viên thuốc ≥ 44px, nút nguy hiểm dạng chữ đỏ, ô nhập nền lõm không viền, cảnh báo dùng chấm màu thay vạch trái, biểu đồ một màu nhấn.
- Thanh trên + menu: nền trắng, mục đang chọn màu nhấn nhạt; icon emoji thay bằng icon nét đều (`components/Icon.tsx`); bỏ tên màn lặp ở thanh trên (chuyển sang tiêu đề thẻ trình duyệt).
- `components/ui.tsx`: thêm `Hero`, `ListRow`, `More`. `lib/format.ts`: `moneyShort` (làm tròn tiền, tách đơn vị).
- Tổng quan: số doanh thu kỳ là số hero trên cùng; "Từ đâu ra" thành dòng danh sách; theo ngày bên cạnh; chi nhánh, nhân viên, loại xe, kho thu gọn sau ›.
- Một nút chính mỗi màn: đổi sang nút phụ ở Sổ quỹ (+ Phiếu chi; hai tab thành ô chọn), Bán hàng (+ Thêm khách mới), Sửa chữa (+ Bảo hành, xuất/nhận phụ tùng, Đóng lệnh khi chưa xong việc),
  Công nợ VinFast / Claim (nút trên từng dòng), Hàng đợi, Hàng hóa (Tìm, Chỉnh sửa), Nhà cung cấp (Thanh toán trong chi tiết).
- Lời: bỏ "!" ở trang khách ("Cảm ơn anh/chị"), bỏ ký hiệu ✎ ⬇ trong nút.
- Điện thoại: danh sách lên trước, bộ lọc xuống dưới; ô chọn kỳ cuộn ngang.

## Kiểm

`pnpm --filter @vin/web typecheck`, `vitest` 53/53, `build` xanh. Ảnh chụp (dữ liệu giả, API giả lập): `/mnt/project-files/vin-dms/anh-thu/ui-cam-nang/`.

## Đợt sau

- Rà tiếp từng màn nhiều nút (Workshop chi tiết lệnh, VfLedger) theo "3 giây".
- Phiếu kho nhiều dòng (Nhập hàng, Chuyển hàng) có thể gom ô phụ sau ›.
