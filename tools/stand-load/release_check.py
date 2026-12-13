#!/usr/bin/env python3
"""Проверка выпуска на поднятом стенде (план 107): одна команда — нагрузка с лавиной событий, сверки, падение лидера
с повторами ключей, сверки — и ответ «прошло / не прошло».

  python3 -I release_check.py [--profile short|full] [--skip-failover] [--label <метка>] [--baseline <файл>] [--save-baseline]

Шаги: откат базы из IM_LOAD_DUMP → кластер из IM_LOAD_NODES процессов (по умолчанию — из профиля) → проверка операторов
→ нагрузка load_ops.py + лавина burst.py → [порча IM_LOAD_CORRUPT] → сверки → фаза падения (нагрузка, lead_kill2.sh,
repeat_storm.py) → сверки → откат базы → сервер снова один процесс с тем же бинарником. Откат и возврат сервера —
и при сбое, и по Ctrl-C.
Профили — profiles.json рядом (другой файл — IM_LOAD_PROFILES). Итог — <IM_LOAD_OUT_DIR>/<метка>/report.md и result.json,
метка по умолчанию release-<профиль>-<ГГГГММДД-ЧЧММ>.
Код выхода: 0 — все сверки прошли и скорость не хуже эталона; 1 — сверка нашла нарушение (потери, двойные действия,
событие не дошло) или скорость хуже эталона больше допуска; 2 — прогон не состоялся (нет IM_LOAD_DUMP, стенд недоступен,
ошибка подготовки, сверка не смогла проверить, сбой), эталон несравним (другой профиль, числа профиля, число процессов
сервера или отпечаток стенда)
или эталона нет.
Скорость (решения 6, 7 плана 107): сразу после отката базы снимается отпечаток стенда (ядра, память, версия PostgreSQL,
размер базы — fingerprint()). Эталон — baselines/<отпечаток>/<профиль>.json рядом (другой файл — --baseline <файл>).
По каждому действию фазы нагрузки, где замеров не меньше min_count и в эталоне, и сейчас, и по задержке события до
оператора: p95 сейчас <= p95 эталона * (1 + tolerance) + margin_ms (thresholds.json рядом). Эталона нет или он
несравним — прогон останавливается сразу после отпечатка, код 2 (первый прогон на стенде — с --save-baseline).
--save-baseline: сравнить с эталоном, если он есть, и, если прогон прошёл (код 0), записать его эталоном для своего
отпечатка и профиля.
Каждый прошедший прогон с --save-baseline заменяет эталон: замедление чуть ниже порога становится новой точкой отсчёта,
и замедления могут копиться от выпуска к выпуску — сохранять эталон только из прогона, которому доверяете.
Несравнимый эталон (изменились числа профиля, число процессов сервера или отпечаток) --save-baseline не заменяет —
будет код 2; старый файл удалить руками, затем сохранить заново.
Нарушение сильнее ошибки: если одна сверка нашла нарушение (1), а другая не смогла проверить (2), итог — 1.
Во время отката базы и возврата сервера в конце Ctrl-C и SIGTERM не действуют — стенд не остаётся без базы.
IM_LOAD_CORRUPT=dup_action|drop_event|drop_burst_event — только для проверки самих сверок: портит базу после нагрузки
(см. corrupt()).
IM_LOAD_FAKE_DELAY_MS=<мс> — только для проверки порога скорости: load_ops.py прибавляет столько мс к замеру каждого
запроса, скорость должна дать «не прошло». С --save-baseline эти две переменные несовместимы."""
import argparse, datetime, hashlib, json, os, re, shutil, signal, socket, subprocess, sys, time, uuid
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import standenv as env

HERE = env.HERE
PY = [sys.executable or "python3", "-I"]
MIN_FREE_GB = 5
CORRUPT_KINDS = ("dup_action", "drop_event", "drop_burst_event")
THRESHOLDS = os.path.join(HERE, "thresholds.json")
BASELINES = os.path.join(HERE, "baselines")
EVENT_LATENCY = (("stream_p95_ms", "задержка события (фон)"), ("burst_p95_ms", "задержка события (лавина)"))
CHILDREN = []  # запущенные фоном процессы: при сбое и Ctrl-C — остановить до отката базы


class Prep(Exception):
    """Ошибка подготовки или шага: прогон не состоялся (код 2)."""


def on_term(sig, frm):
    raise KeyboardInterrupt


def status(msg):
    line = "Проверка выпуска %s: %s" % (LABEL, msg)
    print(time.strftime("%H:%M:%S"), line, flush=True)
    try:
        with open(env.STATUS_FILE, "w") as f:
            f.write(line + "\n")
    except OSError:
        pass


def stop_child(p):
    """Остановить дочерний процесс вместе с его потомками (своя группа процессов): TERM, через 30 с — KILL."""
    if p.poll() is None:
        try:
            os.killpg(p.pid, signal.SIGTERM)
        except ProcessLookupError:
            pass
        try:
            p.wait(timeout=30)
        except subprocess.TimeoutExpired:
            try:
                os.killpg(p.pid, signal.SIGKILL)
            except ProcessLookupError:
                pass
            p.wait()
    if p in CHILDREN:
        CHILDREN.remove(p)


def start(cmd, log, extra=None):
    """Процесс в своей группе: Ctrl-C терминала до него не доходит, останавливает его stop_child() — со всеми потомками."""
    e = dict(os.environ, **(extra or {}))
    with open(log, "w") as f:
        p = subprocess.Popen(cmd, stdout=f, stderr=subprocess.STDOUT, env=e, cwd=HERE, start_new_session=True)
    CHILDREN.append(p)
    return p


def wait(p, timeout):
    """Дождаться процесса; не дождались — остановить. При прерывании процесс остаётся в CHILDREN — его остановит очистка."""
    try:
        rc = p.wait(timeout=timeout)
    except subprocess.TimeoutExpired:
        stop_child(p); rc = -9
    if p in CHILDREN:
        CHILDREN.remove(p)
    return rc


