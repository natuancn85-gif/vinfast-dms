#!/usr/bin/env bash
# Chạy KHÔNG Docker (W51): launchd gọi file này để bật máy chủ API (vn.vin-dms.api). Đọc deploy/.env, chạy migration rồi bật API.
# Chạy tay để xem lỗi: deploy/khong-docker/chay-api.sh
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
repo="$(cd "$here/../.." && pwd)"
set -a; . "$here/../.env"; set +a
PATH="${PG_BIN:+$PG_BIN:}/opt/homebrew/opt/node@22/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"
export NODE_ENV="${NODE_ENV:-production}" PORT="${PORT:-3100}" LISTEN_HOST="${LISTEN_HOST:-127.0.0.1}"
export APP_VERSION="${APP_VERSION:-$(git -C "$repo" describe --tags --always 2>/dev/null || echo dev)}"
cd "$repo"
# Ghi số tiến trình để cap-nhat.sh dừng êm (launchd tự bật lại bản mới).
[ -n "${LOG_DIR:-}" ] && mkdir -p "$LOG_DIR" && echo $$ > "$LOG_DIR/vin-dms-api.pid"
node packages/db/dist/migrate.js
exec node apps/api/dist/main.js
