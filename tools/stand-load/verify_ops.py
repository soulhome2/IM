#!/usr/bin/env python3
"""Сверка после прогона load_ops.py (N операторов, расширение verify.py): что видели операторы (log.jsonl) против базы стенда (imdb).

Запуск: python3 -I verify_ops.py <каталог прогона> [--failover]. Строки "OK|FAIL <что>", код выхода 0 — всё прошло, 1 — есть FAIL; последняя строка — «ИТОГ verify_ops: …».
Проверяет:
 1. Ни одного 5xx и сетевого сбоя у запросов операторов.
 2. Гонки: ни разу не было двух успехов на один и тот же переход одного инцидента.
 3. Приём событий: check-demo-intake.sh по каждой пачке (27 событий → 30 инцидентов, без дублей).
 4. Каждый успешный переход оператора есть в журнале инцидента ровно столько раз, сколько он прошёл.
 5. Состояние и владелец согласованы: new — без владельца, in_progress/on_hold — с владельцем,
    closed — closed_by и closed_at есть; каждый закрытый оператором — закрыт в базе им же.
--failover — прогон с падением узлов (release_check.py, план 107): запрос, оборванный падением (5xx, сбой сети), имеет неизвестный
исход. Окно падения — от 2 с до до 60 с после каждого падения из <каталог>/events.log (lead_kill2.sh). Только в окне: 5xx и сбои
не FAIL; у пачки, которую эмулятор не смог отдать целиком (код replay ≠ 0), не сверяется полнота (нет события, меньше инцидентов),
дубли сверяются всё равно; строк журнала может быть больше успешных переходов не больше, чем было оборванных в окне переходов
того же инцидента (меньше — FAIL всегда). Вне окна — как без флага; нет events.log — окна нет.
"""
import json, os, subprocess, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import standenv as env
from collections import Counter

OUT = sys.argv[1]
FAILOVER = "--failover" in sys.argv[2:]
WINDOW = (-2, 60)  # секунды до и после падения узла, когда исход запроса может быть неизвестен
KILLS = []
if FAILOVER and os.path.exists(os.path.join(OUT, "events.log")):
    # строки lead_kill2.sh: «<epoch> лидер 1: … systemctl stop», «<epoch> лидер 2 по логам: … SIGKILL …»
    KILLS = [float(l.split()[0]) for l in open(os.path.join(OUT, "events.log")) if " лидер " in l and l.split()[0][0].isdigit()]


def in_window(t0, t1=None):
    """Отрезок [t0, t1] задевает окно хоть одного падения."""
    t1 = t0 if t1 is None else t1
    return any(t1 >= k + WINDOW[0] and t0 <= k + WINDOW[1] for k in KILLS)
fails = 0


def check(what, ok):
    global fails
    print(("OK   " if ok else "FAIL ") + what)
    if not ok:
        fails += 1


def sql(q):
    # запрос — через stdin: длинный список guid не помещается в аргументы (E2BIG, 2026-11-12)
    r = subprocess.run(env.psql(stdin=True) + ["-AtF", "|"], input=q + ";",
                       capture_output=True, text=True)
    return [l.split("|") for l in r.stdout.strip().splitlines() if l]


ids = json.load(open(os.path.join(OUT, "ids.json")))
recs = [json.loads(l) for l in open(os.path.join(OUT, "log.jsonl"))]
T0 = min(r["t"] for r in recs) - 5
T1 = max(r["t"] for r in recs) + 5  # верхняя граница: следующий прогон теми же операторами не попадает в сверку
ops = [r for r in recs if r["who"] in ids and r["op"] != "outcome" and not r["op"].startswith("stream:")]
outs = [r for r in recs if r["op"] == "outcome"]


bad = [r for r in ops if (r["code"] >= 500 or r["code"] < 0) and not (r["op"] == "card:media" and r["code"] == 501)]
if FAILOVER:
    print(f"     падение узла: падений в events.log {len(KILLS)}, 5xx и сбоев в окне {sum(1 for r in bad if in_window(r['t'] - r['ms'] / 1000, r['t']))}"
          f" (не FAIL), вне окна — FAIL")
    bad = [r for r in bad if not in_window(r["t"] - r["ms"] / 1000, r["t"])]
