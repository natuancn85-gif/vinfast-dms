#!/usr/bin/env bash
# W51 (tiêu chí 3.2, 6.3): đặt lịch chạy tự động trên máy chủ (cron của người dùng đang chạy lệnh), chạy lại không bị trùng dòng.
#   deploy/scripts/dat-lich.sh          # đặt lịch
#   deploy/scripts/dat-lich.sh --xem    # xem lịch đang có
# Lịch: sao lưu 08:00, 10:00, 12:00, 15:30, 20:00 mỗi ngày (đổi bằng SAO_LUU_GIO trong deploy/.env); bản cơ sở PITR 01:00 Chủ nhật (W51 vòng 7); thử phục hồi 02:00 Chủ nhật; theo dõi 5 phút một lần. Nhật ký: /var/log/vin-dms-*.log (hoặc ~/vin-dms-log/).
# Mac mini: cron chạy được nếu cấp "Full Disk Access" cho /usr/sbin/cron (Cài đặt hệ thống → Quyền riêng tư).
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
logdir=/var/log; [ -w "$logdir" ] || { logdir="$HOME/vin-dms-log"; mkdir -p "$logdir"; }
mark="# vin-dms (dat-lich.sh)"
# Giờ sao lưu mỗi ngày (anh chốt 15/12). Đổi: thêm dòng SAO_LUU_GIO="08:00 12:00 20:00" vào deploy/.env rồi chạy lại lệnh này.
SAO_LUU_GIO_MAC_DINH="08:00 10:00 12:00 15:30 20:00"
if [ "${1:-}" = "--xem" ] && [ "$(uname)" = "Darwin" ]; then
  # Việc của app có người dùng riêng nằm ở launchd của máy (cần sudo để xem); việc cùng người dùng nằm ở launchd của người đó.
  ds="$( { launchctl list 2>/dev/null; [ -d /Library/LaunchDaemons ] && ls /Library/LaunchDaemons 2>/dev/null | grep -q '^vn\.vin-dms\.' && sudo launchctl list 2>/dev/null; } | grep 'vn\.vin-dms\.' || true)"
  if [ -n "$ds" ]; then echo "Việc đang nạp trong launchd (cột 1: số tiến trình nếu đang chạy, cột 2: mã thoát lần chạy gần nhất, 0 = tốt):"; echo "$ds"; exit 0; fi
