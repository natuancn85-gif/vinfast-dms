# Hướng dẫn triển khai máy chủ cửa hàng (T17)

Mặc định theo Q6: **Mac mini tại cửa hàng** chạy Docker (máy còn chạy việc khác, muốn nhẹ: **không Docker**, xem [khong-docker.md](khong-docker.md)), sao lưu mỗi đêm ra ổ ngoài và ra một nơi ngoài cửa hàng.

## 1. Cài lần đầu (người kỹ thuật làm, khoảng 1 giờ)
1. Cài Docker Desktop (hoặc OrbStack) trên Mac mini, bật "Start at login". Mac mini: tắt chế độ ngủ, bật "Khởi động lại sau mất điện".
2. Lấy mã: `git clone` kho `vinfast-dms` (riêng tư) về máy chủ.
3. `cd deploy && cp .env.prod.example .env`, điền `POSTGRES_PASSWORD`, `AUTH_SECRET` (chuỗi ngẫu nhiên, **không** dùng lại mật khẩu khác). File `.env` chỉ nằm trên máy chủ.
4. `docker compose -f docker-compose.prod.yml up -d --build`. Kiểm: `curl localhost:3100/api/v1/health` trả `"ok":true`.
5. Tạo công ty, chi nhánh, 5 kho mỗi chi nhánh, vai trò (dữ liệu thật, không dùng seed giả):
   `docker compose exec api node apps/api/dist/cli/cua-hang.js <MST> "<Tên công ty>" "N64703:Hòa Bình:co-xuong" "N64702:Kim Bôi:khong-xuong"`. Chạy lại chỉ cập nhật tên.
6. Tạo tài khoản: `docker compose exec api node apps/api/dist/cli/nguoi-dung.js` — **người dùng tự gõ mật khẩu tạm**, lần đầu đăng nhập phải đổi. Không ai gửi mật khẩu qua tin nhắn.
7. Đặt lịch sao lưu (mục 2) và thử phục hồi một lần.
8. Phần mềm nội bộ: `https://<SITE_ADDRESS>/` (đăng nhập). Trang bán hàng cho khách: `https://<SITE_ADDRESS>/shop` (không đăng nhập).
   Muốn khách ngoài Internet vào được trang `/shop` thì máy chủ phải có tên miền + HTTPS (Caddy tự lấy chứng chỉ); khi đó cả phần mềm nội bộ cũng ra Internet,
   nên đặt mật khẩu mạnh, hoặc tách trang khách sang máy chủ riêng (hỏi người kỹ thuật). Đăng xe lên web ở màn "Xe đăng web".
9. **Camera quét mã cần HTTPS**: với `SITE_ADDRESS=:80` (chỉ mạng cửa hàng, không HTTPS) trình duyệt điện thoại không cho mở camera;
   khi đó dùng máy quét cầm tay hoặc gõ tay. Muốn dùng camera: đặt tên miền vào `SITE_ADDRESS` (Caddy tự lấy chứng chỉ).
   Cài lên điện thoại (PWA, W44) cũng cần HTTPS: xem [cai-tren-dien-thoai.md](cai-tren-dien-thoai.md).
10. Chạy thử trên **máy thử có dữ liệu giả** (không phải máy chủ thật): `node apps/web/e2e/chay-het.cjs` (xem đầu file).

## 2. Sao lưu
- **Đặt lịch một lệnh**: `deploy/scripts/dat-lich.sh` (sao lưu 08:00, 10:00, 12:00, 15:30, 20:00 mỗi ngày, đổi bằng `SAO_LUU_GIO`; thử phục hồi 02:00 Chủ nhật, theo dõi 5 phút; xem lại: `--xem`).
- `deploy/scripts/sao-luu.sh`: chạy theo lịch trên (cron, trên Mac là launchd). Giữ 7 ngày mọi bản, 30 ngày mỗi ngày một bản, 12 tháng mỗi tháng một bản, kiểm bản vừa sao không hỏng, có mã kiểm tra (sha256).
  Trên máy chủ Docker: đặt `PG_CONTAINER=<tên container postgres>` để chạy pg_dump trong container.
- Ra ngoài cửa hàng: cấu hình `rclone` (Google Drive / ổ mạng của anh), đặt `BACKUP_REMOTE`. Bản sao có dữ liệu khách: chỉ để nơi chỉ anh có quyền.
- `deploy/scripts/kiem-tra-sao-luu.sh`: mỗi tuần thử phục hồi bản mới nhất vào CSDL tạm, so đủ từng dòng sổ với lúc sao lưu, kiểm sổ tiền cân, in thời gian phục hồi; lỗi thì gửi tin `ALERT_URL`. Không đụng CSDL thật.
- Phục hồi thật (mất máy, hỏng ổ): cài lại theo mục 1 tới bước 4 (dừng `api`), rồi `pg_restore --clean --no-owner -d <CSDL> <file.dump>`, bật lại `api`.

## 3. Cập nhật phiên bản
`deploy/scripts/cap-nhat.sh` (sao lưu trước, tự lùi nếu bản mới không lên). Chi tiết, máy thử, theo dõi, xử lý sự cố: [van-hanh.md](van-hanh.md).

## 4. Chạy song song với KiotViet (1–2 tuần) rồi chuyển hẳn
1. **Đầu kỳ** (màn **Quản lý → Chuyển từ KiotViet**, xem [chuyen-tu-kiotviet.md](chuyen-tu-kiotviet.md)): khóa sổ KiotViet cuối ngày, xuất file Hàng hóa và Khách hàng (để ngoài repo), nhập phụ tùng → khách → xe (file Kho Xe máy điện DMS) → tiền mặt, ngân hàng. Đặt **ngày bắt đầu dùng**.
2. Kiểm kê nhanh các mã bán chạy (T04) ngay hôm sau.
3. Mỗi ngày chạy song song: làm trên PM, vẫn ghi KiotViet; cuối ngày so `GET /api/v1/reports/daily` với báo cáo cuối ngày KiotViet: doanh thu bán quầy, xưởng, xe, tiền mặt thu/chi, chuyển khoản. Lệch thì ghi lại nguyên nhân.
4. Đủ 5 ngày liền không lệch (hoặc lệch đã rõ lý do) → anh quyết định ngày bỏ KiotViet. Giữ KiotViet chỉ để tra cứu 3 tháng.

## 5. Đào tạo theo vai trò (mỗi nhóm khoảng 30 phút, làm trên dữ liệu giả)
In trang hướng dẫn 1 trang của từng nhóm ở [README.md](README.md).
| Vai trò | Nội dung |
|---|---|
| Thu ngân | mở ca, bán quầy, thu nợ, chi, kết ca, thu tiền xưởng và tiền xe |
| Tư vấn bán hàng | quét CCCD, chốt đơn, bảng chép sang DMS, ghép số khung, giao xe |
| Cố vấn dịch vụ, KTV | tiếp nhận, lập lệnh, báo giá, 2 lần ngồi DMS, bấm bắt đầu/kết thúc |
| Thủ kho | nhận DO một chạm, nhận xe quét số khung, xuất/trả theo lệnh, chuyển kho, kiểm kê |
| Người khai DMS | 4 file sáng, file thứ Hai, xem cảnh báo lệch |
| Quản lý, kế toán | duyệt giảm giá, duyệt lệch quỹ, hủy chứng từ, tiền VinFast còn nợ, báo cuối ngày |