def run(cmd, log, extra=None, timeout=None):
    """Команда до конца, вывод — в файл log. Возвращает (код, вывод)."""
    p = start(cmd, log, extra)
    rc = wait(p, timeout)
    return rc, open(log, errors="replace").read()


def tail(text, n=3):
    return " / ".join(l.strip() for l in text.strip().splitlines()[-n:])


# ---------- шаги и сверки ----------

STEPS = []  # {"step", "state": ok|fail|error|skip|info, "detail", "path"}


def step(name, state, detail="", path=""):
    STEPS.append({"step": name, "state": state, "detail": detail, "path": path})
    print("   %-5s %s — %s" % (state, name, detail), flush=True)


def check(phase, name, args, log):
    """Сверка: код 0 и строка «ИТОГ» — прошло; 1 и «ИТОГ» — нарушение; иначе (2, падение без «ИТОГ») — не смогли проверить."""
    status("%s: сверка %s" % (phase, name))
    rc, out = run(PY + [os.path.join(HERE, args[0])] + args[1:], log, timeout=1800)
    itog = [l for l in out.splitlines() if l.startswith("ИТОГ")]
    line = itog[-1] if itog else tail(out, 2)
    state = "ok" if rc == 0 and itog else "fail" if rc == 1 and itog else "error"
    fails = [l[5:].strip() for l in out.splitlines() if l.startswith("FAIL ")]
    detail = line + ("; " + "; ".join(fails[:3]) if fails and state == "fail" else "")
    step("%s: %s" % (phase, name), state, detail, log)
    CHECKS.append({"phase": phase, "check": name, "rc": rc, "state": state, "line": line, "fails": fails, "log": log})
    return state


CHECKS = []


# ---------- стенд ----------

def ports(n):
    if n == 1:
        return [env.PORT]
    return list(range(env.FIRST_NODE_PORT, env.FIRST_NODE_PORT + n))  # CLUSTER_LB=0 отклоняется в подготовке


def port_open(p):
    try:
        socket.create_connection(("127.0.0.1", p), timeout=2).close()
        return True
    except OSError:
        return False


def stop_server():
    subprocess.run(["systemctl", "--user", "stop", "im-stand-server"] + ["im-stand-server-%d" % i for i in range(10)],
                   capture_output=True)
    subprocess.run(["bash", os.path.join(HERE, "run-im-balancer.sh"), "stop"], capture_output=True)


def restore(log):
    rc, out = run(["bash", os.path.join(HERE, "restore_dump.sh"), env.DUMP], log, timeout=3600)
    if rc != 0:
        raise Prep("откат базы не удался (код %d): %s" % (rc, tail(out)))
    return tail(out, 1)


def cluster(n, log, extra=None):
    rc, out = run(["bash", os.path.join(HERE, "run-im-cluster.sh"), BIN, str(n)], log, extra, timeout=600)
    if rc != 0:
        raise Prep("сервер не поднялся (код %d): %s" % (rc, tail(out)))
    dead = [p for p in ports(n) if not port_open(p)]
    if dead:
        raise Prep("порты не отвечают: %s" % dead)
    return tail(out, 1)


def sql(q):
    r = subprocess.run(env.psql() + ["-v", "ON_ERROR_STOP=1", "-AtF|", "-c", q], capture_output=True, text=True)
    if r.returncode:
        raise Prep("запрос к базе: " + r.stderr.strip()[:300])
    return [l.split("|") for l in r.stdout.strip().splitlines() if l]


