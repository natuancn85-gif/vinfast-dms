# Cài Mac mini M1 ở nhà: các bước làm tối nay (15/12/2026)

Không Docker. PostgreSQL + Caddy bằng Homebrew, dịch vụ launchd, ra ngoài qua Cloudflare Tunnel, sao lưu lên R2.
Kết quả: `vinfastminhnguyen.com` (web công ty tạm) và `dms.vinfastminhnguyen.com` (vin-dms).

Ký hiệu: 🔑 = anh phải tự đăng nhập hoặc gõ mật khẩu / khóa (không gửi cho Claude). 🖥 = dán vào Terminal trên Mac mini.
Lệnh có `sudo` anh tự dán vào Terminal (Claude chạy qua Remote Control không gõ được mật khẩu máy).

## A. Làm trước, ở đâu cũng được (điện thoại hoặc máy tính)

1. 🔑 **Cloudflare**: đăng ký ở dash.cloudflare.com, bật xác thực 2 bước. Thêm tên miền `vinfastminhnguyen.com`, chọn gói **Free**.
   Cloudflare tự quét bản ghi DNS cũ: **xem kỹ có đủ dòng MX (email PA) và dòng web cũ không** trước khi bấm tiếp, thiếu thì email đang dùng trên tên miền sẽ mất.
   Cuối bước, Cloudflare đưa **2 nameserver** (dạng `xxx.ns.cloudflare.com`).
2. 🔑 **PA Việt Nam** (client.pavietnam.vn): tên miền `.com` → đổi nameserver sang 2 cái của Cloudflare.
   Chờ vài phút tới vài giờ, Cloudflare báo "Active" (có email báo). Hồ sơ tên miền còn thiếu bản khai, CCCD: nếu PA không cho đổi, phải nộp hồ sơ trước.
3. 🔑 **R2** (trong Cloudflare, mục R2): bật R2 (có thể phải thêm thẻ thanh toán, dưới 10 GB thì không mất tiền), tạo thùng `sao-luu-mac-mini`.
   Tạo khóa: R2 → Manage API tokens → quyền **Object Read & Write**, chỉ thùng `sao-luu-mac-mini`.
   Ghi lại 3 thứ (giữ riêng): Access Key ID, Secret Access Key, địa chỉ `https://<số tài khoản>.r2.cloudflarestorage.com`.

## B. Tại Mac mini, anh làm (khoảng 30 phút)

1. Đăng nhập tài khoản quản trị (tài khoản của anh). Cài đặt hệ thống:
   - Ngày giờ: múi giờ **Hồ Chí Minh**.
   - Năng lượng: **không cho máy ngủ**, bật **khởi động lại sau khi mất điện**.
   - **FileVault**: đang bật thì sau mỗi lần mất điện, máy dừng ở màn gõ mật khẩu, phần mềm không chạy tới khi anh gõ. Muốn máy tự chạy lại thì tắt FileVault (đổi lại: ổ đĩa không mã hóa, nên để máy ở chỗ kín). Anh chọn.
2. 🔑🖥 Cài Homebrew (gõ mật khẩu máy), xong chạy 2 dòng nó in ra ở cuối (thêm `brew` vào đường dẫn):
   `/bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"`
3. 🖥 `brew install postgresql@16 node@22 pnpm caddy rclone age cloudflared`
4. 🔑🖥 Bật PostgreSQL chạy từ lúc khởi động máy (không chờ ai đăng nhập):
   `sudo brew services start --sudo-service-user="$(whoami)" postgresql@16`
5. 🔑 Tạo người dùng riêng cho app: Cài đặt hệ thống → Người dùng & Nhóm → Thêm người dùng, loại **Chuẩn**, tên tài khoản **`vindms`**, anh tự đặt mật khẩu.
6. Cài app Claude, bật **Remote Control**, rồi nhắn Claude "đã xong phần B". Từ đây Claude làm, chỗ nào cần `sudo` thì Claude đưa lệnh để anh dán.

## C. Claude làm qua Remote Control (anh dán các lệnh 🔑)

Trước bước 1: gộp PR 58 (bản chạy không Docker) và PR chuẩn bị Mac mini vào `main`. Chưa gộp thì thêm `-b <tên nhánh>` vào lệnh `git clone`.

1. 🔑🖥 Lấy mã vào thư mục app:
   `sudo -u vindms -H sh -c 'mkdir -p ~/apps/vin-dms && git clone https://github.com/natuancn85-gif/vinfast-dms.git ~/apps/vin-dms/ma'`
   Kiểm: `ls /Users/vindms/apps/vin-dms/ma/deploy` phải ra danh sách file. Báo "Permission denied" thì: `sudo chmod 755 /Users/vindms`.
