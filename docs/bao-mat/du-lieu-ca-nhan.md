# Dữ liệu cá nhân của khách (NĐ 13/2023/NĐ-CP) — W51 vòng 4

Đại lý là **bên kiểm soát và xử lý** dữ liệu cá nhân của khách mua xe, sửa xe. Tài liệu này liệt kê dữ liệu nào có, để làm gì, giữ bao lâu, ai xem được, và cách làm khi khách yêu cầu.

## 1. Dữ liệu đang lưu
| Dữ liệu | Bảng / cột | Mục đích | Bảo vệ |
|---|---|---|---|
| Họ tên, SĐT, SĐT phụ | `customers.name`, `phone`, `sub_phone` | Bán xe, giao xe, bảo hành, gọi nhắc bảo dưỡng | Quyền `customer.phone` (không tick thì che số ở mọi câu trả lời API) |
| Số CCCD | `customers.id_no`, `suppliers.id_no` | Hồ sơ đăng ký xe, hóa đơn | **Mã hóa khi lưu** (AES-256-GCM, khóa `DATA_KEY`); màn hình chỉ hiện 4 số cuối |
| Ngày sinh, giới tính, địa chỉ, email, Facebook | `customers.*` | Hồ sơ xe, chăm sóc khách | Quyền `customer.view`; phạm vi dữ liệu theo người phụ trách |
| Khách để lại thông tin trên web | `online_leads` | Gọi lại tư vấn | Quyền `lead.view` |
| Tên, SĐT trong bản sao DMS | `dms_*` | Đối chiếu với DMS VinFast (chỉ đọc) | Quyền theo màn DMS |
| Địa chỉ IP, trình duyệt khi đăng nhập | `user_sessions`, `audit_log` | An ninh, lịch sử thao tác | Chỉ chủ đại lý, quản lý xem |

Không lưu: ảnh CCCD (chỉ đọc mã QR rồi bỏ), mật khẩu dạng chữ (chỉ băm scrypt), số thẻ ngân hàng.

## 2. Gửi ra ngoài
- **Trợ lý AI** (nếu bật `ANTHROPIC_API_KEY`): tên, SĐT, CCCD, địa chỉ được che (`agent/services/pii-mask.ts`) trước khi gửi.
- **Hóa đơn điện tử**: file xuất gửi phần mềm hóa đơn gồm tên, địa chỉ, MST người mua (bắt buộc theo NĐ 123/2020).
- **Bản sao lưu ra ngoài cửa hàng**: luôn mã hóa (`age` hoặc AES-256), script từ chối gửi bản chưa mã hóa.
- Không gửi dữ liệu khách cho VinFast qua PM (DMS chỉ đọc).

## 3. Thời gian giữ
- Chứng từ bán hàng, hóa đơn: 10 năm (Luật Kế toán 2015, điều 41). Không xóa, hủy bằng chứng từ đảo.
- Thông tin liên hệ khách: tới khi khách yêu cầu xóa.
- Phiên đăng nhập (IP, trình duyệt): 1 năm, tự dọn (`HOUSEKEEPING_HOURS`).
- Lịch sử thao tác (`audit_log`): chỉ ghi thêm, không sửa, không xóa (bằng chứng khi tranh chấp).

## 4. Khi khách yêu cầu
| Yêu cầu | Làm gì |
|---|---|
| Xem dữ liệu của mình | Khách hàng → mở khách → chụp / in trang thông tin + lịch sử mua |
| Sửa | Khách hàng → Sửa thông tin |
| **Xóa** | Khách hàng → mở khách → **Xóa thông tin cá nhân** (quyền `customer.anonymize`, mặc định chỉ chủ đại lý), ghi lý do. Xóa SĐT, CCCD, ngày sinh, email, địa chỉ, Facebook, ghi chú; tên thành "Khách đã xóa thông tin (KH…)". Giữ mã khách và chứng từ (luật kế toán). Nhật ký chỉ ghi tên các ô đã xóa và lý do. |
| Rút đồng ý nhận tin | Ghi chú ở khách / bỏ khỏi danh sách gọi |

Thời hạn trả lời khách: 72 giờ (NĐ 13/2023 điều 14–16). Ghi lại ngày nhận và ngày làm vào lý do.

## 5. Khi lộ dữ liệu
1. Đổi `AUTH_SECRET` (đăng xuất mọi người), khóa tài khoản nghi bị lộ (Nhân viên → Khóa).
2. Xem **Cài đặt → Lịch sử thao tác** và log API (`docs/huong-dan/van-hanh.md` mục 4) để biết dữ liệu nào bị xem / xuất.
3. Báo Bộ Công an (A05) trong **72 giờ** theo mẫu số 03 NĐ 13/2023.
4. Báo khách bị ảnh hưởng nếu có nguy cơ (lừa đảo qua SĐT, CCCD).
