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
- `deploy/scripts/theo-doi.sh` chạy 5 phút một lần (cron, dòng mẫu ở đầu file). Kiểm: phần mềm trả lời `/health` (có CSDL), ổ đĩa còn ≥ `DISK_MIN_GB`, bản sao lưu mới nhất ≤ 26 giờ.
- Lỗi thì gửi tin tới `ALERT_URL` (vd. kênh ntfy riêng, cài app ntfy trên điện thoại anh và người kỹ thuật). Mỗi lỗi báo lại sau mỗi giờ nếu chưa hết; hết lỗi báo "Đã ổn lại".
- Log: `docker compose -f deploy/docker-compose.prod.yml logs --since 1h api` (không có mật khẩu, mã khách; lỗi có mã `code`).
- Lịch sử thao tác người dùng: màn **Cài đặt → Lịch sử thao tác**.

## 5. Xử lý sự cố thường gặp
| Hiện tượng | Xem gì | Làm gì |
|---|---|---|
| Không vào được trang | `docker compose ps` (web, api, postgres phải `Up`) | `docker compose up -d`; máy chủ mất điện thì kiểm Docker tự bật |
| Báo "Không kết nối được CSDL" | `docker compose logs postgres` | Ổ đầy: xóa bản sao lưu cũ ngoài 14 bản, `docker system prune` ảnh cũ |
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
| Mất dữ liệu tối đa (RPO) | 24 giờ (sao lưu 1 lần/đêm, 2 giờ sáng). Muốn ngắn hơn: thêm dòng cron sao lưu lúc 12 giờ trưa | `sao-luu.sh` + `dat-lich.sh` |
| Thời gian chạy lại (RTO) | 2 giờ khi máy chủ còn; 1 ngày khi phải lắp máy mới từ bản sao ngoài | `kiem-tra-sao-luu.sh` đo thời gian phục hồi mỗi tuần |
| Giữ bản sao | 14 bản ngày + 8 bản Chủ nhật tại máy; bản ngoài cửa hàng mã hóa | |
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
