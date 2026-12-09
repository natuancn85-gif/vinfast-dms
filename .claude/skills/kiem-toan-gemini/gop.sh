#!/usr/bin/env bash
# Gộp mã vinfast-dms thành 1 file txt cho Gemini. Dùng: gop.sh <file ra> "<module đọc trước>" [file đặt lên đầu...]
# Thứ tự: file đặt lên đầu → module api đọc trước → module api còn lại → packages → web. Bỏ test, migrations/meta, .d.ts.
set -euo pipefail
OUT=$1; FIRSTMODS=$2; shift 2
cd "$(git -C "$(dirname "$0")" rev-parse --show-toplevel)"
core=$( { git ls-files; git ls-files --others --exclude-standard; } | grep -E '\.(ts|tsx|sql)$' | grep -v -E '^src/|^gemini/|migrations/meta|\.d\.ts$|__tests__|/e2e/|/fixtures/|\.test\.tsx?$|test-kit/' | sort -u)
declare -a order=()
seen=" "
add(){ for f in "$@"; do [[ -f $f && $seen != *" $f "* ]] && { order+=("$f"); seen+="$f "; }; done; return 0; }
add "$@"
for m in $FIRSTMODS; do add $(grep "^apps/api/src/modules/$m/" <<<"$core"); done
add $(grep '^apps/api/' <<<"$core")
add $(grep '^packages/' <<<"$core")
add $(grep '^apps/web/' <<<"$core")
ref="nhánh $(git branch --show-current) ($(git rev-parse --short HEAD) + sửa chưa commit)"
{
  echo "Mã nguồn vinfast-dms, $ref. ${#order[@]} file. Thứ tự: ${NOTE:-file vừa sửa, module chưa kiểm, rồi phần còn lại}."
  for f in "${order[@]}"; do echo; echo "===== FILE: $f ====="; cat "$f"; done
} > "$OUT"
ls -la "$OUT"; echo "files: ${#order[@]}"
