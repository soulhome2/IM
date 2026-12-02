// Сверка ядра исполнения (ARCH-07.9): истории модели Quint повторяются на исполнителе прототипа.
// Ядро — порядок условий, срочность автоматических переходов, окно после дедлайна, объединение — записано
// дважды: prototype/engine.js и Specification/Workflow_machine/quint/src/core.qnt. Модель разыгрывает истории
// (quint run --out-itf), скрипт повторяет каждый шаг на исполнителе — те же настройки, права, доступ, состояние
// операторов, часы и действия — и в спокойные моменты (у модели нет готовых автоматических переходов)
// сравнивает все инциденты и ответы сценария. Факты мира — из истории модели, без сервера и эталонного набора.
// И в обе стороны — что доступно (PROC-78): кто, какой ручной переход, с каким инцидентом, в очереди или карточке —
// у модели (avail, часть quint/src/replay.qnt, приклеивается к im.qnt во временной копии) и у исполнителя
// (actions — кнопки с пустой формой). Доступно у одного и не у другого — расхождение.
// Истории — по профилям порога покрытия (tools/quint_profiles.mjs, PROC-72), числом пропорционально их историям.
// Запуск из корня репозитория: node tools/check_quint_replay.mjs [--traces=N] [--steps=M] [--seed=0x…]
// [--dir=папка с готовыми *.itf.json]. Нужен quint в PATH (если нет --dir).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { PROFILES } from "./quint_profiles.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const Q = path.join(ROOT, "Specification/Workflow_machine/quint");
const MACHINE = JSON.parse(fs.readFileSync(path.join(ROOT, "Specification/Workflow_machine/workflow_schema.v1.json"), "utf8"));
const POST_DEFAULTS = JSON.parse(fs.readFileSync(path.join(ROOT, "Specification/Workflow_machine/post-defaults.json"), "utf8"));
const opt = (name, dflt) => (process.argv.find((a) => a.startsWith(`--${name}=`)) || `=${dflt}`).split("=").slice(1).join("=");
const TRACES = Number(opt("traces", 300));
const STEPS = Number(opt("steps", 40));
const OPS = ["a", "b"];
// Дежурные группы модели — g и h, в том же порядке (PROC-50)
const GROUPS = ["g", "h"];
const IDS = ["i1", "i2", "i3"];

/* ===== Истории модели ===== */

let dir = opt("dir", "");
if (!dir) {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "quint-replay-"));
  // Модель с доступностью: im.qnt и часть replay.qnt внутри того же модуля
  const im = fs.readFileSync(path.join(Q, "im.qnt"), "utf8").trimEnd();
  fs.writeFileSync(path.join(dir, "im_replay.qnt"), `${im.slice(0, -1)}\n${fs.readFileSync(path.join(Q, "src/replay.qnt"), "utf8")}}\n`);
  // Пачками по 200: quint держит выгружаемые истории в памяти. Зерно пачки — заданное плюс её номер
  const seed = opt("seed", "");
  const total = PROFILES.reduce((s, p) => s + p.samples, 0);
  let b = 0;
  for (const p of PROFILES) {
    for (let left = Math.round((TRACES * p.samples) / total); left > 0; b++, left -= 200) {
      const n = Math.min(200, left);
      const r = spawnSync(
        "quint",
        ["run", "im_replay.qnt", "--invariant", "inv", `--max-samples=${n}`, `--max-steps=${STEPS}`, `--init=${p.init}R`, `--step=${p.step}R`, `--out-itf=${dir}/b${b}t{seq}.itf.json`, `--n-traces=${n}`, ...(seed ? [`--seed=${"0x" + (BigInt(seed) + BigInt(b)).toString(16)}`] : [])],
        { cwd: dir, encoding: "utf8", maxBuffer: 1 << 28 }
      );
      if (r.status !== 0 && !/\[ok\]/.test(r.stdout)) {
        console.log(r.stdout.split("\n").slice(-5).join("\n"), r.stderr);
        process.exit(1);
      }
    }
  }
}
// Значение ITF → данные: целые — числа, словари — объекты, множества — отсортированные списки
function decode(v) {
  if (Array.isArray(v)) return v.map(decode);
  if (!v || typeof v !== "object") return v;
  if ("#bigint" in v) return Number(v["#bigint"]);
  if ("#map" in v) return Object.fromEntries(v["#map"].map(([k, x]) => [String(decode(k)), decode(x)]));
  if ("#set" in v) return v["#set"].map(decode).sort();
  if ("#tup" in v) return v["#tup"].map(decode);
  return Object.fromEntries(Object.entries(v).filter(([k]) => !k.startsWith("#")).map(([k, x]) => [k, decode(x)]));
}

/* ===== Исполнитель прототипа ===== */