def sha256(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for b in iter(lambda: f.read(1 << 20), b""):
            h.update(b)
    return h.hexdigest()


# ---------- скорость: отпечаток стенда, эталон, сравнение (решения 6, 7; R13, R14) ----------

def pg_major(num):
    """server_version_num → основная версия: 90624 → 9.6, 160004 → 16."""
    n = int(num)
    return "%d.%d" % (n // 10000, n // 100 % 100) if n < 100000 else str(n // 10000)


def fingerprint():
    """Отпечаток стенда — снимать сразу после отката базы, до нагрузки (R14). Ядра и память — машины, где идёт проверка
    (на локальном стенде это и сервер, и база, и генератор); версия PostgreSQL — основная (9.6, 16): обновление внутри
    основной версии отпечаток не меняет; размер базы — в целых ГиБ, обычным округлением: откат одного дампа даёт размер
    с разбросом в мегабайты, а граница округления — на половине гигабайта. Точный размер — в db_bytes, для разбора."""
    mem_kb = int(next(l.split()[1] for l in open("/proc/meminfo") if l.startswith("MemTotal:")))
    row = sql("select current_setting('server_version_num'), pg_database_size(current_database())")[0]
    fp = {"cores": os.cpu_count(), "memory_gb": round(mem_kb / 2**20), "postgres": pg_major(row[0]),
          "db_gb": max(1, round(int(row[1]) / 2**30)), "db_bytes": int(row[1]), "memory_kb": mem_kb}
    fp["key"] = "cpu%(cores)d-ram%(memory_gb)dg-pg%(postgres)s-db%(db_gb)dg" % fp
    return fp


def baseline_file(fp_key, profile):
    return os.path.join(BASELINES, fp_key, profile + ".json")


def incomparable(base, profile, prof_values, fp, nodes):
    """Причины, по которым эталон нельзя сравнивать с прогоном (пустой список — можно). Процессов сервера в эталоне —
    поле nodes, а если его нет — из чисел профиля (IM_LOAD_NODES тогда не задавался)."""
    why = []
    if base.get("profile") != profile:
        why.append("профиль эталона %s, прогона %s" % (base.get("profile"), profile))
    elif base.get("profile_values") != prof_values:
        why.append("числа профиля %s изменились после эталона (эталон %s, сейчас %s)"
                   % (profile, json.dumps(base.get("profile_values"), ensure_ascii=False), json.dumps(prof_values, ensure_ascii=False)))
    bn = base.get("nodes", (base.get("profile_values") or {}).get("nodes"))
    if bn != nodes:
        why.append("процессов сервера в эталоне %s, сейчас %s (IM_LOAD_NODES)" % (bn, nodes))
    bk = (base.get("fingerprint") or {}).get("key")
    if bk != fp["key"]:
        why.append("отпечаток стенда эталона %s, прогона %s" % (bk, fp["key"]))
    return why


def compare(load, base, thr):
    """Сравнение скорости фазы нагрузки с эталоном. Возвращает (состояние ok|fail|error, строки, пропущенные действия).
    Действие сравнивается, только если замеров не меньше min_count и в эталоне, и сейчас (R13); задержка события —
    всегда: есть в одном прогоне и нет в другом — «нет данных», состояние error.
    Действие, которое в эталоне шло часто (замеров не меньше 2 × min_count), а сейчас замеров меньше min_count или нет
    вовсе, — «сравнить нельзя: замеров мало», состояние error (код 2): оно перестало выполняться, и молча пропустить его
    нельзя. Порог 2 × min_count, а не min_count: у действий около границы число замеров само гуляет (queue:type в short —
    15…50 замеров в прогонах одной сборки), с порогом min_count каждый чистый short давал бы код 2."""
    tol, margin, minc = float(thr["tolerance"]), float(thr["margin_ms"]), int(thr["min_count"])
    limit = lambda b: round(b * (1 + tol) + margin, 1)
    rows, skipped = [], []
    for k in sorted(set(base.get("ops") or {}) | set(load.get("ops") or {})):
        b, c = (base.get("ops") or {}).get(k), (load.get("ops") or {}).get(k)
        if b and b["n"] >= 2 * minc and (not c or c["n"] < minc):
            rows.append({"what": k, "base": b["p95"], "base_n": b["n"], "cur": c and c["p95"], "cur_n": c["n"] if c else 0,
                         "limit": None, "state": "error", "note": "сравнить нельзя: замеров мало"})
            continue
        if not b or not c or b["n"] < minc or c["n"] < minc:
            skipped.append("%s (%s/%s)" % (k, b["n"] if b else 0, c["n"] if c else 0))
            continue
        lim = limit(b["p95"])
        rows.append({"what": k, "base": b["p95"], "base_n": b["n"], "cur": c["p95"], "cur_n": c["n"], "limit": lim,
                     "state": "ok" if c["p95"] <= lim else "fail"})
    bl, cl = base.get("event_latency") or {}, load.get("event_latency") or {}
    for k, name in EVENT_LATENCY:
        b, c = bl.get(k), cl.get(k)
        if b is None and c is None:
            continue
        if b is None or c is None:
            rows.append({"what": name, "base": b, "cur": c, "limit": None, "state": "error", "note": "нет данных"})
            continue
        lim = limit(b)
        rows.append({"what": name, "base": b, "cur": c, "limit": lim, "state": "ok" if c <= lim else "fail"})
    st = [r["state"] for r in rows]
    return ("fail" if "fail" in st else "error" if "error" in st or not rows else "ok"), rows, skipped


def save_baseline(res, path):
    ld = res["load"]
    b = {"_описание": "Эталон скорости release_check.py (план 107): p95 по действиям фазы нагрузки и задержка события "
                      "до оператора прогона, который прошёл. Пишется только флагом --save-baseline.",
         "profile": res["profile"], "profile_values": res["profile_values"], "nodes": res["nodes"], "fingerprint": res["fingerprint"],
         "server": {"name": res["server"]["name"], "sha256": res["server"]["sha256"]},
         "date": res["finished"][:10], "label": res["label"], "started": res["started"],
         "ops": ld["ops"], "event_latency": ld["event_latency"], "loadavg": ld.get("loadavg")}
    os.makedirs(os.path.dirname(path), exist_ok=True)
    tmp = path + ".tmp"
    with open(tmp, "w") as f:
        json.dump(b, f, ensure_ascii=False, indent=1)
        f.write("\n")
    os.replace(tmp, path)


# ---------- порча для проверки сверок (R4) ----------

def corrupt(kind, d):
    """Портит базу после нагрузки, до сверок. Возвращает описание: что именно изменено.
    dup_action — копия одной строки журнала успешного перехода оператора (то же действие записано дважды):
      её ловит verify_ops.py, «успешных переходов … расхождений с журналом».
    drop_event — одно событие первой пачки эмулятора и его инциденты помечены удалёнными (deleted_at), как будто
      событие не дошло: verify_ops.py, «приём событий … нет события».
    drop_burst_event — то же с одним событием лавины (burst-*.jsonl): burst_stats.py, «приём событий лавины … нет события»."""
    if kind == "dup_action":
        ids = json.load(open(os.path.join(d, "ids.json")))
        outs = [json.loads(l) for l in open(os.path.join(d, "log.jsonl"))]
        outs = [r for r in outs if r.get("op") == "outcome" and r.get("code") == 200]
        if not outs:
            raise Prep("порча dup_action: нет ни одного успешного перехода")
        r = outs[len(outs) // 2]
        actor = ids[r["who"]]
        row = sql("insert into incident_journal (guid, incident_guid, customer_guid, at, actor, transition, template_key, vars, kind) "
                  "select md5(random()::text || clock_timestamp()::text)::uuid, incident_guid, customer_guid, at + interval '1 millisecond', "
                  "actor, transition, template_key, vars, kind from incident_journal where incident_guid='%s' and transition='%s' "
                  "and actor='%s' and kind='transition' order by at desc limit 1 returning guid" % (r["inc"], r["tid"], actor))
        if not row:
            raise Prep("порча dup_action: строки журнала %s/%s не нашлось" % (r["inc"], r["tid"]))
        return ("dup_action: в журнале инцидента %s продублирована строка перехода «%s» оператора %s (%s), новая строка %s"
                % (r["inc"], r["tid"], r["who"], actor, row[0][0]))
    if kind == "drop_event":
        fx = json.load(open(env.FIXTURE))
        evs = sorted({i["eventGuid"] for i in fx["incidents"] if i.get("eventGuid")})
        labels = [l.strip() for l in open(os.path.join(d, "labels.txt")) if l.strip()]
        for lb in labels:
            for g in evs:
                e = str(uuid.uuid5(uuid.UUID(g), lb))
                if sql("select 1 from events where guid='%s' and deleted_at is null" % e):
                    n = sql("with i as (update incidents set deleted_at=now() where event_guid='%s' and deleted_at is null returning 1), "
                            "e as (update events set deleted_at=now() where guid='%s' returning 1) "
                            "select (select count(*) from i), (select count(*) from e)" % (e, e))
                    return ("drop_event: событие %s (пачка %s) и его инциденты (%s) помечены удалёнными — как будто событие потеряно"
                            % (e, lb, n[0][0]))
        raise Prep("порча drop_event: событий пачек в базе не нашлось")
    if kind == "drop_burst_event":
        import glob
        for f in sorted(glob.glob(os.path.join(d, "burst-*.jsonl"))):
            recs = [json.loads(l) for l in open(f)]
            for r in recs[len(recs) // 2:] + recs[:len(recs) // 2]:
                e = r["guid"]
                if sql("select 1 from events where guid='%s' and deleted_at is null" % e):
                    n = sql("with i as (update incidents set deleted_at=now() where event_guid='%s' and deleted_at is null returning 1), "
                            "e as (update events set deleted_at=now() where guid='%s' returning 1) "
                            "select (select count(*) from i), (select count(*) from e)" % (e, e))
                    return ("drop_burst_event: событие лавины %s (пачка %s) и его инциденты (%s) помечены удалёнными — как будто "
                            "сервер потерял событие" % (e, r["label"], n[0][0]))
        raise Prep("порча drop_burst_event: событий лавины в базе не нашлось")
    raise Prep("IM_LOAD_CORRUPT=%s: знаю только %s" % (kind, ", ".join(CORRUPT_KINDS)))


# ---------- фазы ----------

def loadavg_stats(d):
    """Load average (1 мин) стенда за фазу из samples.jsonl: по одному значению на минуту (последнее в минуте), медиана и пик."""
    by_min = {}
    t0 = None
    try:
        for l in open(os.path.join(d, "samples.jsonl")):
            r = json.loads(l)
            if "load1" in r:
                t0 = r["t"] if t0 is None else t0
                by_min[int((r["t"] - t0) // 60)] = r["load1"]
    except (OSError, ValueError):
        return None
    v = [by_min[k] for k in sorted(by_min)]
    if not v:
        return None
    sv = sorted(v)
    return {"per_minute": v, "median": sv[len(sv) // 2] if len(sv) % 2 else round((sv[len(sv) // 2 - 1] + sv[len(sv) // 2]) / 2, 2), "max": sv[-1]}


def load_phase(name, d, minutes, prof, burst=None, failover=None):
    """Нагрузка load_ops.py в каталоге d (относительно OUT_DIR), лавина и падение лидера по ходу. Возвращает полный путь."""
    full = os.path.join(env.OUT_DIR, d)
    os.makedirs(full, exist_ok=True)
    open(os.path.join(full, ".running"), "w").close()
    smp = start(PY + [os.path.join(HERE, "sampler.py"), full, "5", os.path.basename(BIN)], os.path.join(full, "sampler.out"))
    lp = start(PY + [os.path.join(HERE, "load_ops.py"), str(prof["operators"]), str(prof["every_s"]), str(minutes), d],
               os.path.join(full, "load_ops.out"), {"RELOAD": "stream", "IDEMP": "1", "OPBASE": "0", "NOEMIT": "0"})
    t0 = time.time()
    bp = None
    side = []
    if failover:
        secs = int(minutes * 60)
        side.append(start(["bash", os.path.join(HERE, "lead_watch.sh"), os.path.join(full, "lead.jsonl"), str(secs + 30)],
                          os.path.join(full, "lead_watch.out")))
        side.append(start(["bash", os.path.join(HERE, "lead_kill2.sh"), full, str(failover["first_kill_s"]), str(failover["second_kill_s"]),
                           str(env.FIRST_NODE_PORT)],
                          os.path.join(full, "lead_kill.out")))
    storm = None
    last = -1
    while lp.poll() is None:
        el = time.time() - t0
        if burst and bp is None and el >= burst["at_min"] * 60:
            status("%s: лавина %d событий за %d с" % (name, burst["events"], burst["seconds"]))
            bp = start(PY + [os.path.join(HERE, "burst.py"), str(burst["events"]), str(burst["seconds"]), str(burst["procs"]),
                             "%s-burst" % LABEL, full], os.path.join(full, "burst.txt"))
        if failover and storm is None and el >= failover["storm_start_s"]:
            secs = max(30, int(minutes * 60 - failover["storm_start_s"] - 30))
            storm = start(PY + [os.path.join(HERE, "repeat_storm.py"), "127.0.0.1:%d" % env.PORT, str(secs),
                                str(failover["storm_threads"]), full], os.path.join(full, "storm.txt"))
        if int(el // 60) != last:
            last = int(el // 60)
            status("фаза «%s», минута %d из %s, операторов %d" % (name, last, minutes, prof["operators"]))
        if el > minutes * 60 + 600:  # зависла: сначала мягко (.stop), через 3 мин — остановить
            open(os.path.join(full, ".stop"), "w").close()
        if el > minutes * 60 + 780:
            stop_child(lp)
            break
        time.sleep(5)
    rc = wait(lp, 5)
    brc = wait(bp, 900) if bp else None
    src = wait(storm, 1800) if storm else None
    for p in side:
        wait(p, 600)
    os.remove(os.path.join(full, ".running"))
    wait(smp, 60)
    out = open(os.path.join(full, "load_ops.out"), errors="replace").read()
    if rc != 0 or not os.path.exists(os.path.join(full, "summary.json")):
        raise Prep("%s: load_ops.py не отработал (код %s): %s" % (name, rc, tail(out)))
    s = json.load(open(os.path.join(full, "summary.json")))
    s["loadavg"] = loadavg_stats(full)
    step("%s: load_ops" % name, "ok", "операторов %d, %s мин, запросов %d, 5xx и сбоев сети %d, переходов %d"
         % (prof["operators"], minutes, s["requests"], s["errors_5xx_net"], s["transitions_ok"]),
         os.path.join(full, "summary.json"))
    if bp:
        bout = open(os.path.join(full, "burst.txt"), errors="replace").read()
        if brc != 0:
            raise Prep("%s: лавина burst.py не отработала (код %s): %s" % (name, brc, tail(bout)))
        try:
            b = json.loads(bout.strip().splitlines()[-1])
            step("%s: burst" % name, "ok", "событий %d за %s с, коды %s" % (b["events"], b["real_s"], b["codes"]),
                 os.path.join(full, "burst.txt"))
        except (ValueError, IndexError, KeyError):
            raise Prep("%s: итог лавины не прочитан: %s" % (name, tail(bout)))
    elif burst:
        raise Prep("%s: лавина не запустилась — нагрузка кончилась раньше %s-й минуты" % (name, burst["at_min"]))
    if failover:
        ev = os.path.join(full, "events.log")
        txt = open(ev).read().strip() if os.path.exists(ev) else ""
        # оба лидера найдены по логам (порт не пустой) и оба действия выполнены
        kills = (bool(re.search(r"лидер 1: \S+ порт \d+", txt)) + bool(re.search(r"лидер 2 по логам: порт \d+", txt))
                 + ("остановлен" in txt) + ("готово" in txt)) // 2
        step("%s: падение лидера" % name, "ok" if kills == 2 else "error",
             (tail(txt, 4) if txt else "lead_kill2.sh ничего не записал") + ("" if kills == 2 else " — не оба падения состоялись"), ev)
        if storm is None:
            raise Prep("%s: repeat_storm.py не запустился" % name)
        sout = open(os.path.join(full, "storm.txt"), errors="replace").read()
        itog = [l for l in sout.splitlines() if l.startswith("ИТОГ")]
        state = "ok" if src == 0 and itog else "fail" if src == 1 and itog else "error"
        line = itog[-1] if itog else tail(sout, 2)
        step("%s: repeat_storm" % name, state, line, os.path.join(full, "storm.txt"))
        CHECKS.append({"phase": name, "check": "repeat_storm", "rc": src, "state": state, "line": line, "fails": [],
                       "log": os.path.join(full, "storm.txt")})
    return full, s


def main():
    global LABEL, BIN
    ap = argparse.ArgumentParser(description="Проверка выпуска на поднятом стенде (план 107)")
    ap.add_argument("--profile", choices=["short", "full"], default="short")
    ap.add_argument("--skip-failover", action="store_true", help="без фазы падения лидера")
    ap.add_argument("--label", help="метка прогона (папка итога)")
    ap.add_argument("--baseline", help="файл эталона скорости (по умолчанию baselines/<отпечаток>/<профиль>.json)")
    ap.add_argument("--save-baseline", action="store_true",
                    help="если прогон прошёл — записать его эталоном для своего отпечатка стенда и профиля")
    a = ap.parse_args()
    t_start = datetime.datetime.now()
    LABEL = a.label or "release-%s-%s" % (a.profile, t_start.strftime("%Y%m%d-%H%M"))
    BIN = env.SERVER_BIN
    if not env.DUMP:
        print("ИТОГ release_check: не состоялся — не задан IM_LOAD_DUMP (дамп imdb, из которого база откатывается до и после)")
        return 2
    if not os.path.isfile(env.DUMP):
        print("ИТОГ release_check: не состоялся — нет файла дампа IM_LOAD_DUMP=%s" % env.DUMP)
        return 2
    signal.signal(signal.SIGTERM, on_term)
    out = os.path.join(env.OUT_DIR, LABEL)
    os.makedirs(out, exist_ok=True)
    pf = os.environ.get("IM_LOAD_PROFILES") or os.path.join(HERE, "profiles.json")
    res = {"label": LABEL, "profile": a.profile, "profiles_file": pf, "started": t_start.isoformat(timespec="seconds"),
           "dump": env.DUMP, "corrupt": os.environ.get("IM_LOAD_CORRUPT") or None,
           "fake_delay_ms": float(os.environ.get("IM_LOAD_FAKE_DELAY_MS") or 0) or None,
           "save_baseline": a.save_baseline, "baseline_saved": None,
           "speed": {"state": "not_run", "text": "не проверялась: прогон не дошёл до сравнения"}}
    prof = None
    touched = False  # база или сервер уже тронуты — в конце откатить
    interrupted = False
    try:
        try:
            prof = json.load(open(os.path.expanduser(pf)))[a.profile]
            n = int(os.environ.get("IM_LOAD_NODES") or prof.get("nodes") or 5)
            fo = prof.get("failover") if not a.skip_failover else None
            res.update({"profile_values": prof, "nodes": n, "failover": bool(fo)})
            thr = json.load(open(THRESHOLDS)).get(a.profile)
            if not thr:
                raise Prep("в %s нет допусков профиля %s" % (THRESHOLDS, a.profile))
            res["thresholds"] = {k: thr[k] for k in ("tolerance", "margin_ms", "min_count")}
            if a.save_baseline and (res["fake_delay_ms"] or res["corrupt"]):
                raise Prep("--save-baseline нельзя вместе с IM_LOAD_FAKE_DELAY_MS или IM_LOAD_CORRUPT — эталон был бы испорчен")
            if a.baseline and not os.path.isfile(os.path.expanduser(a.baseline)):
                raise Prep("нет файла эталона --baseline %s" % a.baseline)
            if res["corrupt"] and res["corrupt"] not in CORRUPT_KINDS:
                raise Prep("IM_LOAD_CORRUPT=%s: знаю только %s" % (res["corrupt"], ", ".join(CORRUPT_KINDS)))
            if n > 1 and os.environ.get("CLUSTER_LB", "1") != "1":
                # lead_kill2.sh ищет лидера по логам im-server-<порт>.log с IM_LOAD_FIRST_NODE_PORT, а при CLUSTER_LB=0
                # первый процесс — на IM_LOAD_PORT и пишет im-server.log: поддержан только режим с балансировщиком
                raise Prep("CLUSTER_LB=0 не поддерживается: кластер — только с балансировщиком на IM_LOAD_PORT, процессы с "
                           "IM_LOAD_FIRST_NODE_PORT (уберите CLUSTER_LB или задайте 1)")
            if fo and n < 3:
                raise Prep("падение лидера двух узлов требует не меньше 3 процессов, задано %d" % n)
            if not os.access(BIN, os.X_OK):
                raise Prep("нет бинарника сервера IM_LOAD_SERVER_BIN=%s" % BIN)
            res["server"] = {"bin": BIN, "name": os.path.basename(BIN), "sha256": sha256(BIN)}
            free = shutil.disk_usage(out).free / 2**30
            if free < MIN_FREE_GB:
                raise Prep("на диске свободно %.1f ГБ, нужно не меньше %d" % (free, MIN_FREE_GB))
            env.psql()  # контейнер базы или строка подключения есть
            rc_, o_ = run(["bash", os.path.join(HERE, "restore_dump.sh"), "--check", env.DUMP], os.path.join(out, "dump-check.log"),
                          timeout=600)
            if rc_ != 0:
                raise Prep("дамп IM_LOAD_DUMP не читается, база не тронута: %s" % tail(o_, 1))
            status("откат базы перед прогоном")
            touched = True
            stop_server()
            step("откат базы до", "ok", restore(os.path.join(out, "restore-before.log")), env.DUMP)
            fp = res["fingerprint"] = fingerprint()
            step("отпечаток стенда", "info", "%s (база %d байт)" % (fp["key"], fp["db_bytes"]))
            bfile = os.path.abspath(os.path.expanduser(a.baseline)) if a.baseline else baseline_file(fp["key"], a.profile)
            base = None
            if os.path.isfile(bfile):
                base = json.load(open(bfile))
                why = incomparable(base, a.profile, prof, fp, n)
                res["speed"] = {"state": "incomparable", "baseline_file": bfile, "why": why,
                                "text": "несравнимо: " + "; ".join(why)} if why else \
                               {"state": "pending", "baseline_file": bfile, "text": "эталон найден, сравнение после нагрузки"}
                if why:
                    raise Prep("эталон скорости несравним: %s (%s)" % ("; ".join(why), bfile))
            elif a.save_baseline:
                res["speed"] = {"state": "no_baseline", "baseline_file": None,
                                "text": "не проверялась, эталона нет (%s); если прогон пройдёт, он станет эталоном" % bfile}
            else:
                res["speed"] = {"state": "no_baseline", "baseline_file": None, "text": "не проверялась, эталона нет (%s)" % bfile}
                raise Prep("эталона скорости нет: %s — первый прогон на этом стенде и профиле — с --save-baseline" % bfile)
            status("кластер из %d процессов" % n)
            step("сервер", "ok", cluster(n, os.path.join(out, "cluster.log"), {"IM_LOG_LEVEL": "info"}) +
                 ", порты %s" % ",".join(map(str, ports(n))), os.path.join(out, "cluster.log"))
            status("проверка операторов")
            rc, o = run(PY + [os.path.join(HERE, "opcheck.py"), "1", str(prof["operators"])], os.path.join(out, "opcheck.log"), timeout=600)
            if rc != 0:
                raise Prep("операторы load-op не готовы (opcheck.py код %d): %s" % (rc, tail(o, 2)))
            step("операторы", "ok", tail(o, 1), os.path.join(out, "opcheck.log"))
        except (Prep, OSError, KeyError, ValueError, SystemExit) as e:
            step("подготовка", "error", str(e))
            raise Prep(str(e))

        # фаза 1: нагрузка с лавиной — скорость и правильность
        d1, s1 = load_phase("нагрузка", os.path.join(LABEL, "load"), prof["load_min"], prof, burst=prof.get("burst"))
        res["load"] = {"dir": d1, "operators": prof["operators"], "minutes": prof["load_min"], "requests": s1["requests"],
                       "errors_5xx_net": s1["errors_5xx_net"], "transitions_ok": s1["transitions_ok"],
                       "ops": {k: {"n": v["n"], "p50": v["p50"], "p95": v["p95"]} for k, v in s1["ops"].items()},
                       "loadavg": s1["loadavg"]}
        if res["corrupt"]:
            status("порча базы %s" % res["corrupt"])
            res["corrupt_detail"] = corrupt(res["corrupt"], d1)
            step("порча базы (проверка сверок)", "info", res["corrupt_detail"])
        check("нагрузка", "verify_ops", ["verify_ops.py", d1], os.path.join(out, "verify_ops-load.log"))
        check("нагрузка", "stream_stats", ["stream_stats.py", d1], os.path.join(out, "stream_stats-load.log"))
        if prof.get("burst"):
            check("нагрузка", "burst_stats", ["burst_stats.py", d1], os.path.join(out, "burst_stats-load.log"))
        check("нагрузка", "nodes_check", ["nodes_check.py"] + [str(p) for p in ports(n)], os.path.join(out, "nodes_check-load.log"))
        lat = {}
        try:
            lat["stream_p95_ms"] = json.load(open(os.path.join(d1, "stream.json")))["lat_ms"]["p95"]
        except (OSError, ValueError, KeyError):
            lat["stream_p95_ms"] = None
        try:
            lat["burst_p95_ms"] = json.load(open(os.path.join(d1, "bursts.json")))[0]["lat_ms"][1]
        except (OSError, ValueError, KeyError, IndexError):
            lat["burst_p95_ms"] = None
        res["load"]["event_latency"] = lat
        if base is None:
            step("скорость", "info", res["speed"]["text"])
        else:
            st, rows, skipped = compare(res["load"], base, thr)
            bad = [r for r in rows if r["state"] != "ok"]
            res["speed"] = {"state": st, "baseline_file": bfile, "rows": rows, "skipped": skipped,
                            "baseline": {k: base.get(k) for k in ("label", "date", "server")},
                            "text": "сравнено %d, хуже порога %d, сравнить нельзя (нет данных или замеров мало) %d" % (
                                len(rows), sum(r["state"] == "fail" for r in rows), sum(r["state"] == "error" for r in rows))}
            step("скорость", st, res["speed"]["text"] + "".join(
                "; %s %s > %s" % (r["what"], r["cur"], r["limit"]) if r["state"] == "fail" else "; %s — %s" % (r["what"], r.get("note", "нет данных"))
                for r in bad[:5]) + ("; …" if len(bad) > 5 else ""), bfile)

        # фаза 2: падение лидера с повторами ключей — только правильность
        if fo:
            d2, s2 = load_phase("падение", os.path.join(LABEL, "failover"), fo["load_min"], prof, failover=fo)
            res["failover_run"] = {"dir": d2, "requests": s2["requests"], "errors_5xx_net": s2["errors_5xx_net"],
                                   "transitions_ok": s2["transitions_ok"]}
            check("падение", "verify_ops", ["verify_ops.py", d2, "--failover"], os.path.join(out, "verify_ops-failover.log"))
            check("падение", "stream_stats", ["stream_stats.py", d2], os.path.join(out, "stream_stats-failover.log"))
            alive = [p for p in ports(n) if port_open(p)]
            check("падение", "nodes_check", ["nodes_check.py"] + [str(p) for p in alive], os.path.join(out, "nodes_check-failover.log"))
        elif prof.get("failover"):
            step("падение лидера", "skip", "пропущено флагом --skip-failover")
    except Prep as e:
        if not STEPS or STEPS[-1]["state"] != "error":
            step("прогон", "error", str(e))
    except KeyboardInterrupt:
        interrupted = True
        step("прогон", "error", "прерван (Ctrl-C или SIGTERM)")
    except Exception as e:  # сбой самого скрипта — тоже «не состоялся», но база откатывается
        import traceback
        traceback.print_exc()
        step("прогон", "error", "сбой release_check.py: %r" % e)
    finally:
        # уборка: сигналы не действуют (наследуются и откатом базы) — иначе второй Ctrl-C оставит стенд без базы и сервера
        signal.signal(signal.SIGINT, signal.SIG_IGN)
        signal.signal(signal.SIGTERM, signal.SIG_IGN)
        for p in list(CHILDREN):
            try:
                stop_child(p)
            except BaseException as e:
                print("не удалось остановить процесс %s: %r" % (p.pid, e), flush=True)
        if touched:
            try:
                status("откат базы после прогона")
                stop_server()
                step("откат базы после", "ok", restore(os.path.join(out, "restore-after.log")), env.DUMP)
                status("сервер — один процесс")
                step("сервер после", "ok", cluster(1, os.path.join(out, "cluster-after.log")), os.path.join(out, "cluster-after.log"))
            except BaseException as e:
                step("возврат стенда", "error", "база или сервер не возвращены: %s — вернуть руками: restore_dump.sh <дамп>, "
                     "run-im-cluster.sh <бинарник> 1" % e)
    fails = [s for s in STEPS if s["state"] == "fail"]
    errors = [s for s in STEPS if s["state"] == "error"]
    code = 1 if fails else 2 if errors else 0
    if a.save_baseline:
        if code == 0 and res.get("load") and res.get("fingerprint"):
            res["baseline_saved"] = baseline_file(res["fingerprint"]["key"], a.profile)
        else:
            res["baseline_not_saved"] = "эталон не записан: прогон не прошёл (код %d)" % code
    res.update({"finished": datetime.datetime.now().isoformat(timespec="seconds"), "exit_code": code,
                "verdict": {0: "прошло", 1: "не прошло", 2: "не состоялся"}[code], "interrupted": interrupted,
                "checks": CHECKS, "steps": STEPS})
    if res["baseline_saved"]:
        try:
            save_baseline(res, res["baseline_saved"])
        except (OSError, KeyError, TypeError) as e:
            res["baseline_saved"] = None
            res["baseline_not_saved"] = "эталон не записан: %r" % e
            res.update({"exit_code": 2, "verdict": "не состоялся"})
            code = 2
    json.dump(res, open(os.path.join(out, "result.json"), "w"), ensure_ascii=False, indent=1)
    write_report(res, out)
    status("готово: %s, код %d, %s" % (res["verdict"], code, os.path.join(out, "report.md")))
    print("ИТОГ release_check: %s (код %d) — %s" % (res["verdict"], code, os.path.join(out, "report.md")))
    return code


def speed_section(res):
    """Раздел «Скорость» отчёта: эталон, допуски, таблица «действие / эталон / сейчас / порог / итог»."""
    sp = res.get("speed") or {}
    mark = {"ok": "прошло", "fail": "НЕ ПРОШЛО", "error": "сравнить нельзя"}
    head = {"ok": "не хуже эталона", "fail": "НЕ ПРОШЛО — хуже эталона больше допуска", "error": "не проверена — нет данных или действие почти перестало выполняться",
            "incomparable": "несравнимо", "no_baseline": "не проверялась, эталона нет", "pending": "не проверялась",
            "not_run": "не проверялась"}
    L = ["", "## Скорость", "", "**%s.** %s." % (head.get(sp.get("state"), sp.get("state")), sp.get("text"))]
    thr = res.get("thresholds")
    if thr:
        L.append("Порог: p95 сейчас ≤ p95 эталона × (1 + %s) + %s мс; действие сравнивается, если замеров не меньше %s "
                 "и в эталоне, и сейчас; задержка события — всегда (thresholds.json, профиль %s). Действие, у которого в "
                 "эталоне замеров не меньше %s, а сейчас меньше %s, — «сравнить нельзя: замеров мало» (код 2)."
                 % (thr["tolerance"], thr["margin_ms"], thr["min_count"], res["profile"], 2 * thr["min_count"], thr["min_count"]))
    if sp.get("baseline_file"):
        b = sp.get("baseline") or {}
        srv = b.get("server") or {}
        L.append("Эталон: `%s`%s." % (sp["baseline_file"], ", прогон %s от %s, сервер `%s` (sha256 %s…)" % (
            b.get("label"), b.get("date"), srv.get("name"), (srv.get("sha256") or "")[:12]) if b else ""))
    if sp.get("rows"):
        L += ["", "| Действие | Эталон p95, мс (замеров) | Сейчас p95, мс (замеров) | Порог, мс | Итог |", "|---|---|---|---|---|"]
        for r in sp["rows"]:
            v_ = lambda v: "—" if v is None else v
            n = lambda v, k: "%s (%s)" % (v_(v), r[k]) if k in r else "%s" % v_(v)
            L.append("| %s | %s | %s | %s | %s |" % (r["what"], n(r["base"], "base_n"), n(r["cur"], "cur_n"), v_(r["limit"]),
                                                     r.get("note") or mark[r["state"]]))
    if sp.get("skipped"):
        L += ["", "Не сравнивались (замеров меньше порога; эталон/сейчас): %s." % ", ".join(sp["skipped"])]
    if res.get("baseline_saved"):
        L += ["", "Эталон записан: `%s`." % res["baseline_saved"]]
    elif res.get("baseline_not_saved"):
        L += ["", res["baseline_not_saved"] + "."]
    return L


def write_report(res, out):
    mark = {"ok": "прошло", "fail": "НЕ ПРОШЛО", "error": "не проверено / сбой", "skip": "пропущено", "info": "—"}
    L = ["# Проверка выпуска %s" % res["label"], ""]
    why = {0: "все сверки прошли, скорость не хуже эталона" if (res.get("speed") or {}).get("state") == "ok"
              else "все сверки прошли; скорость — %s" % (res.get("speed") or {}).get("text"),
           1: "сверка нашла нарушение или скорость хуже эталона больше допуска (нарушение сильнее ошибки: 1, даже если "
              "другая проверка не смогла проверить)",
           2: "прогон не состоялся, сверка не смогла проверить, эталон несравним или эталона нет"}
    L.append("**Итог: %s** (код %d) — %s." % (res["verdict"], res["exit_code"], why[res["exit_code"]]))
    bad = [s for s in res["steps"] if s["state"] in ("fail", "error")]
    for s in bad:
        L.append("- %s: %s — %s" % (s["step"], mark[s["state"]], s["detail"]))
    L.append("")
    if res.get("corrupt"):
        L += ["> Включена порча базы для проверки сверок: IM_LOAD_CORRUPT=%s. %s" % (res["corrupt"], res.get("corrupt_detail") or "Порча не применена."),
              "> Это не настоящий прогон выпуска: нарушение подстроено нарочно.", ""]
    if res.get("fake_delay_ms"):
        L += ["> Включена искусственная задержка IM_LOAD_FAKE_DELAY_MS=%g: к замеру каждого запроса оператора прибавлено "
              "%g мс. Это проверка порога скорости, не настоящий прогон выпуска." % (res["fake_delay_ms"], res["fake_delay_ms"]), ""]
    pv = res.get("profile_values") or {}
    srv = res.get("server") or {}
    L.append("Профиль `%s` (%s): операторов %s, нагрузка %s мин, лавина %s, процессов сервера %s, падение лидера — %s. "
             "Сервер `%s` (sha256 %s…). Начало %s, конец %s." % (
                 res["profile"], res["profiles_file"], pv.get("operators"), pv.get("load_min"),
                 ("%(events)s событий за %(seconds)s с на %(at_min)s-й минуте" % pv["burst"]) if pv.get("burst") else "нет",
                 res.get("nodes"), "да" if res.get("failover") else "нет", srv.get("name"), (srv.get("sha256") or "")[:12],
                 res["started"], res["finished"]))
    fp = res.get("fingerprint")
    if fp:
        L.append("Отпечаток стенда `%s`: ядер %s, памяти %s ГиБ, PostgreSQL %s, база %s ГиБ (%s байт после отката)." % (
            fp["key"], fp["cores"], fp["memory_gb"], fp["postgres"], fp["db_gb"], fp["db_bytes"]))
    L += ["", "| Шаг | Итог | Подробности | Файл |", "|---|---|---|---|"]
    for s in res["steps"]:
        L.append("| %s | %s | %s | %s |" % (s["step"], mark[s["state"]], s["detail"].replace("|", "/").replace("\n", " "),
                                           s["path"] and "`%s`" % s["path"]))
    L += speed_section(res)
    ld = res.get("load")
    if ld:
        L += ["", "Все замеры фазы нагрузки (до падения узла), мс:", "",
              "| Действие | Число | p50 | p95 |", "|---|---|---|---|"]
        for k, v in ld["ops"].items():
            L.append("| %s | %d | %s | %s |" % (k, v["n"], v["p50"], v["p95"]))
        el = ld.get("event_latency") or {}
        L.append("")
        L.append("Задержка события до оператора, p95: фон %s мс, лавина %s мс." % (el.get("stream_p95_ms"), el.get("burst_p95_ms")))
    L += ["", "Сырые данные: `%s`." % out]
    open(os.path.join(out, "report.md"), "w").write("\n".join(L) + "\n")


LABEL = ""
BIN = ""

if __name__ == "__main__":
    sys.exit(main())
