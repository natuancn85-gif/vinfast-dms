#!/usr/bin/env bash
# W51 vòng 7 (tiêu chí 3.13): phục hồi CSDL tới một thời điểm (giờ Việt Nam), ví dụ ngay trước lúc lỡ tay / hỏng dữ liệu:
#   deploy/scripts/phuc-hoi-thoi-diem.sh "2026-12-15 14:30"
# Không đụng CSDL đang chạy: dựng bản phục hồi ở thư mục mới, bật thử ở cổng 127.0.0.1:5433, in số chứng từ / dòng sổ để so.
# Thấy đúng thì làm theo các bước "Đổi sang bản phục hồi" in ra cuối (docs/huong-dan/van-hanh.md mục PITR).
# Biến: BACKUP_DIR; PG_IMAGE (Docker, mặc định ảnh postgres trong docker-compose.prod.yml) hoặc PG_BIN (chạy thẳng, diễn tập).
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
[ -f "$here/../.env" ] && set -a && . "$here/../.env" && set +a
# Chạy không Docker (Homebrew): launchd / cron không có sẵn đường dẫn lệnh của Homebrew.
PATH="${PG_BIN:+$PG_BIN:}/opt/homebrew/opt/node@22/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"
target="${1:?Cách dùng: phuc-hoi-thoi-diem.sh \"YYYY-MM-DD HH:MM[:SS]\" (giờ Việt Nam)}"
BACKUP_DIR="${BACKUP_DIR:-/var/backups/vin-dms}"
PORT="${RESTORE_PORT:-5433}"
# Giờ Việt Nam cố định +07 (không đổi giờ mùa hè). So bản cơ sở theo số giây (THOI_DIEM do sao-luu-co-so.sh ghi).
to_epoch_vn() { TZ=Asia/Ho_Chi_Minh date -d "$1" +%s 2>/dev/null || TZ=Asia/Ho_Chi_Minh date -j -f '%Y-%m-%d %H:%M:%S' "$1" +%s 2>/dev/null || TZ=Asia/Ho_Chi_Minh date -j -f '%Y-%m-%d %H:%M' "$1" +%s; }
target_s="$(to_epoch_vn "$target")" || { echo "LỖI: không đọc được thời điểm '$target' (dạng YYYY-MM-DD HH:MM[:SS])."; exit 1; }

