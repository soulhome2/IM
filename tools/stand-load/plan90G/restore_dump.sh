#!/usr/bin/env bash
# Откат imdb из дампа pg_dump -Fc (как restore_imdb.sh, но pg_restore): эмулятор агента стоп, соединения imdb закрыть,
# drop/create, pg_restore, pg_stat_statements, analyze. Сервер останавливать снаружи.
#   restore_dump.sh <файл.dump>
set -euo pipefail
. "$(dirname "$(readlink -f "$0")")/../standenv.sh"  # standenv.sh — папкой выше (до задачи 2 плана 107)
DUMP=$1
pkill -f '[b]in/agent-emulator run' || true
for i in 1 2 3 4 5 6 7 8 9 10; do
  if im_psql postgres postgres -v ON_ERROR_STOP=1 -qc "select pg_terminate_backend(pid) from pg_stat_activity where datname='imdb' and pid<>pg_backend_pid()" -c "drop database imdb" >/dev/null 2>&1; then break; fi
  [ $i = 10 ] && { echo "imdb не удалось удалить" >&2; exit 1; }; sleep 0.3
done
im_psql postgres postgres -qc "create database imdb owner im"
if [ -n "$IM_LOAD_DB_DOCKER" ]; then docker exec -i "$IM_LOAD_DB_C" pg_restore -U postgres -d imdb --exit-on-error < "$DUMP"
else pg_restore -d "$IM_LOAD_DB_DSN" --exit-on-error < "$DUMP"; fi
# pg_trgm (миграция 081, план 93): в старом дампе его нет, а im создать не может.
im_psql postgres imdb -qc "create extension if not exists pg_trgm" -c "create extension if not exists pg_stat_statements" -c "grant execute on function pg_stat_statements_reset() to im" -c "analyze"
im_psql im imdb -Atc "select 'инцидентов: '||count(*) from incidents"