const g = { console, TextEncoder, TextDecoder };
g.window = g;
vm.createContext(g);
for (const f of ["prototype/vendor/cel-js/cel.js", "prototype/cel-runtime.js", "prototype/engine.js", "prototype/vendor/json-logic-js/logic.js", "prototype/scenario.js", "prototype/post-settings.js"]) vm.runInContext(fs.readFileSync(path.join(ROOT, f), "utf8"), g, { filename: f });
// Сценарий модели на настоящем исполнителе сценариев (PROC-79, Р9 б): линейный, s1 → s2, s2 финальный. Ответы,
// перенос при объединении, «пройден» и прогресс — функции prototype/scenario.js, а не заглушка
const SC = g.IMScenario;
const step = (id, finish) => ({ id, type: "RadioButton", title: id, description: "", revisitable: true, multitasking: false, report: false, finish, view: { label: id, required: true, options: [{ id: "ok", label: "ok", default: false }] }, transitions: { default: { goto: finish ? null : "s2", macro: null } } });
const LINEAR = { scenario: { id: "model", name: "model", version: 1, initialStep: "s1" }, steps: [step("s1", false), step("s2", true)] };

// Права, которые действуют (§10.3, validation.claimWithoutExitPermission): с «Взять» или «Принять» и без единого
// выхода из карточки права из disables не действуют. Это проверка при входе — внешней системы, не сервера прототипа
// (§17), поэтому исполнитель получает права уже с ней, как факт мира; в модели — permsAct (PROC-73). При заданном
// лимите отложенных «Отложить» выходом не считается (RULE-136)
const EXIT = MACHINE.validation.claimWithoutExitPermission;
function permsActing(ps, holdLimited) {
  const exits = holdLimited ? EXIT.requiresAnyOfWithHoldLimit : EXIT.requiresAnyOf;
  const off = ps.some((p) => EXIT.appliesTo.includes(p)) && !ps.some((p) => exits.includes(p));
  return ps.filter((p) => !(off && EXIT.disables.includes(p)));
}

// Машина с настройками истории: переключатели, лимиты, уровни эскалации и потолок, люди модели в оповещениях
const machines = new Map();
function machineFor(s) {
  const key = JSON.stringify([s.escalation.enabled, s.escalation.onResolutionOverdue, s.escalation.levels, s.escalation.maxLevel, s.limits.maxActive, s.limits.maxOnHold]);
  if (!machines.has(key)) {
    // Машина с тем же стартовым набором поста, что у модели (tools/gen_quint.mjs): пунктов справочников причин в
    // машине нет (решение 2026-11-15), без набора «Массовый сбой» и «Ложная тревога» не закрыть — cause_required
    const w = JSON.parse(JSON.stringify(g.IMPostSettings.apply(MACHINE, POST_DEFAULTS)));
    Object.assign(w.escalation, { enabled: s.escalation.enabled, onResolutionOverdue: s.escalation.onResolutionOverdue });
    // Состав уровней и потолок — из истории: модель их перебирает (PROC-74)
    w.escalation.levels = s.escalation.levels.map((l) => ({ level: l.level, targetKind: l.targetKind, target: l.target, reactionSec: l.reactionSec }));
    w.escalation.maxLevel = s.escalation.maxLevel;
    Object.assign(w.alerts, { targetKind: s.alerts.targetKind, target: s.alerts.target });
    w.limits.maxActive = s.limits.maxActive || null;
    w.limits.maxOnHold = s.limits.maxOnHold || null;
    machines.set(key, vm.runInContext("JSON.parse", g)(JSON.stringify(w)));
  }
  return machines.get(key);
}

