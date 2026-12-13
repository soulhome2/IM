#!/usr/bin/env bash
# Откат imdb из дампа pg_dump -Fc (как restore_imdb.sh, но pg_restore): эмулятор агента стоп, соединения imdb закрыть,
# drop/create, pg_restore, pg_stat_statements, analyze. Сервер останавливать снаружи.
#   restore_dump.sh <файл.dump>          — проверить дамп и откатить imdb
#   restore_dump.sh --check <файл.dump>  — только проверить, что файл читается как дамп (pg_restore --list), imdb не трогать
# До удаления imdb файл проверяется: не дамп pg_dump -Fc (.sql, .sql.gz, обрезанное начало, пустой файл) — сообщение,
# код 1, imdb не тронута. Проверяется оглавление дампа; файл, обрезанный в середине данных, проверка не ловит —
# такой откат упадёт в pg_restore уже после удаления базы.
set -euo pipefail
. "$(dirname "$(readlink -f "$0")")/standenv.sh"
CHECK=0
[ "${1:-}" = --check ] && { CHECK=1; shift; }
DUMP=${1:?файл дампа}
check_dump() {
  [ -f "$DUMP" ] && [ -s "$DUMP" ] || { echo "дамп не годится: $DUMP — нет файла или он пуст; imdb не тронута" >&2; return 1; }
  local err
  if [ -n "$IM_LOAD_DB_DOCKER" ]; then
    [ -n "$IM_LOAD_DB_C" ] || { echo "контейнер базы не найден (IM_LOAD_DB_DOCKER); imdb не тронута" >&2; return 1; }
    err=$(docker exec -i "$IM_LOAD_DB_C" pg_restore --list < "$DUMP" 2>&1 >/dev/null) && return 0
  else
    err=$(pg_restore --list < "$DUMP" 2>&1 >/dev/null) && return 0
  fi
  echo "дамп не годится: $DUMP — pg_restore --list: ${err:0:300}; нужен pg_dump -Fc; imdb не тронута" >&2
  return 1
}
check_dump || exit 1
if [ "$CHECK" = 1 ]; then echo "дамп читается: $DUMP"; exit 0; fi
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
