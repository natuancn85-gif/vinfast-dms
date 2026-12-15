#!/usr/bin/env bash
# Chạy KHÔNG Docker (W51, anh dặn 15/12: Docker nặng máy): cài vin-dms trên Mac mini bằng Homebrew + launchd.
# Khuôn: mỗi app một thư mục tự đủ, vd. ~/apps/vin-dms/ gồm  ma/ (mã, git clone)  logs/  sao-luu/ ; cấu hình ở ma/deploy/.env (chỉ chủ đọc được).
# App nên có người dùng macOS riêng (chủ thư mục mã). CSDL: người dùng `vin` chỉ vào được CSDL `vin_dms`, app khác không vào được.
#
# Cần cài trước (một lần, bằng tài khoản quản trị máy):  brew install postgresql@16 node@22 pnpm caddy
#   và bật PostgreSQL chạy từ lúc máy khởi động (không chờ ai đăng nhập):  sudo brew services start --sudo-service-user="$(whoami)" postgresql@16
# Chạy bằng tài khoản quản trị máy (người cài Homebrew):  ~/apps/vin-dms/ma/deploy/khong-docker/cai-dat.sh
#   (chạy lại được; không ghi đè deploy/.env đã có; hỏi mật khẩu sudo khi app có người dùng riêng)
# Làm gì: 1) tạo deploy/.env với mật khẩu, khóa ngẫu nhiên  2) tạo người dùng CSDL + CSDL  3) (tùy chọn BAT_PITR=1) chép WAL
#         4) cài thư viện, dựng mã  5) nạp 2 dịch vụ launchd (API, web)  6) chờ /health.
# Biến: APP_USER (mặc định: chủ thư mục mã), WEB_PORT (8080), API_PORT (3100), BAT_PITR=1.
# Biến thử nghiệm: PG_BIN, PG_FORMULA, PG_RESTART_CMD, BO_QUA_LAUNCHD=1, BO_QUA_DUNG=1, GIU_PG_HBA=1 (không siết pg_hba.conf).
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
deploy="$(cd "$here/.." && pwd)"
repo="$(cd "$deploy/.." && pwd)"
. "$here/_chung.sh"
brew_prefix="$(brew --prefix 2>/dev/null || echo /opt/homebrew)"
PG_FORMULA="${PG_FORMULA:-postgresql@16}"
PG_BIN="${PG_BIN:-$brew_prefix/opt/$PG_FORMULA/bin}"
PATH="$PG_BIN:$brew_prefix/opt/node@22/bin:$brew_prefix/bin:$PATH"
env_file="$deploy/.env"
# Thư mục của app: thư mục chứa thư mục mã (~/apps/vin-dms). Mã nằm thẳng trong thư mục nhà thì dùng tên có tiền tố.
app_home="$(dirname "$repo")"
app_user_home="$(as_app sh -c 'echo $HOME')"
if [ "$app_home" = "$app_user_home" ]; then log_dir="$app_home/vin-dms-log"; backup_dir="$app_home/vin-dms-sao-luu"; else log_dir="$app_home/logs"; backup_dir="$app_home/sao-luu"; fi

thieu=""
for c in psql pg_dump pg_restore node pnpm caddy openssl git curl; do command -v "$c" >/dev/null 2>&1 || thieu="$thieu $c"; done
[ -z "$thieu" ] || { echo "Thiếu lệnh:$thieu. Cài: brew install $PG_FORMULA node@22 pnpm caddy"; exit 1; }
[ "$(node -p 'Number(process.versions.node.split(".")[0]) >= 22')" = "true" ] || { echo "Cần Node 22 trở lên (đang có $(node -v)). Cài: brew install node@22"; exit 1; }
# Người chạy lệnh là quản trị PostgreSQL của Homebrew (vào bằng socket, không mật khẩu).
sql() { psql -X -v ON_ERROR_STOP=1 -d postgres -tAc "$1"; }
sql 'select 1' >/dev/null 2>&1 || { echo "Chưa vào được PostgreSQL bằng tài khoản $ME. Bật: sudo brew services start --sudo-service-user=$ME $PG_FORMULA (chờ 10 giây, chạy lại). Lệnh này phải chạy bằng tài khoản đã cài Homebrew."; exit 1; }
# Nhãn launchd của PostgreSQL: Homebrew mới đặt sh.brew.<formula>, bản cũ homebrew.mxcl.<formula>. Dò cả hai.
pg_label=""
for l in "sh.brew.$PG_FORMULA" "homebrew.mxcl.$PG_FORMULA"; do
  [ -f "/Library/LaunchDaemons/$l.plist" ] && { pg_label="$l"; break; }
