#!/usr/bin/env bash
# Thử phục hồi bản sao lưu mới nhất vào CSDL tạm rồi đếm chứng từ (T17). Chạy mỗi tuần; không đụng CSDL thật.
#   ADMIN_URL=postgres://vin:<mật khẩu>@localhost:5432/postgres deploy/scripts/kiem-tra-sao-luu.sh [file.dump]
#   Máy chủ Docker (CSDL không mở cổng): đặt PG_CONTAINER=<tên container postgres> thay cho ADMIN_URL.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
[ -f "$here/../.env" ] && set -a && . "$here/../.env" && set +a
# Chạy không Docker (Homebrew): launchd / cron không có sẵn đường dẫn lệnh của Homebrew.
PATH="${PG_BIN:+$PG_BIN:}/opt/homebrew/opt/node@22/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"
BACKUP_DIR="${BACKUP_DIR:-/var/backups/vin-dms}"
if [ -n "${PG_CONTAINER:-}" ]; then
  ADMIN_URL="${ADMIN_URL:-postgres://vin@/postgres}"
  psql() { docker exec -i "$PG_CONTAINER" psql "$@"; }
  # File là tham số cuối; viết kiểu chạy được cả bash 3.2 của Mac (không có chỉ số âm).
  pg_restore() { local a=("$@"); local n=$(( ${#a[@]} - 1 )); local f="${a[$n]}"; unset "a[$n]"; docker exec -i "$PG_CONTAINER" pg_restore "${a[@]}" < "$f"; }
fi
: "${ADMIN_URL:?Thiếu ADMIN_URL (kết nối tới CSDL postgres để tạo CSDL tạm) hoặc PG_CONTAINER}"
file="${1:-$(ls -1t "$BACKUP_DIR/ngay"/*.dump | head -1)}"
[ -f "$file.sha256" ] && (cd "$(dirname "$file")" && (sha256sum -c "$(basename "$file").sha256" >/dev/null 2>&1 || shasum -a 256 -c "$(basename "$file").sha256" >/dev/null))
started=$(date +%s)
fail() { echo "$(date '+%d/%m/%Y %H:%M') LỖI THỬ PHỤC HỒI: $1"; [ -n "${ALERT_URL:-}" ] && curl -fsS -m 10 -d "LỖI THỬ PHỤC HỒI: $1" "$ALERT_URL" >/dev/null; exit 1; }
tmp="vin_kiem_tra_$(date +%s)"
psql "$ADMIN_URL" -qc "create database $tmp"
trap 'psql "$ADMIN_URL" -qc "drop database if exists $tmp"' EXIT
url="${ADMIN_URL%/*}/$tmp${ADMIN_URL##*/postgres}"
pg_restore --no-owner -d "$url" "$file"
docs="$(psql "$url" -tAc 'select count(*) from documents')"
last="$(psql "$url" -tAc "select coalesce(to_char(max(txn_time) at time zone 'Asia/Ho_Chi_Minh', 'DD/MM/YYYY HH24:MI'), 'chưa có') from documents")"
# W51 (tiêu chí 3.2): bản phục hồi phải đủ từng dòng sổ như lúc sao lưu, và sổ tiền mỗi chứng từ cân (Nợ = Có).
got="$(psql "$url" -tAc "select (select count(*) from documents)||' '||(select count(*) from stock_ledger)||' '||(select count(*) from money_ledger)")"
if [ -f "$file.info" ] && [ "$(cat "$file.info")" != "$got" ]; then
  fail "Bản phục hồi thiếu dòng: lúc sao lưu $(cat "$file.info"), phục hồi $got (chứng từ, sổ kho, sổ tiền)."
fi
unbalanced="$(psql "$url" -tAc 'select count(*) from (select doc_id from money_ledger group by doc_id having sum(amount) <> 0) x')"
[ "$unbalanced" = "0" ] || fail "Có $unbalanced chứng từ sổ tiền không cân trong bản phục hồi."
secs=$(( $(date +%s) - started ))
echo "$(date '+%d/%m/%Y %H:%M') Phục hồi được $file trong ${secs} giây: $docs chứng từ ($got), chứng từ cuối lúc $last, sổ tiền cân."
