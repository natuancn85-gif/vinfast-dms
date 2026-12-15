# Vận hành máy chủ: máy thử, cập nhật, lùi bản, theo dõi, xử lý sự cố (W51)

Dành cho người kỹ thuật. Đọc cùng [trien-khai.md](trien-khai.md) (cài lần đầu, sao lưu).

## 1. Máy thử (staging) tách khỏi máy chủ thật
- Dùng một máy khác (hoặc cùng máy nhưng **tên dự án Docker khác** và CSDL khác), **chỉ dữ liệu giả**:
  ```
  cd deploy && cp .env.prod.example .env.thu
  # .env.thu: POSTGRES_PASSWORD, AUTH_SECRET khác máy thật; API_BIND=127.0.0.1; WEB_BIND=127.0.0.1; REQUIRE_2FA=0
  docker compose -p vin-thu --env-file .env.thu -f docker-compose.prod.yml up -d --build
  docker compose -p vin-thu exec api node packages/db/dist/seed.js   # dữ liệu giả
  ```
  Cùng máy thì đổi cổng trong `.env.thu` (sửa `ports` bằng file `docker-compose.thu.yml` ghi đè) để không trùng 80/3100 của máy thật.
- Không bao giờ chép bản sao lưu thật vào máy thử. Muốn thử phục hồi: `deploy/scripts/kiem-tra-sao-luu.sh` (phục hồi vào CSDL tạm rồi xóa).
- Mỗi bản mới: chạy trên máy thử trước (`node apps/web/e2e/chay-het.cjs`, xem đầu file), ổn mới lên máy thật.

## 2. Cập nhật phiên bản (có tự lùi)
1. Trên GitHub: PR qua CI (test, kiểm kiểu, ESLint, quét lỗ hổng thư viện) mới gộp vào `main`. Bản dùng thật đánh thẻ `vYYYY.MM.DD` (`git tag v2026.12.20 && git push --tags`).
2. Trên máy chủ, sau giờ đóng cửa: `deploy/scripts/cap-nhat.sh v2026.12.20` (hoặc không ghi thẻ = bản mới nhất của `main`).
   Script tự: sao lưu CSDL → ghi bản đang chạy vào `deploy/.ban-truoc` → lấy mã → dựng, bật → hỏi `/health` trong 2 phút.
   `/health` không ổn thì **tự quay về bản cũ**.
3. Sáng hôm sau thấy lỗi nghiệp vụ: `deploy/scripts/cap-nhat.sh --lui` (về bản trước). Migration chỉ thêm, nên mã cũ chạy được trên CSDL mới, không mất dữ liệu nhập sau cập nhật.

## 3. Lùi cả dữ liệu (hiếm, chỉ khi bản mới ghi sai dữ liệu)
Mất dữ liệu nhập từ lúc sao lưu đến giờ, nên **anh phải đồng ý** và ghi lại các phiếu đã làm từ lúc đó.
```
docker compose -f deploy/docker-compose.prod.yml stop api
docker compose -f deploy/docker-compose.prod.yml exec -T postgres pg_restore -U vin --clean --no-owner -d vin_dms < /var/backups/vin-dms/ngay/<bản trước cập nhật>.dump
deploy/scripts/cap-nhat.sh --lui
```