done
if [ "$(uname)" = "Darwin" ] && [ -z "$pg_label" ]; then
  echo "CHÚ Ý: PostgreSQL đang chạy theo kiểu 'chỉ khi $ME đăng nhập' (brew services không sudo). Máy khởi động lại mà chưa ai đăng nhập thì phần mềm không có CSDL."
  echo "       Sửa (một lần):  brew services stop $PG_FORMULA && sudo brew services start --sudo-service-user=$ME $PG_FORMULA"
fi
[ "$(sql 'select rolsuper from pg_roles where rolname = current_user')" = "t" ] || { echo "Tài khoản $ME không phải quản trị PostgreSQL. Chạy bằng tài khoản đã cài Homebrew."; exit 1; }
echo "App chạy dưới người dùng macOS: $APP_USER$([ "$APP_USER" = "$ME" ] || echo " (khác người đang chạy lệnh: sẽ hỏi mật khẩu sudo)")"
[ "$APP_USER" = "$ME" ] || sudo -v

echo "1/6 Cấu hình deploy/.env ..."
if ! as_app test -f "$env_file"; then
  pw="$(openssl rand -hex 24)"
  port="$(sql 'show port')"
  as_app sh -c "umask 077; cat > '$env_file'" <<ENV
# Tạo bởi deploy/khong-docker/cai-dat.sh ngày $(date '+%d/%m/%Y'). KHÔNG đưa file này lên GitHub, không gửi qua tin nhắn.
# Ý nghĩa từng dòng: deploy/.env.prod.example. Chép file này ra một nơi an toàn (mất DATA_KEY là không đọc được CCCD đã lưu).
KHONG_DOCKER=1
NODE_ENV=production
PORT=${API_PORT:-3100}
LISTEN_HOST=127.0.0.1
WEB_PORT=${WEB_PORT:-8080}
POSTGRES_PASSWORD=$pw
DATABASE_URL=postgres://vin:$pw@127.0.0.1:$port/vin_dms
ADMIN_URL=postgres://vin:$pw@127.0.0.1:$port/postgres
PG_BIN=$PG_BIN
PGPORT=$port
AUTH_SECRET=$(openssl rand -hex 32)
DATA_KEY=$(openssl rand -hex 32)
# 1 = máy đứng sau Cloudflare Tunnel (lấy địa chỉ người gọi từ Cloudflare). Chỉ dùng trong mạng cửa hàng thì xóa dòng này.
TRUST_CF_CONNECTING_IP=1
REQUIRE_2FA=1
SESSION_IDLE_MINUTES=120
LOG_REQUESTS=1
LOG_DIR=$log_dir
BACKUP_DIR=$backup_dir
# Sao lưu ra ngoài, mỗi app một ngăn riêng (rclone, vd. r2:ten-thung/vin-dms) + khóa mã hóa age: xem deploy/.env.prod.example
BACKUP_REMOTE=
BACKUP_AGE_RECIPIENT=
ALERT_URL=
DISK_MIN_GB=10
ANTHROPIC_API_KEY=
ENV
  echo "   Đã tạo $env_file (mật khẩu CSDL, AUTH_SECRET, DATA_KEY ngẫu nhiên; chỉ $APP_USER đọc được)."
  echo "   LƯU Ý: nếu sắp nạp lại dữ liệu từ máy cũ thì sửa AUTH_SECRET và DATA_KEY cho ĐÚNG BẰNG máy cũ trước khi dùng."