2. 🔑🖥 Cài vin-dms (5–10 phút, hỏi mật khẩu một lần):
   `/Users/vindms/apps/vin-dms/ma/deploy/khong-docker/cai-dat.sh`
   Script tự: tạo cấu hình + khóa ngẫu nhiên, tạo CSDL riêng, **khóa PostgreSQL lại** (Homebrew mặc định để mọi người dùng trên máy vào không cần mật khẩu), dựng mã, bật 2 dịch vụ, chờ phần mềm lên.
3. 🔑🖥 Web công ty tạm: `/Users/vindms/apps/vin-dms/ma/deploy/web-cong-ty/cai-dat.sh` (chạy ở 127.0.0.1:8090). Có web thật thì chạy lại lệnh, thêm đường dẫn thư mục web phía sau.
4. 🔑 **Cloudflare Tunnel**: dash.cloudflare.com → Networking → Tunnels → Create Tunnel → tên `mac-mini-nha` → chọn macOS → chép lệnh
   `sudo cloudflared service install <mã dài>` rồi 🖥 dán vào Terminal. Sau đó trong tunnel → Routes → Add route → **Published application**, thêm 3 dòng:
   | Tên miền | Trỏ vào |
   |---|---|
   | `vinfastminhnguyen.com` | `http://127.0.0.1:8090` |
   | `www.vinfastminhnguyen.com` | `http://127.0.0.1:8090` |
   | `dms.vinfastminhnguyen.com` | `http://127.0.0.1:8080` |
   (Mẫu cách làm bằng file: `deploy/khong-docker/cloudflared/config.example.yml`.)
5. 🔑🖥 Khóa mã hóa bản sao lưu: `age-keygen -o ~/Desktop/khoa-sao-luu.txt`. Dòng `# public key: age1...` là khóa công khai (đưa Claude được).
   **File này là khóa bí mật**: chép ra USB hoặc nơi anh cất mật khẩu, rồi xóa khỏi máy. Mất file này thì không mở được bản sao lưu trên R2.
6. 🔑🖥 Nối R2 cho người dùng `vindms`: `sudo -u vindms -H rclone config` → `n` (mới) → tên `r2` → kiểu `s3` → provider `Cloudflare` → `env_auth` để trống →
   dán Access Key ID, Secret Access Key → region để trống → endpoint dán địa chỉ R2 → các câu còn lại Enter → cuối cùng `y`, `q`.
   Rồi thêm dòng `no_check_bucket = true` (khóa chỉ cho một thùng cần dòng này): `sudo -u vindms -H sh -c 'printf "no_check_bucket = true\n" >> ~/.config/rclone/rclone.conf'`
   Thử: `sudo -u vindms -H rclone lsd r2:sao-luu-mac-mini` (không báo lỗi là được).
7. Claude sửa `deploy/.env` (bằng `sudo -u vindms -H`): `BACKUP_REMOTE=r2:sao-luu-mac-mini/vin-dms`, `BACKUP_AGE_RECIPIENT=age1...` (khóa công khai ở bước 5).
8. 🔑🖥 Đặt lịch sao lưu 8:00, 10:00, 12:00, 15:30, 20:00 + theo dõi 5 phút: `/Users/vindms/apps/vin-dms/ma/deploy/scripts/dat-lich.sh`
9. 🔑🖥 Thử sao lưu thật một lần (ra R2) và thử phục hồi:
   `sudo -u vindms -H /Users/vindms/apps/vin-dms/ma/deploy/scripts/sao-luu.sh && sudo -u vindms -H /Users/vindms/apps/vin-dms/ma/deploy/scripts/kiem-tra-sao-luu.sh`
10. 🔑🖥 Tạo công ty, chi nhánh, tài khoản (anh tự gõ mật khẩu tạm):
    `sudo -u vindms -H /Users/vindms/apps/vin-dms/ma/deploy/khong-docker/chay-lenh.sh cua-hang <MST> "<Tên công ty>" "<mã DMS>:<Tên chi nhánh>:co-xuong"`
    `sudo -u vindms -H /Users/vindms/apps/vin-dms/ma/deploy/khong-docker/chay-lenh.sh nguoi-dung`
11. Kiểm cuối, trên điện thoại dùng 4G (không dùng wifi nhà): mở `https://vinfastminhnguyen.com` và `https://dms.vinfastminhnguyen.com`, đăng nhập, bật mã 2 bước.
    Rút điện Mac mini, cắm lại: sau 2–3 phút hai trang phải tự lên lại.

## Gặp lỗi

- Xem nhật ký: `tail -50 /Users/vindms/apps/vin-dms/logs/vin-dms-api.log` (web: `vin-dms-web.log`, web công ty: `~/apps/web-cong-ty/logs/web-cong-ty.log`).
- Xem dịch vụ: `sudo launchctl list | grep -E 'vin-dms|web-cong-ty|cloudflared|postgresql'` (cột 2 khác 0 là lần chạy trước lỗi).
- Chi tiết từng phần: `docs/huong-dan/khong-docker.md`.
