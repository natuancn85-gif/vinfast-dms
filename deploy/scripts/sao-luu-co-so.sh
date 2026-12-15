#!/usr/bin/env bash
# W51 vòng 7 (tiêu chí 3.13): bản sao lưu CƠ SỞ cho phục hồi tới từng phút (PITR).
# PostgreSQL chép liên tục từng đoạn nhật ký WAL vào $BACKUP_DIR/wal (docker-compose.prod.yml: archive_mode, tối đa 5 phút một đoạn).
# Phục hồi = bản cơ sở gần nhất TRƯỚC thời điểm cần + các đoạn WAL sau nó (phuc-hoi-thoi-diem.sh). Chạy mỗi Chủ nhật (dat-lich.sh).
# Giữ 2 bản cơ sở gần nhất; WAL cũ hơn bản cơ sở cũ nhất còn giữ thì xóa.
# Biến: BACKUP_DIR, PG_CONTAINER (Docker) hoặc PG_BIN + PGHOST/PGPORT (chạy thẳng, dùng khi diễn tập thu-pitr.sh).
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
[ -f "$here/../.env" ] && set -a && . "$here/../.env" && set +a
# Chạy không Docker (Homebrew): launchd / cron không có sẵn đường dẫn lệnh của Homebrew.
PATH="${PG_BIN:+$PG_BIN:}/opt/homebrew/opt/node@22/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"
BACKUP_DIR="${BACKUP_DIR:-/var/backups/vin-dms}"
KEEP="${BASE_KEEP:-2}"
stamp="$(date +%Y-%m-%d_%H%M%S)"
mkdir -p "$BACKUP_DIR/co-so"
dest="$BACKUP_DIR/co-so/$stamp"

if [ -n "${PG_CONTAINER:-}" ]; then
  # /co-so trong máy chứa = $BACKUP_DIR/co-so trên máy chủ (docker-compose.prod.yml).
  docker exec "$PG_CONTAINER" pg_basebackup -U vin -D "/co-so/$stamp" -Ft -z -X stream -c fast -l "vin-dms $stamp"
else
  # Chạy không Docker: người dùng vin (có quyền REPLICATION, cai-dat.sh cấp) với mật khẩu trong .env.
  export PGPASSWORD="${PGPASSWORD:-${POSTGRES_PASSWORD:-}}"
  # Qua 127.0.0.1 bằng mật khẩu (cai-dat.sh siết pg_hba: qua socket chỉ vào được bằng đúng tên người dùng macOS).
  export PGHOST="${PGHOST:-127.0.0.1}"
  mkdir -p "$BACKUP_DIR/wal"
  "${PG_BIN:?Thiếu PG_CONTAINER hoặc PG_BIN}/pg_basebackup" -U "${PGUSER:-vin}" -D "$dest" -Ft -z -X stream -c fast -l "vin-dms $stamp"
fi
[ -s "$dest/base.tar.gz" ] || { echo "LỖI: bản cơ sở rỗng ($dest)"; exit 1; }
sha256sum "$dest"/*.tar.gz > "$dest/SHA256SUMS" 2>/dev/null || shasum -a 256 "$dest"/*.tar.gz > "$dest/SHA256SUMS"
# Dòng 1: số giây (phuc-hoi-thoi-diem.sh so), dòng 2: giờ Việt Nam cho người đọc.
{ date +%s; TZ=Asia/Ho_Chi_Minh date '+%d/%m/%Y %H:%M:%S'; } > "$dest/THOI_DIEM"

# Xoay vòng: giữ $KEEP bản mới nhất.
all="$(ls -1d "$BACKUP_DIR"/co-so/*/ 2>/dev/null | sort)"
n="$(printf '%s\n' "$all" | grep -c . || true)"
[ "$n" -gt "$KEEP" ] && printf '%s\n' "$all" | head -n "$((n - KEEP))" | while read -r d; do rm -rf "$d"; done
# WAL cũ hơn bản cơ sở cũ nhất còn giữ: không cần nữa (file .backup do pg_basebackup ghi vào kho WAL đánh dấu điểm đầu).
oldest="$(ls -1d "$BACKUP_DIR"/co-so/*/ | sort | head -1)"
label="$(basename "$oldest")"
mark="$(grep -l "vin-dms $label" "$BACKUP_DIR"/wal/*.backup 2>/dev/null | head -1 || true)"
if [ -n "$mark" ]; then
  first="$(basename "$mark" | cut -c1-24)"
  for f in "$BACKUP_DIR"/wal/*; do
    n="$(basename "$f")"
    [ "${n:0:24}" \< "$first" ] && rm -f "$f"
  done
fi
echo "$(date '+%d/%m/%Y %H:%M') bản cơ sở xong: $dest ($(du -sh "$dest" | cut -f1)); WAL đang giữ: $(ls -1 "$BACKUP_DIR"/wal 2>/dev/null | wc -l | tr -d ' ') đoạn"
