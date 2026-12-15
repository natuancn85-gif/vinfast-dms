# ADR 0006 — Triển khai

Ngày 15/12/2026 (W51). Trạng thái: chấp nhận. Chi tiết: `docs/huong-dan/van-hanh.md`.

## Bối cảnh
Một đại lý, một máy chủ nhỏ; người vận hành không chuyên.

## Quyết định
- Docker compose (`deploy/docker-compose.prod.yml`): PostgreSQL, Redis, API, web; Caddy cấp HTTPS tự động.
- Ảnh dựng trong CI (job docker), quét lỗ hổng và gitleaks trước khi gộp.
- Migration chỉ thêm (`pnpm db:migrate:prod`), lùi bản = chạy ảnh cũ (CSDL tương thích ngược).
- Sao lưu hằng ngày + kiểm khôi phục (`deploy/scripts`), WAL liên tục cho khôi phục tới từng phút.
- Máy chủ không khởi động khi cấu hình thiếu / yếu (khóa ký, khóa dữ liệu, mật khẩu CSDL mặc định).

## Hệ quả
- Cập nhật một lệnh, lùi bản một lệnh; mọi bước ghi ở `CHANGELOG.md`.
