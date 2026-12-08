#!/usr/bin/env bash
# Thử phục hồi bản sao lưu mới nhất vào CSDL tạm rồi đếm chứng từ (T17). Chạy mỗi tuần; không đụng CSDL thật.
#   ADMIN_URL=postgres://vin:<mật khẩu>@localhost:5432/postgres deploy/scripts/kiem-tra-sao-luu.sh [file.dump]
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
[ -f "$here/../.env" ] && set -a && . "$here/../.env" && set +a
BACKUP_DIR="${BACKUP_DIR:-/var/backups/vin-dms}"
: "${ADMIN_URL:?Thiếu ADMIN_URL (kết nối tới CSDL postgres để tạo CSDL tạm)}"
file="${1:-$(ls -1t "$BACKUP_DIR/ngay"/*.dump | head -1)}"
[ -f "$file.sha256" ] && (cd "$(dirname "$file")" && (sha256sum -c "$(basename "$file").sha256" >/dev/null 2>&1 || shasum -a 256 -c "$(basename "$file").sha256" >/dev/null))
tmp="vin_kiem_tra_$(date +%s)"
psql "$ADMIN_URL" -qc "create database $tmp"
trap 'psql "$ADMIN_URL" -qc "drop database if exists $tmp"' EXIT
url="${ADMIN_URL%/*}/$tmp${ADMIN_URL##*/postgres}"
pg_restore --no-owner -d "$url" "$file"
docs="$(psql "$url" -tAc 'select count(*) from documents')"
last="$(psql "$url" -tAc "select coalesce(to_char(max(txn_time) at time zone 'Asia/Ho_Chi_Minh', 'DD/MM/YYYY HH24:MI'), 'chưa có') from documents")"
echo "Phục hồi được $file: $docs chứng từ, chứng từ cuối lúc $last."