fi
if [ "${1:-}" = "--xem" ]; then crontab -l 2>/dev/null | grep -F "$mark" || echo "Chưa đặt lịch."; exit 0; fi
# macOS (anh dặn 15/12: chạy không Docker): dùng launchd thay cron (cron trên Mac cần cấp "Full Disk Access", launchd thì không,
# và máy ngủ lúc tới giờ thì launchd chạy bù). Mẫu: deploy/khong-docker/launchd/vn.vin-dms.lich.plist. DAT_LICH=cron để ép dùng cron.
# App có người dùng macOS riêng (chủ thư mục mã khác người chạy lệnh): chạy lệnh này bằng tài khoản quản trị, việc nạp vào
# /Library/LaunchDaemons và chạy dưới người dùng của app (deploy/khong-docker/_chung.sh).
if [ "${DAT_LICH:-$([ "$(uname)" = "Darwin" ] && echo launchd || echo cron)}" = "launchd" ]; then
  repo="$(cd "$here/../.." && pwd)"
  . "$here/../khong-docker/_chung.sh"
  as_app test -f "$here/../.env" || { echo "Thiếu deploy/.env (không Docker: chạy deploy/khong-docker/cai-dat.sh trước)."; exit 1; }
  logdir="$(env_get LOG_DIR)"; [ -n "$logdir" ] || logdir="$(as_app sh -c 'echo $HOME')/vin-dms-log"
  as_app mkdir -p "$logdir"
  [ -n "$(env_get ALERT_URL)" ] || echo "Nhắc: đặt ALERT_URL trong deploy/.env để nhận tin khi sao lưu / máy chủ lỗi."
  [ -n "$(env_get BACKUP_REMOTE)" ] || echo "Nhắc: chưa đặt BACKUP_REMOTE, bản sao lưu mới chỉ nằm trên máy này."
  tpl="$here/../khong-docker/launchd/vn.vin-dms.lich.plist"
  gio() { echo "<key>StartCalendarInterval</key><dict>$([ -n "${3:-}" ] && echo "<key>Weekday</key><integer>$3</integer>")<key>Hour</key><integer>$1</integer><key>Minute</key><integer>$2</integer></dict>"; }
  dat() { sed -e "s|__TEN__|$1|g" -e "s|__SCRIPT__|$here/$2|g" -e "s|__LOG__|$logdir/vin-dms-$1.log|g" -e "s|__LICH__|$3|g" "$tpl" | nap_plist "$1"; }
  gios="$(env_get SAO_LUU_GIO)"; gios="${gios:-$SAO_LUU_GIO_MAC_DINH}"
  lich="<key>StartCalendarInterval</key><array>"
  for g in $gios; do lich="$lich<dict><key>Hour</key><integer>$((10#${g%%:*}))</integer><key>Minute</key><integer>$((10#${g##*:}))</integer></dict>"; done
  dat sao-luu sao-luu.sh "$lich</array>"
  dat kiem-tra-sao-luu kiem-tra-sao-luu.sh "$(gio 2 0 0)"
  dat theo-doi theo-doi.sh "<key>StartInterval</key><integer>300</integer>"
  co_so=""
  # Bản cơ sở PITR: máy Docker luôn có; không Docker chỉ khi đã bật (cai-dat.sh BAT_PITR=1 ghi PITR=1).
  if [ -n "$(env_get PG_CONTAINER)" ] || [ "$(env_get PITR)" = "1" ]; then dat co-so sao-luu-co-so.sh "$(gio 1 0 0)"; co_so=" bản cơ sở 01:00 Chủ nhật;"; fi
  # Bỏ dòng cron cũ của vin-dms (nếu trước đây đã đặt bằng cron) để không chạy đôi.
  if crontab -l 2>/dev/null | grep -qF "$mark"; then { crontab -l | grep -vF "$mark" || true; } | crontab -; fi
  echo "Đã đặt lịch (launchd, chạy dưới người dùng $APP_USER): sao lưu lúc $gios mỗi ngày (theo giờ của máy: đặt máy ở múi giờ Việt Nam);$co_so thử phục hồi 02:00 Chủ nhật; theo dõi 5 phút một lần."
  echo "Nhật ký: $logdir/vin-dms-*.log. Xem lại: deploy/scripts/dat-lich.sh --xem"
  exit 0
fi
[ -f "$here/../.env" ] || { echo "Thiếu deploy/.env (xem deploy/.env.prod.example)."; exit 1; }
grep -qE '^(ADMIN_URL|PG_CONTAINER)=.+' "$here/../.env" || echo "Nhắc: đặt PG_CONTAINER (máy chủ Docker) hoặc ADMIN_URL (không Docker: deploy/khong-docker/cai-dat.sh ghi sẵn) trong deploy/.env để sao lưu, thử phục hồi chạy được."
grep -q '^ALERT_URL=.\+' "$here/../.env" || echo "Nhắc: đặt ALERT_URL để nhận tin khi sao lưu / máy chủ lỗi."
gios="$(sed -n 's/^SAO_LUU_GIO=//p' "$here/../.env" | head -1 | tr -d '"')"; gios="${gios:-$SAO_LUU_GIO_MAC_DINH}"
new="$(for g in $gios; do echo "$((10#${g##*:})) $((10#${g%%:*})) * * * $here/sao-luu.sh >> $logdir/vin-dms-sao-luu.log 2>&1 $mark"; done
cat <<CRON
0 1 * * 0 $here/sao-luu-co-so.sh >> $logdir/vin-dms-co-so.log 2>&1 $mark
0 2 * * 0 $here/kiem-tra-sao-luu.sh >> $logdir/vin-dms-kiem-tra-sao-luu.log 2>&1 $mark
*/5 * * * * $here/theo-doi.sh >> $logdir/vin-dms-theo-doi.log 2>&1 $mark
CRON
)"
{ crontab -l 2>/dev/null | grep -vF "$mark" || true; echo "$new"; } | crontab -
echo "Đã đặt lịch:"; crontab -l | grep -F "$mark"
