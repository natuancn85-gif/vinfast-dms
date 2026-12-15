#!/usr/bin/env bash
# Chạy KHÔNG Docker (W51): launchd gọi file này để bật Caddy (vn.vin-dms.web): giao diện web + chuyển /api sang API.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
repo="$(cd "$here/../.." && pwd)"
set -a; . "$here/../.env"; set +a
PATH="${PG_BIN:+$PG_BIN:}/opt/homebrew/opt/node@22/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"
export SITE_ADDRESS="http://:${WEB_PORT:-8080}"
export API_UPSTREAM="127.0.0.1:${PORT:-3100}"
export WEB_ROOT="$repo/apps/web/dist"
# Sau Cloudflare Tunnel (TRUST_CF_CONNECTING_IP=1): giữ header cf-connecting-ip (địa chỉ thật của người gọi) cho API.
# Không sau tunnel: bỏ header đó như bản Docker (người gọi tự gõ được).
[ "${TRUST_CF_CONNECTING_IP:-}" = "1" ] && export BO_HEADER_NGUOI_GOI="X-Khong-Dung"
exec caddy run --config "$here/Caddyfile" --adapter caddyfile
