# ADR 0004 — Đăng nhập và phiên

Ngày 15/12/2026 (W51). Trạng thái: chấp nhận.

## Bối cảnh
Nhân viên dùng chung máy quầy, điện thoại riêng; tài khoản chủ, quản lý, kế toán chạm được tiền và quyền.

## Quyết định
- Mật khẩu băm scrypt (`platform/services/password.ts`, lưu kèm tham số); đủ 8 ký tự, chặn mật khẩu phổ biến (NIST).
  Không lưu, không nhập mật khẩu thay người dùng: tài khoản tạo bằng lệnh `nguoi-dung`, người chạy tự gõ.
- Mã 2 bước TOTP bắt buộc với chủ, quản lý, kế toán; PIN chỉ dùng trên máy đã ghi nhớ.
- Mã truy cập ngắn hạn chỉ giữ trong bộ nhớ trang (không localStorage); mã làm mới ở cookie HttpOnly `vin_rt`,
  đổi mới mỗi lần dùng, dùng lại mã cũ là thu hồi cả chuỗi.
- Khóa tạm khi sai nhiều lần, giới hạn tốc độ; đăng nhập máy lạ, bị khóa, đổi quyền thì báo chủ (cảnh báo SEC_*).
- Phân quyền theo chi nhánh: vai trò + quyền riêng, khung giờ, phạm vi dữ liệu.

## Hệ quả
- Lộ một máy quầy không lộ được tài khoản chủ; tải lại trang lấy lại phiên qua cookie.
