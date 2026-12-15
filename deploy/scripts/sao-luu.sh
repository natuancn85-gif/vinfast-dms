#!/usr/bin/env bash
# Sao lưu CSDL (T17). Chạy theo lịch bằng cron / launchd: deploy/scripts/dat-lich.sh (mặc định 08:00, 10:00, 12:00, 15:30, 20:00).
# Giữ bản: 7 ngày mọi bản, 30 ngày mỗi ngày một bản, 12 tháng mỗi tháng một bản; có BACKUP_REMOTE (rclone) thì chép thêm ra ngoài cửa hàng.
# Biến: DATABASE_URL (hoặc chạy pg_dump trong container: PG_CONTAINER=<tên>), BACKUP_DIR, BACKUP_REMOTE.
# Chạy không Docker (PostgreSQL Homebrew): bỏ PG_CONTAINER, đặt DATABASE_URL + PG_BIN (deploy/khong-docker/cai-dat.sh ghi sẵn).
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
[ -f "$here/../.env" ] && set -a && . "$here/../.env" && set +a
# Chạy không Docker (Homebrew): launchd / cron không có sẵn đường dẫn lệnh của Homebrew.
PATH="${PG_BIN:+$PG_BIN:}/opt/homebrew/opt/node@22/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"
BACKUP_DIR="${BACKUP_DIR:-/var/backups/vin-dms}"
# launchd chạy dưới người dùng của app có thể không đặt HOME: rclone cần HOME để tìm ~/.config/rclone/rclone.conf.
[ -n "${HOME:-}" ] || { HOME="$(cd ~ && pwd)"; export HOME; }
mkdir -p "$BACKUP_DIR/ngay"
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

# Giữ bản (anh dặn 15/12, sao lưu nhiều lần mỗi ngày): 7 ngày gần nhất giữ MỌI bản; từ 7 đến 30 ngày giữ bản cuối của mỗi ngày;
# mỗi tháng giữ bản đầu tiên của tháng trong thang/, 12 tháng. Đổi bằng BACKUP_KEEP_ALL_DAYS, BACKUP_KEEP_DAILY_DAYS, BACKUP_KEEP_MONTHS.
# (Thư mục tuan/ của bản cũ không còn dùng; bản đang có trong đó giữ nguyên, anh xóa tay khi không cần.)
ago() { date -d "$1 days ago" +%Y-%m-%d 2>/dev/null || date -v-"$1"d +%Y-%m-%d; }
bo() { rm -f "$1" "$1.sha256" "$1.info"; }
mkdir -p "$BACKUP_DIR/thang"
moi_thang=""
if ! ls "$BACKUP_DIR/thang"/vin_dms_"$(date +%Y-%m)"-*.dump >/dev/null 2>&1; then
  cp "$file" "$file.sha256" "$BACKUP_DIR/thang/"; cp "$file.info" "$BACKUP_DIR/thang/" 2>/dev/null || true; moi_thang=1
fi
cut_all="$(ago "${BACKUP_KEEP_ALL_DAYS:-7}")"; cut_daily="$(ago "${BACKUP_KEEP_DAILY_DAYS:-30}")"
prev_day=""
# Tên file có ngày giờ nên xếp theo tên = xếp theo thời gian; đi từ mới về cũ, bản gặp đầu tiên của một ngày là bản cuối ngày đó.
for f in $(ls -1 "$BACKUP_DIR/ngay"/vin_dms_*.dump | sort -r); do
  d="$(basename "$f" | cut -c9-18)"
  if [ "$d" \< "$cut_daily" ] || { [ "$d" \< "$cut_all" ] && [ "$d" = "$prev_day" ]; }; then bo "$f"; fi
  prev_day="$d"
done
{ ls -1 "$BACKUP_DIR/thang"/vin_dms_*.dump 2>/dev/null || true; } | sort -r | tail -n +"$(( ${BACKUP_KEEP_MONTHS:-12} + 1 ))" | while read -r f; do bo "$f"; done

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
  # Bản đầu tháng: chép thêm vào ngăn thang/ ở ngoài. Dọn bản ngoài quá hạn, chỉ trong ngăn ngay/ và thang/ của riêng app này.
  if [ -n "$moi_thang" ]; then rclone copy "$out" "$BACKUP_REMOTE/thang/" && rclone copy "$out.sha256" "$BACKUP_REMOTE/thang/"; fi
  rclone delete --min-age "${BACKUP_KEEP_DAILY_DAYS:-30}d" "$BACKUP_REMOTE/ngay/" || true
  rclone delete --min-age "$(( ${BACKUP_KEEP_MONTHS:-12} * 31 ))d" "$BACKUP_REMOTE/thang/" || true
  rm -f "$out" "$out.sha256"
fi
echo "$(date '+%d/%m/%Y %H:%M') sao lưu xong: $file ($(du -h "$file" | cut -f1))"
