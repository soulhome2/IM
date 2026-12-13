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
Код выхода: 0 — все сверки прошли; 1 — сверка нашла нарушение (потери, двойные действия, событие не дошло);
2 — прогон не состоялся (нет IM_LOAD_DUMP, стенд недоступен, ошибка подготовки, сверка не смогла проверить, сбой).
Пороги скорости (--baseline, --save-baseline) — задача 5 плана 107, пока флаги только принимаются.
Нарушение сильнее ошибки: если одна сверка нашла нарушение (1), а другая не смогла проверить (2), итог — 1.
Во время отката базы и возврата сервера в конце Ctrl-C и SIGTERM не действуют — стенд не остаётся без базы.
IM_LOAD_CORRUPT=dup_action|drop_event|drop_burst_event — только для проверки самих сверок: портит базу после нагрузки
(см. corrupt())."""
import argparse, datetime, hashlib, json, os, re, shutil, signal, socket, subprocess, sys, time, uuid
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import standenv as env

HERE = env.HERE
PY = [sys.executable or "python3", "-I"]
MIN_FREE_GB = 5
CORRUPT_KINDS = ("dup_action", "drop_event", "drop_burst_event")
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
    base = env.FIRST_NODE_PORT if os.environ.get("CLUSTER_LB", "1") == "1" else env.PORT
    return list(range(base, base + n))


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
        side.append(start(["bash", os.path.join(HERE, "lead_kill2.sh"), full, str(failover["first_kill_s"]), str(failover["second_kill_s"])],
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
    ap.add_argument("--baseline", help="эталон скорости — задача 5, пока не сравнивается")
    ap.add_argument("--save-baseline", action="store_true", help="сохранить эталон — задача 5, пока не делается")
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
           "baseline": "сравнение скорости — задача 5, пока не сделано" if (a.baseline or a.save_baseline) else None}
    prof = None
    touched = False  # база или сервер уже тронуты — в конце откатить
    interrupted = False
    try:
        try:
            prof = json.load(open(os.path.expanduser(pf)))[a.profile]
            n = int(os.environ.get("IM_LOAD_NODES") or prof.get("nodes") or 5)
            fo = prof.get("failover") if not a.skip_failover else None
            res.update({"profile_values": prof, "nodes": n, "failover": bool(fo)})
            if res["corrupt"] and res["corrupt"] not in CORRUPT_KINDS:
                raise Prep("IM_LOAD_CORRUPT=%s: знаю только %s" % (res["corrupt"], ", ".join(CORRUPT_KINDS)))
            if fo and n < 3:
                raise Prep("падение лидера двух узлов требует не меньше 3 процессов, задано %d" % n)
            if not os.access(BIN, os.X_OK):
                raise Prep("нет бинарника сервера IM_LOAD_SERVER_BIN=%s" % BIN)
            res["server"] = {"bin": BIN, "name": os.path.basename(BIN), "sha256": sha256(BIN)}
            free = shutil.disk_usage(out).free / 2**30
            if free < MIN_FREE_GB:
                raise Prep("на диске свободно %.1f ГБ, нужно не меньше %d" % (free, MIN_FREE_GB))
            env.psql()  # контейнер базы или строка подключения есть
            status("откат базы перед прогоном")
            touched = True
            stop_server()
            step("откат базы до", "ok", restore(os.path.join(out, "restore-before.log")), env.DUMP)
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
    res.update({"finished": datetime.datetime.now().isoformat(timespec="seconds"), "exit_code": code,
                "verdict": {0: "прошло", 1: "не прошло", 2: "не состоялся"}[code], "interrupted": interrupted,
                "checks": CHECKS, "steps": STEPS})
    json.dump(res, open(os.path.join(out, "result.json"), "w"), ensure_ascii=False, indent=1)
    write_report(res, out)
    status("готово: %s, код %d, %s" % (res["verdict"], code, os.path.join(out, "report.md")))
    print("ИТОГ release_check: %s (код %d) — %s" % (res["verdict"], code, os.path.join(out, "report.md")))
    return code


def write_report(res, out):
    mark = {"ok": "прошло", "fail": "НЕ ПРОШЛО", "error": "не проверено / сбой", "skip": "пропущено", "info": "—"}
    L = ["# Проверка выпуска %s" % res["label"], ""]
    why = {0: "все сверки прошли", 1: "сверка нашла нарушение (нарушение сильнее ошибки: 1, даже если другая сверка не смогла проверить)",
           2: "прогон не состоялся или сверка не смогла проверить"}
    L.append("**Итог: %s** (код %d) — %s." % (res["verdict"], res["exit_code"], why[res["exit_code"]]))
    bad = [s for s in res["steps"] if s["state"] in ("fail", "error")]
    for s in bad:
        L.append("- %s: %s — %s" % (s["step"], mark[s["state"]], s["detail"]))
    L.append("")
    if res.get("corrupt"):
        L += ["> Включена порча базы для проверки сверок: IM_LOAD_CORRUPT=%s. %s" % (res["corrupt"], res.get("corrupt_detail") or "Порча не применена."),
              "> Это не настоящий прогон выпуска: нарушение подстроено нарочно.", ""]
    pv = res.get("profile_values") or {}
    srv = res.get("server") or {}
    L.append("Профиль `%s` (%s): операторов %s, нагрузка %s мин, лавина %s, процессов сервера %s, падение лидера — %s. "
             "Сервер `%s` (sha256 %s…). Начало %s, конец %s." % (
                 res["profile"], res["profiles_file"], pv.get("operators"), pv.get("load_min"),
                 ("%(events)s событий за %(seconds)s с на %(at_min)s-й минуте" % pv["burst"]) if pv.get("burst") else "нет",
                 res.get("nodes"), "да" if res.get("failover") else "нет", srv.get("name"), (srv.get("sha256") or "")[:12],
                 res["started"], res["finished"]))
    if res.get("baseline"):
        L.append("Сравнение скорости с эталоном: %s." % res["baseline"])
    L += ["", "| Шаг | Итог | Подробности | Файл |", "|---|---|---|---|"]
    for s in res["steps"]:
        L.append("| %s | %s | %s | %s |" % (s["step"], mark[s["state"]], s["detail"].replace("|", "/").replace("\n", " "),
                                           s["path"] and "`%s`" % s["path"]))
    ld = res.get("load")
    if ld:
        L += ["", "Скорость фазы нагрузки (до падения узла), мс — для сравнения с эталоном в задаче 5:", "",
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