else
  echo "   Đã có $env_file, giữ nguyên."
  [ "$(env_get KHONG_DOCKER)" = "1" ] || { echo "   File .env này chưa có KHONG_DOCKER=1 (bản Docker cũ?). Xem docs/huong-dan/khong-docker.md rồi chạy lại."; exit 1; }
fi
as_app chmod 600 "$env_file"
POSTGRES_PASSWORD="$(env_get POSTGRES_PASSWORD)"; DATABASE_URL="$(env_get DATABASE_URL)"; BACKUP_DIR="$(env_get BACKUP_DIR)"; LOG_DIR="$(env_get LOG_DIR)"
PORT="$(env_get PORT)"; WEB_PORT="$(env_get WEB_PORT)"
: "${LOG_DIR:=$log_dir}" "${BACKUP_DIR:=$backup_dir}"
as_app mkdir -p "$BACKUP_DIR/ngay" "$LOG_DIR"
as_app chmod 700 "$BACKUP_DIR"

echo "2/6 Người dùng và CSDL (chỉ người dùng vin vào được CSDL vin_dms) ..."
# CREATEDB: để tạo CSDL tạm khi thử phục hồi bản sao lưu; không cho quyền gì trên CSDL của app khác.
[ "$(sql "select count(*) from pg_roles where rolname = 'vin'")" = "1" ] || sql "create role vin login createdb" >/dev/null
# Luôn đặt mật khẩu theo .env (lần chạy trước dừng giữa chừng thì lần này vẫn khớp). Mật khẩu chỉ gồm 0-9a-f nên ghép thẳng được;
# .env sửa tay có ký tự khác thì không đụng.
case "$POSTGRES_PASSWORD" in *[!0-9a-f]*|"") echo "   POSTGRES_PASSWORD trong .env không phải dạng 0-9a-f: giữ mật khẩu CSDL đang có.";;
  *) sql "alter role vin login createdb password '$POSTGRES_PASSWORD'" >/dev/null;; esac
[ "$(sql "select count(*) from pg_database where datname = 'vin_dms'")" = "1" ] || sql "create database vin_dms owner vin" >/dev/null
sql "revoke connect on database vin_dms from public" >/dev/null
psql -X "$DATABASE_URL" -tAc 'select 1' >/dev/null || { echo "Người dùng vin không đăng nhập được bằng mật khẩu trong .env. Sửa: psql -d postgres -c \"alter role vin password '<POSTGRES_PASSWORD trong .env>'\""; exit 1; }

# Homebrew tạo PostgreSQL với kiểu đăng nhập "trust": MỌI người dùng macOS trên máy vào được MỌI CSDL, không cần mật khẩu
# (kể cả người dùng của app khác). Siết lại: qua socket chỉ vào đúng tên mình (peer, tài khoản quản trị vẫn vào như cũ),
# qua 127.0.0.1 phải có mật khẩu (scram). Giữ bản cũ cạnh file; vào lại không được thì tự trả bản cũ.
hba="$(sql 'show hba_file')"; pgdata="$(sql 'show data_directory')"
if [ -z "${GIU_PG_HBA:-}" ] && grep -Eq '^[[:space:]]*(local|host)[^#]*[[:space:]]trust([[:space:]]|$)' "$hba"; then
  echo "   Siết đăng nhập PostgreSQL (bỏ 'trust', app khác hết vào được CSDL vin_dms) ..."
  cu="$hba.truoc-vin-dms-$(date +%Y%m%d%H%M%S)"; cp -p "$hba" "$cu"
  cat > "$hba" <<'HBA'
