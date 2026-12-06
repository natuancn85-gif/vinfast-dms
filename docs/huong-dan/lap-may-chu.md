# Chủ cửa hàng: chuẩn bị máy chủ (đọc trước khi gọi người kỹ thuật)

Phần mềm chạy trên **một máy đặt tại cửa hàng** (mặc định: Mac mini). Nhân viên dùng điện thoại, máy tính trong mạng cửa hàng mở vào máy đó.
Người kỹ thuật cài theo [trien-khai.md](trien-khai.md), khoảng 1 buổi. Anh chỉ cần chuẩn bị và chốt mấy việc dưới đây.

## 1. Đồ cần có
| Thứ | Ghi chú |
|---|---|
| Mac mini (máy đang có ở công ty dùng được) | Để cố định, cắm dây mạng, **không tắt**. Cài đặt: tắt chế độ ngủ, bật "tự khởi động lại sau mất điện" |
| Bộ lưu điện (UPS) nhỏ | Mất điện đột ngột dễ hỏng dữ liệu |
| Ổ cứng gắn ngoài (từ 500 GB) | Sao lưu mỗi đêm |
| Một nơi lưu ngoài cửa hàng | Google Drive của anh (chỉ anh có quyền). Cháy, mất máy vẫn còn dữ liệu |
| Wi-Fi phủ cả kho và xưởng | Điện thoại quét mã ở kho, xưởng |
| (Nên có) máy quét mã cầm tay | Quét số khung nhanh hơn camera, cắm USB / Bluetooth vào máy tính hoặc điện thoại |

## 2. Việc anh chốt
1. **Có đưa trang web cho khách lên Internet không** (trang xem xe, để lại số điện thoại).
   - **Không** (an toàn nhất): phần mềm chỉ dùng trong mạng cửa hàng.
   - **Có**: cần **tên miền** (vài trăm nghìn/năm) và đặt mật khẩu mạnh cho mọi tài khoản, vì phần mềm nội bộ cũng ra Internet theo.
2. **Camera điện thoại quét mã** chỉ chạy khi có tên miền + HTTPS. Không có tên miền thì dùng **máy quét cầm tay** hoặc gõ tay.
   → Em khuyên: mua tên miền, kể cả khi chưa đưa trang khách lên.
3. **Tên công ty, mã số thuế, mã đại lý từng chi nhánh** (N64703 Hòa Bình, N64702 Kim Bôi…) và chi nhánh nào có xưởng.
4. **Danh sách nhân viên** và việc của từng người (thu ngân, tư vấn bán hàng, cố vấn dịch vụ, KTV, thủ kho, người khai DMS, kế toán, quản lý).
5. (Tùy chọn) **Trợ lý AI**: anh tự tạo khóa trên trang Claude của Anthropic rồi tự dán vào máy chủ. Không gửi khóa qua tin nhắn.

## 3. Ngày lắp máy
1. Người kỹ thuật cài, tạo công ty, chi nhánh, kho bằng lệnh `cua-hang`, rồi tạo tài khoản bằng lệnh `nguoi-dung`.
2. **Mỗi người tự gõ mật khẩu tạm** khi người kỹ thuật tạo tài khoản, lần đầu đăng nhập tự đổi. Không ai đọc / gửi mật khẩu hộ.
3. Thử sao lưu và phục hồi một lần trước khi dùng thật.
4. Dán địa chỉ phần mềm ra màn hình chính điện thoại từng người (Thêm vào màn hình chính).
5. Chuyển số đầu kỳ từ KiotViet: [chuyen-tu-kiotviet.md](chuyen-tu-kiotviet.md).

## 4. Sau khi dùng
- Mỗi tuần hỏi người kỹ thuật: bản thử phục hồi tự động (kiểm tra sao lưu) tuần này có chạy được không. Phần mềm chưa tự báo việc này.
- Cập nhật phiên bản: sau giờ đóng cửa, sau khi sao lưu.
- Mất máy, hỏng ổ: dữ liệu lấy lại từ bản sao lưu đêm trước (mất tối đa 1 ngày làm việc). Vì vậy **sao lưu ra ngoài cửa hàng là bắt buộc**.
