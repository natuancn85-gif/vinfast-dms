#!/usr/bin/env bash
# Chạy KHÔNG Docker (W51): chạy một lệnh quản trị của API với cấu hình deploy/.env.
#   deploy/khong-docker/chay-lenh.sh cua-hang <MST> "<Tên công ty>" "N64703:Hòa Bình:co-xuong"
#   deploy/khong-docker/chay-lenh.sh nguoi-dung        (người dùng tự gõ mật khẩu tạm)
#   deploy/khong-docker/chay-lenh.sh kiem-nhat-ky
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
repo="$(cd "$here/../.." && pwd)"
set -a; . "$here/../.env"; set +a
PATH="${PG_BIN:+$PG_BIN:}/opt/homebrew/opt/node@22/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"
cmd="${1:?Cách dùng: chay-lenh.sh <cua-hang|nguoi-dung|kiem-nhat-ky> [tham số]}"; shift
[ -f "$repo/apps/api/dist/cli/$cmd.js" ] || { echo "Không có lệnh '$cmd' (xem apps/api/dist/cli)."; exit 1; }
cd "$repo"
exec node "apps/api/dist/cli/$cmd.js" "$@"
