# Nhật ký phiên bản

Mỗi lần cập nhật máy chủ (`deploy/scripts/cap-nhat.sh`) ghi một mục ở đây. Phiên bản = thẻ git (`git tag w51.4`), hiện ở màn đăng nhập và `/api/v1/health`.
Chi tiết từng đợt: `docs/viec/Wxx.md`.

## W51 (15/12/2026) — kiểm tra theo bộ tiêu chí
### Thêm
- Chạy máy chủ **không cần Docker** trên Mac mini (PostgreSQL Homebrew, launchd, Caddy, Cloudflare Tunnel): `deploy/khong-docker/cai-dat.sh`, hướng dẫn `docs/huong-dan/khong-docker.md`. Mỗi app một thư mục, một người dùng macOS, một CSDL riêng.
- Sao lưu 5 lần mỗi ngày (08:00, 10:00, 12:00, 15:30, 20:00); giữ 7 ngày mọi bản, 30 ngày mỗi ngày một bản, 12 tháng mỗi tháng một bản; bản ngoài cửa hàng tự dọn theo hạn. Trên Mac lịch chạy bằng launchd thay cron.
- In hóa đơn 58 / 80 mm, A5, A4; hóa đơn điện tử qua file (xuất, nhập số hóa đơn, điều chỉnh giảm khi trả hàng); bảng kê theo thuế suất.
- Đơn vị quy đổi, bảng giá theo nhóm khách.
- Mã 2 bước, PIN máy ghi nhớ, cookie làm mới phiên.
- Xóa thông tin cá nhân khi khách yêu cầu.
- Tự đối soát sổ, dọn phiên hết hạn, chỉ số theo dõi, mã yêu cầu trong lỗi.
### Đổi
- Luôn HTTPS (`SITE_ADDRESS` bắt buộc). Mật khẩu tối thiểu 10 ký tự. Số CCCD lưu mã hóa.
- Bản sao lưu ra ngoài cửa hàng phải mã hóa (đặt `BACKUP_AGE_RECIPIENT` hoặc `BACKUP_PASSFILE`).
- Vòng 7: chặn chạy khi cấu hình yếu (khóa, mật khẩu CSDL, `DATA_KEY`, 2 bước); CSP chặt (không `unsafe-inline`); Docker kiểm `/health/ready`, tắt êm 30 giây; khóa ngoại thêm (migration 0047, tự kiểm, không chặn nếu dữ liệu cũ lệch); nhật ký thao tác nối chuỗi băm (migration 0046); WAL lưu liên tục cho phục hồi về thời điểm.
### Cần làm khi cập nhật
- Vòng 7: `DATA_KEY` nay bắt buộc; mật khẩu CSDL ≥ 12 ký tự; sau cập nhật chạy `docker compose -f deploy/docker-compose.prod.yml exec api node apps/api/dist/cli/kiem-nhat-ky.js` một lần, rồi `deploy/scripts/sao-luu-co-so.sh` (bản gốc đầu tiên cho phục hồi về thời điểm).
- Thêm vào `deploy/.env`: `SITE_ADDRESS`, `DATA_KEY` (một lần, không đổi), khóa sao lưu. Xem `deploy/.env.prod.example`.
- Chủ đại lý, quản lý, kế toán quét mã 2 bước lần đầu đăng nhập.
- Chạy `deploy/scripts/dat-lich.sh` để đặt lịch sao lưu, thử phục hồi, theo dõi.

## W50 trở về trước
Xem `docs/viec/W1.md` … `docs/viec/W50.md`.
