#!/usr/bin/env bash
# W51 (tiêu chí 1.15): lấy chứng chỉ gốc nội bộ của Caddy để cài lên máy tính, điện thoại trong cửa hàng (một lần mỗi máy).
# Chỉ cần khi SITE_ADDRESS là IP máy chủ (không phải tên miền). Chứng chỉ gốc chỉ chứa khóa công khai, chia sẻ được.
#   deploy/scripts/lay-chung-chi.sh   → tạo deploy/chung-chi-cua-hang.crt
# Cài: Windows/Mac bấm đúp file → "Tin cậy"; iPhone: gửi file, Cài đặt → Hồ sơ đã tải → Cài, rồi Cài đặt chung → Giới thiệu →
#      Cài đặt tin cậy chứng nhận → bật; Android: Cài đặt → Bảo mật → Cài chứng chỉ CA.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
deploy="$(cd "$here/.." && pwd)"
out="$deploy/chung-chi-cua-hang.crt"
docker compose -f "$deploy/docker-compose.prod.yml" --project-directory "$deploy" exec -T web \
  cat /data/caddy/pki/authorities/local/root.crt > "$out"
grep -q "BEGIN CERTIFICATE" "$out" || { echo "Chưa có chứng chỉ nội bộ: mở https://<IP máy chủ> một lần rồi chạy lại."; rm -f "$out"; exit 1; }
echo "Đã lưu $out. Mã nhận dạng (so trên điện thoại khi cài):"
openssl x509 -in "$out" -noout -fingerprint -sha256 2>/dev/null || true
