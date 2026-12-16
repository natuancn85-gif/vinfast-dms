# Chạy máy chủ KHÔNG cần Docker (Mac mini, Homebrew + launchd) — W51, anh dặn 15/12/2026

Dùng khi máy còn chạy việc khác (web công ty, app bán hàng khác) và Docker quá nặng. Bản Docker (`trien-khai.md`) vẫn dùng được, hai cách không chạy cùng lúc trên một máy.

## 1. Bố cục: mỗi app một thư mục, một người dùng, một CSDL

| Thứ | vin-dms | Ghi chú |
|---|---|---|
| Thư mục app | `~/apps/vin-dms/` | `ma/` (mã, git clone), `logs/`, `sao-luu/`. Xóa hay chuyển app chỉ đụng thư mục này |
| Cấu hình, khóa | `ma/deploy/.env` | Chỉ chủ thư mục đọc được (chmod 600). Không lên GitHub |
| Người dùng macOS | chủ của thư mục `ma/` | Nên tạo người dùng riêng cho app (vd. `vindms`); dùng chung tài khoản của anh cũng chạy được |
| PostgreSQL | một bản Homebrew cho cả máy | Người dùng CSDL `vin` chỉ vào được CSDL `vin_dms`; app khác không vào được CSDL này |
| Cổng | API `127.0.0.1:3100`, web `127.0.0.1:8080` | Chỉ nghe trong máy. Ra ngoài qua Cloudflare Tunnel (HTTPS do Cloudflare lo) |
| Dịch vụ | `vn.vin-dms.api`, `vn.vin-dms.web` (launchd) | Chết thì tự bật lại sau 10 giây |
| Sao lưu ngoài | ngăn riêng, vd. `r2:<thùng>/vin-dms` | Mã hóa bằng `age` trước khi rời máy |

App khác trùng cổng 3100 / 8080 thì đổi `API_PORT`, `WEB_PORT` khi chạy `cai-dat.sh` lần đầu.

## 2. Cài lần đầu

Làm bằng **tài khoản quản trị máy** (tài khoản đã cài Homebrew).

1. Cài công cụ (một lần cho cả máy):
   `brew install postgresql@16 node@22 pnpm caddy rclone age cloudflared` rồi `sudo brew services start --sudo-service-user="$(whoami)" postgresql@16`
   (có `sudo`: PostgreSQL chạy từ lúc máy khởi động; không `sudo` thì chỉ chạy khi tài khoản quản trị đăng nhập).
2. (Nên làm) tạo người dùng macOS riêng cho app: Cài đặt hệ thống → Người dùng & Nhóm → Thêm người dùng, loại **Chuẩn**, tên tài khoản `vindms`.
3. Lấy mã vào thư mục app. Có người dùng riêng:
   `sudo -u vindms -H sh -c 'mkdir -p ~/apps/vin-dms && git clone <địa chỉ kho> ~/apps/vin-dms/ma'`
   Dùng chung tài khoản của anh: `mkdir -p ~/apps/vin-dms && git clone <địa chỉ kho> ~/apps/vin-dms/ma`.
4. Chạy cài đặt (hỏi mật khẩu sudo nếu app có người dùng riêng):
   `/Users/vindms/apps/vin-dms/ma/deploy/khong-docker/cai-dat.sh`
   Script tự: tạo `.env` với mật khẩu và khóa ngẫu nhiên, tạo người dùng + CSDL, cài thư viện, dựng mã, nạp hai dịch vụ, chờ phần mềm lên. Chạy lại được, không ghi đè `.env`.
   Script cũng **siết `pg_hba.conf`**: Homebrew tạo PostgreSQL kiểu `trust` (mọi người dùng macOS vào mọi CSDL không cần mật khẩu). Sau khi siết: qua socket chỉ vào bằng đúng tên mình (`peer`), qua 127.0.0.1 phải có mật khẩu. Bản cũ giữ cạnh file (`pg_hba.conf.truoc-vin-dms-*`); không muốn siết thì chạy với `GIU_PG_HBA=1`.
   **Nạp lại dữ liệu từ máy cũ**: sau bước này sửa `AUTH_SECRET`, `DATA_KEY` trong `.env` cho đúng bằng máy cũ, rồi phục hồi bản sao lưu (mục 4).
5. Cloudflare Tunnel: trỏ tên miền con vào `http://127.0.0.1:8080` (mẫu nhiều tên miền con: `deploy/khong-docker/cloudflared/config.example.yml`). Web công ty tĩnh: `deploy/web-cong-ty/cai-dat.sh` (127.0.0.1:8090).
6. Tạo công ty, chi nhánh, tài khoản (người dùng tự gõ mật khẩu tạm), thêm `sudo -u vindms -H` phía trước nếu app có người dùng riêng:
   `deploy/khong-docker/chay-lenh.sh cua-hang <MST> "<Tên công ty>" "N64703:Hòa Bình:co-xuong"` và `deploy/khong-docker/chay-lenh.sh nguoi-dung`. Chi nhánh thêm sau thì tạo trong app: Cài đặt → Chi nhánh (W51).
7. Đặt lịch: `deploy/scripts/dat-lich.sh` (mục 3).

Máy: đặt múi giờ Việt Nam, tắt ngủ, bật "khởi động lại sau mất điện". FileVault bật thì sau mất điện máy chờ gõ mật khẩu, dịch vụ chưa chạy. Các bước tối 15/12: [cai-mac-mini-toi-nay.md](cai-mac-mini-toi-nay.md). Dùng chung tài khoản của anh thì dịch vụ chỉ chạy khi tài khoản đó đăng nhập: bật tự đăng nhập. App có người dùng riêng thì dịch vụ bật ngay khi máy khởi động.

