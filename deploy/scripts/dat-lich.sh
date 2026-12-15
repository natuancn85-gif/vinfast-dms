#!/usr/bin/env bash
# W51 (tiêu chí 3.2, 6.3): đặt lịch chạy tự động trên máy chủ (cron của người dùng đang chạy lệnh), chạy lại không bị trùng dòng.
#   deploy/scripts/dat-lich.sh          # đặt lịch
#   deploy/scripts/dat-lich.sh --xem    # xem lịch đang có
# Lịch: sao lưu 23:30 mỗi đêm; bản cơ sở PITR 01:00 Chủ nhật (W51 vòng 7); thử phục hồi 02:00 Chủ nhật; theo dõi 5 phút một lần. Nhật ký: /var/log/vin-dms-*.log (hoặc ~/vin-dms-log/).
# Mac mini: cron chạy được nếu cấp "Full Disk Access" cho /usr/sbin/cron (Cài đặt hệ thống → Quyền riêng tư).
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
logdir=/var/log; [ -w "$logdir" ] || { logdir="$HOME/vin-dms-log"; mkdir -p "$logdir"; }
mark="# vin-dms (dat-lich.sh)"
if [ "${1:-}" = "--xem" ]; then crontab -l 2>/dev/null | grep -F "$mark" || echo "Chưa đặt lịch."; exit 0; fi
[ -f "$here/../.env" ] || { echo "Thiếu deploy/.env (xem deploy/.env.prod.example)."; exit 1; }
grep -qE '^(ADMIN_URL|PG_CONTAINER)=.+' "$here/../.env" || echo "Nhắc: đặt PG_CONTAINER (máy chủ Docker) hoặc ADMIN_URL trong deploy/.env để sao lưu, thử phục hồi chạy được."
grep -q '^ALERT_URL=.\+' "$here/../.env" || echo "Nhắc: đặt ALERT_URL để nhận tin khi sao lưu / máy chủ lỗi."
new="$(cat <<CRON
30 23 * * * $here/sao-luu.sh >> $logdir/vin-dms-sao-luu.log 2>&1 $mark
0 1 * * 0 $here/sao-luu-co-so.sh >> $logdir/vin-dms-co-so.log 2>&1 $mark
0 2 * * 0 $here/kiem-tra-sao-luu.sh >> $logdir/vin-dms-kiem-tra-sao-luu.log 2>&1 $mark
*/5 * * * * $here/theo-doi.sh >> $logdir/vin-dms-theo-doi.log 2>&1 $mark
CRON
)"
{ crontab -l 2>/dev/null | grep -vF "$mark" || true; echo "$new"; } | crontab -
echo "Đã đặt lịch:"; crontab -l | grep -F "$mark"