# Siết bởi vin-dms deploy/khong-docker/cai-dat.sh (bản cũ: pg_hba.conf.truoc-vin-dms-*).
# Qua socket: người dùng macOS chỉ vào bằng đúng tên mình (tài khoản quản trị = siêu người dùng của Homebrew).
# Qua 127.0.0.1 / ::1: bắt buộc mật khẩu. Không nghe từ máy khác (listen_addresses mặc định localhost).
# TYPE  DATABASE     USER  ADDRESS         METHOD
local   all          all                   peer
host    all          all   127.0.0.1/32    scram-sha-256
host    all          all   ::1/128         scram-sha-256
local   replication  all                   peer
host    replication  all   127.0.0.1/32    scram-sha-256
host    replication  all   ::1/128         scram-sha-256
HBA
  "$PG_BIN/pg_ctl" -D "$pgdata" reload >/dev/null
  sleep 1
  if ! sql 'select 1' >/dev/null 2>&1 || ! psql -X "$DATABASE_URL" -tAc 'select 1' >/dev/null 2>&1; then
    cp -p "$cu" "$hba"; "$PG_BIN/pg_ctl" -D "$pgdata" reload >/dev/null
    echo "   Siết xong thì không vào lại được: đã trả bản cũ. Báo người kỹ thuật (bản thử: $cu)."; exit 1
  fi
  echo "   Đã siết. Bản cũ: $cu"
fi

echo "3/6 Chép WAL liên tục (phục hồi tới từng phút) ..."
if [ -z "${BAT_PITR:-}" ]; then
  echo "   Bỏ qua (mặc định). Sao lưu mỗi đêm + thử phục hồi mỗi tuần vẫn chạy. Muốn bật: chạy lại với BAT_PITR=1 (xem docs/huong-dan/khong-docker.md mục 5)."
elif [ "$APP_USER" != "$ME" ]; then
  echo "   KHÔNG bật: app có người dùng macOS riêng, mà kho WAL chứa dữ liệu của MỌI app trong PostgreSQL này nên không giao cho riêng một app."
  echo "   Phục hồi tới từng phút khi đó là việc của cả máy (tài khoản quản trị), xem docs/huong-dan/khong-docker.md mục 5."
else
  want="test ! -f $BACKUP_DIR/wal/%f && cp %p $BACKUP_DIR/wal/%f"
  mode="$(sql 'show archive_mode')"; cur="$(sql 'show archive_command')"
  if [ "$mode" = "on" ] && [ "$cur" = "$want" ]; then
    echo "   Đã bật sẵn."
  elif [ "$mode" = "on" ] && [ "$cur" != "(disabled)" ] && [ -n "$cur" ]; then
    echo "   PostgreSQL này đã chép WAL theo lệnh khác ($cur): giữ nguyên, KHÔNG đổi."
  else
    case "$BACKUP_DIR" in *" "*|*"'"*) echo "   BACKUP_DIR có dấu cách / dấu nháy: đổi sang thư mục tên liền rồi chạy lại."; exit 1 ;; esac
    mkdir -p "$BACKUP_DIR/wal" "$BACKUP_DIR/co-so"
    sql "alter role vin replication" >/dev/null
    sql "alter system set wal_level = 'replica'" >/dev/null
    sql "alter system set archive_mode = 'on'" >/dev/null
    sql "alter system set archive_timeout = '300'" >/dev/null
    sql "alter system set archive_command = '$want'" >/dev/null
    echo "   Khởi động lại PostgreSQL (khoảng 5 giây; app khác dùng chung PostgreSQL cũng ngắt 5 giây) ..."
    if [ -n "${PG_RESTART_CMD:-}" ]; then eval "$PG_RESTART_CMD"
    elif [ -n "$pg_label" ]; then
      # Chạy ở cấp hệ thống: khởi động lại đúng dịch vụ đó bằng sudo (brew services restart không sudo sẽ sinh thêm dịch vụ thứ hai ở cấp người dùng).
      sudo launchctl kickstart -k "system/$pg_label"
    else brew services restart "$PG_FORMULA" >/dev/null; fi
    for _ in $(seq 1 30); do sql 'select 1' >/dev/null 2>&1 && break; sleep 1; done
    [ "$(sql 'show archive_mode')" = "on" ] || { echo "   Chưa bật được archive_mode: xem nhật ký PostgreSQL."; exit 1; }
    grep -q '^PITR=1' "$env_file" || echo "PITR=1" >> "$env_file"
    echo "   Đã bật. dat-lich.sh sẽ đặt thêm bản cơ sở 01:00 Chủ nhật."
  fi
