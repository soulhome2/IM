#!/usr/bin/env bash
# Откат imdb к копии перед замером (план 84): остановить эмулятор агента, закрыть соединения imdb, drop/create, залить копию, analyze.
# Postgres 9.6: drop … with (force) нет, поэтому pg_terminate_backend и сразу drop, с повтором. ac_db не перезапускать.
#   restore_imdb.sh [копия=<IM_LOAD_STAND_DIR>/backup/imdb-before-load-2026-11-13.sql]
set -euo pipefail
. "$(dirname "$(readlink -f "$0")")/standenv.sh"
DUMP=${1:-$IM_LOAD_STAND_DIR/backup/imdb-before-load-2026-11-13.sql}
pkill -f '[b]in/agent-emulator run' || true
for i in 1 2 3 4 5 6 7 8 9 10; do
  if im_psql postgres postgres -v ON_ERROR_STOP=1 -qc "select pg_terminate_backend(pid) from pg_stat_activity where datname='imdb' and pid<>pg_backend_pid()" -c "drop database imdb" >/dev/null 2>&1; then break; fi
  [ $i = 10 ] && { echo "imdb не удалось удалить" >&2; exit 1; }; sleep 0.3
done
im_psql postgres postgres -qc "create database imdb owner im"
# pg_trgm (миграция 081, план 93): создаёт только суперпользователь, im — нет; до восстановления, чтобы индексы из дампа легли.
im_psql postgres imdb -qc "create extension if not exists pg_trgm"
im_psql_in im imdb -q < "$DUMP" >/dev/null
im_psql postgres imdb -qc "create extension if not exists pg_stat_statements" -c "grant execute on function pg_stat_statements_reset() to im" -c "analyze"
im_psql im imdb -Atc "select 'инцидентов: '||count(*) from incidents"
