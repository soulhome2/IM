# shellcheck shell=bash
# Настройки стенда для нагрузочных скриптов на bash (план 107): те же IM_LOAD_*, что в standenv.py, — значения берутся оттуда.
#   source "$(dirname "$(readlink -f "$0")")/standenv.sh"
# Даёт: переменные IM_LOAD_*, IM_LOAD_SCRIPTS (папка скриптов), IM_LOAD_DB_C (контейнер базы при docker exec, иначе пусто),
# im_psql <пользователь> <база> [аргументы psql…] и im_psql_in (то же, запрос через stdin).
IM_LOAD_SCRIPTS=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
_im_env=$(python3 -I "$IM_LOAD_SCRIPTS/standenv.py" --sh) || { echo "standenv.py: ошибка настроек стенда (IM_LOAD_*)" >&2; exit 1; }
eval "$_im_env"; unset _im_env
IM_LOAD_DB_C=
if [ -n "$IM_LOAD_DB_DOCKER" ]; then
  IM_LOAD_DB_C=$(docker ps --format '{{.Names}}' | grep -E "$IM_LOAD_DB_DOCKER" || true); IM_LOAD_DB_C=${IM_LOAD_DB_C%%$'\n'*}
  [ -n "$IM_LOAD_DB_C" ] || echo "контейнер базы по шаблону '$IM_LOAD_DB_DOCKER' не найден (IM_LOAD_DB_DOCKER)" >&2
fi
_im_psql() { # <-i или пусто> <пользователь> <база> [аргументы]
  local i=$1 u=$2 d=$3; shift 3
  if [ -n "$IM_LOAD_DB_DOCKER" ]; then
    [ -n "$IM_LOAD_DB_C" ] || { echo "контейнер базы по шаблону '$IM_LOAD_DB_DOCKER' не найден (IM_LOAD_DB_DOCKER)" >&2; return 1; }
    docker exec $i "$IM_LOAD_DB_C" psql -U "$u" -d "$d" "$@"
  elif [ "$d" = imdb ]; then psql -d "${IM_LOAD_DB_DSN:?IM_LOAD_DB_DSN}" "$@"
  else psql -d "${IM_LOAD_DB_ADMIN_DSN:?IM_LOAD_DB_ADMIN_DSN}" "$@"; fi
}
im_psql() { _im_psql "" "$@"; }
im_psql_in() { _im_psql -i "$@"; }
