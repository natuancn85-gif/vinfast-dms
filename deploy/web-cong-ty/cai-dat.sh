#!/usr/bin/env bash
# Cài web công ty (trang tĩnh) lên Mac mini — W51, anh dặn 15/12/2026: vinfastminhnguyen.com là web công ty, chạy cùng máy với vin-dms.
#   deploy/web-cong-ty/cai-dat.sh                 # chép trang vào ~/apps/web-cong-ty/, chạy Caddy ở 127.0.0.1:8090 (launchd)
#   deploy/web-cong-ty/cai-dat.sh /duong/dan/web  # đưa web thật: thư mục có index.html thay cho trang tạm
# Chạy bằng tài khoản quản trị máy (hỏi mật khẩu sudo một lần để nạp dịch vụ chạy từ lúc khởi động).
# Biến: WEB_CTY_HOME (mặc định ~/apps/web-cong-ty), WEB_CTY_PORT (8090), WEB_CTY_USER (mặc định người đang chạy), BO_QUA_LAUNCHD=1 (chỉ chép file).
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
src="${1:-$here/site}"
home_dir="${WEB_CTY_HOME:-$HOME/apps/web-cong-ty}"
port="${WEB_CTY_PORT:-8090}"
user="${WEB_CTY_USER:-$(id -un)}"
[ -f "$src/index.html" ] || { echo "Thư mục $src không có index.html."; exit 1; }
caddy_bin="$(command -v caddy || true)"; [ -n "$caddy_bin" ] || caddy_bin="/opt/homebrew/bin/caddy"
[ -x "$caddy_bin" ] || { echo "Chưa có caddy. Cài: brew install caddy"; exit 1; }

echo "1/3 Chép trang vào $home_dir/site ..."
mkdir -p "$home_dir/site" "$home_dir/logs"
rm -rf "$home_dir/site.moi"; cp -R "$src" "$home_dir/site.moi"
rm -rf "$home_dir/site.cu"; [ -d "$home_dir/site" ] && mv "$home_dir/site" "$home_dir/site.cu"
mv "$home_dir/site.moi" "$home_dir/site"
cp "$here/Caddyfile" "$home_dir/Caddyfile"
WEB_CTY_ROOT="$home_dir/site" WEB_CTY_PORT="$port" "$caddy_bin" validate --config "$home_dir/Caddyfile" --adapter caddyfile >/dev/null 2>&1 \
  || { echo "Caddyfile lỗi: $caddy_bin validate --config $home_dir/Caddyfile"; exit 1; }

echo "2/3 Dịch vụ launchd vn.web-cong-ty ..."
plist="$(sed -e "s|__USER__|$user|g" -e "s|__CADDY__|$caddy_bin|g" -e "s|__HOME__|$home_dir|g" -e "s|__PORT__|$port|g" "$here/vn.web-cong-ty.plist")"
if [ -n "${BO_QUA_LAUNCHD:-}" ] || [ "$(uname)" != "Darwin" ]; then
  echo "$plist" > "$home_dir/vn.web-cong-ty.plist"; echo "   Chỉ ghi $home_dir/vn.web-cong-ty.plist (không phải macOS hoặc BO_QUA_LAUNCHD)."
  echo "   Chạy tay: WEB_CTY_ROOT=$home_dir/site WEB_CTY_PORT=$port caddy run --config $home_dir/Caddyfile --adapter caddyfile"; exit 0
fi
echo "$plist" | sudo tee /Library/LaunchDaemons/vn.web-cong-ty.plist >/dev/null
sudo chown root:wheel /Library/LaunchDaemons/vn.web-cong-ty.plist; sudo chmod 644 /Library/LaunchDaemons/vn.web-cong-ty.plist
sudo launchctl bootout system/vn.web-cong-ty 2>/dev/null || true
sudo launchctl bootstrap system /Library/LaunchDaemons/vn.web-cong-ty.plist

echo "3/3 Chờ trang lên ..."
for _ in $(seq 1 20); do curl -fsS -m 3 -o /dev/null "http://127.0.0.1:$port/" && { echo "XONG: http://127.0.0.1:$port (Cloudflare Tunnel trỏ vinfastminhnguyen.com và www vào đây)."; exit 0; }; sleep 1; done
echo "Trang chưa lên. Xem: tail -50 $home_dir/logs/web-cong-ty.log"; exit 1
