#!/usr/bin/env python3
"""План 99, 7б: после прогона — на каждом узле напрямую: «Состояние системы» (расхождения среза, индексы) и счётчики test@ и load-op-01.
  python3 -I nodes_check.py <порт> [<порт> …]
Код выхода: 0 — все узлы ответили 200, расхождений среза нет, версия машины одна; 1 — проверка не прошла; 2 — не смогли проверить
(нет портов, нет входа). Последняя строка — «ИТОГ nodes_check: …»."""
import sys, json
sys.argv = [sys.argv[0], "0", "0", "/tmp/x", "только=none"] + sys.argv[1:]
ports = [int(p) for p in sys.argv[5:]]
if not ports:
    print("ИТОГ nodes_check: не проверено (не заданы порты узлов)"); sys.exit(2)
src = open(__file__.replace("nodes_check.py", "cross_node.py")).read().split("ADMIN = cloud_login")[0]
exec(src)
ADMIN = cloud_login(env.ADMIN_EMAIL, test_pass()); OP = cloud_login(env.op_email(1), env.op_pass())
bad = []; versions = set()
for p in ports:
    n = Node(p, str(p))
    c, st, ms, _ = n.call("GET", "/operator/admin/system-status", ADMIN)
    srv = (st or {}).get("server", {}); db = (st or {}).get("database", {})
    print(p, "status", c, "liveSliceMismatches", srv.get("liveSliceMismatches"), "workflowVersion", srv.get("workflowVersion"),
          "counters test@", counters(n, ADMIN), "load-op-01", counters(n, OP))
    if c != 200:
        bad.append("узел %d: статус %s" % (p, c))
    if srv.get("liveSliceMismatches"):
        bad.append("узел %d: расхождений среза %s" % (p, srv.get("liveSliceMismatches")))
    versions.add(srv.get("workflowVersion"))
if len(versions) > 1:
    bad.append("версии машины разные: %s" % sorted(map(str, versions)))
print("ИТОГ nodes_check: " + ("прошло (узлов %d, FAIL 0)" % len(ports) if not bad else "не прошло (%s)" % "; ".join(bad)))
sys.exit(1 if bad else 0)