function replay(states, name) {
  const facts = {};
  const setFacts = (st) => Object.assign(facts, { cfg: st.cfg, agents: st.agents, lastBeat: st.lastBeat, clock: st.clock });
  setFacts(states[0]);
  const W = machineFor(states[0].settings);
  const events = [];
  const results = Object.fromEntries(IDS.map((i) => [i, SC.start(LINEAR)]));
  const iso = () => new Date(facts.clock).toISOString();
  const evOf = (id) => events.find((e) => e.id === id);
  const engines = {};
  for (const me of OPS) {
    engines[me] = g.IMEngine.create({
      workflow: W,
      me,
      now: () => facts.clock,
      events: () => events,
      scenarioKey: (ev) => ev.scenarioGuid,
      can: (key) => permsActing(facts.cfg.perms[me], states[0].settings.limits.maxOnHold > 0).includes(key),
      permsOf: (who) => permsActing(facts.cfg.perms[who] || [], states[0].settings.limits.maxOnHold > 0),
      isGroup: (id) => GROUPS.includes(id),
      isOperator: (id) => OPS.includes(id),
      membersOf: (grp) => (GROUPS.includes(grp) ? OPS.filter((m) => facts.cfg.members[grp].includes(m)) : []),
      dutyGroups: () => GROUPS,
      inGroup: () => false,
      agentState: () => facts.agents[me],
      agentStateOf: (who) => facts.agents[who] || "offline",
      idleSec: () => (facts.clock - facts.lastBeat[me]) / 1000,
      hasAccess: (who, ev) => OPS.includes(who) && facts.cfg.access[who].includes(ev.id),
      stepsFilled: (ev, setId) => SC.stepsFilled(LINEAR, results[ev.id], setId),
      progress: (ev) => SC.progress(LINEAR, results[ev.id]),
      stepNumber: () => 1,
      setCursor: () => {},
      shareAnswers: (from, to) => {
        const r = SC.share(LINEAR, results[from.id], LINEAR, results[to.id], { at: iso() });
        results[to.id] = r.result;
        return r.moved.length;
      },
      actorName: (id) => id || "",
      log: (ev, whoId, k, v, at) => ev.log.push({ at, whoId, k, v }),
      // Кандидаты в адресаты — все операторы и группы, как TARGETS модели: сервер проверяет значение поля (ARCH-09)
      transferTargets: () => OPS.concat(GROUPS).map((id) => ({ id, label: id })),
      // Уровни приоритета — как PRIORITIES модели (ТЗ-13)
      priorities: () => [{ value: 100 }, { value: 50 }],
      defaultTransferTarget: () => null,
      onEvict: () => {},
      onBreachShared: () => {},
    });
  }
  // Планировщик: полный такт от первого оператора, затем системные второго (agentOnly), каждый своим тактом — как
  // модель, которая людей не различает и системные переходы выполняет в момент clock. Сервер прототипа идёт одним
  // тактом по всем людям (engine.tick с peers, §14.3): этот путь сверка с моделью не проверяет — его держат тесты API
  const settle = () => {
    for (let n = 0; n < 50; n++) {
      const fired = engines.a.tick().length + engines.b.tick({ agentOnly: true }).length;
      if (!fired) return;
    }
  };
  // since («когда запущен») прототип хранит только у таймера удержания (FIELDS в engine.js); выражения машины его
  // не читают — у остальных таймеров не сравнивается
  const norm = (x) => {
    if (!x) return x;
    const y = JSON.parse(JSON.stringify(x));
    Object.keys(y.timers || {}).forEach((t) => t !== "hold" && (y.timers[t].since = 0));
    return sorted(y);
  };
  const problems = [];
  const compare = (k, st) => {
    for (const id of IDS) {
      const want = st.world.inc[id];
      if (want.state === "") continue;
      const ev = evOf(id);
      const got = ev ? norm(engines.a.celView(ev)) : null;
      if (JSON.stringify(norm(want)) !== JSON.stringify(got)) problems.push(`${name}, шаг ${k} (${describe(st.lastAction)}): ${id} — ${diff(norm(want), got)}`);
    }
    for (const id of IDS) {
      const want = (st.world.answers[id] || []).slice().sort();
      const got = Object.keys(results[id].state).sort();
      if (JSON.stringify(want) !== JSON.stringify(got)) problems.push(`${name}, шаг ${k}: ответы ${id} — модель ${want}, исполнитель ${got}`);
    }
  };
  // Доступное в состоянии k: у модели — avail следующего шага (он запоминает, что было доступно до него), у
  // исполнителя — включённые кнопки переходов того, кто видит инцидент
  const compareAvail = (k, st, next) => {
    if (!next.avail) return;
    const model = next.avail.map((x) => x.join(" ")).sort();
    const got = [];
    for (const me of OPS) {
      for (const id of IDS) {
        const ev = evOf(id);
        if (!ev || !facts.cfg.access[me].includes(id)) continue;
        for (const surface of ["queue", "card"]) engines[me].actions(ev, surface).filter((x) => x.kind === "transition" && x.enabled).forEach((x) => got.push(`${me} ${x.id} ${id} ${surface}`));
      }
    }
    got.sort();
    const onlyModel = model.filter((x) => !got.includes(x));
    const onlyEngine = got.filter((x) => !model.includes(x));
    if (onlyModel.length || onlyEngine.length) problems.push(`${name}, шаг ${k} (${describe(st.lastAction)}): доступно только у модели — ${onlyModel.join(", ") || "—"}; только у исполнителя — ${onlyEngine.join(", ") || "—"}`);
  };
  for (let k = 1; k < states.length && !problems.length; k++) {
    const st = states[k];
    const a = st.lastAction;
    setFacts(states[k - 1]);
    if (a.kind === "create") {
      // Событие инцидента — из модели (§14.5, ARCH-15): ключ «событие + сценарий» соблюдает модель, исполнитель только хранит;
      // дежурная группа правила (ruleGroup, §8.1, М1) — тоже из модели: переход появления исполнитель выбирает сам
      const ev = { id: a.incident, number: a.incident, typeId: "fire", priority: a.prio, occurredAt: facts.clock, scenarioGuid: a.scenario, eventGuid: a.event, ruleDutyGroup: a.ruleGroup || "", log: [], breaches: [] };
      events.push(ev);
      events.sort((x, y) => IDS.indexOf(x.id) - IDS.indexOf(y.id));
      const r = engines.a.create(ev);
      if (!r.ok) problems.push(`${name}, шаг ${k}: появление ${a.incident} — исполнитель отказал: ${JSON.stringify(r.why)}`);
    } else if (a.kind === "manual") {
      const r = engines[a.actor].run(a.name, evOf(a.incident), Object.assign({}, a.form), { surface: a.surface });
      if (!r.ok) problems.push(`${name}, шаг ${k} (${describe(a)}): модель выполнила, исполнитель отказал: ${JSON.stringify(r.why)}`);
    } else if (a.kind === "merge" || a.kind === "merge_auto") {
      // Основного выбрал сервер (merge_auto) — исполнитель выбирает того же: mergePrimary машины
      if (a.kind === "merge_auto") {
        const picked = engines[a.actor].mergePrimary(IDS.filter((id) => id === a.incident || a.others.includes(id)).map(evOf));
        if (!picked || picked.id !== a.incident) problems.push(`${name}, шаг ${k} (${describe(a)}): основной у модели ${a.incident}, у исполнителя ${picked ? picked.id : "нет"}`);
      }
      const r = engines[a.actor].merge(evOf(a.incident), a.others.map(evOf));
      if (!r.ok) problems.push(`${name}, шаг ${k} (${describe(a)}): модель объединила, исполнитель отказал: ${JSON.stringify(r.why)}`);
    } else if (a.name === "answer") {
      // Модель отвечает на следующий неотвеченный шаг — у исполнителя это текущий шаг прохождения
      const r = SC.answer(LINEAR, results[a.incident], results[a.incident].currentStepId, "ok", { at: iso(), by: a.actor });
      if (r.ok) results[a.incident] = r.result;
      else problems.push(`${name}, шаг ${k} (${describe(a)}): модель ответила, исполнитель сценариев отказал: ${r.error}`);
    }
    setFacts(st);
    // Спокойный момент: следующее действие модели — не автоматический переход. Последний шаг истории — без
    // планировщика: история могла оборваться посреди автоматических переходов; оборвалась на нём — не сравнивается
    const next = states[k + 1];
    if (!next) {
      if (a.kind !== "auto") compare(k, st);
    }
    else if (next.lastAction.kind !== "auto") {
      settle();
      compare(k, st);
      compareAvail(k, st, next);
    }
  }
  return problems;
}
const describe = (a) => [a.kind, a.name, a.actor, a.incident, a.others && a.others.length ? a.others.join("+") : ""].filter(Boolean).join(" ");
const sorted = (v) => (Array.isArray(v) ? v.map(sorted) : v && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sorted(v[k])])) : v);
function diff(a, b, p = "", out = []) {
  if (JSON.stringify(a) === JSON.stringify(b)) return out.join("; ");
  if (a && b && typeof a === "object" && typeof b === "object") new Set([...Object.keys(a), ...Object.keys(b)]).forEach((k) => diff(a[k], b[k], `${p}.${k}`, out));
  else out.push(`${p || "."}: модель ${JSON.stringify(a)}, исполнитель ${JSON.stringify(b)}`);
  return out.slice(0, 6).join("; ");
}

const num = (f) => f.match(/\d+/g).map(Number);
const files = fs.readdirSync(dir).filter((f) => f.endsWith(".itf.json")).sort((x, y) => num(x)[0] - num(y)[0] || num(x)[1] - num(y)[1]);
let checked = 0;
let steps = 0;
const all = [];
// Какие переходы машины в историях выполнены — не встретившийся сверяется только доступностью (PROC-78)
const done = new Set();
for (const f of files) {
  const states = JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")).states.map(decode);
  states.forEach((st) => done.add(st.lastAction.name));
  const p = replay(states, f);
  checked++;
  steps += states.length - 1;
  all.push(...p);
  if (all.length >= 5) break;
}
all.slice(0, 5).forEach((x) => console.log(x));
const unseen = MACHINE.transitions.map((t) => t.id).filter((id) => !done.has(id) && !(id === "merge" && (done.has("merge") || done.has("merge_auto"))));
console.log(`Историй модели: ${checked}, шагов: ${steps}. Расхождений модели и исполнителя: ${all.length}`);
if (unseen.length) console.log(`Переходы, ни разу не выполненные в историях (сверены только доступностью, если ручные): ${unseen.join(", ")}`);
process.exit(all.length ? 1 : 0);
