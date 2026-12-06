# Chủ cửa hàng: chuyển từ KiotViet sang phần mềm mới

Màn hình: **Quản lý → Chuyển từ KiotViet (đầu kỳ)**. Chỉ chủ / quản lý công ty thấy. Làm **một lần** cho mỗi chi nhánh.

## Chuẩn bị (tối hôm trước ngày chuyển)
- Bán xong, **khóa sổ KiotViet cuối ngày**.
- Xuất từ KiotViet 2 file Excel: **Hàng hóa** và **Khách hàng**. Để trên máy cửa hàng, không gửi đi đâu.
- Trên DMS xuất file **Kho Xe máy điện**, thả vào **Việc DMS hôm nay**.
- Đếm tiền mặt trong két, xem số dư tài khoản ngân hàng.

## Làm theo 5 bước trên màn hình
Mỗi bước: chọn file (hoặc gõ số) → phần mềm **xem trước** (đếm số mã, số khách, tổng tiền, dòng lỗi) → đúng thì **Ghi đầu kỳ**, sai thì **Bỏ**.

![Chuyển từ KiotViet](anh/w7-dau-ky.jpg)

1. **Phụ tùng, phụ kiện**: chọn kho nhận → file Hàng hóa. Mã chưa có tự tạo, tồn theo giá vốn KiotViet.
2. **Khách hàng và nợ**: file Khách hàng. Khách trùng SĐT dùng lại, nợ đầu kỳ ghi đúng từng khách.
3. **Xe đang có trong kho**: lấy từ file Kho Xe máy điện DMS, giá vốn theo đơn giao hàng. Xe nào DMS không có giá: gõ "số khung  giá vốn" mỗi dòng.
4. **Tiền mặt, ngân hàng**: gõ hai số.
5. **Ngày bắt đầu dùng**: từ ngày này phần mềm mới báo "chỉ có trên DMS" (chuyện cũ trước ngày này không báo).

Còn **dòng lỗi** thì nút Ghi bị khóa: sửa trên KiotViet (ví dụ tồn âm), xuất lại file, làm lại bước đó.

![Dòng lỗi](anh/w7-loi-dong.jpg)

![Xem trước khách hàng](anh/w7-xem-truoc.jpg)

## Sau khi chuyển
- Hôm sau: **kiểm kê nhanh** các mã bán chạy (Kho → Kiểm kê) để sửa tồn.
- Chạy song song 1–2 tuần: vẫn ghi KiotViet, tối so **Báo cuối ngày** hai bên. Đủ 5 ngày liền không lệch (hoặc lệch đã rõ lý do) thì anh chốt ngày bỏ KiotViet.
- Ghi nhầm một bước: quản lý hủy chứng từ đầu kỳ đó rồi làm lại bước đó.
