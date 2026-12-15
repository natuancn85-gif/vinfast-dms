#!/usr/bin/env bash
# Theo dõi máy chủ (W51, kiểm tra tiêu chí 6.3). Chạy 5 phút một lần bằng cron / launchd:
#   */5 * * * * /duong-dan/vin-dms/deploy/scripts/theo-doi.sh >> /var/log/vin-dms-theo-doi.log 2>&1
# Kiểm: API trả lời /health (có CSDL), ổ đĩa còn chỗ, bản sao lưu mới nhất không quá 26 giờ.
# Có lỗi thì gửi tin tới ALERT_URL (vd. https://ntfy.sh/<kênh-riêng-của-anh>, cài app ntfy trên điện thoại để nhận).
# Mỗi lỗi chỉ báo một lần mỗi giờ; hết lỗi thì báo "đã ổn".
# Biến (đọc từ deploy/.env): HEALTH_URL, ALERT_URL, BACKUP_DIR, DISK_MIN_GB.
set -uo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
[ -f "$here/../.env" ] && set -a && . "$here/../.env" && set +a
HEALTH_URL="${HEALTH_URL:-http://127.0.0.1:3100/api/v1/health}"
BACKUP_DIR="${BACKUP_DIR:-/var/backups/vin-dms}"
DISK_MIN_GB="${DISK_MIN_GB:-10}"
STATE="${STATE_DIR:-/tmp}/vin-dms-theo-doi.state"
problems=()

body="$(curl -fsS -m 10 "$HEALTH_URL" 2>/dev/null)" || problems+=("Phần mềm không trả lời ($HEALTH_URL). Xem: docker compose -f docker-compose.prod.yml ps")
if [ -n "${body:-}" ] && ! grep -q '"ok":true' <<<"$body"; then problems+=("Phần mềm trả lời lạ: $body"); fi

free_gb="$(df -Pk "$BACKUP_DIR" 2>/dev/null | awk 'NR==2 {print int($4/1048576)}')"
if [ -n "$free_gb" ] && [ "$free_gb" -lt "$DISK_MIN_GB" ]; then problems+=("Ổ đĩa còn ${free_gb} GB (dưới ${DISK_MIN_GB} GB)."); fi

latest="$(ls -1t "$BACKUP_DIR"/ngay/*.dump 2>/dev/null | head -1)"
if [ -z "$latest" ]; then
  problems+=("Chưa có bản sao lưu nào trong $BACKUP_DIR/ngay.")
else
  age_h=$(( ( $(date +%s) - $(stat -c %Y "$latest" 2>/dev/null || stat -f %m "$latest") ) / 3600 ))
  [ "$age_h" -gt 26 ] && problems+=("Bản sao lưu mới nhất đã ${age_h} giờ ($latest).")
fi

send() { [ -n "${ALERT_URL:-}" ] && curl -fsS -m 10 -H "Title: May chu cua hang" -d "$1" "$ALERT_URL" > /dev/null; echo "$(date '+%d/%m/%Y %H:%M') $1"; }
now=$(date +%s)
if [ ${#problems[@]} -gt 0 ]; then
  msg="$(printf '%s\n' "${problems[@]}")"
  last=0; [ -f "$STATE" ] && last="$(head -1 "$STATE")"
  if [ $(( now - last )) -ge 3600 ] || [ "$(tail -n +2 "$STATE" 2>/dev/null)" != "$msg" ]; then
    send "LỖI: $msg"; printf '%s\n%s\n' "$now" "$msg" > "$STATE"
  fi
  exit 1
fi
if [ -f "$STATE" ]; then send "Đã ổn lại."; rm -f "$STATE"; fi
exit 0
