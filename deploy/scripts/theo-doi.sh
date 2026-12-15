#!/usr/bin/env bash
# Theo dõi máy chủ (W51, kiểm tra tiêu chí 6.3). Chạy 5 phút một lần bằng cron / launchd:
#   */5 * * * * /duong-dan/vin-dms/deploy/scripts/theo-doi.sh >> /var/log/vin-dms-theo-doi.log 2>&1
# Kiểm: API sẵn sàng (/health/ready: CSDL, đủ migration), ổ đĩa còn chỗ, bản sao lưu mới nhất không quá 26 giờ,
# W51 vòng 7 (6.11): tỉ lệ lỗi 5xx và p95 trong 5 phút không vượt ngưỡng (/health/stats; ngưỡng ALERT_MAX_ERROR_RATE, ALERT_MAX_P95_MS của api).
# Có lỗi thì gửi tin tới ALERT_URL (vd. https://ntfy.sh/<kênh-riêng-của-anh>, cài app ntfy trên điện thoại để nhận).
# Mỗi lỗi chỉ báo một lần mỗi giờ; hết lỗi thì báo "đã ổn".
# Biến (đọc từ deploy/.env): HEALTH_URL, ALERT_URL, BACKUP_DIR, DISK_MIN_GB, API_CONTAINER (mặc định deploy-api-1),
# STATS_URL (chỉ khi chạy API ngoài Docker: hỏi thẳng, vd. http://127.0.0.1:3100/api/v1/health/stats).
set -uo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
[ -f "$here/../.env" ] && set -a && . "$here/../.env" && set +a
# Chạy không Docker (Homebrew): launchd / cron không có sẵn đường dẫn lệnh của Homebrew.
PATH="${PG_BIN:+$PG_BIN:}/opt/homebrew/opt/node@22/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"
HEALTH_URL="${HEALTH_URL:-http://127.0.0.1:3100/api/v1/health/ready}"
BACKUP_DIR="${BACKUP_DIR:-/var/backups/vin-dms}"
DISK_MIN_GB="${DISK_MIN_GB:-10}"
STATE="${STATE_DIR:-/tmp}/vin-dms-theo-doi.state"
problems=()

body="$(curl -fsS -m 10 "$HEALTH_URL" 2>/dev/null)" || problems+=("Phần mềm không trả lời ($HEALTH_URL). Xem: $([ -n "${KHONG_DOCKER:-}" ] && echo "tail -50 ${LOG_DIR:-$HOME/vin-dms-log}/vin-dms-api.log" || echo "docker compose -f docker-compose.prod.yml ps")")
if [ -n "${body:-}" ] && ! grep -q '"ok":true' <<<"$body"; then problems+=("Phần mềm trả lời lạ: $body"); fi

# /health/stats chỉ trả lời yêu cầu từ chính máy chứa api: hỏi từ trong máy chứa (hoặc STATS_URL khi chạy ngoài Docker).
# Chạy không Docker (KHONG_DOCKER=1): API nghe ngay trên máy, hỏi thẳng.
[ -n "${KHONG_DOCKER:-}" ] && STATS_URL="${STATS_URL:-http://127.0.0.1:${PORT:-3100}/api/v1/health/stats}"
if [ -n "${STATS_URL:-}" ]; then
  stats="$(curl -fsS -m 10 "$STATS_URL" 2>/dev/null)"
else
  stats="$(docker exec "${API_CONTAINER:-deploy-api-1}" node -e "fetch('http://localhost:3100/api/v1/health/stats').then(r=>r.text()).then(t=>console.log(t))" 2>/dev/null)"
fi
if [ -n "${stats:-}" ] && grep -q '"ok":false' <<<"$stats"; then
  # Câu báo nằm trong "problems":["...","..."]: tách từng câu.
  while IFS= read -r p; do [ -n "$p" ] && problems+=("$p"); done < <(sed -n 's/.*"problems":\[\(.*\)\].*/\1/p' <<<"$stats" | awk -F'","' '{for (i = 1; i <= NF; i++) { gsub(/^"|"$/, "", $i); print $i }}')
fi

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