## 4. Theo dõi
- `deploy/scripts/theo-doi.sh` chạy 5 phút một lần (cron, dòng mẫu ở đầu file). Kiểm: phần mềm sẵn sàng `/health/ready` (CSDL trả lời, đủ migration), ổ đĩa còn ≥ `DISK_MIN_GB`, bản sao lưu mới nhất ≤ 26 giờ.
- W51 vòng 7: tỉ lệ lỗi máy chủ (5xx) và thời gian p95 trong 5 phút (`/health/stats`, hỏi từ trong máy chứa api) vượt ngưỡng `ALERT_MAX_ERROR_RATE` (mặc định 5%) / `ALERT_MAX_P95_MS` (mặc định 2000 ms) thì cũng báo `ALERT_URL`. Dưới 20 yêu cầu trong 5 phút thì không kết luận.
- `/health/live` chỉ hỏi tiến trình còn chạy; `/health/ready` dùng cho Docker (web chỉ bật khi api sẵn sàng) và cho `cap-nhat.sh`.
- Lỗi thì gửi tin tới `ALERT_URL` (vd. kênh ntfy riêng, cài app ntfy trên điện thoại anh và người kỹ thuật). Mỗi lỗi báo lại sau mỗi giờ nếu chưa hết; hết lỗi báo "Đã ổn lại".
- Log: `docker compose -f deploy/docker-compose.prod.yml logs --since 1h api` (không có mật khẩu, mã khách; lỗi có mã `code`).
- Lịch sử thao tác người dùng: màn **Cài đặt → Lịch sử thao tác**.

## 5. Xử lý sự cố thường gặp
| Hiện tượng | Xem gì | Làm gì |
|---|---|---|
| Không vào được trang | `docker compose ps` (web, api, postgres phải `Up`) | `docker compose up -d`; máy chủ mất điện thì kiểm Docker tự bật |
| Báo "Không kết nối được CSDL" | `docker compose logs postgres` | Ổ đầy: xóa bản sao lưu cũ quá hạn giữ, `docker system prune` ảnh cũ |
| Đăng nhập báo hết phiên liên tục | Giờ máy chủ, giờ điện thoại sai | Bật tự chỉnh giờ (mã 2 bước cũng cần giờ đúng ±30 giây) |
| Mất điện thoại có app mã 2 bước | — | Chủ đại lý vào **Nhân viên → đặt lại mật khẩu** người đó (xóa luôn mã 2 bước, thiết bị ghi nhớ); người đó đăng nhập lại và quét mã mới |
| Quên PIN / nhập sai 5 lần | — | Đăng nhập bằng mật khẩu; máy bị quên, đặt PIN lại |
| Camera không quét được | Địa chỉ có `https://` không | Đặt tên miền hoặc `tls internal` (Caddyfile) |
| Cập nhật xong lỗi | `cap-nhat.sh` đã tự lùi chưa | `deploy/scripts/cap-nhat.sh --lui`, gửi log api cho người kỹ thuật |
| Tồn kho, quỹ lệch | Cảnh báo lệch, thẻ kho | Không sửa CSDL tay (sổ bị khóa chỉ ghi thêm); làm phiếu điều chỉnh / đảo chứng từ |

## 6. HTTPS
- Luôn HTTPS (W51): `SITE_ADDRESS` là tên miền thật (Caddy tự lấy, tự gia hạn chứng chỉ) hoặc IP cố định của máy chủ (Caddy tự cấp chứng chỉ nội bộ).
- Dùng IP: chạy `deploy/scripts/lay-chung-chi.sh`, cài file `deploy/chung-chi-cua-hang.crt` lên từng máy tính, điện thoại trong cửa hàng (một lần).
- Cookie làm mới phiên tự bật `Secure` khi chạy HTTPS. Màn đăng nhập hiện cảnh báo đỏ nếu ai mở bằng `http://`.

## 7. Mục tiêu khôi phục (RPO / RTO) và người liên hệ
| Mục | Cam kết | Dựa vào |
|---|---|---|
| Mất dữ liệu tối đa (RPO) | **5 phút** khi máy chủ còn ổ đĩa (WAL chép liên tục, chậm nhất 5 phút một đoạn, mục 11); 24 giờ khi mất cả máy (bản ngoài cửa hàng 1 lần/đêm) | `docker-compose.prod.yml` (archive), `sao-luu-co-so.sh`, `sao-luu.sh` |
| Thời gian chạy lại (RTO) | 2 giờ khi máy chủ còn; 1 ngày khi phải lắp máy mới từ bản sao ngoài | `kiem-tra-sao-luu.sh` đo thời gian phục hồi mỗi tuần |
| Giữ bản sao | 7 ngày mọi bản (5 lần mỗi ngày), 30 ngày mỗi ngày một bản, 12 tháng mỗi tháng một bản; bản ngoài cửa hàng mã hóa | |
| Chứng từ | Không xóa (Luật Kế toán giữ 10 năm), hủy = đảo | sổ chỉ ghi thêm |

