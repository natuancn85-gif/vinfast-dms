#!/usr/bin/env bash
# Cập nhật phiên bản có đường lùi (W51, kiểm tra tiêu chí 6.2). Chạy sau giờ đóng cửa:
#   deploy/scripts/cap-nhat.sh            # lên bản mới nhất của nhánh main
#   deploy/scripts/cap-nhat.sh v2026.12.20  # lên đúng một bản (thẻ git)
#   deploy/scripts/cap-nhat.sh --lui      # quay về bản đang chạy trước lần cập nhật gần nhất
# Các bước: sao lưu CSDL → ghi lại bản đang chạy → lấy mã mới → dựng + bật → hỏi /health 2 phút.
# /health không ổn thì tự quay về bản cũ. Migration chỉ thêm (không xóa cột, bảng), nên mã cũ chạy được trên CSDL mới.
# Cần khôi phục cả dữ liệu (hiếm): xem docs/huong-dan/van-hanh.md mục 3.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
deploy="$(cd "$here/.." && pwd)"
repo="$(cd "$deploy/.." && pwd)"
# Chạy không Docker (deploy/.env có KHONG_DOCKER=1): dựng mã ngay trên máy, khởi động lại dịch vụ launchd vn.vin-dms.api.
KHONG_DOCKER="${KHONG_DOCKER:-$(sed -n 's/^KHONG_DOCKER=//p' "$deploy/.env" 2>/dev/null | head -1)}"
PATH="/opt/homebrew/opt/node@22/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"
dc() { docker compose -f "$deploy/docker-compose.prod.yml" --project-directory "$deploy" "$@"; }
HEALTH_URL="${HEALTH_URL:-http://127.0.0.1:3100/api/v1/health/ready}"
mark="$deploy/.ban-truoc"

wait_ok() {
  for _ in $(seq 1 24); do
    curl -fsS -m 5 "$HEALTH_URL" 2>/dev/null | grep -q '"ok":true' && return 0
    sleep 5
  done
  return 1
}
switch_to() {
  git -C "$repo" checkout --quiet "$1" || return 1
  # W51 vòng 4: số phiên bản = thẻ git gần nhất + mã commit (hiện ở /health và trong PM).
  if [ -n "$KHONG_DOCKER" ]; then
    (cd "$repo" && pnpm install --frozen-lockfile >/dev/null && VITE_APP_VERSION="$(git describe --tags --always)" pnpm build >/dev/null) || return 1
    # chay-api.sh chạy migration rồi bật API; web là file tĩnh trong apps/web/dist (Caddy đọc thẳng, không cần khởi động lại).
    # Dừng êm tiến trình API (số tiến trình do chay-api.sh ghi); launchd tự bật lại sau 10 giây với mã mới. Không cần sudo.
    local pidf; pidf="$(sed -n 's/^LOG_DIR=//p' "$deploy/.env" | head -1)/vin-dms-api.pid"
    if [ -f "$pidf" ] && kill "$(cat "$pidf")" 2>/dev/null; then sleep 3; else echo "Không thấy tiến trình API đang chạy ($pidf): launchd sẽ bật khi nạp dịch vụ."; fi
    return
  fi
  APP_VERSION="$(git -C "$repo" describe --tags --always)" dc up -d --build
}

if [ "${1:-}" = "--lui" ]; then
  [ -f "$mark" ] || { echo "Không có bản trước để lùi."; exit 1; }
  prev="$(cat "$mark")"; echo "Quay về bản $prev ..."
  switch_to "$prev" && wait_ok && echo "Đã quay về $prev." || { echo "Quay về vẫn lỗi: gọi người kỹ thuật."; exit 1; }
  exit 0
fi

[ -z "$(git -C "$repo" status --porcelain --untracked-files=no)" ] || { echo "Mã trên máy chủ có sửa tay, dừng (git status)."; exit 1; }
echo "1/4 Sao lưu trước khi cập nhật ..."; "$here/sao-luu.sh"
cur="$(git -C "$repo" rev-parse HEAD)"; echo "$cur" > "$mark"
echo "2/4 Lấy mã mới ..."; git -C "$repo" fetch --quiet --tags origin
target="${1:-origin/main}"
echo "3/4 Dựng và bật bản $(git -C "$repo" rev-parse --short "$target") ..."
switch_to "$target"
echo "4/4 Kiểm /health ..."
if wait_ok; then
  echo "Xong. Bản trước: ${cur:0:7} (lùi: deploy/scripts/cap-nhat.sh --lui)"
else
  echo "Bản mới không lên được, tự quay về ${cur:0:7} ..."
  switch_to "$cur" && wait_ok && echo "Đã quay về bản cũ, phần mềm chạy bình thường. Báo người kỹ thuật xem log: $([ -n "$KHONG_DOCKER" ] && echo "$(sed -n 's/^LOG_DIR=//p' "$deploy/.env" | head -1)/vin-dms-api.log" || echo "docker compose logs api")" || echo "Quay về vẫn lỗi: gọi người kỹ thuật."
  exit 1
fi
