#!/bin/bash
# План 99, этап 2: прогон на 5 процессах. run_5node.sh <метка> <бинарник> <минут> <режим: plain | fall>
# База — из дампа IM_LOAD_DUMP (не задан — дамп этапа 2 плана 99 в папке стенда).
# fall: ещё lead_watch, lead_kill2 (штатный stop лидера на 4-й минуте, через 150 с SIGKILL нового лидера) и repeat_storm (повторы ключей).
set -u
export IM_LOG_LEVEL=info
. "$(dirname "$(readlink -f "$0")")/standenv.sh"
TAG=$1; BIN=$2; MIN=$3; MODE=$4
S=$IM_LOAD_STAND_DIR; L=$IM_LOAD_SCRIPTS; OD=$IM_LOAD_OUT_DIR; O=$OD/$TAG; mkdir -p $O
PORTS=$(seq $IM_LOAD_FIRST_NODE_PORT $((IM_LOAD_FIRST_NODE_PORT+4)))
cd $S
systemctl --user stop im-stand-server im-stand-server-{0..9} 2>/dev/null; ./run-im-balancer.sh stop 2>/dev/null
bash $L/plan90G/restore_dump.sh "${IM_LOAD_DUMP:-backup/imdb-before-p99-stage2-2026-11-22.dump}" 2>&1 | tail -1
for p in $PORTS; do : > im-server-$p.log; done
./run-im-cluster.sh $BIN 5 2>&1 | tail -1
sleep 25
cd $L
if [ $MODE = fall ]; then
  bash lead_watch.sh $O/lead.jsonl $((MIN*60+30)) &
  bash lead_kill2.sh $O 240 150 &
  ( sleep 60; python3 -I repeat_storm.py 127.0.0.1:$IM_LOAD_PORT $(( (MIN-2)*60 )) 8 $O > $O/storm.txt 2>&1 ) &
fi
IDEMP=1 BURSTMIN=10 STEPMIN=$MIN SRVPAT=$BIN bash run_p99.sh $TAG
wait
for p in $PORTS; do cp $S/im-server-$p.log $O/; done
{
  echo "== verify_ops"; python3 -I verify_ops.py $OD/$TAG-p0 2>&1 | tail -15
  echo "== nodes_check"; python3 -I nodes_check.py $PORTS 2>&1 | tail -8
  echo "== differs"; for p in $PORTS; do echo $p $(grep -c 'differs from the base' $S/im-server-$p.log); done
  echo "== tick took long"; for p in $PORTS; do echo $p $(grep -c 'tick took long' $S/im-server-$p.log); done
  echo "== idempotency_keys"; im_psql postgres imdb -Atc "select count(*), count(*) filter (where state='running') from idempotency_keys"
} > $O/post.txt 2>&1
python3 -I - $TAG $OD <<'PY'
import json,sys
t,od=sys.argv[1:3]; recs=[json.loads(l) for l in open("%s/%s-p0/log.jsonl"%(od,t))]
tr=sorted(r["ms"] for r in recs if r["op"].startswith("transition:") and r["code"]==200)
def pc(a,p): a=sorted(a); return a[min(len(a)-1,int(len(a)*p))] if a else None
out={"tag":t,"transitions_200":len(tr),"p50":pc(tr,.5),"p95":pc(tr,.95),"p99":pc(tr,.99)}
out["5xx"]=sum(1 for r in recs if (r["code"]>=500 or r["code"]<0) and not (r["op"]=="card:media" and r["code"]==501) and not r["op"].startswith("stream:"))
out["reqs"]=len(recs)
open("%s/%s/idem.json"%(od,t),"w").write(json.dumps(out,ensure_ascii=False,indent=1)); print(out)
PY
touch $O/done
