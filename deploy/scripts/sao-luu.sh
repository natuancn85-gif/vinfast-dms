#!/usr/bin/env bash
# Sao lưu CSDL (T17). Chạy mỗi đêm bằng cron / launchd, ví dụ 23:30:
#   30 23 * * * /duong-dan/vin-dms/deploy/scripts/sao-luu.sh >> /var/log/vin-dms-sao-luu.log 2>&1
# Giữ 14 bản ngày + 8 bản Chủ nhật; có BACKUP_REMOTE (rclone) thì chép thêm ra ngoài cửa hàng.
# Biến: DATABASE_URL (hoặc chạy pg_dump trong container: PG_CONTAINER=<tên>), BACKUP_DIR, BACKUP_REMOTE.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
[ -f "$here/../.env" ] && set -a && . "$here/../.env" && set +a
BACKUP_DIR="${BACKUP_DIR:-/var/backups/vin-dms}"
mkdir -p "$BACKUP_DIR/ngay" "$BACKUP_DIR/tuan"
stamp="$(date +%Y-%m-%d_%H%M)"
file="$BACKUP_DIR/ngay/vin_dms_$stamp.dump"

if [ -n "${PG_CONTAINER:-}" ]; then
  docker exec "$PG_CONTAINER" pg_dump -U vin -d vin_dms -Fc > "$file.tmp"
else
  : "${DATABASE_URL:?Thiếu DATABASE_URL hoặc PG_CONTAINER}"
  pg_dump "$DATABASE_URL" -Fc -f "$file.tmp"
fi
mv "$file.tmp" "$file"
# W51 (tiêu chí 3.2): ghi số dòng sổ lúc sao lưu để bước thử phục hồi so khớp (bản phục hồi phải đủ từng dòng).
q="select (select count(*) from documents)||' '||(select count(*) from stock_ledger)||' '||(select count(*) from money_ledger)"
if [ -n "${PG_CONTAINER:-}" ]; then
  docker exec "$PG_CONTAINER" psql -U vin -d vin_dms -tAc "$q" > "$file.info" || true
else
  psql "$DATABASE_URL" -tAc "$q" > "$file.info" || true
fi
# File rỗng / hỏng thì dừng, không xoay vòng (giữ bản cũ).
# Máy chủ Docker không cài sẵn lệnh postgres trên máy: kiểm bằng lệnh trong container.
if [ -n "${PG_CONTAINER:-}" ]; then docker exec -i "$PG_CONTAINER" pg_restore --list < "$file" > /dev/null; else pg_restore --list "$file" > /dev/null; fi
sha256sum "$file" > "$file.sha256" 2>/dev/null || shasum -a 256 "$file" > "$file.sha256"
if [ "$(date +%u)" = "7" ]; then cp "$file" "$file.sha256" "$BACKUP_DIR/tuan/"; cp "$file.info" "$BACKUP_DIR/tuan/" 2>/dev/null || true; fi

ls -1t "$BACKUP_DIR/ngay"/*.dump | tail -n +15 | while read -r f; do rm -f "$f" "$f.sha256" "$f.info"; done
# W51: chưa có bản Chủ nhật nào thì `ls` báo lỗi; trước đây lỗi này làm script dừng trước bước chép ra ngoài cửa hàng.
{ ls -1t "$BACKUP_DIR/tuan"/*.dump 2>/dev/null || true; } | tail -n +9 | while read -r f; do rm -f "$f" "$f.sha256" "$f.info"; done

if [ -n "${BACKUP_REMOTE:-}" ]; then
  # W51 vòng 4 (tiêu chí 3.10): bản ra ngoài cửa hàng luôn mã hóa trước khi rời máy chủ.
  #  - BACKUP_AGE_RECIPIENT (khuyên dùng): khóa công khai `age` (age-keygen); khóa bí mật anh giữ riêng, máy chủ không giải được.
  #  - hoặc BACKUP_PASSFILE: file chứa mật khẩu dài (chmod 600), mã hóa AES-256 bằng openssl.
  if [ -n "${BACKUP_AGE_RECIPIENT:-}" ]; then
    out="$file.age"; age -r "$BACKUP_AGE_RECIPIENT" -o "$out" "$file"
  elif [ -n "${BACKUP_PASSFILE:-}" ]; then
    out="$file.enc"; openssl enc -aes-256-cbc -pbkdf2 -iter 200000 -salt -pass "file:$BACKUP_PASSFILE" -in "$file" -out "$out"
  else
    echo "LỖI: có BACKUP_REMOTE nhưng chưa đặt BACKUP_AGE_RECIPIENT hoặc BACKUP_PASSFILE: không gửi bản chưa mã hóa ra ngoài."; exit 1
  fi
  sha256sum "$out" > "$out.sha256" 2>/dev/null || shasum -a 256 "$out" > "$out.sha256"
  rclone copy "$out" "$BACKUP_REMOTE/ngay/" && rclone copy "$out.sha256" "$BACKUP_REMOTE/ngay/"
  # Kiểm bản ngoài cửa hàng đã đủ (so cỡ, mã kiểm tra) chứ không chỉ "đã gửi".
  rclone check "$BACKUP_DIR/ngay/" "$BACKUP_REMOTE/ngay/" --one-way --include "$(basename "$out")"
  rm -f "$out" "$out.sha256"
fi
echo "$(date '+%d/%m/%Y %H:%M') sao lưu xong: $file ($(du -h "$file" | cut -f1))"
