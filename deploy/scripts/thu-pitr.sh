#!/usr/bin/env bash
# W51 vòng 7 (tiêu chí 3.13): DIỄN TẬP phục hồi tới thời điểm trên một CSDL tạm (không đụng CSDL thật, không cần Docker).
#   PG_BIN=/usr/lib/postgresql/16/bin deploy/scripts/thu-pitr.sh      (Mac: PG_BIN=/opt/homebrew/opt/postgresql@16/bin)
# Các bước: dựng CSDL tạm bật chép WAL → bản cơ sở (sao-luu-co-so.sh) → ghi chứng từ A, B → ghi lại thời điểm T →
# "lỡ tay" ghi C và xóa A → phục hồi tới T (phuc-hoi-thoi-diem.sh) → phải còn A, B, không có C. Đúng thì in "DIỄN TẬP ĐẠT".
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
PG_BIN="${PG_BIN:-/usr/lib/postgresql/16/bin}"
work="$(mktemp -d "${TMPDIR:-/tmp}/thu-pitr.XXXXXX")"
export BACKUP_DIR="$work/sao-luu" PG_BIN PGHOST=127.0.0.1 PGPORT="${THU_PORT:-5544}" PGUSER=vin PGDATABASE=vin_dms RESTORE_PORT="${THU_RESTORE_PORT:-5545}"
mkdir -p "$BACKUP_DIR/wal"
cleanup() {
  "$PG_BIN/pg_ctl" -D "$work/data" -m immediate stop >/dev/null 2>&1 || true
  for d in "$BACKUP_DIR"/phuc-hoi/*/; do [ -d "$d" ] && "$PG_BIN/pg_ctl" -D "$d" -m immediate stop >/dev/null 2>&1 || true; done
  [ -n "${GIU_LAI:-}" ] || rm -rf "$work"
}
trap cleanup EXIT
q() { "$PG_BIN/psql" -v ON_ERROR_STOP=1 -tAc "$1"; }

"$PG_BIN/initdb" -D "$work/data" -U vin --auth=trust >/dev/null
"$PG_BIN/pg_ctl" -D "$work/data" -l "$work/data.log" -w start -o "-p $PGPORT -c listen_addresses=127.0.0.1 -c unix_socket_directories=/tmp -c wal_level=replica -c archive_mode=on -c archive_timeout=60 -c archive_command='test ! -f $BACKUP_DIR/wal/%f && cp %p $BACKUP_DIR/wal/%f'" >/dev/null
"$PG_BIN/createdb" vin_dms
q "create table documents (id serial primary key, doc_no text, created_at timestamptz default now());
   create table stock_ledger (id serial primary key); create table money_ledger (id serial primary key);
   insert into documents (doc_no) values ('A');"
"$here/sao-luu-co-so.sh" >/dev/null
q "insert into documents (doc_no) values ('B')"
sleep 2
T="$(TZ=Asia/Ho_Chi_Minh date '+%Y-%m-%d %H:%M:%S')"
sleep 2
q "insert into documents (doc_no) values ('C'); delete from documents where doc_no = 'A'; select pg_switch_wal();" >/dev/null
for _ in $(seq 1 30); do [ "$(q "select count(*) from pg_stat_archiver where last_archived_time > now() - interval '5 seconds'")" = 1 ] && break; sleep 1; done
"$PG_BIN/pg_ctl" -D "$work/data" -w stop >/dev/null
echo "Thời điểm cần phục hồi (giờ VN): $T"
"$here/phuc-hoi-thoi-diem.sh" "$T" | sed -n '1,4p'
got="$(PGPORT=$RESTORE_PORT q "select string_agg(doc_no, ',' order by doc_no) from documents")"
if [ "$got" = "A,B" ]; then
  echo "DIỄN TẬP ĐẠT: sau phục hồi còn chứng từ $got (C ghi sau thời điểm không có, A bị xóa sau thời điểm đã trở lại)."
else
  echo "DIỄN TẬP KHÔNG ĐẠT: còn '$got', mong đợi 'A,B'."
  exit 1
fi
