#!/usr/bin/env bash
# Gộp mã lõi (.ts, .tsx, .sql, package.json, CLAUDE.md, docs/viec) thành file chữ cho người/AI kiểm tra đọc.
# Dùng: scripts/doc-cho-ai.sh <thư mục ra> [KIEM-TRA.md]. Ra: tat-ca.txt và phan-1..4.
set -euo pipefail
OUT=${1:?thư mục ra}; KT=${2:-}
cd "$(git rev-parse --show-toplevel)"; mkdir -p "$OUT"
core=$( { git ls-files | grep -E '\.(ts|tsx|sql)$' | grep -v -E 'migrations/meta|\.d\.ts$'; git ls-files | grep -E '(^|/)package\.json$'; } | sort -u)
viec=$(git ls-files 'docs/viec/*.md')
head="Mã nguồn lõi vinfast-dms, nhánh $(git branch --show-current) ($(git rev-parse --short HEAD)). Đọc KIEM-TRA.md và CLAUDE.md ở đầu."
merge(){ local out=$1; shift; { echo "$head"; for f in "$@"; do echo; n=$f; [[ $n == /* ]] && n=$(basename "$n"); echo "===== FILE: $n ====="; cat "$f"; done; } > "$OUT/$out"; }
API1='^apps/api/src/(main|app|common|cli|test-kit|modules/(platform|ledger|inventory|cash|pos|catalog|opening|purchasing|receiving))|^apps/api/[^/]+$'
merge tat-ca.txt $KT CLAUDE.md $viec $core
merge phan-1-packages-tai-lieu.txt $KT CLAUDE.md $viec $(grep -v '^apps/' <<<"$core")
merge phan-2-api-loi.txt $(grep '^apps/api/' <<<"$core" | grep -E "$API1")
merge phan-3-api-nghiep-vu.txt $(grep '^apps/api/' <<<"$core" | grep -v -E "$API1")
merge phan-4-web.txt $(grep '^apps/web/' <<<"$core")
ls -la "$OUT"