## 3. Sao lưu

- `deploy/scripts/dat-lich.sh` (tài khoản quản trị chạy) nạp vào launchd: **sao lưu 08:00, 10:00, 12:00, 15:30, 20:00 mỗi ngày**, thử phục hồi 02:00 Chủ nhật, theo dõi 5 phút một lần. Xem lại: `dat-lich.sh --xem`. Đổi giờ: thêm `SAO_LUU_GIO="08:00 12:00 20:00"` vào `.env`, chạy lại.
- Giữ bản: 7 ngày gần nhất giữ mọi bản; tới 30 ngày giữ bản cuối mỗi ngày; mỗi tháng một bản, 12 tháng (`sao-luu/ngay`, `sao-luu/thang`).
- Ra ngoài máy (R2): cấu hình rclone cho **người dùng của app** (`rclone config`, tên remote vd. `r2`), rồi trong `.env` đặt `BACKUP_REMOTE=r2:<thùng>/vin-dms` và `BACKUP_AGE_RECIPIENT=age1...` (khóa công khai; khóa bí mật anh giữ ngoài máy chủ). Thiếu khóa mã hóa thì script từ chối gửi. Bản ngoài cũng tự dọn theo hạn trên, chỉ trong ngăn của app này.
- Thử ngay: `deploy/scripts/sao-luu.sh && deploy/scripts/kiem-tra-sao-luu.sh` (dựng bản sao lưu vào CSDL tạm, đếm đủ từng dòng sổ, không đụng CSDL thật).

## 4. Phục hồi từ một bản sao lưu

1. Dừng phần mềm: `launchctl bootout gui/$(id -u)/vn.vin-dms.api` (người dùng riêng: `sudo launchctl bootout system/vn.vin-dms.api`).
2. Trong thư mục `ma/`, bằng người dùng của app: `set -a; . deploy/.env; set +a`
3. `psql "$ADMIN_URL" -c "alter database vin_dms rename to vin_dms_cu" -c "create database vin_dms" -c "revoke connect on database vin_dms from public"`
4. `pg_restore --no-owner -d "$DATABASE_URL" <file .dump>` (bản từ R2: tải về, giải mã `age -d -i <khóa bí mật> -o x.dump x.dump.age`).
5. Bật lại: `launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/vn.vin-dms.api.plist` (người dùng riêng: `sudo launchctl bootstrap system /Library/LaunchDaemons/vn.vin-dms.api.plist`). CSDL cũ `vin_dms_cu` giữ tới khi chắc chắn rồi mới xóa.

## 5. Phục hồi tới từng phút (PITR): tùy chọn

Kho WAL của PostgreSQL chứa dữ liệu của **mọi app** dùng chung PostgreSQL, nên:
- App dùng chung tài khoản quản trị: chạy lại `BAT_PITR=1 deploy/khong-docker/cai-dat.sh` (PostgreSQL khởi động lại 5 giây). WAL chép vào `sao-luu/wal` chậm nhất 5 phút một lần, `dat-lich.sh` đặt thêm bản cơ sở 01:00 Chủ nhật, phục hồi bằng `deploy/scripts/phuc-hoi-thoi-diem.sh "2026-12-15 14:30"` (script in các bước đổi sang bản phục hồi, chỉ thay CSDL `vin_dms`).
- App có người dùng macOS riêng: script **không tự bật** (giao kho WAL cho một app là lộ dữ liệu app khác). Khi đó mất tối đa là khoảng cách giữa hai lần sao lưu trong ngày. Muốn có PITR thì làm ở mức cả máy bằng tài khoản quản trị (việc sau).

## 6. Cập nhật, theo dõi, xem lỗi

- Cập nhật (người dùng của app chạy, sau giờ đóng cửa): `deploy/scripts/cap-nhat.sh`. Sao lưu → lấy mã → dựng → dừng êm API (launchd bật lại bản mới, tự chạy migration) → hỏi `/health` 2 phút, không ổn tự quay về bản cũ. Lùi tay: `cap-nhat.sh --lui`.
- Nhật ký: `~/apps/vin-dms/logs/vin-dms-*.log`. Trạng thái: `curl http://127.0.0.1:3100/api/v1/health/ready`.
- Máy đang chạy bản Docker muốn chuyển sang: sao lưu, tắt Docker (`docker compose -f deploy/docker-compose.prod.yml down`), đổi tên `deploy/.env` cũ, chạy `cai-dat.sh`, chép `AUTH_SECRET` và `DATA_KEY` cũ sang `.env` mới, phục hồi bản sao lưu theo mục 4.

## 7. Đã thử gì (15/12/2026)

Thử trên máy dựng Linux với PostgreSQL 16 chạy thẳng (không Docker), app chạy bằng người dùng không phải quản trị máy: `cai-dat.sh` (tạo `.env`, CSDL, bật WAL), API + Caddy lên qua `chay-api.sh` / `chay-web.sh`, header HTTPS và địa chỉ người gọi đi đúng qua Caddy, `chay-lenh.sh cua-hang`, sao lưu, thử phục hồi, giữ bản theo hạn, bản cơ sở, phục hồi tới thời điểm rồi đổi CSDL, theo dõi, sinh lịch launchd / cron.
**Chưa thử được ở đây** (không có macOS): lệnh `launchctl`, `brew services`, nhánh app có người dùng macOS riêng (`sudo -u`, `/Library/LaunchDaemons`), gửi lên R2. Lần chạy đầu trên Mac mini cần làm cùng người hỗ trợ và ghi kết quả vào `van-hanh.md` mục 9.
