#!/usr/bin/env python3
"""Проверка load-op-NN: вход, agent-state ready, права сессии, сколько инцидентов видно в очереди. python3 -I opcheck.py [с] [по]
Код выхода: 0 — все операторы в порядке, 1 — есть плохие. Последняя строка — «ИТОГ opcheck: …»."""
import json, os, ssl, sys, urllib.request, urllib.error
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import standenv as env
CLOUD="https://"+env.HOST; API=CLOUD+env.API_BASE
CTX=env.ssl_context()
def call(m,url,b=None,t=None):
    r=urllib.request.Request(url,data=json.dumps(b).encode() if b is not None else None,method=m); r.add_header("Content-Type","application/json")
    if t: r.add_header("Authorization","Bearer "+t)
    try:
        with urllib.request.urlopen(r,context=CTX,timeout=30) as x: raw=x.read(); return x.status,(json.loads(raw) if raw else None)
    except urllib.error.HTTPError as e: return e.code,e.read()[:200]
a=int(sys.argv[1]) if len(sys.argv)>1 else 1; b=int(sys.argv[2]) if len(sys.argv)>2 else a
bad=0
for i in range(a,b+1):
    em=env.op_email(i)
    c,j=call("POST",CLOUD+"/api/v3/ac-backend/users/login",{"email":em,"password":env.op_pass()})
    if c!=200: print(em,"вход",c,j); bad+=1; continue
    t=j["accessToken"]
    c1,_=call("PUT",API+"/operator/session/agent-state",{"agentState":"ready"},t)
    c2,s=call("GET",API+"/operator/session",t=t)
    c3,q=call("GET",API+"/operator/incidents?filter=open&pageSize=5",t=t)
    st=(s or {}).get("agentState") if c2==200 else None
    tot=(q or {}).get("total") if c3==200 and isinstance(q,dict) else q
    ok=c1==200 and st=="ready" and c3==200
    bad+= not ok
    print(em,"ready" if st=="ready" else ("agent-state %s/%s"%(c1,st)),"perms",len((s or {}).get("permissions",[])) if c2==200 else c2,"очередь",c3,"total",tot, "" if ok else "ПЛОХО")
n=b-a+1
print("плохих:",bad)
print("ИТОГ opcheck: "+("прошло (плохих 0 из %d)"%n if not bad else "не прошло (плохих %d из %d)"%(bad,n)))
sys.exit(1 if bad else 0)