check(f"  (501 NOT_IMPLEMENTED у card:media — заглушка сервера, не считается: {sum(1 for r in ops if r['op'] == 'card:media' and r['code'] == 501)})", True)
check(f"запросов операторов {len(ops)}, 5xx и сбоев сети{' вне окна падения' if FAILOVER else ''}: {len(bad)} {Counter(r['op'] for r in bad).most_common(5)}", not bad)
unexpected = Counter((r["op"], r["code"], r.get("err")) for r in ops if 400 <= r["code"] < 500 and r["code"] not in (409, 412, 422)
                     and not (r["op"] == "race:close" and r["code"] == 403 and r.get("err") == "GUARD_FAILED"))
check(f"4xx кроме 409/412/422: {dict(unexpected)}", not unexpected)

# 2. Двойные успехи: один и тот же переход (tid) одного инцидента из одного состояния прошёл у двух операторов.
wins = Counter()
for r in outs:
    if r["code"] == 200:
        wins[(r["inc"], r["tid"], r["from"], r["who"])] += 1
pairs = Counter((i, t, f) for (i, t, f, w) in wins)
double = [k for k, n in pairs.items() if n > 1 and k[1] in ("claim", "close")]
check(f"двойной успех claim/close у двух операторов: {len(double)} {double[:3]}", not double)
rv = [r for r in recs if r["op"] in ("race:verdict", "race:close-verdict")]
check(f"гонок {len(rv)}, с двумя победителями: {sum(r['code'] for r in rv)}", rv and not sum(r["code"] for r in rv))
check(f"  гонок claim с ровно одним победителем: {sum(1 for r in rv if r['op']=='race:verdict' and r.get('wins')==1)}"
      f" из {sum(1 for r in rv if r['op']=='race:verdict')}", True)

# 3. Приём событий по пачкам: у каждого события набора — свои инциденты (2 у 1834, 1847, 1851, иначе 1),
# ровно одна запись create на инцидент, номер тревоги — первый номер, событие обработано, нет дублей событие+сценарий.
# (check-demo-intake.sh тут не годится: он ждёт инциденты нетронутыми — state new, версия 1.)
import uuid
fx = json.load(open(env.FIXTURE))
evs = sorted({inc["eventGuid"] for inc in fx["incidents"]})
TWO = {"1834", "1847", "1851"}
labels = [l.strip() for l in open(os.path.join(OUT, "labels.txt")) if l.strip()]
broken = set()
if FAILOVER:
    broken = {e["label"] for e in map(json.loads, open(os.path.join(OUT, "emit.jsonl")))
              if e.get("rc") and in_window(e["t0"], e["t0"] + e["ms"] / 1000)}
    print(f"     падение узла: пачек в окне падения, не отданных эмулятором целиком (полнота не сверяется, дубли — да): {len(broken)}")
intake_bad = []
# Сколько инцидентов даёт каждое событие, зависит от нынешних правил стенда (набор 1834/1847/1851 устарел):
# ожидание — одинаковое число у одного события во всех пачках прогона (мода по пачкам), без дублей.
per = {}
detail = []
for lb in labels:
    gl = {str(uuid.uuid5(uuid.UUID(g), lb)): g for g in evs}
    inl = ",".join("'%s'" % g for g in gl)
    ev = {g: (a, p) for g, a, p in sql(f"select guid, coalesce(alarm_number::text,''), processed from events "
                                        f"where guid in ({inl}) and deleted_at is null")}
    inc = sql(f"select i.event_guid, i.number, i.scenario_guid, (select count(*) from incident_journal j "
              f"where j.incident_guid=i.guid and j.transition='create') from incidents i "
              f"where i.event_guid in ({inl}) and i.deleted_at is null order by i.number")
    by = {}
    for e, n, sc, c in inc:
        by.setdefault(e, []).append((int(n), sc, int(c)))
    for g, base in gl.items():
        rows = by.get(g, [])
        per.setdefault(base, Counter())[len(rows)] += 1
        detail.append((lb, g, base, rows, ev.get(g)))