fi

if [ -z "${BO_QUA_DUNG:-}" ]; then
  echo "4/6 Cài thư viện và dựng mã (vài phút) ..."
  as_app env PATH="$PATH" sh -c "cd '$repo' && pnpm install --frozen-lockfile >/dev/null && VITE_APP_VERSION=\"\$(git describe --tags --always 2>/dev/null || echo dev)\" pnpm build >/dev/null"
else
  echo "4/6 Bỏ qua dựng mã (BO_QUA_DUNG)."
fi
as_app test -f "$repo/apps/api/dist/main.js" && as_app test -f "$repo/apps/web/dist/index.html" || { echo "Dựng mã chưa ra đủ file (apps/api/dist, apps/web/dist)."; exit 1; }
as_app chmod +x "$here"/*.sh "$deploy"/scripts/*.sh

echo "5/6 Dịch vụ launchd ..."
if [ "$(uname)" != "Darwin" ] && [ -z "${BO_QUA_LAUNCHD:-}" ]; then
  echo "   Không phải macOS: bỏ qua. Chạy tay: deploy/khong-docker/chay-api.sh và chay-web.sh"; exit 0
fi
for n in api web; do
  sed -e "s|__REPO__|$repo|g" -e "s|__LOG__|$LOG_DIR|g" "$here/launchd/vn.vin-dms.$n.plist" | nap_plist "$n"
done
[ -z "${BO_QUA_LAUNCHD:-}" ] || { echo "   Đã ghi plist, chưa nạp (BO_QUA_LAUNCHD)."; exit 0; }
if [ "$APP_USER" = "$ME" ]; then
  echo "   Đã nạp vn.vin-dms.api, vn.vin-dms.web cho người dùng $ME: chạy khi $ME đăng nhập, nên đặt máy tự đăng nhập tài khoản này sau khi khởi động lại."
else
  echo "   Đã nạp vn.vin-dms.api, vn.vin-dms.web vào /Library/LaunchDaemons, chạy dưới người dùng $APP_USER, tự bật khi máy khởi động (không cần đăng nhập)."
fi

echo "6/6 Chờ phần mềm lên ..."
ok=0
for _ in $(seq 1 36); do
  curl -fsS -m 5 "http://127.0.0.1:${PORT:-3100}/api/v1/health/ready" 2>/dev/null | grep -q '"ok":true' && { ok=1; break; }
  sleep 5
done
[ "$ok" = "1" ] || { echo "API chưa lên sau 3 phút. Xem: tail -50 $LOG_DIR/vin-dms-api.log"; exit 1; }
curl -fsS -m 5 -o /dev/null "http://127.0.0.1:${WEB_PORT:-8080}/" || { echo "Web chưa lên. Xem: tail -50 $LOG_DIR/vin-dms-web.log"; exit 1; }
chay="$([ "$APP_USER" = "$ME" ] || echo "sudo -u $APP_USER -H ")"
cat <<TXT
XONG. Phần mềm chạy ở http://127.0.0.1:${WEB_PORT:-8080} (trong máy này).
Việc tiếp:
  - Cloudflare Tunnel: trỏ tên miền con vào http://127.0.0.1:${WEB_PORT:-8080}
  - Tạo công ty, chi nhánh:  ${chay}$here/chay-lenh.sh cua-hang <MST> "<Tên công ty>" "N64703:Hòa Bình:co-xuong"
  - Tạo tài khoản:           ${chay}$here/chay-lenh.sh nguoi-dung
  - Đặt lịch sao lưu:        $deploy/scripts/dat-lich.sh
  - Thử sao lưu ngay:        ${chay}$deploy/scripts/sao-luu.sh && ${chay}$deploy/scripts/kiem-tra-sao-luu.sh
TXT
