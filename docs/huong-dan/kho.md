# Thủ kho: nhận hàng, chuyển kho, kiểm kê

Màn hình (điện thoại): **Kho → Nhận hàng · Chuyển kho · Kiểm kê · Tồn kho**.

## Nhận xe (quét số khung)
1. **Nhận hàng** → quét số khung từng xe (camera, máy quét hoặc gõ). Mỗi xe hiện thuộc đơn giao hàng (DO) nào, giá bao nhiêu.
   Số máy khác DMS → không nhận, báo quản lý.
2. Quét đủ → **Nhận N xe**. Xong vào app DMS **xác nhận đã nhận** đúng số DO phần mềm báo.
   Xe chưa có trên file DMS: nhận tạm (cần mã sản phẩm trên tem), bổ sung giá khi file DO về.

![Nhận xe](anh/w3-nhan-xe.jpg)

## Nhận phụ tùng theo DO (một chạm)
**Nhận hàng → Phụ tùng theo DO** → đếm hàng → đủ thì **Nhận đủ**. Thiếu / thừa: sửa số dòng đó và ghi lý do.

## Hàng ngoài VinFast (mũ, áo mưa, phụ kiện mua ngoài)
**Nhận hàng → Hàng ngoài** → chọn kho → gõ **Nhà cung cấp** → quét / gõ mã → số lượng, **giá nhập** → **Nhập kho**.
Mã chưa có: thêm ở **Kho → Danh mục, bảng giá** trước (loại "Hàng ngoài", có giá bán lẻ).

![Hàng ngoài](anh/w7-hang-ngoai.jpg)

## Chuyển kho
**Chuyển kho** → chọn **Chuyển đến kho** (Trưng bày, chi nhánh khác…) → quét xe / mã phụ tùng → **Xuất chuyển**.
Bên nhận mở **Chuyển kho**, quét nhận. Đang trên đường thì hàng nằm ở kho "Đang chuyển".

## Kiểm kê
**Kiểm kê** → chọn kho, **Loại kiểm kê** (quét xe / đếm phụ tùng theo kệ) → **Bắt đầu đếm** → quét / gõ số đếm → **Gửi kết quả đếm**.
Khớp sổ: xong. Lệch: chờ quản lý duyệt.

![Kiểm kê](anh/w3-kiem-ke.jpg)

**Mất mạng khi nhận xe**: vẫn bấm nhận, phần mềm lưu "lệnh chờ gửi" và tự gửi khi có mạng.

![Mất mạng](anh/w3-mat-mang.jpg)

## Tồn kho, đặt phụ tùng
![Tồn kho](anh/ton-kho.jpg)

**Tồn kho**: xem theo kho; **Thẻ xe / pin**: quét số khung xem xe đang ở đâu, lịch sử.
**Đặt phụ tùng** (người được giao): lập phiếu từ gợi ý → **Tải file đặt** → nhập lên DMS (tự bấm gửi trên DMS).
