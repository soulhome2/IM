#!/usr/bin/env python3
"""Настройки стенда для нагрузочных скриптов (план 107): переменные окружения IM_LOAD_*.
Не задана переменная — значение локального стенда этой машины. Смысл каждой — stand.env.example.
Секреты — только путём к файлу (пароль администратора, пароль операторов), сами значения в окружение не кладутся.

Скрипт на Python (запуск python3 -I, папка скрипта не в sys.path):
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__))); import standenv as env
Скрипт на bash: source "$(dirname "$0")/standenv.sh" — значения те же, берутся отсюда: python3 standenv.py --sh."""
import os, re, shlex, ssl, subprocess, sys

HERE = os.path.dirname(os.path.abspath(__file__))
FIXTURE = os.path.normpath(os.path.join(HERE, "..", "..", "Specification", "Workflow_machine", "fixtures", "demo.json"))


def _get(name, default):
    v = os.environ.get(name)
    return default if v is None or v == "" else v


def _path(name, default):
    v = _get(name, default)
    return os.path.expanduser(v) if v else v


HOST = _get("IM_LOAD_HOST", "axxonnet.test")
API_BASE = _get("IM_LOAD_API_BASE", "/api/v1/im-backend")
CA = _path("IM_LOAD_CA", "~/Work/axxoncloudgo/tools/util/rootCA.axxonnet.test.pem")
STAND_DIR = _path("IM_LOAD_STAND_DIR", "~/Work/stand")
OUT_DIR = _path("IM_LOAD_OUT_DIR", os.path.join(STAND_DIR, "load", "out"))
STATUS_FILE = _path("IM_LOAD_STATUS_FILE", os.path.join(STAND_DIR, "load", "status.txt"))
SERVER_BIN = _path("IM_LOAD_SERVER_BIN", os.path.join(STAND_DIR, "bin", "im-squash"))
PORT = int(_get("IM_LOAD_PORT", "5000"))
FIRST_NODE_PORT = int(_get("IM_LOAD_FIRST_NODE_PORT", "5001"))
AGENT = _get("IM_LOAD_AGENT", "01a18217-5af1-7948-a879-21acffd5fe93")
DB_DSN = _get("IM_LOAD_DB_DSN", "")
DB_ADMIN_DSN = _get("IM_LOAD_DB_ADMIN_DSN", "")
# docker exec — по умолчанию, пока не задана строка подключения; пустое значение при заданной — выключено
DB_DOCKER = os.environ.get("IM_LOAD_DB_DOCKER", "" if DB_DSN else "^ac_db")
ADMIN_EMAIL = _get("IM_LOAD_ADMIN_EMAIL", "test@" + HOST)
ADMIN_PASS_FILE = _path("IM_LOAD_ADMIN_PASS_FILE", os.path.join(STAND_DIR, "test-operator.pass"))
OP_EMAIL = _get("IM_LOAD_OP_EMAIL", "load-op-%02d@" + HOST)
OP_PASS_FILE = _path("IM_LOAD_OP_PASS_FILE", "")
DUMP = _path("IM_LOAD_DUMP", "")

_OP_PASS_DEFAULT = "111111"  # пароль тестовых операторов load-op-NN локального стенда (create_users.py)

EXPORTS = {
    "IM_LOAD_HOST": HOST, "IM_LOAD_API_BASE": API_BASE, "IM_LOAD_CA": CA, "IM_LOAD_STAND_DIR": STAND_DIR,
    "IM_LOAD_OUT_DIR": OUT_DIR, "IM_LOAD_STATUS_FILE": STATUS_FILE, "IM_LOAD_SERVER_BIN": SERVER_BIN,
    "IM_LOAD_PORT": str(PORT), "IM_LOAD_FIRST_NODE_PORT": str(FIRST_NODE_PORT), "IM_LOAD_AGENT": AGENT,
    "IM_LOAD_DB_DSN": DB_DSN, "IM_LOAD_DB_ADMIN_DSN": DB_ADMIN_DSN, "IM_LOAD_DB_DOCKER": DB_DOCKER,
    "IM_LOAD_ADMIN_EMAIL": ADMIN_EMAIL, "IM_LOAD_ADMIN_PASS_FILE": ADMIN_PASS_FILE, "IM_LOAD_OP_EMAIL": OP_EMAIL,
    "IM_LOAD_OP_PASS_FILE": OP_PASS_FILE, "IM_LOAD_DUMP": DUMP,
}


def _read(path):
    with open(path) as f:
        return f.read().rstrip("\n")


def admin_pass():
    return _read(ADMIN_PASS_FILE)


def op_pass():
    return _read(OP_PASS_FILE) if OP_PASS_FILE else _OP_PASS_DEFAULT


def op_email(i):
    return OP_EMAIL % i


def ssl_context():
    ctx = ssl.create_default_context(cafile=CA or None)
    ctx.verify_flags &= ~ssl.VERIFY_X509_STRICT
    return ctx


_container = None


def db_container():
    """Имя контейнера базы по шаблону IM_LOAD_DB_DOCKER (первый подходящий из docker ps)."""
    global _container
    if _container is None:
        names = subprocess.run(["docker", "ps", "--format", "{{.Names}}"], capture_output=True, text=True).stdout.split()
        found = [n for n in names if re.search(DB_DOCKER, n)]
        if not found:
            sys.exit("контейнер базы по шаблону %r не найден (IM_LOAD_DB_DOCKER)" % DB_DOCKER)
        _container = found[0]
    return _container


def psql(user="im", db="imdb", stdin=False):
    """Команда psql до аргументов запроса: docker exec в контейнер базы (IM_LOAD_DB_DOCKER) или psql на машине
    по строке подключения — IM_LOAD_DB_DSN для imdb, IM_LOAD_DB_ADMIN_DSN для служебной базы. user — только для docker."""
    if DB_DOCKER:
        return ["docker", "exec"] + (["-i"] if stdin else []) + [db_container(), "psql", "-U", user, "-d", db]
    dsn = DB_DSN if db == "imdb" else DB_ADMIN_DSN
    if not dsn:
        sys.exit("нет строки подключения к базе %s (IM_LOAD_DB_DSN / IM_LOAD_DB_ADMIN_DSN)" % db)
    return ["psql", "-d", dsn]


def rows(q, tool, stdin=False, sep="|"):
    """Запрос к imdb для сверки: строки ответа, разбитые по sep. Запрос не удался (нет контейнера или строки подключения,
    ошибка psql) — сверка не может проверить: строка «ИТОГ <tool>: не проверено (…)» и код 2. Пустой ответ на
    упавший запрос не должен превращаться в «нарушение» (код 1) или в сужение проверяемого набора."""
    try:
        cmd = psql(stdin=stdin) + ["-v", "ON_ERROR_STOP=1", "-At", "-F", sep]
        r = subprocess.run(cmd + ([] if stdin else ["-c", q]), input=(q + ";") if stdin else None,
                           capture_output=True, text=True)
        err = r.stderr.strip() if r.returncode else ""
    except SystemExit as e:
        err = str(e.code)
    except OSError as e:
        err = repr(e)
    if err:
        print("ИТОГ %s: не проверено (запрос к базе не удался: %s)" % (tool, " ".join(err.split())[:300]), flush=True)
        sys.exit(2)
    return [l.split(sep) for l in r.stdout.strip().splitlines() if l]


if __name__ == "__main__":
    if sys.argv[1:] == ["--sh"]:
        for k, v in EXPORTS.items():
            print("export %s=%s" % (k, shlex.quote(v)))
    else:
        for k, v in EXPORTS.items():
            print("%s=%s" % (k, v))