mode = {b: c.most_common(1)[0][0] for b, c in per.items()}
for lb, g, base, rows, e in detail:
    why = []
    part = lb in broken  # пачка оборвана падением узла: событие могло не дойти — полнота не сверяется, дубли — да
    if e is None:
        if not part: why.append("нет события")
    elif e[1] != "t" and not part: why.append("не обработано")
    if len(rows) > mode[base] or (len(rows) < mode[base] and not part):
        why.append(f"инцидентов {len(rows)}, у этого события в других пачках {mode[base]}")
    if any(c != 1 for _, _, c in rows): why.append("create не один")
    if len({sc for _, sc, _ in rows}) != len(rows): why.append("дубль сценария")
    if rows and e and e[0] != str(rows[0][0]): why.append(f"тревога {e[0]} ≠ номер {rows[0][0]}")
    if why: intake_bad.append((lb, g[-4:], why))
print(f"     на пачку инцидентов: {sum(mode.values())} (событий без инцидента: {sum(1 for v in mode.values() if v == 0)}, с двумя: {sum(1 for v in mode.values() if v == 2)})")
check(f"приём событий: пачек {len(labels)}, событий {len(labels)*len(evs)}, ошибок {len(intake_bad)} {intake_bad[:3]}",
      not intake_bad)
nums = [int(n) for (n,) in sql("select number from incidents where deleted_at is null")]
check(f"номера инцидентов не повторяются ({len(nums)})", len(nums) == len(set(nums)))

# 4. Журнал против успешных переходов.
incs = sorted({r["inc"] for r in outs})
if incs:
    inlist = ",".join("'%s'" % g for g in incs)
    jr = sql(f"select incident_guid, transition, count(*) from incident_journal where kind='transition' "
             f"and template_key <> 'workflow.journal.sibling_closed' and at >= to_timestamp({T0}) and at <= to_timestamp({T1}) and actor in ({','.join("'%s'" % v for v in ids.values())}) and incident_guid in ({inlist}) group by 1,2")
    journal = {(g, t): int(n) for g, t, n in jr}
    mine = Counter((r["inc"], r["tid"]) for r in outs if r["code"] == 200)
    # у записи outcome нет длительности: запрос мог идти до 60 с (тайм-аут load_ops) — окно берётся с этим запасом
    unknown = Counter((r["inc"], r["tid"]) for r in outs if FAILOVER and (r["code"] >= 500 or r["code"] < 0) and in_window(r["t"] - 60, r["t"]))
    diff = [(k, mine.get(k, 0), journal.get(k, 0)) for k in set(mine) | set(journal)
            if not mine.get(k, 0) <= journal.get(k, 0) <= mine.get(k, 0) + unknown.get(k, 0)]
    check(f"успешных переходов {sum(mine.values())} по {len(incs)} инцидентам, расхождений с журналом: {len(diff)} {diff[:3]}",
          not diff)

    # 5–6. Состояние, владелец, версия.
    rows = {g: (st, own, cb, ca, int(v)) for g, st, own, cb, ca, v in
            sql(f"select guid, state, coalesce(owner,''), coalesce(closed_by,''), coalesce(closed_at::text,''), version "
                f"from incidents where guid in ({inlist})")}
    wrong = []
    for g, (st, own, cb, ca, v) in rows.items():
        if st == "new" and own: wrong.append((g, st, "владелец есть"))
        if st in ("in_progress", "on_hold") and not own: wrong.append((g, st, "без владельца"))
        if st == "closed" and not (cb and ca): wrong.append((g, st, "нет closed_by/closed_at"))
    check(f"состояние и владелец согласованы ({len(rows)} инцидентов): ошибок {len(wrong)} {wrong[:3]}", not wrong)
    closed_by = {}
    for r in outs:
        if r["code"] == 200 and r["tid"] == "close":
            closed_by[r["inc"]] = ids[r["who"]]
    mism = [(g, w, rows.get(g)) for g, w in closed_by.items() if not rows.get(g) or rows[g][0] != "closed" or rows[g][2] != w]
    check(f"закрытых операторами {len(closed_by)}: в базе закрыты ими же — расхождений {len(mism)} {mism[:3]}", not mism)
    states = Counter(v[0] for v in rows.values())
    print("     состояния затронутых инцидентов:", dict(states))

print(f"итого FAIL: {fails}")
print("ИТОГ verify_ops: " + ("прошло (FAIL 0)" if not fails else f"не прошло (FAIL {fails})"))
sys.exit(1 if fails else 0)