Người liên hệ (điền khi lắp máy, giữ bản in cạnh máy chủ):
| Việc | Ai | Điện thoại |
|---|---|---|
| Quyết định lùi dữ liệu, giữ khóa sao lưu | Chủ đại lý | (điền) |
| Kỹ thuật máy chủ | (điền) | (điền) |
| Mạng, điện cửa hàng | (điền) | (điền) |

## 8. Phục hồi từ bản sao ngoài cửa hàng (máy chủ hỏng, mất máy)
1. Lắp máy mới theo `lap-may-chu.md`, chép `deploy/.env` cũ (giữ đúng `AUTH_SECRET`, `DATA_KEY`: sai là không đọc được số CCCD đã lưu).
2. Tải bản mới nhất: `rclone copy "$BACKUP_REMOTE/ngay/<tên>.dump.age" .` (hoặc `.enc`) và file `.sha256`.
3. Giải mã trên máy có khóa: `age -d -i khoa-sao-luu.txt -o vin_dms.dump <tên>.dump.age`
   (cách mật khẩu: `openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -pass file:<file mật khẩu> -in <tên>.dump.enc -out vin_dms.dump`).
4. Kiểm: `sha256sum vin_dms.dump` khớp số trong file `.sha256`.
5. `docker compose -f deploy/docker-compose.prod.yml up -d postgres`, rồi
   `docker compose -f deploy/docker-compose.prod.yml exec -T postgres pg_restore -U vin --clean --no-owner -d vin_dms < vin_dms.dump`.
6. `docker compose -f deploy/docker-compose.prod.yml up -d`, đăng nhập, xem Tổng quan, Sổ quỹ, Cảnh báo lệch (tự đối soát chạy sau 1 phút).
7. Ghi vào bảng diễn tập dưới đây.

## 9. Nhật ký diễn tập phục hồi (mỗi quý một lần, làm trên máy thử)
| Ngày | Người làm | Bản sao dùng | Thời gian phục hồi | Số chứng từ khớp | Ghi chú |
|---|---|---|---|---|---|
| (chưa diễn tập) | | | | | |

## 10. Tự kiểm và dọn dẹp chạy sẵn trong phần mềm
- Tự đối soát sổ mỗi `SELF_CHECK_HOURS` giờ: số khung tồn khác 0/1, tồn âm, chứng từ tiền không cân → Cảnh báo lệch (mã `SELF_...`).
- Dọn dẹp mỗi `HOUSEKEEPING_HOURS` giờ: đóng phiên hết hạn, bỏ ghi nhớ thiết bị không dùng quá `TRUSTED_DEVICE_DAYS` ngày, xóa phiên cũ hơn 1 năm.
- `/api/v1/health` trả phiên bản đang chạy; `/api/v1/health/metrics` (chỉ gọi từ chính máy chủ) trả số yêu cầu, lỗi, thời gian theo đường dẫn.
- Lỗi trả về có `ref` (mã yêu cầu): người dùng đọc mã này, tìm trong log: `docker compose ... logs api | grep <ref>`.
- W51 vòng 7: tự đối soát còn kiểm **chuỗi băm nhật ký thao tác** (mã `SELF_AUDIT_CHAIN`, báo chủ). Kiểm tay: `docker compose -f deploy/docker-compose.prod.yml exec api node apps/api/dist/cli/kiem-nhat-ky.js` — ghi lại số thứ tự và băm cuối in ra (lần sau số đó lùi là có người xóa dòng cuối).