# Bản cơ sở mới nhất làm xong TRƯỚC thời điểm cần.
base=""
for d in $(ls -1d "$BACKUP_DIR"/co-so/*/ 2>/dev/null | sort); do
  t="$(head -1 "$d/THOI_DIEM" 2>/dev/null || true)"
  [ -n "$t" ] && [ "$t" -le "$target_s" ] && base="$d"
done
[ -n "$base" ] || { echo "LỖI: không có bản cơ sở nào trước $target (giờ VN). Xem $BACKUP_DIR/co-so."; exit 1; }
(cd "$base" && { sha256sum -c SHA256SUMS >/dev/null 2>&1 || shasum -a 256 -c SHA256SUMS >/dev/null; }) || { echo "LỖI: bản cơ sở $base hỏng (mã kiểm tra lệch)."; exit 1; }

out="$BACKUP_DIR/phuc-hoi/$(date +%Y%m%d_%H%M%S)"
mkdir -p "$out"
tar -xzf "$base/base.tar.gz" -C "$out"
[ -f "$base/pg_wal.tar.gz" ] && tar -xzf "$base/pg_wal.tar.gz" -C "$out/pg_wal"
chmod 700 "$out"
touch "$out/recovery.signal"
wal_in() { [ -n "${PG_BIN:-}" ] && echo "$BACKUP_DIR/wal" || echo /wal; }
cat >> "$out/postgresql.auto.conf" <<CONF
# phuc-hoi-thoi-diem.sh $(date '+%d/%m/%Y %H:%M'): tới $target (giờ VN)
restore_command = 'cp $(wal_in)/%f %p'
recovery_target_time = '$target+07'
recovery_target_action = 'promote'
archive_mode = off
CONF
echo "Bản cơ sở: $base"
echo "Thư mục phục hồi: $out — đang phát lại WAL tới $target (giờ VN)…"

if [ -n "${PG_BIN:-}" ]; then
  export PGPASSWORD="${PGPASSWORD:-${POSTGRES_PASSWORD:-}}"
  "$PG_BIN/pg_ctl" -D "$out" -o "-p $PORT -c listen_addresses=127.0.0.1 -c unix_socket_directories=/tmp" -l "$out/phuc-hoi.log" -w -t 300 start
  psqlr() { "$PG_BIN/psql" -h 127.0.0.1 -p "$PORT" -U "${PGUSER:-vin}" -d "${PGDATABASE:-vin_dms}" -tAc "$1"; }
else
  name="vin-dms-phuc-hoi"
  docker rm -f "$name" >/dev/null 2>&1 || true
  docker run -d --name "$name" -p "127.0.0.1:$PORT:5432" -v "$out:/var/lib/postgresql/data" -v "$BACKUP_DIR/wal:/wal:ro" "${PG_IMAGE:-postgres:16}" >/dev/null
  psqlr() { docker exec "$name" psql -U vin -d vin_dms -tAc "$1"; }
fi
for _ in $(seq 1 300); do
  [ "$(psqlr 'select pg_is_in_recovery()' 2>/dev/null || echo t)" = "f" ] && break
  sleep 1
done
[ "$(psqlr 'select pg_is_in_recovery()')" = "f" ] || { echo "LỖI: chưa phát lại xong sau 5 phút (xem nhật ký phục hồi)."; exit 1; }
echo "Đã phục hồi tới: $(psqlr "select to_char(max(created_at) at time zone 'Asia/Ho_Chi_Minh', 'DD/MM/YYYY HH24:MI:SS') from documents") (chứng từ mới nhất)"
echo "Số dòng: chứng từ $(psqlr 'select count(*) from documents'), sổ kho $(psqlr 'select count(*) from stock_ledger'), sổ tiền $(psqlr 'select count(*) from money_ledger')"
if [ -n "${PG_BIN:-}" ]; then
cat <<TXT

Bản phục hồi đang chạy thử ở 127.0.0.1:$PORT (chưa thay CSDL thật). Xem thử: $PG_BIN/psql -h 127.0.0.1 -p $PORT -U vin vin_dms
Đổi sang bản phục hồi (chạy không Docker; chỉ thay CSDL vin_dms, CSDL của app khác trong cùng PostgreSQL không đổi):
  1. Dừng phần mềm: launchctl bootout gui/\$(id -u)/vn.vin-dms.api   (app có người dùng riêng: sudo launchctl bootout system/vn.vin-dms.api)
  2. deploy/scripts/sao-luu.sh                                 (giữ lại bản hiện tại phòng khi cần)
  3. $PG_BIN/pg_dump -h 127.0.0.1 -p $PORT -U vin -Fc -f $out.dump vin_dms
  4. $PG_BIN/psql "\$ADMIN_URL" -c "alter database vin_dms rename to vin_dms_cu_$(date +%Y%m%d_%H%M)" -c "create database vin_dms" -c "revoke connect on database vin_dms from public"
     (ADMIN_URL lấy trong deploy/.env:  set -a; . deploy/.env; set +a)
     $PG_BIN/pg_restore -h 127.0.0.1 -p \${PGPORT:-5432} -U vin --no-owner -d vin_dms $out.dump
  5. $PG_BIN/pg_ctl -D $out stop                               (tắt bản chạy thử)
  6. Bật lại: launchctl bootstrap gui/\$(id -u) ~/Library/LaunchAgents/vn.vin-dms.api.plist
     (người dùng riêng: sudo launchctl bootstrap system /Library/LaunchDaemons/vn.vin-dms.api.plist); kiểm /health/ready rồi mở PM
  (mật khẩu người dùng vin: dòng POSTGRES_PASSWORD trong deploy/.env)
TXT
exit 0
fi
cat <<TXT

Bản phục hồi đang chạy thử ở 127.0.0.1:$PORT (chưa thay CSDL thật). Đổi sang bản phục hồi:
  1. docker compose -f deploy/docker-compose.prod.yml stop api web
  2. deploy/scripts/sao-luu.sh            (giữ lại bản hiện tại phòng khi cần)
  3. docker rm -f vin-dms-phuc-hoi; docker compose -f deploy/docker-compose.prod.yml stop postgres
  4. Đổi thư mục dữ liệu postgres sang $out (docs/huong-dan/van-hanh.md mục "Phục hồi tới thời điểm")
  5. docker compose -f deploy/docker-compose.prod.yml up -d; kiểm /health/ready rồi mở PM
TXT
