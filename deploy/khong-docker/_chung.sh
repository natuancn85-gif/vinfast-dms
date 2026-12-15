# Dùng chung cho cai-dat.sh và deploy/scripts/dat-lich.sh (chạy không Docker trên macOS). Nạp bằng `.`, cần sẵn biến $repo.
# Khuôn (anh dặn 15/12): mỗi app một thư mục tự đủ ~/apps/<app>/ và nên có người dùng macOS riêng.
#   APP_USER = chủ thư mục mã. Người chạy lệnh cũng là APP_USER  → dịch vụ nạp vào launchd của người đó (~/Library/LaunchAgents).
#   Người chạy lệnh là quản trị máy, khác APP_USER → dịch vụ nạp vào /Library/LaunchDaemons kèm UserName=APP_USER (cần sudo).
# GNU stat thử trước (trên Linux `stat -f` là nghĩa khác), macOS dùng `stat -f %Su`.
APP_USER="${APP_USER:-$(stat -c %U "$repo" 2>/dev/null || stat -f %Su "$repo")}"
ME="$(id -un)"
as_app() { if [ "$APP_USER" = "$ME" ]; then "$@"; else sudo -u "$APP_USER" -H "$@"; fi; }
env_get() { as_app sed -n "s/^$1=//p" "$repo/deploy/.env" 2>/dev/null | head -1 | tr -d '"'; }
# nap_plist <tên việc> : đọc plist đã điền từ stdin, đặt đúng chỗ rồi nạp.
nap_plist() {
  local label="vn.vin-dms.$1" dir dom
  if [ "$APP_USER" = "$ME" ]; then
    dir="${LAUNCH_AGENTS_DIR:-$HOME/Library/LaunchAgents}"; dom="gui/$(id -u)"; mkdir -p "$dir"
    sed -e "/__USER__/d" > "$dir/$label.plist"
    [ -n "${BO_QUA_LAUNCHD:-}" ] && return 0
    launchctl bootout "$dom/$label" 2>/dev/null || true
    launchctl bootstrap "$dom" "$dir/$label.plist"
  else
    dir="${LAUNCH_DAEMONS_DIR:-/Library/LaunchDaemons}"
    if [ -n "${BO_QUA_LAUNCHD:-}" ]; then mkdir -p "$dir"; sed -e "s|__USER__|<key>UserName</key><string>$APP_USER</string>|" > "$dir/$label.plist"; return 0; fi
    sed -e "s|__USER__|<key>UserName</key><string>$APP_USER</string>|" | sudo tee "$dir/$label.plist" >/dev/null
    sudo chown root:wheel "$dir/$label.plist"; sudo chmod 644 "$dir/$label.plist"
    sudo launchctl bootout "system/$label" 2>/dev/null || true
    sudo launchctl bootstrap system "$dir/$label.plist"
  fi
}