## 11. Phục hồi tới từng phút (PITR, W51 vòng 7)
Dùng khi lỡ tay / phần mềm ghi sai lúc 14:31 và muốn quay về đúng 14:30 (bản sao đêm qua thì mất cả buổi sáng).
- PostgreSQL chép từng đoạn WAL vào `$BACKUP_DIR/wal` ngay khi đầy, chậm nhất 5 phút (`archive_timeout=300` trong `docker-compose.prod.yml`).
- `sao-luu-co-so.sh` (01:00 Chủ nhật, `dat-lich.sh` đặt sẵn): bản cơ sở `pg_basebackup` vào `$BACKUP_DIR/co-so/<ngày giờ>`, giữ 2 bản, tự xóa WAL cũ hơn bản cơ sở cũ nhất.
- Phục hồi: `deploy/scripts/phuc-hoi-thoi-diem.sh "2026-12-15 14:30"` (giờ Việt Nam). Script chọn bản cơ sở trước thời điểm đó, kiểm mã SHA-256, dựng ở `$BACKUP_DIR/phuc-hoi/<ngày giờ>`, phát lại WAL tới đúng thời điểm, bật thử ở `127.0.0.1:5433` và in số chứng từ / dòng sổ. **Chưa thay CSDL thật.**
- Thấy đúng thì đổi sang bản phục hồi (người kỹ thuật làm, có chủ đại lý đồng ý):
  1. `docker compose -f deploy/docker-compose.prod.yml stop api web` rồi `deploy/scripts/sao-luu.sh` (giữ bản hiện tại).
  2. `docker rm -f vin-dms-phuc-hoi; docker compose -f deploy/docker-compose.prod.yml stop postgres`.
  3. Chép thư mục phục hồi vào ổ dữ liệu postgres: `docker run --rm -v deploy_pgdata:/d -v <thư mục phục hồi>:/r alpine sh -c 'rm -rf /d/* && cp -a /r/. /d/ && rm -f /d/recovery.signal && chown -R 999:999 /d'`.
  4. Mở `postgresql.auto.conf` trong ổ dữ liệu, xóa 5 dòng do `phuc-hoi-thoi-diem.sh` thêm (restore_command, recovery_target_*, archive_mode).
  5. `docker compose -f deploy/docker-compose.prod.yml up -d`, chờ `/health/ready`, đăng nhập kiểm Tổng quan, Sổ quỹ; ghi vào mục 9.
- Diễn tập không cần Docker, không đụng dữ liệu thật: `PG_BIN=<thư mục lệnh postgres 16> deploy/scripts/thu-pitr.sh` (CSDL tạm: ghi A, B → mốc giờ → ghi C, xóa A → phục hồi về mốc → phải còn A, B). Lần chạy 15/12/2026 trên máy dựng: **DIỄN TẬP ĐẠT**.

## 12. Cấu hình bắt buộc trên máy thật (W51 vòng 7)
Máy chủ thật (`NODE_ENV=production`, ảnh Docker đặt sẵn) **không khởi động** và in lý do tiếng Việt khi:
`AUTH_SECRET` hoặc `DATA_KEY` thiếu, ngắn hơn 32 ký tự hay dễ đoán; mật khẩu CSDL ngắn hơn 12 ký tự hoặc là mật khẩu mặc định; `REQUIRE_2FA=0`.
Máy đang chạy từ trước vòng 7 (chưa đặt `DATA_KEY`): đặt `DATA_KEY` **bằng đúng** `AUTH_SECRET` hiện tại (CCCD cũ mã hóa bằng khóa đó), không đổi về sau.
Tắt máy chủ (`docker compose stop`, cập nhật) là **tắt êm**: ngừng nhận yêu cầu mới, làm xong yêu cầu đang chạy (tối đa 30 giây), rồi mới đóng CSDL.

