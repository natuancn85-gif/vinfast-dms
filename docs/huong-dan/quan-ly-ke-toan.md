# Quản lý, kế toán: mỗi sáng, mỗi tối, mỗi tuần

## Mỗi sáng (10 phút)
1. **Báo sáng**: doanh thu hôm qua, tiền, xe, số cảnh báo đỏ / vàng.

![Báo sáng](anh/bao-sang.jpg)

2. **Bảng lệch**: chỗ phần mềm và DMS (hoặc tiền, kho) không khớp. Mở từng dòng đỏ: đọc **Việc cần làm**, **Giao cho** người xử lý, ghi chú.
   Dòng tự đóng khi hết lệch. Tạm ẩn tối đa vài ngày nếu đang chờ VinFast.

![Bảng lệch](anh/bang-lech.jpg)

3. **Chờ duyệt** (điện thoại được): giảm giá / ưu đãi vượt ngưỡng, lệch quỹ cuối ca, lệch kiểm kê, giao xe khi khách còn thiếu tiền, hủy chứng từ,
   và các thẻ **Xin duyệt** nhân viên gửi: bán nợ, chi quá mức ngày, nộp tiền ngân hàng, trả cọc, trả hàng, giá xưởng gõ thấp / dòng nội bộ, bán xe lấy giá ngày cũ.
   Ca kết lệch do thu ngân đếm / gõ nhầm: bấm **Không duyệt (đếm lại)**, ca mở lại để thu ngân đếm và kết lại.
   Duyệt hoặc **Không duyệt**, ghi lý do. Không tự duyệt việc của mình. Quản lý tự làm việc vượt ngưỡng thì phần mềm ghi lại là "tự duyệt" để chủ xem.
   - **Việc lớn chỉ chủ đại lý duyệt** (thẻ ghi "Chủ đại lý"): lệch quỹ ca trên 2 triệu, ưu đãi xe trên 5 triệu, lệch kiểm kê trên 5 triệu (tính theo giá vốn),
     phiếu chi trên 5 triệu, trả cọc trên 10 triệu, giao xe khách nợ trên 20 triệu… Quản lý tự làm việc vượt mức này cũng phải xin chủ đại lý.
   - Thiếu tiền kết ca nhỏ (dưới 50.000đ) tự đóng, nhưng cộng dồn theo người trong tháng; quá 200.000đ thì mọi ca thiếu sau đó phải duyệt.

![Chờ duyệt](anh/cho-duyet.jpg)

## Mỗi tối
- **Báo cuối ngày**: doanh thu bán quầy, xưởng, xe, tiền mặt thu / chi, chuyển khoản. Thời gian chạy song song: so với báo cáo cuối ngày KiotViet, lệch thì ghi lý do.

![Báo cuối ngày](anh/bao-cuoi-ngay.jpg)

- **Sổ quỹ, công nợ khách**: số tồn quỹ, khách còn nợ.
- **Đối chiếu sao kê ngân hàng** (màn **Thu ngân, ca**, mỗi ngày): chép bảng sao kê trên trang ngân hàng, dán vào, bấm **Khớp**. Phần mềm khớp theo số tiền + mã giao dịch.
  Dòng **"trên phần mềm có, chưa thấy trên sao kê"** quá 1–2 ngày: hỏi người thu ngay (có thể khách trả tiền mặt mà ghi chuyển khoản).
- **Sửa nhầm**: ca còn mở thì bấm **Xem dòng thu/chi** của ca → **Sửa hình thức**. Phiếu thu/chi lập tay ghi sai: hủy phiếu (tạo phiếu đảo). Đơn quầy đã ghi số hóa đơn mà hóa đơn bị hủy: bấm **Gỡ HĐ**.
- **Lệnh xưởng đã đóng mà sai**: mở lệnh → **Mở lại lệnh đã đóng**, ghi lý do. Tiền khách đã trả thành tiền cọc của khách; sửa xong đóng lại, chọn **Trừ tiền cọc**.
- **Giao nhầm xe / khách trả xe ngay**: mở đơn xe → **Nhận lại xe đã giao**. Xe về kho, tiền về tiền cọc; giao lại, đổi xe hoặc hủy đơn. Trên DMS và phần mềm hóa đơn làm thủ tục riêng.

## Mỗi tuần / mỗi tháng (kế toán)
- **Claim VinFast, GSM**: đợt claim hỗ trợ bán xe theo tuần, bộ hồ sơ PDF, tải hóa đơn và tri ân lên; GSM theo tháng.

![Claim](anh/claim.jpg)

- **Công nợ VinFast**: VinFast còn nợ bao nhiêu (bảo hành, claim, GSM), khoản đang mở; ghi tiền VinFast trả / bù trừ;
  cuối tháng **dán bảng đối soát từ DMS** để so.

![Công nợ VinFast](anh/cong-no-vf.jpg)

- **Tồn kho, Đặt phụ tùng**: xem gợi ý đặt hàng, duyệt phiếu đặt.
- **Danh mục, bảng giá** (Kho): đặt giá bán lẻ (phụ tùng, phụ kiện, **giá công xưởng**), thêm mã hàng ngoài, ngừng bán mã cũ.
  Giá mới có hiệu lực ngay, giá cũ giữ trong lịch sử; chọn áp dụng mọi chi nhánh hay chỉ chi nhánh đang chọn.
  Đổi giá nhiều mã một lần: bấm **Dán bảng giá**, trong Excel bôi đen 2 cột Mã hàng và Giá (có dòng tiêu đề), Ctrl+C, dán vào. Có dòng sai (mã chưa có, mã trùng, giá 0) thì không lưu dòng nào, sửa rồi dán lại.
  Phụ tùng chưa có giá thì lệnh xưởng không thêm được: đặt giá ở đây trước.
  Hạ giá quá 10% so với giá cao nhất trong 30 ngày thì chỉ chủ đại lý đặt được (quản lý bị báo "cần chủ đại lý").

![Danh mục, bảng giá](anh/w7-danh-muc.jpg)

## Xe đăng web (trang cho khách)
**Bán hàng → Xe đăng web** → chọn xe trong danh mục → **Đăng xe này** → tên, mô tả ngắn, đường dẫn ảnh (https), thứ tự → **Lưu**.
Giá lấy tự động từ giá bán lẻ; trang khách chỉ hiện "còn xe / đặt trước", không lộ số khung, giá vốn. Bấm **Xem trang khách** để xem.

![Xe đăng web](anh/w6-dang-xe.jpg) ![Trang khách](anh/w6-trang-khach.jpg)

## Trợ lý (nếu đã bật)
Hỏi bằng lời ("hôm qua bán mấy xe?"). Tên, SĐT, CCCD khách được che trước khi gửi đi. Trợ lý muốn ghi gì cũng phải người khác duyệt.
