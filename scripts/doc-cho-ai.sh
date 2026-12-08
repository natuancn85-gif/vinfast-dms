#!/usr/bin/env bash
# Gộp mã lõi (.ts, .tsx, .sql, package.json, CLAUDE.md, docs/viec) thành file chữ cho người/AI kiểm tra đọc.
# Dùng: scripts/doc-cho-ai.sh <thư mục ra> [KIEM-TRA.md] [cỡ mỗi phần, KB, mặc định 120].
# Ra: tat-ca.txt (một file) và phan-01.txt, phan-02.txt… mỗi phần ≤ cỡ đã chọn (W10: AI đọc bị cắt khi file lớn),
# kiểm thử dồn về các phần cuối; muc-luc.txt ghi file nào ở phần nào. Gửi AI lần lượt từng phần.
set -euo pipefail
OUT=${1:?thư mục ra}; KT=${2:-}; MAXKB=${3:-120}
cd "$(git rev-parse --show-toplevel)"; mkdir -p "$OUT"
rm -f "$OUT"/phan-*.txt "$OUT"/muc-luc.txt
core=$( { git ls-files | grep -E '\.(ts|tsx|sql)$' | grep -v -E 'migrations/meta|\.d\.ts$'; git ls-files | grep -E '(^|/)package\.json$'; } | sort -u)
viec=$(git ls-files 'docs/viec/*.md')
ref="nhánh $(git branch --show-current) ($(git rev-parse --short HEAD))"
# W23: ORDER_NOTE = câu tả thứ tự (ghi ở đầu file); PKG_FIRST=1 → packages đọc trước web.
head="Mã nguồn lõi vinfast-dms, $ref. ${ORDER_NOTE:-KIEM-TRA.md ở đầu; tiếp theo các module api chưa đọc (duyệt, cảnh báo, claim, công nợ VF, DMS, danh mục, nền tảng, ảnh, báo cáo, bán web); rồi web, packages; trợ lý, số dư đầu, sổ cái, bán quầy, bán xe, xưởng, kho, mua hàng, quỹ sau; tài liệu docs/viec và kiểm thử ở cuối.}"
block(){ local n=$1; [[ $n == /* ]] && n=$(basename "$n"); echo; echo "===== FILE: $n ====="; cat "$1"; }
# Thứ tự đọc — AI đọc bị cắt giữa chừng, nên phần CHƯA được đọc lên ĐẦU (W17: lõi nghiệp vụ; W18: Gemini đã đọc tới
# opening → nay số dư đầu, packages, web, các module còn lại trước; sổ cái, bán quầy, bán xe, xưởng, kho, mua, quỹ sau).
# Đổi thứ tự: FIRST = các module api đọc trước packages/web; LATE = module đã đọc, để sau web.
is_test(){ [[ $1 =~ (__tests__|/e2e/|/fixtures/|\.test\.tsx?$|test-kit/) ]]; }
# W20: Gemini đã đọc hết web và module agent → nay các module api chưa đọc trước (duyệt, cảnh báo, claim, công nợ VF, DMS,
# danh mục, nền tảng, ảnh, báo cáo, bán web); rồi web, packages; phần đã đọc (lõi, opening, agent) sau.
FIRST=${FIRST:-""}
LATE=${LATE:-"agent opening ledger pos vehicle-sales workshop inventory receiving purchasing cash"}
mods(){ for m in $1; do for f in $(grep "^apps/api/src/modules/$m/" <<<"$core"); do is_test "$f" || ordered+=("$f"); done; done; }
ordered=()
[[ -n $KT ]] && ordered+=("$KT")
mods "$FIRST"
late=(); for m in $LATE; do late+=("apps/api/src/modules/$m/"); done
for f in $(grep '^apps/api/' <<<"$core"); do
  is_test "$f" && continue; [[ " ${ordered[*]} " == *" $f "* ]] && continue
  skip=0; for l in "${late[@]}"; do [[ $f == "$l"* ]] && skip=1; done; (( skip )) || ordered+=("$f")
done
pkgs(){ for f in $(grep -v '^apps/' <<<"$core"); do is_test "$f" || ordered+=("$f"); done; }
[[ ${PKG_FIRST:-} == 1 ]] && pkgs
for f in $(grep '^apps/web/' <<<"$core"); do is_test "$f" || ordered+=("$f"); done
[[ ${PKG_FIRST:-} == 1 ]] || pkgs
mods "$LATE"
for f in CLAUDE.md $viec; do ordered+=("$f"); done
for f in $core; do is_test "$f" && ordered+=("$f"); done
{ echo "$head"; for f in "${ordered[@]}"; do block "$f"; done; } > "$OUT/tat-ca.txt"

max=$((MAXKB * 1024)); part=0; size=$max; cur=""
for f in "${ordered[@]}"; do
  fs=$(wc -c < "$f")
  if (( size + fs > max && size > 0 )); then
    part=$((part + 1)); cur=$(printf '%s/phan-%02d.txt' "$OUT" "$part"); size=0
    echo "Phần $part — $head Các phần đọc lần lượt; muc-luc.txt ghi file ở phần nào." > "$cur"
  fi
  n=$f; [[ $n == /* ]] && n=$(basename "$n")
  block "$f" >> "$cur"; size=$((size + fs))
  printf 'phan-%02d\t%s\n' "$part" "$n" >> "$OUT/muc-luc.txt"
done
sed -i "s/^Phần \([0-9]*\) — /Phần \1\/$part — /" "$OUT"/phan-*.txt
{ echo "Mục lục ($ref): $part phần, mỗi phần ≤ ${MAXKB}KB. Phần cuối là kiểm thử."; cat "$OUT/muc-luc.txt"; } > "$OUT/muc-luc.tmp" && mv "$OUT/muc-luc.tmp" "$OUT/muc-luc.txt"
ls -la "$OUT"
