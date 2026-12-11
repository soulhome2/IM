/* Сценарные тесты API: «состояние, запрос → новое состояние, владелец, таймеры, журнал, коды
   ошибок». Это исполняемая спецификация операторской части: те же проверки должен проходить
   и бэкенд. Номера разделов — из Specification/State_rules/States rules IM.md. */
(() => {
  const { test, makeEnv, formFor, actionOf, assert, enc } = IMTest;
  const ME = "me";
  const W = window.IM_WORKFLOW;
  // Окно после дедлайна (RULE-63): переход по таймеру — через graceSec после дедлайна
  const GRACE = ((W.invariants || {}).manualWinsOverTimer || {}).graceSec || 0;

  // Стенд со своей копией схемы или набора (PROC-13): отличающиеся разделы уходят в POST /test/reset
  // как JSON Merge Patch — так тест идёт и против встроенного сервера, и против бэкенда
  const changed = (base, copy) =>
    copy ? Object.fromEntries(Object.keys(copy).filter((k) => JSON.stringify(copy[k]) !== JSON.stringify(base[k])).map((k) => [k, copy[k]])) : undefined;
  const standWith = ({ workflow, fixture }) => makeEnv({ workflowPatch: changed(W, workflow), fixturePatch: changed(window.IM_FIXTURE, fixture) });
  const lastJournal = (card) => card.journal[card.journal.length - 1];
  // Адресат уровня эскалации из записи «user:id» / «group:id» — полями targetKind и target (ARCH-07 в7)
  const to = (ref) => {
    const [targetKind, target] = ref.split(":");
    return { targetKind, target };
  };
  // Запись журнала — ключ каталога (§14.9, RULE-66): для проверок по смыслу — её русская строка
  const jt = (entry) => window.IM_STRINGS.ru[entry.templateKey] || entry.templateKey;

  // Инцидента с таким идентификатором нет: формат верный, записи нет
  const UNKNOWN = "10000000-0000-4000-8000-000000000000";

  // Справочник приоритетов (§2.5) — данные набора: уровни по числу, первым — самый срочный. Тесты не
  // знают уровни по имени: берут их из справочника
  const LEVELS = window.IM_FIXTURE.priorities.map((p) => p.value).sort((a, b) => b - a);
  const TOP = LEVELS[0];
  // Новое событие пожара самого срочного уровня — их в демо два, однотипная пара для группы (§11)
  // Название сценария пожара: событие пожара даёт и инциденты других сценариев (медпункт, §14.5, ARCH-15)
  const FIRE_TITLE = window.IM_FIXTURE.scenarios.rows.find((r) => r.guid === window.IM_FIXTURE.scenarios.keys.fire).name;
  // Площадка инцидента — верхняя группа дерева, где стоит его источник: своего поля площадки у инцидента нет,
  // площадка в МИ — группа устройств (§1, план 87а). Верхние группы-площадки — те, что подписаны у планов набора
  const SITE_OF_DEVICE = (() => {
    const sites = new Set(window.IM_FIXTURE.plans.map((p) => p.site));
    const out = {};
    const walk = (g, site) => {
      (g.devices || []).forEach((d) => (out[d] = out[d] || site));
      (g.groups || []).forEach((c) => walk(c, site));
    };
    window.IM_FIXTURE.sourceGroups.filter((g) => sites.has(g.name)).forEach((g) => walk(g, g.name));
    return out;
  })();
  const siteOf = (e) => (e.source ? SITE_OF_DEVICE[e.source.guid] : null) || null;
  const newFire = (env) => env.find((e) => e.state === "new" && e.eventType.id === "fire" && e.scenarioTitle === FIRE_TITLE && e.priority === TOP);

  /* ===== Взять, лимит активных (§6.1, §10.2) ===== */

  test("Взять: в работе у меня, норматив реакции снят, норматив закрытия идёт, запись в журнале", async () => {
    const env = await makeEnv();
    const inc = await newFire(env);
    assert.eq(inc.timer.id, "reaction", "до взятия идёт");
    assert.ok(inc.timer.running, "реакция идёт");
    const res = await env.act(inc.guid, "claim", {}, "queue", "new");
    assert.status(res, 200);
    const c = res.body.incident;
    assert.eq(c.state, "in_progress", "состояние");
    assert.ok(Number(c.version) > Number(inc.version), `версия выросла: ${inc.version} → ${c.version}`);
    assert.eq(c.owner && c.owner.id, ME, "владелец");
    assert.eq(c.ownership, "owner", "отношение ко мне");
    assert.eq(c.timer.id, "resolution", "идёт норматив");
    assert.ok(c.timer.running, "норматив закрытия идёт");
    assert.eq(lastJournal(c).templateKey, "workflow.journal.claim", "журнал");
    assert.eq(res.body.navigate, "card", "переход в карточку");
    assert.eq((await env.session()).usage.activeCount, 1, "активных у меня");
    assert.eq((await env.session()).usage.blockingIncidentGuid, inc.guid, "какой взят — его закрыть или отложить, чтобы взять следующий");
  });

  test("Подсказка лимита активных — по тому, что сейчас возможно: «отложите» — только если «Отложить» доступна (§10.2, BUG-104)", async () => {
    // Лимит отложенных — на один больше, чем у меня в наборе: одно «Отложить» ещё можно
    const held = (await (await makeEnv()).session()).usage.onHoldCount;
    const env = await makeEnv({ workflowPatch: { limits: { maxActive: 1, maxOnHold: held + 1 } } });
    const fresh = (await env.all("open")).filter((e) => e.state === "new").map((e) => e.guid);
    const why = async (guid) => actionOf(await env.card(guid), "claim").reason;
    assert.status(await env.act(fresh[0], "claim", {}, "queue"), 200, null, "взять первый");
    assert.ok(/отложите/.test(await why(fresh[3])), `отложить можно — подсказка с «отложите»: ${await why(fresh[3])}`);
    // Отложенных — до лимита: отложить взятый нельзя — подсказка без «отложите»
    assert.status(await env.act(fresh[0], "hold", { reasonId: "third_party", comment: "тест" }), 200, null, "отложить первый");
    assert.status(await env.act(fresh[2], "claim", {}, "queue"), 200, null, "взять второй");
    const actions = (await env.card(fresh[2])).actions;
    assert.eq(actionOf({ actions }, "hold").enabled, false, "«Отложить» у взятого недоступна — лимит отложенных");
    const text = await why(fresh[3]);
    assert.ok(!/отложите/.test(text) && /верните в очередь/.test(text), `подсказка: ${text}`);
  });

  test("Лимит активных 1: второе «Взять» недоступно и отклоняется сервером", async () => {
    const env = await makeEnv({ workflowPatch: { limits: { maxActive: 1 } } });
    const list = await env.all("open");
    const news = list.filter((e) => e.state === "new");
    assert.status(await env.act(news[0].guid, "claim", {}, "queue"), 200);
    // «Взять» — действие очереди (§7): смотрим строку очереди
    const second = (await env.all("open")).find((e) => e.guid === news[1].guid);
    const claim = actionOf(second, "claim");
    assert.ok(claim && !claim.enabled, "кнопка «Взять» у второго недоступна");
    assert.ok(/Лимит активных/.test(claim.reason), `причина: ${claim.reason}`);
    const second2 = await env.act(news[1].guid, "claim", {}, "queue");
    assert.status(second2, 403, "LIMIT_EXCEEDED", "второе взятие");
    assert.eq(second2.body.guard, "withinActiveLimit", "какое условие не выполнено");
  });

  test("Устаревшее состояние в запросе — 412 INCIDENT_CHANGED и актуальная карточка (§10.1, правило 1, §14.1)", async () => {
    const env = await makeEnv();
    const inc = await newFire(env);
    const conflict = await env.act(inc.guid, "claim", {}, "queue", "on_hold");
    assert.status(conflict, 412, "INCIDENT_CHANGED");
    assert.eq(conflict.body.details && conflict.body.details.changed, "state", "что изменилось");
    assert.eq(conflict.body.current && conflict.body.current.state, "new", "в ответе — актуальное состояние");
    assert.eq((await env.card(inc.guid)).state, "new", "состояние не изменилось");
  });

  test("ETag карточки и ответа перехода — версия записи в кавычках: её читают кэш GET и тесты, действие не сверяет (§14.1, RULE-142)", async () => {
    const env = await makeEnv();
    const inc = await newFire(env);
    assert.eq(await env.etag(inc.guid), `"${inc.version}"`, "ETag карточки — версия из очереди в кавычках");
    const claimed = await env.act(inc.guid, "claim", {}, "queue", undefined, { ifMatch: '"0"' });
    assert.status(claimed, 200, null, "взять: чужой If-Match не мешает");
    assert.eq(claimed.headers.etag, `"${claimed.body.incident.version}"`, "новая версия — в ETag ответа");
  });

  test("Что видел оператор (§14.1, RULE-142): без состояния или адресата — 428; номер версии и If-Match не сверяются", async () => {
    const env = await makeEnv();
    const inc = await newFire(env);
    assert.status(await env.act(inc.guid, "claim", {}, "queue", undefined, null), 428, "PRECONDITION_REQUIRED", "переход без того, что видел");
    const noAddressee = await env.act(inc.guid, "claim", {}, "queue", undefined, { addressee: undefined });
    assert.status(noAddressee, 428, "PRECONDITION_REQUIRED", "переход без адресата");
    assert.eq(noAddressee.body.messageKey, "workflow.error.expected_required", "текст — что не прислано");
    const claimed = await env.act(inc.guid, "claim", {}, "queue", undefined, { ifMatch: '"0"' });
    assert.status(claimed, 200, null, "взять: чужой If-Match не мешает");
    // Ответ на шаг: владелец и ответ шага, которые видел оператор
    const card = await env.card(inc.guid);
    const step1 = { stepId: card.scenario.result.currentStepId, value: ["confirmed"] };
    assert.status(await env.answer(inc.guid, step1, null), 428, "PRECONDITION_REQUIRED", "ответ без того, что видел");
    assert.status(await env.answer(inc.guid, step1), 200, null, "ответ");
    assert.status(await env.act(inc.guid, "release", { comment: "не моё" }, "card", undefined, { ifMatch: `"${inc.version}"` }), 200, null, "отказаться: версия до ответа не мешает");
  });

  // Стенд, где старший оператор (Петрова) может менять приоритет: её действие меняет версию, но не состояние и адресата
  const seniorPriority = () => {
    const fixture = JSON.parse(JSON.stringify(window.IM_FIXTURE));
    fixture.roles.find((r) => r.name === "Старший оператор").permissions.push("incident:priority");
    return standWith({ fixture });
  };

  test("Изменение, не касающееся решения, не мешает действию: смена приоритета коллегой — «Взять» проходит (§14.1, RULE-142)", async () => {
    const env = await seniorPriority();
    const inc = await newFire(env);
    const before = await env.card(inc.guid);
    const prio = await env.call("POST", `/test/operators/petrova/incidents/${enc(inc.guid)}/transitions/change_priority`, { formValues: { priority: String(LEVELS[1]), comment: "тест" }, surface: "card" });
    assert.status(prio, 200, null, "Петрова меняет приоритет");
    assert.ok((await env.card(inc.guid)).version !== before.version, "версия выросла");
    const res = await env.act(inc.guid, "claim", {}, "queue", undefined, { state: before.state, addressee: (before.addressee && before.addressee.id) || "", journalSeen: before.journalSeq, ifMatch: `"${before.version}"` });
    assert.status(res, 200, null, "взять по карточке до смены приоритета");
    assert.eq(res.body.incident.owner && res.body.incident.owner.id, ME, "взял я");
  });

  test("Смена приоритета сверяет уровень, а не адресата: две смены наперегонки — вторая 412 «Приоритет уже изменён»; перехватил коллега — не мешает; без expectedPriority — 428 (§14.1, RULE-143)", async () => {
    const env = await seniorPriority();
    const inc = await newFire(env);
    const before = await env.card(inc.guid);
    const others = LEVELS.filter((v) => v !== before.priority);
    const stale = { state: before.state, addressee: (before.addressee && before.addressee.id) || "", priority: before.priority, journalSeen: before.journalSeq };
    const prio = await env.call("POST", `/test/operators/petrova/incidents/${enc(inc.guid)}/transitions/change_priority`, { formValues: { priority: String(others[0]), comment: "тест" }, surface: "card" });
    assert.status(prio, 200, null, "Петрова меняет приоритет");
    const late = await env.act(inc.guid, "change_priority", { priority: String(others[1]), comment: "тест" }, "card", undefined, stale);
    assert.status(late, 412, "INCIDENT_CHANGED", "смена по устаревшему уровню");
    assert.eq([late.body.details && late.body.details.changed, late.body.messageKey], ["priority", "workflow.error.changed.priority"], "что изменилось и текст");
    assert.eq((await env.card(inc.guid)).priority, others[0], "смена Петровой не затёрта");
    // Перехватил коллега — состояние то же, адресат другой: смена приоритета проходит, адресата она не сверяет
    assert.status(await env.act(inc.guid, "claim", {}, "queue"), 200, null, "взять");
    const seen = await env.card(inc.guid);
    assert.status(await env.call("POST", `/test/operators/petrova/incidents/${enc(inc.guid)}/transitions/takeover`, { formValues: { comment: "тест" }, surface: "card" }), 200, null, "Петрова перехватывает");
    const fresh = { state: seen.state, addressee: (seen.addressee && seen.addressee.id) || "", priority: seen.priority, journalSeen: seen.journalSeq };
    const res = await env.act(inc.guid, "change_priority", { priority: String(others[1]), comment: "тест" }, "card", undefined, fresh);
    assert.status(res, 200, null, "смена приоритета после перехвата коллегой");
    const now = await env.card(inc.guid);
    assert.status(await env.act(inc.guid, "change_priority", { priority: String(others[0]), comment: "тест" }, "card", undefined, { state: now.state, addressee: "", journalSeen: now.journalSeq, priority: undefined }), 428, "PRECONDITION_REQUIRED", "без expectedPriority");
  });

  test("Ответ на шаг (§14.1, RULE-142): запись о нарушении не мешает; шаг уже ответили — 409 STEP_CHANGED; перехватили — 412", async () => {
    const env = await makeEnv();
    const inc = await newFire(env);
    assert.status(await env.act(inc.guid, "claim", {}, "queue"), 200, null, "взять");
    const seen = await env.card(inc.guid);
    const stepId = seen.scenario.result.currentStepId;
    const was = IMTest.answerSeenOf(seen, stepId);
    // Нарушение норматива закрытия: версия растёт, владелец и шаг — те же
    await env.advance(W.timers.find((t) => t.id === "resolution").byPriority[TOP] + GRACE + 1);
    const after = await env.card(inc.guid);
    assert.ok(after.version !== seen.version && after.state === "in_progress", `после нарушения версия выросла, инцидент у меня: ${after.state}`);
    const body = Object.assign({ stepId, value: ["confirmed"] }, was);
    assert.status(await env.answer(inc.guid, body), 200, null, "ответ по карточке до нарушения");
    // Тот же ответ ещё раз (двойное нажатие, другая вкладка): шаг уже ответили после показа
    const again = await env.answer(inc.guid, body);
    assert.status(again, 409, "STEP_CHANGED", "повтор с прежним seenAnswer");
    assert.ok(again.body.current && again.body.current.result.state[stepId], "в current — сценарий с ответом");
    // Перехватили — владелец другой: 412 с карточкой, а не 403
    assert.status(await env.call("POST", `/test/operators/petrova/incidents/${enc(inc.guid)}/transitions/takeover`, { formValues: { comment: "тест" }, surface: "card" }), 200, null, "Петрова перехватывает");
    const next = (await env.card(inc.guid)).scenario.result.currentStepId;
    const taken = await env.answer(inc.guid, Object.assign({ stepId: next, value: null, skip: true }, { expectedOwner: ME, seenAnswer: null }));
    assert.status(taken, 412, "INCIDENT_CHANGED", "ответ после перехвата");
    assert.eq(taken.body.messageKey, "workflow.error.changed.taken", "текст — у кого инцидент");
  });

  test("Переответ на шаг на одних часах (§14.1, RULE-146): сверяется номер ответа seq, а не время — устаревший переответ 409 STEP_CHANGED", async () => {
    const env = await makeEnv();
    const inc = await newFire(env);
    assert.status(await env.act(inc.guid, "claim", {}, "queue"), 200, null, "взять");
    const stepId = (await env.card(inc.guid)).scenario.result.currentStepId;
    assert.status(await env.answer(inc.guid, { stepId, value: ["confirmed"] }), 200, null, "первый ответ");
    // Две вкладки видели один и тот же ответ шага
    const seen = await env.card(inc.guid);
    const first = seen.scenario.result.state[stepId];
    assert.eq(first.seq, 1, "номер первого ответа прохождения");
    const was = IMTest.answerSeenOf(seen, stepId);
    assert.eq(was.seenAnswer, 1, "клиент шлёт номер ответа");
    const body = Object.assign({ stepId, value: ["confirmed"] }, was);
    assert.status(await env.answer(inc.guid, body), 200, null, "переответ из первой вкладки");
    const now = (await env.card(inc.guid)).scenario.result.state[stepId];
    // Часы стенда стоят: время ответа то же, различает только номер
    assert.eq([now.answeredAt, now.seq], [first.answeredAt, 2], "время то же, номер вырос");
    const stale = await env.answer(inc.guid, body);
    assert.status(stale, 409, "STEP_CHANGED", "переответ второй вкладки по устаревшему ответу");
    assert.eq(stale.body.current.result.state[stepId].seq, 2, "в current — актуальный ответ");
  });

  test("Курсор сценария (§14.1, RULE-147): сверяет владельца, которого видел оператор; нет — 428, перехватили — 412 «Уже ведёт …»", async () => {
    const env = await makeEnv();
    const inc = await newFire(env);
    assert.status(await env.act(inc.guid, "claim", {}, "queue"), 200, null, "взять");
    const stepId = (await env.card(inc.guid)).scenario.result.currentStepId;
    assert.status(await env.answer(inc.guid, { stepId, value: ["confirmed"] }), 200, null, "ответ");
    const url = `/operator/incidents/${enc(inc.guid)}/scenario/cursor`;
    assert.status(await env.call("PUT", url, { stepId }), 428, "PRECONDITION_REQUIRED", "курсор без expectedOwner");
    assert.status(await env.call("PUT", url, { stepId, expectedOwner: ME }), 200, null, "курсор назад — владелец тот же");
    assert.status(await env.call("POST", `/test/operators/petrova/incidents/${enc(inc.guid)}/transitions/takeover`, { formValues: { comment: "тест" }, surface: "card" }), 200, null, "Петрова перехватывает");
    const taken = await env.call("PUT", url, { stepId, expectedOwner: ME });
    assert.status(taken, 412, "INCIDENT_CHANGED", "курсор после перехвата");
    assert.eq([taken.body.messageKey, taken.body.current && taken.body.current.owner && taken.body.current.owner.id], ["workflow.error.changed.taken", "petrova"], "текст и карточка — у кого инцидент");
  });

  test("Ответ на шаг закрытого коллегой — 412, changed: state, как у перехода: закрытый — всегда состояние (§14.1, RULE-142, BUG-125)", async () => {
    const env = await makeEnv();
    const inc = await newFire(env);
    assert.status(await env.act(inc.guid, "claim", {}, "queue"), 200, null, "взять");
    const seen = await env.card(inc.guid);
    const stepId = seen.scenario.result.currentStepId;
    const as = (tr, formValues) => env.call("POST", `/test/operators/petrova/incidents/${enc(inc.guid)}/transitions/${tr}`, { formValues, surface: "card" });
    assert.status(await as("takeover", { comment: "тест" }), 200, null, "Петрова перехватывает");
    assert.status(await as("close", { resultId: "false_alarm", causeId: "animal", comment: "тест" }), 200, null, "Петрова закрывает");
    const res = await env.answer(inc.guid, Object.assign({ stepId, value: ["confirmed"] }, IMTest.answerSeenOf(seen, stepId)));
    assert.status(res, 412, "INCIDENT_CHANGED", "ответ на шаг закрытого");
    assert.eq([res.body.details && res.body.details.changed, res.body.messageKey], ["state", "workflow.error.changed.state"], "что изменилось и текст");
  });

  test("Взял другой — 412 INCIDENT_CHANGED: «Инцидент уже ведёт …», в current — его владение (§14.1, §22.6, RULE-142)", async () => {
    const env = await makeEnv();
    const inc = await newFire(env);
    const before = await env.card(inc.guid);
    assert.status(await env.call("POST", `/test/operators/petrova/incidents/${enc(inc.guid)}/transitions/claim`, { formValues: {}, surface: "queue" }), 200, null, "Петрова берёт");
    const res = await env.act(inc.guid, "claim", {}, "queue", undefined, { state: before.state, addressee: "", journalSeen: before.journalSeq });
    assert.status(res, 412, "INCIDENT_CHANGED", "взять взятый");
    assert.eq(res.body.details && res.body.details.changed, "addressee", "изменился адресат");
    assert.eq(res.body.messageKey, "workflow.error.changed.taken", "ключ текста");
    assert.eq(res.body.current && res.body.current.owner && res.body.current.owner.id, "petrova", "в current — владение Петровой");
    assert.ok(res.body.message.includes(res.body.current.owner.name), `текст называет взявшего: ${res.body.message}`);
  });

  test("Закрыл коллега — 412 про состояние «Закрыт», а не «взял»: закрытый — всегда состояние (§14.1, §22.6, RULE-142)", async () => {
    const env = await makeEnv();
    const inc = await newFire(env);
    const before = await env.card(inc.guid);
    const as = (tr, formValues) => env.call("POST", `/test/operators/petrova/incidents/${enc(inc.guid)}/transitions/${tr}`, { formValues, surface: "card" });
    assert.status(await as("claim", {}), 200, null, "Петрова берёт");
    assert.status(await as("close", { resultId: "false_alarm", causeId: "animal", comment: "тест" }), 200, null, "Петрова закрывает");
    const res = await env.act(inc.guid, "claim", {}, "queue", undefined, { state: before.state, addressee: "", journalSeen: before.journalSeq });
    assert.status(res, 412, "INCIDENT_CHANGED", "взять закрытый");
    assert.eq([res.body.details && res.body.details.changed, res.body.messageKey], ["state", "workflow.error.changed.state"], "изменилось состояние");
  });

  test("Передан человеку, который ещё не принял, — «Инцидент уже передан: …», а не «ведёт» (§14.1, §22.6, RULE-142)", async () => {
    const env = await makeEnv();
    const inc = await newFire(env);
    const first = W.escalation.levels[0].target;
    const second = W.escalation.levels[1].target;
    const sent = await env.act(inc.guid, "transfer", { targetId: first, comment: "тест" }, "queue");
    assert.status(sent, 200, null, `передать ${first}`);
    const seen = await env.card(inc.guid);
    await env.advance(Math.ceil((Date.parse(sent.body.incident.timer.dueAt) - env.now) / 1000) + GRACE + 1);
    const now = await env.card(inc.guid);
    assert.eq([now.state, now.addressee && now.addressee.id], ["pending_acceptance", second], "эскалация передала следующему уровню, он не принял");
    const res = await env.act(inc.guid, "claim", {}, "card", undefined, { state: seen.state, addressee: first, journalSeen: seen.journalSeq });
    assert.status(res, 412, "INCIDENT_CHANGED", "действие по карточке до эскалации");
    assert.eq([res.body.details && res.body.details.changed, res.body.messageKey], ["addressee", "workflow.error.changed.addressed"], "передан, а не взят");
    assert.ok(res.body.message.includes(now.addressee.name), `текст называет адресата: ${res.body.message}`);
  });

  test("Потолок эскалации, затем «Отклонить» по прежней карточке — проходит: состояние и адресат те же (§14.1, RULE-142, стенд 2026-11-16)", async () => {
    const levels = [{ level: 1, targetKind: "user", target: ME, reactionSec: 120 }];
    const env = await standWith({ workflow: Object.assign({}, W, { escalation: Object.assign({}, W.escalation, { levels, maxLevel: 1 }) }) });
    const inc = await newFire(env);
    const as = (tr, formValues) => env.call("POST", `/test/operators/petrova/incidents/${enc(inc.guid)}/transitions/${tr}`, { formValues, surface: "card" });
    assert.status(await as("claim", {}), 200, null, "Петрова берёт");
    assert.status(await as("transfer", { targetId: ME, comment: "тест" }), 200, null, "Петрова передаёт мне");
    const seen = await env.card(inc.guid);
    assert.eq([seen.state, seen.addressee && seen.addressee.id], ["pending_acceptance", ME], "ждёт моего принятия");
    const fired = (await env.advance(Math.ceil((Date.parse(seen.timer.dueAt) - env.now) / 1000) + GRACE + 1)).filter((f) => f.incidentGuid === inc.guid).map((f) => f.transitionId);
    assert.eq(fired, ["escalation_ceiling"], "сработал потолок эскалации");
    const after = await env.card(inc.guid);
    assert.ok(after.version !== seen.version && after.state === seen.state, `версия выросла, состояние то же: ${after.state}`);
    const res = await env.act(inc.guid, "reject", { comment: "не моё" }, "card", undefined, { state: seen.state, addressee: ME, journalSeen: seen.journalSeq, ifMatch: `"${seen.version}"` });
    assert.status(res, 200, null, "«Отклонить» по карточке до потолка");
    assert.eq(res.body.incident.state, "new", "отклонён");
  });

  test("Закрытие: новое событие после показа — 412 «Пришло новое событие — проверьте»; запись таймера о нарушении — не мешает (§14.1, RULE-142)", async () => {
    const env = await makeEnv();
    const inc = await newFire(env);
    assert.status(await env.act(inc.guid, "claim", {}, "queue"), 200, null, "взять");
    const close = { resultId: "false_alarm", causeId: "animal", comment: "тест" };
    const seen = await env.card(inc.guid);
    // Чужой комментарий после показа карточки
    assert.status(await env.call("POST", `/test/operators/petrova/incidents/${enc(inc.guid)}/transitions/comment`, { formValues: { comment: "посмотрите камеру 3" }, surface: "card" }), 200, null, "Петрова пишет комментарий");
    const res = await env.act(inc.guid, "close", close, "card", undefined, { journalSeen: seen.journalSeq });
    assert.status(res, 412, "INCIDENT_CHANGED", "закрыть, не видя комментария");
    assert.eq([res.body.details && res.body.details.changed, res.body.messageKey], ["news", "workflow.error.changed.news"], "новое событие");
    assert.ok(res.body.current.journalSeq > seen.journalSeq, "в current — журнал с новой записью");
    assert.eq((await env.card(inc.guid)).state, "in_progress", "не закрыт");
    assert.status(await env.act(inc.guid, "close", close, "card", undefined, { journalSeen: undefined }), 428, "PRECONDITION_REQUIRED", "закрытие без journalSeen");
    // Свои записи и записи таймеров новым событием не считаются: нарушение норматива закрытия — только запись
    const mine = await env.card(inc.guid);
    assert.status(await env.act(inc.guid, "comment", { comment: "своё" }), 200, null, "свой комментарий");
    const resolution = W.timers.find((t) => t.id === "resolution");
    await env.advance(resolution.byPriority[TOP] + GRACE + 1);
    const after = await env.card(inc.guid);
    assert.ok(after.journalSeq > mine.journalSeq + 1 && after.state === "in_progress", `после — запись о нарушении, инцидент у меня: ${after.state}`);
    assert.status(await env.act(inc.guid, "close", close, "card", undefined, { journalSeen: mine.journalSeq }), 200, null, "закрыть: свой комментарий и нарушение — не новое событие");
  });

  test("Закрытие: «сосед закрыт ложной тревогой» после показа — новое событие, хоть запись и системная (§6.1, §14.1, RULE-142)", async () => {
    const env = await makeEnv();
    const [fire, med] = [await env.guidOf("INC-1847"), await env.guidOf("INC-1853")];
    assert.status(await env.act(med, "claim", {}, "queue"), 200, null, "взять медпункт");
    const seen = await env.card(med);
    const as = (tr, formValues) => env.call("POST", `/test/operators/petrova/incidents/${enc(fire)}/transitions/${tr}`, { formValues, surface: "card" });
    assert.status(await as("claim", {}), 200, null, "Петрова берёт пожар");
    assert.status(await as("close", { resultId: "false_alarm", causeId: "animal", comment: "тест" }), 200, null, "Петрова закрывает пожар ложной тревогой");
    const after = await env.card(med);
    assert.ok(after.journal.some((j) => j.templateKey === "workflow.journal.sibling_closed"), "у медпункта — запись о соседе");
    const res = await env.act(med, "close", { resultId: "false_alarm", causeId: "animal", comment: "тест" }, "card", undefined, { journalSeen: seen.journalSeq });
    assert.status(res, 412, "INCIDENT_CHANGED", "закрыть, не видя записи о соседе");
    assert.eq(res.body.details && res.body.details.changed, "news", "новое событие");
  });

  test("Переход не из этого состояния — 409 TRANSITION_NOT_ALLOWED_FROM_STATE", async () => {
    const env = await makeEnv();
    const inc = await newFire(env);
    assert.status(await env.act(inc.guid, "resume", {}, "queue"), 409, "TRANSITION_NOT_ALLOWED_FROM_STATE");
  });

  /* ===== Комментарий (ТЗ-18, 19, §6.3) ===== */

  test("Комментарий: запись с автором и файлами, состояние и нормативы не меняются; пустой, сверх предела, без права — отказ; к закрытому — можно", async () => {
    const env = await makeEnv();
    const inc = await newFire(env);
    await env.act(inc.guid, "claim", {}, "queue");
    const before = await env.card(inc.guid);
    const file = (i, extra) => Object.assign({ id: `f${i}`, fileName: `f${i}.png`, mime: "image/png", size: 10, dataBase64: "AAAA" }, extra);
    const res = await env.act(inc.guid, "comment", { comment: "заметка", files: [file(1)] });
    assert.status(res, 200, null, "комментарий");
    const c = res.body.incident;
    assert.eq(c.state, "in_progress", "состояние");
    assert.eq(c.timer.dueAt, before.timer.dueAt, "норматив закрытия");
    const e = lastJournal(c);
    assert.eq([e.templateKey, e.actor.id, e.vars.comment], ["workflow.journal.comment", ME, "заметка"], "запись журнала");
    assert.eq((e.attachments || []).map((a) => a.fileName), ["f1.png"], "вложения записи");
    assert.status(await env.act(inc.guid, "comment", { comment: "  ", files: [] }), 422, "COMMENT_EMPTY", "пустой");
    assert.status(await env.act(inc.guid, "comment", { comment: "x".repeat(W.limits.commentMaxLength + 1) }), 403, "COMMENT_TOO_LONG", "длинный");
    const many = Array.from({ length: W.limits.commentMaxFiles + 1 }, (_, i) => file(i));
    assert.status(await env.act(inc.guid, "comment", { comment: "x", files: many }), 403, "ATTACHMENT_LIMIT", "файлов больше предела");
    assert.status(await env.act(inc.guid, "comment", { files: [file(1, { size: W.limits.attachmentMaxBytes + 1 })] }), 403, "ATTACHMENT_TOO_LARGE", "большой файл");
    assert.status(await env.act(inc.guid, "comment", { files: [file(1, { mime: "text/html" })] }), 403, "ATTACHMENT_TYPE", "тип файла");
    await env.act(inc.guid, "close", { resultId: "false_alarm", causeId: "animal" });
    const closed = await env.card(inc.guid);
    assert.eq(closed.state, "closed", "закрыт");
    const late = await env.act(inc.guid, "comment", { comment: "разбор смены" });
    assert.status(late, 200, null, "к закрытому");
    assert.eq([late.body.incident.state, late.body.incident.closedAt, late.body.incident.closeResultId], [closed.state, closed.closedAt, closed.closeResultId], "закрытый не изменился");
    const bare = await makeEnv({ permissions: W.permissions.map((p) => p.key).filter((k) => k !== "incident:comment") });
    const other = await newFire(bare);
    assert.status(await bare.act(other.guid, "comment", { comment: "x" }), 403, "PERMISSION_DENIED", "без права");
  });

  /* ===== Состояние системы (§14.11, §20, решение 2026-11-15) ===== */

  test("Состояние системы: три блока с полями, база общая для сервера; без права — 403; чужую организацию не запросить — 400 (§14.11, §20)", async () => {
    const env = await makeEnv();
    await env.call("POST", "/test/events", { eventTypeId: "fire", deviceIds: ["20000000-0002-4000-8000-000000000001"] });
    const res = await env.call("GET", "/operator/admin/system-status");
    assert.status(res, 200, null, "состояние");
    const s = res.body;
    assert.eq(Object.keys(s).filter((k) => ["database", "retention", "server"].includes(k)).length, 3, "три блока");
    assert.eq(s.database.scope, "server", "база — общая для сервера");
    assert.ok(s.database.parts.length > 0 && s.database.parts[s.database.parts.length - 1].name === "other", "части базы, последняя — other");
    assert.eq(s.server.eventsPerMinute.length, 60, "приём за час по минутам");
    assert.ok(s.server.eventsPerMinute[59] >= 1, "событие этой минуты посчитано");
    assert.eq(s.server.workflowVersion, W.schema.version, "версия машины — действующая");
    assert.eq(s.backup, undefined, "блока резервной копии нет");
    assert.ok(s.retention.oldestIncidentAt !== undefined && s.retention.oldestEventAt !== undefined, "самая старая запись");
    assert.status(await env.call("GET", "/operator/admin/system-status?customerGuid=10000000-0000-4000-8000-000000000001"), 400, "BAD_REQUEST", "чужая организация");
    const bare = await makeEnv({ permissions: W.permissions.map((p) => p.key).filter((k) => k !== "incident:schema:admin") });
    assert.status(await bare.call("GET", "/operator/admin/system-status"), 403, "PERMISSION_DENIED", "без права");
  });

  /* ===== Окна плановых работ (ТЗ-21, §14.12, §14.5 п. 6) ===== */

  const MW_SMOKE = "20000000-0002-4000-8000-000000000005";
  const MW_OTHER = "20000000-0002-4000-8000-000000000001";
  const MW_FLOOR = "30000000-0000-4000-8000-000000000002";
  const MW_CAM = "20000000-0001-4000-8000-000000000031";
  const MW_H = 3600000;
  const mwIso = (ms) => new Date(ms).toISOString();
  const mwMake = (env, spec) => env.call("POST", "/operator/maintenance-windows", Object.assign({ description: "работы", timeZone: "UTC", recurrence: null }, spec));
  const mwFire = (env, dev, extra) => env.call("POST", "/test/events", Object.assign({ eventTypeId: "fire", deviceIds: [dev || MW_SMOKE] }, extra));
  const mwLowest = Math.min(...LEVELS);

  test("Окно работ: список набора, создание, событие в окне при suppress — инцидента нет, итог со ссылкой на окно (ТЗ-21)", async () => {
    const env = await makeEnv();
    const list = await env.call("GET", "/operator/maintenance-windows");
    assert.status(list, 200, null, "список");
    assert.ok(list.body.length === window.IM_FIXTURE.maintenanceWindows.length && list.body.every((w) => w.status !== "active"), "окна набора не идут сейчас");
    const w = await mwMake(env, { deviceGuid: MW_SMOKE, startsAt: mwIso(env.now), endsAt: mwIso(env.now + MW_H) });
    assert.status(w, 201, null, "создание");
    assert.eq([w.body.status, w.body.createdBy && w.body.createdBy.id], ["active", ME], "идёт, автор — я");
    const r = await mwFire(env);
    assert.eq([r.status, r.body.created, r.body.alarmNumber, r.body.maintenance], [200, 0, null, { windowId: w.body.id, mode: "suppress" }], "подавлено");
    const other = await mwFire(env, MW_OTHER);
    assert.ok(other.body.created >= 1 && other.body.maintenance === null, "другое устройство — как обычно");
  });

  test("Окно работ при mark: инцидент с окном и низшим уровнем справочника, priorityManual false; карточка — окно (ТЗ-21)", async () => {
    const env = await makeEnv({ workflowPatch: { maintenance: { mode: "mark" } } });
    const w = await mwMake(env, { deviceGuid: MW_SMOKE, startsAt: mwIso(env.now), endsAt: mwIso(env.now + MW_H) });
    const r = await mwFire(env);
    assert.status(r, 201, null, "создан");
    const inc = r.body.incidents[0];
    assert.eq([inc.maintenanceWindowId, inc.priority, inc.priorityManual], [w.body.id, mwLowest, false], "помечен");
    assert.eq(inc.maintenanceWindows.map((x) => x.id), [w.body.id], "окна карточки");
  });

  test("Окно работ: полуинтервал — ровно в конец вне окна; группа с вложенными; без победителя — окна нет (ТЗ-21)", async () => {
    const env = await makeEnv();
    await mwMake(env, { deviceGuid: MW_SMOKE, startsAt: mwIso(env.now), endsAt: mwIso(env.now + MW_H) });
    const atEnd = await mwFire(env, MW_SMOKE, { occurredAt: mwIso(env.now + MW_H) });
    assert.ok(atEnd.body.created >= 1 && atEnd.body.maintenance === null, "в конец окна — инцидент");
    await mwMake(env, { sourceGroupGuid: MW_FLOOR, startsAt: mwIso(env.now), endsAt: mwIso(env.now + MW_H) });
    assert.eq((await mwFire(env, MW_CAM)).body.created, 0, "камера во вложенной группе — в окне");
    const bare = await makeEnv({ fixturePatch: { rules: [] } });
    await mwMake(bare, { deviceGuid: MW_SMOKE, startsAt: mwIso(bare.now), endsAt: mwIso(bare.now + MW_H) });
    assert.eq((await mwFire(bare)).body.maintenance, null, "без правила-победителя окно не названо");
  });

  test("Повтор окна: через полночь по поясу окна и перевод часов вперёд (ТЗ-21, §14.12)", async () => {
    const env = await makeEnv();
    // Даты — от текущего времени стенда, чтобы тест не устарел: ближайшая пятница не раньше чем через двое суток
    // и ближайшее будущее последнее воскресенье марта (в Европе часы переводят вперёд в 01:00Z)
    const DAY = 24 * MW_H;
    const day0 = (ms) => Math.floor(ms / DAY) * DAY;
    let fri = day0(env.now + 2 * DAY);
    while (new Date(fri).getUTCDay() !== 5) fri += DAY;
    const lastMarchSunday = (y) => { let d = Date.UTC(y, 2, 31); while (new Date(d).getUTCDay() !== 0) d -= DAY; return d; };
    let dst = lastMarchSunday(new Date(env.now).getUTCFullYear());
    if (dst < env.now + 2 * DAY) dst = lastMarchSunday(new Date(env.now).getUTCFullYear() + 1);
    const at = (base, h, m) => mwIso(base + h * MW_H + m * 60000);
    const end = mwIso(Math.max(fri, dst) + 7 * DAY);
    // Пн–пт 22:00–02:00 по Москве (UTC+3): ночь с пятницы на субботу — в окне, с субботы на воскресенье — нет
    await mwMake(env, { deviceGuid: MW_SMOKE, timeZone: "Europe/Moscow", startsAt: mwIso(env.now), endsAt: end, recurrence: { days: [1, 2, 3, 4, 5], startTime: "22:00", endTime: "02:00" } });
    assert.eq((await mwFire(env, MW_SMOKE, { occurredAt: at(fri, 22, 30) })).body.created, 0, "сб 01:30 МСК — интервал пятницы");
    assert.ok((await mwFire(env, MW_SMOKE, { occurredAt: at(fri + DAY, 22, 30) })).body.created >= 1, "вс 01:30 МСК — вне окна");
    assert.ok((await mwFire(env, MW_SMOKE, { occurredAt: at(fri - DAY, 23, 0) })).body.created >= 1, "пт 02:00 МСК ровно — вне окна");
    // Берлин, последнее воскресенье марта: 02:00 → 03:00. Повтор «вс 02:30–04:00»: 02:30 нет — начало 03:30 CEST (01:30Z), конец 04:00 CEST (02:00Z)
    await mwMake(env, { deviceGuid: MW_OTHER, timeZone: "Europe/Berlin", startsAt: mwIso(env.now), endsAt: end, recurrence: { days: [7], startTime: "02:30", endTime: "04:00" } });
    assert.ok((await mwFire(env, MW_OTHER, { occurredAt: at(dst, 1, 15) })).body.created >= 1, "03:15 CEST — до начала");
    assert.eq((await mwFire(env, MW_OTHER, { occurredAt: at(dst, 1, 30) })).body.created, 0, "03:30 CEST — начало");
    assert.ok((await mwFire(env, MW_OTHER, { occurredAt: at(dst, 2, 0) })).body.created >= 1, "04:00 CEST — конец, вне окна");
  });

  test("Окно работ: правка будущего, идущее — только конец и описание, досрочное завершение, удаление; коды отказов (ТЗ-21)", async () => {
    const env = await makeEnv();
    const fut = await mwMake(env, { deviceGuid: MW_SMOKE, startsAt: mwIso(env.now + MW_H), endsAt: mwIso(env.now + 2 * MW_H) });
    const fid = enc(fut.body.id);
    assert.status(await env.call("PUT", `/operator/maintenance-windows/${fid}`, { deviceGuid: MW_OTHER, startsAt: mwIso(env.now + MW_H), endsAt: mwIso(env.now + 3 * MW_H), timeZone: "UTC", recurrence: null, description: "x" }), 200, null, "будущее правится целиком");
    assert.status(await env.call("POST", `/operator/maintenance-windows/${fid}/end`, {}), 422, "FORM_FIELD_INVALID", "будущее не завершают");
    assert.status(await env.call("DELETE", `/operator/maintenance-windows/${fid}`), 204, null, "будущее удаляется");
    const cur = await mwMake(env, { deviceGuid: MW_SMOKE, startsAt: mwIso(env.now), endsAt: mwIso(env.now + MW_H) });
    const cid = enc(cur.body.id);
    const body = { deviceGuid: MW_SMOKE, startsAt: cur.body.startsAt, timeZone: "UTC", recurrence: null };
    assert.status(await env.call("PUT", `/operator/maintenance-windows/${cid}`, Object.assign({}, body, { startsAt: mwIso(env.now - 2 * MW_H), endsAt: cur.body.endsAt, description: "x" })), 409, "MAINTENANCE_WINDOW_ACTIVE", "начало идущего");
    assert.status(await env.call("PUT", `/operator/maintenance-windows/${cid}`, Object.assign({}, body, { endsAt: mwIso(env.now + 2 * MW_H), description: "продлили" })), 200, null, "конец и описание идущего");
    assert.status(await env.call("DELETE", `/operator/maintenance-windows/${cid}`), 409, "MAINTENANCE_WINDOW_ACTIVE", "удалить идущее");
    const ended = await env.call("POST", `/operator/maintenance-windows/${cid}/end`, {});
    assert.status(ended, 200, null, "досрочно");
    assert.eq([ended.body.status, Date.parse(ended.body.endsAt), Date.parse(ended.body.endedEarlyAt)], ["ended", env.now, env.now], "конец — сейчас");
    assert.ok((await mwFire(env)).body.created >= 1, "после завершения — инцидент");
    assert.status(await env.call("POST", `/operator/maintenance-windows/${cid}/end`, {}), 409, "MAINTENANCE_WINDOW_ENDED", "уже закончилось");
    assert.status(await env.call("PUT", `/operator/maintenance-windows/${cid}`, Object.assign({}, body, { endsAt: mwIso(env.now + MW_H), description: "x" })), 409, "MAINTENANCE_WINDOW_ENDED", "править закончившееся");
    assert.status(await mwMake(env, { deviceGuid: MW_SMOKE, sourceGroupGuid: MW_FLOOR, startsAt: mwIso(env.now), endsAt: mwIso(env.now + MW_H) }), 422, "FORM_FIELD_INVALID", "и устройство, и группа");
    assert.status(await mwMake(env, { deviceGuid: MW_SMOKE, startsAt: mwIso(env.now), endsAt: mwIso(env.now + MW_H), timeZone: "Mars/Base" }), 422, "FORM_FIELD_INVALID", "неизвестный пояс");
    assert.status(await env.call("DELETE", `/operator/maintenance-windows/${UNKNOWN}`), 404, "NOT_FOUND", "нет окна");
  });

  test("Окно работ без права maintenance:edit — 403 на создание, правку, удаление и завершение; список виден (ТЗ-21, §5)", async () => {
    const env = await makeEnv({ permissions: W.permissions.map((p) => p.key).filter((k) => k !== "maintenance:edit") });
    const id = enc(window.IM_FIXTURE.maintenanceWindows[1].id);
    assert.status(await mwMake(env, { deviceGuid: MW_SMOKE, startsAt: mwIso(env.now + MW_H), endsAt: mwIso(env.now + 2 * MW_H) }), 403, "PERMISSION_DENIED", "создать");
    assert.status(await env.call("PUT", `/operator/maintenance-windows/${id}`, { deviceGuid: MW_SMOKE, startsAt: mwIso(env.now + MW_H), endsAt: mwIso(env.now + 2 * MW_H), timeZone: "UTC" }), 403, "PERMISSION_DENIED", "править");
    assert.status(await env.call("DELETE", `/operator/maintenance-windows/${id}`), 403, "PERMISSION_DENIED", "удалить");
    assert.status(await env.call("POST", `/operator/maintenance-windows/${id}/end`, {}), 403, "PERMISSION_DENIED", "завершить");
    assert.status(await env.call("GET", "/operator/maintenance-windows"), 200, null, "список");
  });

  test("Идущие окна оператору: только видимые по доступу, интервал «сейчас», ближайшая смена; поток — maintenance.windows_changed (ТЗ-21, §14.12)", async () => {
    // Оператор ТЦ видит только устройства «Торгового центра»: окно на «1-й этаж» Главного офиса ему не видно
    const env = await makeEnv({ roles: ["Оператор ТЦ"] });
    const got = [];
    const stop = env.api.subscribe((m) => got.push(m));
    try {
      const empty = await env.call("GET", "/operator/maintenance-windows/current");
      assert.status(empty, 200, null, "идущие окна");
      assert.eq([empty.body.windows, empty.body.nextChangeAt], [[], null], "окон набора сейчас нет");
      const mine = await mwMake(env, { deviceGuid: MW_SMOKE, startsAt: mwIso(env.now), endsAt: mwIso(env.now + MW_H), description: "замена датчика" });
      await mwMake(env, { sourceGroupGuid: MW_FLOOR, startsAt: mwIso(env.now), endsAt: mwIso(env.now + 2 * MW_H) });
      const later = await mwMake(env, { deviceGuid: MW_SMOKE, startsAt: mwIso(env.now + 3 * MW_H), endsAt: mwIso(env.now + 4 * MW_H) });
      const cur = await env.call("GET", "/operator/maintenance-windows/current");
      assert.eq(cur.body.windows.map((w) => [w.id, w.deviceGuid, w.description, w.endsAt]), [[mine.body.id, MW_SMOKE, "замена датчика", mwIso(env.now + MW_H)]], "только видимое и идущее");
      assert.ok(cur.body.windows[0].objectName, "у окна — имя объекта");
      assert.eq(cur.body.nextChangeAt, mwIso(env.now + MW_H), "ближайшая смена — конец идущего");
      await new Promise((r) => setTimeout(r, 200));
      assert.ok(got.filter((m) => m.type === "maintenance.windows_changed").length >= 3, "поток о создании окон");
      const n = got.length;
      assert.status(await env.call("POST", `/operator/maintenance-windows/${enc(mine.body.id)}/end`, {}), 200, null, "досрочно");
      await new Promise((r) => setTimeout(r, 200));
      assert.ok(got.slice(n).some((m) => m.type === "maintenance.windows_changed"), "поток о завершении");
      const after = await env.call("GET", "/operator/maintenance-windows/current");
      assert.eq([after.body.windows, after.body.nextChangeAt], [[], mwIso(env.now + 3 * MW_H)], "после завершения окон нет, следующее — начало будущего");
      assert.ok(later.status === 201, "будущее создано");
    } finally {
      stop();
    }
  });

  test("Закрытие «Плановой проверкой» со ссылкой на окно: из пересекающихся, чужое — 422; переоткрытие очищает (ТЗ-21, §2.2)", async () => {
    const env = await makeEnv({ workflowPatch: { maintenance: { mode: "mark" }, limits: { maxActive: null } } });
    const w = await mwMake(env, { deviceGuid: MW_SMOKE, startsAt: mwIso(env.now), endsAt: mwIso(env.now + MW_H) });
    const far = await mwMake(env, { deviceGuid: MW_OTHER, startsAt: mwIso(env.now), endsAt: mwIso(env.now + MW_H) });
    const inc = (await mwFire(env)).body.incidents[0];
    assert.status(await env.act(inc.guid, "claim", {}, "queue"), 200, null, "взят");
    assert.eq((await env.act(inc.guid, "close", { resultId: "drill", maintenanceWindowId: far.body.id, comment: "работы" })).status, 422, "чужое окно");
    // Поле окна видно только у «Плановой проверки»: своё окно в невидимом поле — тоже 422, а не записанная ссылка (ARCH-09)
    const hidden = await env.act(inc.guid, "close", { resultId: "false_alarm", causeId: "animal", comment: "тест", maintenanceWindowId: w.body.id });
    assert.status(hidden, 422, "FORM_FIELD_INVALID", "окно у «Ложной тревоги»");
    assert.eq(hidden.body.messageVars, { name: ["workflow.form.close.field.maintenanceWindowId"] }, "отказ — по полю окна");
    assert.eq((await env.card(inc.guid)).state, "in_progress", "не закрыт");
    const ok =await env.act(inc.guid, "close", { resultId: "drill", maintenanceWindowId: w.body.id, comment: "работы" });
    assert.status(ok, 200, null, "закрыт");
    assert.eq(ok.body.incident.closeMaintenanceWindowId, w.body.id, "ссылка на окно");
    const re = await env.act(inc.guid, "reopen", { comment: "ещё раз" });
    assert.status(re, 200, null, "переоткрыт");
    assert.eq(re.body.incident.closeMaintenanceWindowId, null, "ссылка очищена");
  });

  /* ===== Ручная смена приоритета (ТЗ-13, §2.5, §4, §6.3) ===== */

  const LOW = LEVELS[LEVELS.length - 1];
  // Норматив таймера для уровня: строка overrides только по приоритету, иначе byPriority, иначе defaultSec (§4, правило 2)
  const normOf = (timerId, level) => {
    const t = W.timers.find((x) => x.id === timerId);
    const o = (t.overrides || []).find((x) => x.priority === level && Object.keys(x).length === 2);
    return o ? o.sec : (t.byPriority || {})[String(level)] != null ? t.byPriority[String(level)] : t.defaultSec;
  };

  test("Смена приоритета: уровень новый, priorityManual, версия выросла, журнал «было → стало, кто, почему» (ТЗ-13)", async () => {
    const env = await makeEnv();
    const inc = await newFire(env);
    const res = await env.act(inc.guid, "change_priority", { priority: String(LOW), comment: "ошибка правила" });
    assert.status(res, 200, null, "смена приоритета");
    const c = res.body.incident;
    assert.eq([c.priority, c.priorityManual, c.state], [LOW, true, inc.state], "инцидент");
    assert.ok(Number(c.version) > Number(inc.version), `версия выросла: ${inc.version} → ${c.version}`);
    const e = lastJournal(c);
    assert.eq([e.templateKey, e.actor.id, e.vars.from, e.vars.to, e.vars.comment], ["workflow.journal.priority_changed", ME, TOP, LOW, "ошибка правила"], "запись журнала");
  });

  test("Смена приоритета: очередь сортируется по новому уровню (ТЗ-13, §7)", async () => {
    const env = await makeEnv();
    const low = (await env.all("open")).filter((e) => e.state === "new").sort((a, b) => a.priority - b.priority)[0];
    assert.ok(low.priority < TOP, "есть новый ниже самого срочного");
    assert.status(await env.act(low.guid, "change_priority", { priority: String(TOP), comment: "поднять" }), 200, null, "поднять");
    const list = await env.all("open");
    const at = list.findIndex((e) => e.guid === low.guid);
    assert.ok(list.slice(0, at).every((e) => e.priority >= TOP) && list.slice(at).every((e) => e.priority <= TOP), `порядок: ${list.map((e) => e.priority).join(",")}`);
  });

  test("Смена приоритета без права incident:priority — 403 PERMISSION_DENIED (ТЗ-13, §5)", async () => {
    const env = await makeEnv({ permissions: W.permissions.map((p) => p.key).filter((k) => k !== "incident:priority") });
    const inc = await newFire(env);
    assert.status(await env.act(inc.guid, "change_priority", { priority: String(LOW), comment: "x" }), 403, "PERMISSION_DENIED", "без права");
  });

  test("Смена приоритета без причины — 422, приоритет прежний (ТЗ-13)", async () => {
    const env = await makeEnv();
    const inc = await newFire(env);
    assert.ok(W.transitions.some((t) => t.id === "change_priority"), "есть действие change_priority");
    assert.eq((await env.act(inc.guid, "change_priority", { priority: String(LOW), comment: " " })).status, 422, "без причины");
    assert.eq((await env.card(inc.guid)).priority, TOP, "приоритет");
  });

  test("Смена приоритета на тот же уровень — 403 PRIORITY_UNCHANGED, записи в журнале нет (ТЗ-13)", async () => {
    const env = await makeEnv();
    const inc = await newFire(env);
    const before = (await env.card(inc.guid)).journal.length;
    assert.status(await env.act(inc.guid, "change_priority", { priority: String(TOP), comment: "тот же" }), 403, "PRIORITY_UNCHANGED", "тот же уровень");
    assert.eq((await env.card(inc.guid)).journal.length, before, "журнал");
  });

  test("Смена приоритета: ненаступивший срок реакции — от прежней точки отсчёта по нормативу нового уровня (ТЗ-13, §4)", async () => {
    const env = await makeEnv();
    const inc = await newFire(env);
    await env.advance(30);
    const was = await env.card(inc.guid);
    const res = await env.act(inc.guid, "change_priority", { priority: String(LOW), comment: "ниже" });
    assert.status(res, 200, null, "смена");
    const t = res.body.incident.timer;
    assert.eq([t.id, Date.parse(t.dueAt) - Date.parse(was.timer.dueAt)], ["reaction", (normOf("reaction", LOW) - normOf("reaction", TOP)) * 1000], "сдвиг срока реакции");
  });

  test("Смена приоритета: ненаступивший срок закрытия — по нормативу нового уровня; выполненная реакция не тронута (ТЗ-13, §4)", async () => {
    const env = await makeEnv();
    const inc = await newFire(env);
    const was = await env.card(inc.guid);
    const claimed = (await env.act(inc.guid, "claim", {}, "queue")).body.incident;
    const left = Date.parse(was.timer.dueAt) - Date.parse(claimed.timer.serverTime);
    const res = await env.act(inc.guid, "change_priority", { priority: String(LOW), comment: "ниже" });
    assert.status(res, 200, null, "смена");
    assert.eq(Date.parse(res.body.incident.timer.dueAt) - Date.parse(claimed.timer.dueAt), (normOf("resolution", LOW) - normOf("resolution", TOP)) * 1000, "сдвиг срока закрытия");
    const back = (await env.act(inc.guid, "release", { comment: "вернуть" })).body.incident;
    assert.eq([back.timer.id, Date.parse(back.timer.dueAt) - Date.parse(back.timer.serverTime)], ["reaction", left], "реакция — с прежнего остатка");
  });

  test("Смена приоритета: ручной приоритет переживает переоткрытие (ТЗ-13, §2.5)", async () => {
    const env = await makeEnv();
    const inc = await newFire(env);
    await env.act(inc.guid, "claim", {}, "queue");
    assert.status(await env.act(inc.guid, "change_priority", { priority: String(LOW), comment: "ниже" }), 200, null, "смена");
    assert.status(await env.act(inc.guid, "close", { resultId: "false_alarm", causeId: "animal" }), 200, null, "закрыть");
    assert.status(await env.act(inc.guid, "change_priority", { priority: String(TOP), comment: "x" }), 409, "TRANSITION_NOT_ALLOWED_FROM_STATE", "у закрытого нельзя");
    const res = await env.act(inc.guid, "reopen", { comment: "вернули" });
    assert.status(res, 200, null, "переоткрыть");
    assert.eq([res.body.incident.priority, res.body.incident.priorityManual], [LOW, true], "после переоткрытия");
  });

  test("Смена приоритета у привязанного — нельзя: 409 TRANSITION_NOT_ALLOWED_FROM_STATE, приоритет группы — у основного (ТЗ-13, §11.4)", async () => {
    const env = await makeEnv();
    const pair = (await env.all("open")).filter((e) => e.state === "new" && e.eventType.id === "fire" && e.scenarioTitle === FIRE_TITLE && e.priority === TOP);
    assert.status(await env.call("POST", "/operator/incidents/merge", { incidentGuids: pair.map((e) => e.guid) }), 200, null, "объединить");
    const linked = (await Promise.all(pair.map((e) => env.card(e.guid)))).find((c) => c.state === "linked");
    assert.status(await env.act(linked.guid, "change_priority", { priority: String(LOW), comment: "ниже" }), 409, "TRANSITION_NOT_ALLOWED_FROM_STATE", "у привязанного");
  });

  test("Смена приоритета основного: срок группы не позже срока самого строгого участника (ТЗ-13, §4 правило 8, §11.4)", async () => {
    const env = await makeEnv();
    const pair = (await env.all("open")).filter((e) => e.state === "new" && e.eventType.id === "fire" && e.scenarioTitle === FIRE_TITLE && e.priority === TOP);
    const primary = (await env.call("POST", "/operator/incidents/merge", { incidentGuids: pair.map((e) => e.guid) })).body.incident;
    await env.advance(30);
    const was = await env.card(primary.guid);
    const res = await env.act(primary.guid, "change_priority", { priority: String(LOW), comment: "ниже" });
    assert.status(res, 200, null, "понизить основного");
    assert.eq(res.body.incident.timer.dueAt, was.timer.dueAt, "срок группы — по строгому привязанному, не позже");
  });

  // Группа: основной — самый срочный новый пожар сценария пожара; второй — `second` (по умолчанию тоже самый срочный)
  const mergeFires = async (env, second) => {
    const fires = (await env.all("open")).filter((e) => e.state === "new" && e.eventType.id === "fire" && e.scenarioTitle === FIRE_TITLE).sort((a, b) => b.priority - a.priority);
    const other = second ? fires.find((e) => e !== fires[0] && second(e)) : fires[1];
    assert.ok(other, "есть второй пожар для группы");
    return (await env.call("POST", "/operator/incidents/merge", { incidentGuids: [fires[0].guid, other.guid] })).body.incident;
  };

  test("Смена приоритета основного: отложили, вернули, сменили — срок группы не сжался и не стал «сейчас» (ТЗ-13, §4 правило 8, §11.4)", async () => {
    const env = await makeEnv();
    const primary = await mergeFires(env);
    assert.status(await env.act(primary.guid, "hold", { reasonId: "third_party", comment: "ждём" }), 200, null, "отложить");
    await env.advance(300);
    assert.status(await env.act(primary.guid, "resume", {}, "card"), 200, null, "возобновить");
    const was = await env.card(primary.guid);
    const res = await env.act(primary.guid, "change_priority", { priority: String(LOW), comment: "ниже" });
    assert.status(res, 200, null, "понизить");
    assert.eq(res.body.incident.timer.dueAt, was.timer.dueAt, "срок группы прежний");
  });

  test("Смена приоритета основного с привязанным: понижение не продлевает срок группы (ТЗ-13, §4 правило 8, §11.4)", async () => {
    const env = await makeEnv();
    const primary = await mergeFires(env, (e) => e.priority < TOP);
    const was = await env.card(primary.guid);
    const res = await env.act(primary.guid, "change_priority", { priority: String(LOW), comment: "ниже" });
    assert.status(res, 200, null, "понизить");
    assert.eq(res.body.incident.timer.dueAt, was.timer.dueAt, "срок группы не позже прежнего");
  });

  test("Смена приоритета основного: сработавший срок группы не срабатывает повторно (ТЗ-13, §4 правило 8)", async () => {
    const env = await makeEnv();
    const primary = await mergeFires(env);
    assert.status(await env.act(primary.guid, "hold", { reasonId: "third_party", comment: "ждём" }), 200, null, "отложить");
    await env.advance(300);
    assert.status(await env.act(primary.guid, "resume", {}, "card"), 200, null, "возобновить");
    const due = Date.parse((await env.card(primary.guid)).timer.dueAt);
    await env.advance(Math.round((due - env.now) / 1000) + GRACE + 5);
    const before = (await env.card(primary.guid)).breaches.length;
    assert.ok(before > 0, "нарушение срока закрытия записано");
    assert.status(await env.act(primary.guid, "change_priority", { priority: String(LOW), comment: "ниже" }), 200, null, "понизить");
    await env.advance(GRACE + 60);
    assert.eq((await env.card(primary.guid)).breaches.length, before, "повторного нарушения нет");
  });

  /* ===== Отложить и возобновить (§6.1, §4) ===== */

  test("Отложить: причина обязательна, норматив закрытия на паузе, срок удержания идёт", async () => {
    const env = await makeEnv();
    const inc = await newFire(env);
    await env.act(inc.guid, "claim", {}, "queue");
    await env.advance(30);
    assert.status(await env.act(inc.guid, "hold", { reasonId: "" }), 422, null, "без причины");
    const before = await env.card(inc.guid);
    const left = Date.parse(before.timer.dueAt) - env.now;
    const res = await env.act(inc.guid, "hold", { reasonId: "third_party", comment: "ждём" });
    assert.status(res, 200);
    const c = res.body.incident;
    assert.eq(c.state, "on_hold", "состояние");
    assert.eq(c.holdReasonId, "third_party", "причина");
    assert.ok(!c.timer.running, "норматив закрытия приостановлен");
    assert.near(c.timer.remainingMs, left, 1000, "остаток норматива сохранён");
    assert.eq(c.holdTimer && c.holdTimer.id, "hold", "срок удержания");
    assert.near(Date.parse(c.holdTimer.dueAt) - env.now, 30 * 60000, 1000, "срок удержания по причине — 30 мин");
  });

  test("Возобновить: норматив закрытия продолжается с остатка, причина удержания снята", async () => {
    const env = await makeEnv();
    const inc = await newFire(env);
    await env.act(inc.guid, "claim", {}, "queue");
    await env.act(inc.guid, "hold", { reasonId: "patrol", comment: "наряд" });
    const held = await env.card(inc.guid);
    await env.advance(600);
    const res = await env.act(inc.guid, "resume", {}, "queue");
    assert.status(res, 200);
    const c = res.body.incident;
    assert.eq(c.state, "in_progress", "состояние");
    assert.eq(c.holdReasonId, null, "причина снята");
    assert.eq(c.holdTimer, null, "срок удержания снят");
    assert.near(Date.parse(c.timer.dueAt) - env.now, held.timer.remainingMs, 1000, "продолжение с остатка, а не заново");
  });

  test("Предельный срок удержания истёк — нарушение «hold», инцидент остаётся отложенным", async () => {
    const env = await makeEnv();
    const inc = await newFire(env);
    await env.act(inc.guid, "claim", {}, "queue");
    await env.act(inc.guid, "hold", { reasonId: "third_party", comment: "ждём" });
    await env.advance(30 * 60 + GRACE + 1);
    const c = await env.card(inc.guid);
    assert.eq(c.state, "on_hold", "состояние");
    assert.ok(c.slaBreached, "отметка нарушения");
    assert.ok(c.breaches.some((b) => b.kind === "hold"), `нарушения: ${JSON.stringify(c.breaches.map((b) => b.kind))}`);
    await env.advance(60);
    assert.eq((await env.card(inc.guid)).breaches.filter((b) => b.kind === "hold").length, 1, "срабатывает один раз на дедлайн");
  });

  /* ===== Вернуть в очередь (§6.1, RULE-07) ===== */

  test("Вернуть в очередь: ничей, норматив закрытия не обнуляется при повторном взятии", async () => {
    const env = await makeEnv();
    const inc = await newFire(env);
    await env.act(inc.guid, "claim", {}, "queue");
    await env.advance(120);
    const res = await env.act(inc.guid, "release", { comment: "не моё" });
    assert.status(res, 200);
    assert.eq(res.body.incident.state, "new", "состояние");
    assert.eq(res.body.incident.owner, null, "владелец");
    assert.eq(res.body.incident.timer.id, "reaction", "снова идёт реакция");
    const again = await env.act(inc.guid, "claim", {}, "queue");
    const left = Date.parse(again.body.incident.timer.dueAt) - env.now;
    const full = W.timers.find((x) => x.id === "resolution").byPriority[TOP] * 1000;
    assert.ok(left <= full - 119000, `норматив закрытия продолжен: осталось ${left} из ${full}`);
  });

  test("«Взял — вернул» эскалацию не откладывает: реакция после «Вернуть в очередь» — с остатка на момент взятия, время в работе не в счёт (§8.3, RULE-104)", async () => {
    const env = await makeEnv();
    const inc = await newFire(env);
    const leftOf = (card) => Date.parse(card.timer.dueAt) - env.now;
    // Взял за 30 с до срока, работал 100 с, вернул — осталось те же 30 с
    await env.advance(Math.round((Date.parse(inc.timer.dueAt) - env.now) / 1000) - 30);
    assert.status(await env.act(inc.guid, "claim", {}, "queue"), 200, null, "взять");
    await env.advance(100);
    let back = await env.act(inc.guid, "release", { comment: "не моё" });
    assert.status(back, 200, null, "вернуть");
    assert.eq([back.body.incident.timer.id, leftOf(back.body.incident)], ["reaction", 30000], "реакция — с остатка 30 с");
    // Ещё круг: 10 с в очереди, взял, вернул — осталось 20 с, остаток не растёт
    await env.advance(10);
    assert.status(await env.act(inc.guid, "claim", {}, "queue"), 200, null, "взять снова");
    await env.advance(50);
    back = await env.act(inc.guid, "release", { comment: "не моё" });
    assert.eq(leftOf(back.body.incident), 20000, "реакция — с остатка 20 с");
    // Остаток истёк — автоэскалация, как без «взял — вернул»
    const fired = await env.advance(20 + GRACE + 1);
    assert.ok(fired.some((f) => f.incidentGuid === inc.guid && f.transitionId === "auto_escalate"), `автоэскалация: ${JSON.stringify(fired)}`);
  });

  test("Выход из МИ — как «Вернуть в очередь»: реакция с остатка на момент взятия, «взял — вышел — вошёл» эскалацию не откладывает (§6.2, RULE-121)", async () => {
    const env = await makeEnv();
    const inc = await newFire(env);
    const leftOf = (card) => Date.parse(card.timer.dueAt) - env.now;
    await env.advance(Math.round((Date.parse(inc.timer.dueAt) - env.now) / 1000) - 20);
    assert.status(await env.act(inc.guid, "claim", {}, "queue"), 200, null, "взять за 20 с до срока");
    await env.advance(5);
    assert.status(await env.call("PUT", "/operator/session/agent-state", { agentState: "offline" }), 200, null, "выйти");
    assert.status(await env.call("PUT", "/operator/session/agent-state", { agentState: "ready" }), 200, null, "войти");
    const c = await env.card(inc.guid);
    assert.eq([c.state, c.timer && c.timer.id, leftOf(c)], ["new", "reaction", 20000], "реакция — с остатка 20 с, а не заново");
  });

  test("«Взять в работу» на выборке и «Отсоединить» эскалацию не откладывают: реакция отсоединённого — с остатка на момент объединения (§11.4, RULE-128)", async () => {
    const env = await makeEnv();
    const fires = (await env.all("open")).filter((e) => e.state === "new" && e.eventType.id === "fire");
    assert.ok(fires.length >= 2, "два новых пожара");
    const [mine, other] = fires;
    assert.status(await env.act(mine.guid, "claim", {}, "queue"), 200, null, "свой в работе");
    const before = await env.card(other.guid);
    const leftOf = (card) => Date.parse(card.timer.dueAt) - env.now;
    await env.advance(Math.round(leftOf(before) / 1000) - 10);
    const merged = await env.call("POST", "/operator/incidents/merge", { incidentGuids: [mine.guid, other.guid] });
    assert.status(merged, 200, null, "взять в работу как одно за 10 с до срока второго");
    assert.eq(merged.body.incident.guid, mine.guid, "основной — свой в работе");
    const joined = (await env.ok("GET", `/operator/admin/audit/actions?incident=${enc(other.guid)}&kind=merge`)).items;
    assert.ok(joined.length > 0 && joined.every((r) => r.relatedIncidentGuid === mine.guid && r.relatedIncidentNumber === mine.number), "аудит объединения — с номером основного");
    await env.advance(30);
    assert.status(await env.call("DELETE", `/operator/incidents/${enc(mine.guid)}/linked/${enc(other.guid)}`), 200, null, "отсоединить");
    const c = await env.card(other.guid);
    assert.eq([c.state, c.timer && c.timer.id, leftOf(c)], ["new", "reaction", 10000], "реакция — с остатка 10 с, а не заново");
  });

  test("«Закрыть» и «Переоткрыть» забывают остаток реакции: после переоткрытия «Вернуть в очередь» — полный норматив (§4, RULE-120)", async () => {
    const env = await makeEnv();
    const inc = await newFire(env);
    const leftOf = (card) => Date.parse(card.timer.dueAt) - env.now;
    const norm = W.timers.find((t) => t.id === "reaction").overrides.find((o) => o.priority === TOP).sec * 1000;
    await env.advance(Math.round(leftOf(inc) / 1000) - 20);
    const cause = W.reasonCatalogs.mass_fault.items[0].id;
    assert.status(await env.act(inc.guid, "close", { resultId: "mass", causeId: cause, comment: "свет" }, "queue"), 200, null, "закрыть массовым сбоем за 20 с до срока");
    await env.advance(60);
    assert.status(await env.act(inc.guid, "reopen", { comment: "вернули" }), 200, null, "переоткрыть");
    await env.advance(30);
    const back = await env.act(inc.guid, "release", { comment: "не моё" });
    assert.status(back, 200, null, "вернуть в очередь");
    assert.eq([back.body.incident.timer.id, leftOf(back.body.incident)], ["reaction", norm], "реакция — полный норматив, а не остаток на момент закрытия");
  });

  test("Первое принятие: acceptedAt и acceptedBy ставит первое взятие, повторное не перезаписывает; закрытый без взятия реакции не имеет (§2.2, план 90)", async () => {
    const env = await makeEnv();
    const inc = await newFire(env);
    assert.eq([inc.acceptedAt, inc.acceptedBy], [null, null], "новый — ещё не принят");
    await env.advance(30);
    const first = (await env.act(inc.guid, "claim", {}, "queue")).body.incident;
    assert.ok(first.acceptedAt && first.acceptedBy && first.acceptedBy.id === first.owner.id, `первое взятие: ${first.acceptedAt}, ${JSON.stringify(first.acceptedBy)}`);
    await env.advance(60);
    assert.status(await env.act(inc.guid, "release", { comment: "не моё" }), 200, null, "вернуть в очередь");
    await env.advance(60);
    const again = (await env.act(inc.guid, "claim", {}, "queue")).body.incident;
    assert.eq([again.acceptedAt, again.acceptedBy.id], [first.acceptedAt, first.acceptedBy.id], "повторное взятие первое принятие не перезаписывает");

    const other = await env.find((e) => e.state === "new" && e.guid !== inc.guid && e.acceptedAt === null);
    const cause = W.reasonCatalogs.mass_fault.items[0].id;
    assert.status(await env.act(other.guid, "close", { resultId: "mass", causeId: cause, comment: "свет" }, "queue"), 200, null, "закрыть «Массовым сбоем» из очереди");
    const reopened = (await env.act(other.guid, "reopen", { comment: "вернули" })).body.incident;
    assert.eq([reopened.state, reopened.acceptedAt], ["in_progress", null], "«Переоткрыть» первое принятие не ставит");
    assert.status(await env.act(other.guid, "release", { comment: "не моё" }), 200, null, "вернуть в очередь");
    const taken = (await env.act(other.guid, "claim", {}, "queue")).body.incident;
    assert.eq([taken.state, taken.acceptedAt, taken.acceptedBy], ["in_progress", null, null], "закрытый без взятия реакции не имеет и после нового взятия");
  });

  test("Первое принятие ставят «Принять» и «Перехватить» из «Ожидает принятия»; перехват взятого первое принятие не меняет (§2.2, план 90)", async () => {
    const env = await makeEnv();
    const as = (who, guid, tr, formValues, surface) => env.call("POST", `/test/operators/${who}/incidents/${enc(guid)}/transitions/${tr}`, { formValues, surface: surface || "card" });
    const [a, b] = (await env.all("open")).filter((e) => e.state === "new" && e.eventType.id === "fire" && e.acceptedAt === null);
    assert.ok(a && b, "есть два новых пожара без принятия");
    assert.status(await as("petrova", a.guid, "transfer", { targetId: ME, comment: "тест" }, "queue"), 200, null, "Петрова передаёт мне из очереди");
    await env.advance(20);
    const accepted = (await env.act(a.guid, "accept", {}, "queue")).body.incident;
    assert.eq([accepted.state, accepted.acceptedBy && accepted.acceptedBy.id, Date.parse(accepted.acceptedAt)], ["in_progress", ME, env.now], "«Принять» — первое принятие");
    assert.status(await env.act(b.guid, "transfer", { targetId: "petrova", comment: "тест" }, "queue"), 200, null, "передаю Петровой из очереди");
    await env.advance(10);
    const taken = (await env.act(b.guid, "takeover", { comment: "срочно" })).body.incident;
    assert.eq([taken.state, taken.acceptedBy && taken.acceptedBy.id, Date.parse(taken.acceptedAt)], ["in_progress", ME, env.now], "«Перехватить» из «Ожидает принятия» — первое принятие");
    // Взятый в наборе — с первым принятием (INC-1846: Петрова взяла в 11:56:54 снимка)
    const foreign = await env.card(await env.guidOf("INC-1846"));
    assert.eq(foreign.acceptedBy && foreign.acceptedBy.id, "petrova", "в наборе взятый Петровой — принят ею");
    const over = (await env.act(foreign.guid, "takeover", { comment: "срочно" })).body.incident;
    assert.eq([over.owner.id, over.acceptedBy.id, over.acceptedAt], [ME, "petrova", foreign.acceptedAt], "перехват в работе первое принятие не меняет");
  });

  test("«Возобновить» ставит первое принятие, только если его ещё нет (инцидент из данных до поля); есть — не меняет (§2.2, план 90)", async () => {
    const incidents = JSON.parse(JSON.stringify(window.IM_FIXTURE.incidents));
    const old = incidents.find((e) => e.number === "INC-1845");
    assert.eq([old.state, old.owner, old.acceptedBy], ["on_hold", ME, ME], "INC-1845 — мой отложенный, принят мной");
    Object.assign(old, { acceptedAt: null, acceptedBy: null });
    const env = await makeEnv({ fixturePatch: { incidents } });
    await env.advance(15);
    const resumed = (await env.act(old.guid, "resume", {}, "card")).body.incident;
    assert.eq([resumed.state, resumed.acceptedBy && resumed.acceptedBy.id, Date.parse(resumed.acceptedAt)], ["in_progress", ME, env.now], "без первого принятия — его ставит «Возобновить»");
    const kept = await env.card(await env.guidOf("INC-1834"));
    const again = (await env.act(kept.guid, "resume", {}, "card")).body.incident;
    assert.eq([again.state, again.acceptedAt], ["in_progress", kept.acceptedAt], "есть — «Возобновить» не меняет");
  });

  test("Привязанный, закрытый вместе с основным, первого принятия не получает; основной получает его при «Взять в работу» (§2.2, §11, план 90)", async () => {
    const env = await makeEnv();
    const fires = (await env.all("open")).filter((e) => e.state === "new" && e.eventType.id === "fire" && e.scenarioTitle === FIRE_TITLE).sort((a, b) => b.priority - a.priority);
    const merged = await env.call("POST", "/operator/incidents/merge", { incidentGuids: [fires[0].guid, fires[1].guid] });
    assert.status(merged, 200, null, "взять как одно");
    const primary = merged.body.incident;
    const other = primary.guid === fires[0].guid ? fires[1] : fires[0];
    assert.eq([primary.state, primary.acceptedBy && primary.acceptedBy.id], ["in_progress", ME], "основной — первое принятие");
    assert.status(await env.act(primary.guid, "close", { resultId: "false_alarm", causeId: "animal", comment: "тест" }), 200, null, "закрыть основной");
    const closed = await env.card(other.guid);
    assert.eq([closed.state, closed.linkedTo, closed.acceptedAt, closed.acceptedBy], ["closed", primary.guid, null, null], "привязанный закрыт без первого принятия");
  });

  /* ===== Смена и статистика: блок «Сейчас» (§23, план 90) ===== */

  const supervisorNow = (env, q) => env.ok("GET", `/operator/supervisor/now${q || ""}`);
  const nowRow = (n, id) => n.operators.find((o) => o.person.id === id);
  // Ближайший после at момент местного времени чч:мм в Москве: пояс без перевода часов, UTC+3
  const MSK = 3 * 3600e3;
  const nextMsk = (at, hh, mm) => {
    const d = new Date(at + MSK);
    const t = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), hh, mm) - MSK;
    return t > at ? t : t + 864e5;
  };

  test("«Сейчас»: смена по границам 08:00 и 20:00 Москвы — в 19:59 и 20:01 разные смены, ночная идёт через полночь, ровно в начало — уже новая; закрыл за смену и медиана реакции — от её начала (§23.1, §23.2, план 90)", async () => {
    assert.eq([W.shift.starts, W.shift.timeZone], [["08:00", "20:00"], "Europe/Moscow"], "смена по умолчанию — в машине");
    const env = await makeEnv();
    let at = Date.parse((await supervisorNow(env)).at);
    // Часы вперёд: сервис «лежал» всё время большого сдвига — молчание оператора считается заново (§14.3), его
    // инциденты не уходят в «Отложен» по «нет связи»; малые сдвиги — с признаком активности
    const jump = async (to) => {
      await env.heartbeat();
      // Часы стенда идут с миллисекундами: сдвиг — до момента или чуть позже, но не раньше
      const res = await env.call("POST", "/test/clock", { advanceSec: Math.ceil((to - at) / 1000), serviceRestart: true });
      assert.status(res, 200, null, "часы вперёд");
      at = Date.parse(res.body.now);
    };
    const go = (sec) => jump(at + sec * 1000);
    const fresh = async () => {
      const res = await env.call("POST", "/test/events", { eventTypeId: "fire", deviceIds: ["20000000-0002-4000-8000-000000000001"] });
      assert.status(res, 201, null, "новое событие");
      return res.body.incidents.find((e) => e.state === "new");
    };
    const span = (n) => [Date.parse(n.shift.from), Date.parse(n.shift.to), n.shift.timeZone];
    const mine = (n) => [nowRow(n, ME).closedThisShift, nowRow(n, ME).medianReactionSec];

    const t1957 = nextMsk(at, 19, 57);
    await jump(t1957);
    const dayFrom = t1957 - (11 * 60 + 57) * 60e3;
    const nightFrom = t1957 + 3 * 60e3;
    const before = await supervisorNow(env);
    assert.eq(span(before), [dayFrom, nightFrom, "Europe/Moscow"], "в 19:57 — дневная смена 08:00–20:00");
    const inc = await fresh();
    await go(30);
    assert.status(await env.act(inc.guid, "claim", {}, "queue"), 200, null, "взять в 19:57:30");
    await go(30);
    assert.status(await env.act(inc.guid, "close", { resultId: "false_alarm", causeId: "animal", comment: "тест" }), 200, null, "закрыть в 19:58");
    await go(60);
    const n1959 = await supervisorNow(env);
    assert.eq(span(n1959), [dayFrom, nightFrom, "Europe/Moscow"], "в 19:59 — та же дневная смена");
    assert.eq(nowRow(n1959, ME).closedThisShift, nowRow(before, ME).closedThisShift + 1, "закрытый в 19:58 — в дневной смене");

    await go(120);
    const n2001 = await supervisorNow(env);
    assert.eq(span(n2001), [nightFrom, nightFrom + 12 * 3600e3, "Europe/Moscow"], "в 20:01 — ночная смена 20:00–08:00 следующего дня");
    assert.eq(mine(n2001), [0, null], "новая смена: закрыл за смену и медиана — заново, от 20:00");
    const a = await fresh();
    await go(40);
    assert.status(await env.act(a.guid, "claim", {}, "queue"), 200, null, "взять через 40 с");
    const b = await fresh();
    await go(60);
    assert.status(await env.act(b.guid, "claim", {}, "queue"), 200, null, "взять через 60 с");
    assert.eq(mine(await supervisorNow(env)), [0, 50], "медиана реакции 40 и 60 с — 50 с");
    const c = await fresh();
    await go(20);
    assert.status(await env.act(c.guid, "claim", {}, "queue"), 200, null, "взять через 20 с");
    assert.eq(mine(await supervisorNow(env)), [0, 40], "медиана реакции 20, 40 и 60 с — середина, 40 с");

    await jump(nextMsk(at, 3, 0));
    const n0300 = await supervisorNow(env);
    assert.eq(span(n0300), [nightFrom, nightFrom + 12 * 3600e3, "Europe/Moscow"], "в 03:00 — ночная смена, начатая накануне в 20:00");
    assert.eq(mine(n0300), [0, 40], "через полночь итоги смены те же");

    const t0800 = nextMsk(at, 8, 0);
    await jump(t0800);
    const n0800 = await supervisorNow(env);
    assert.eq(at, t0800, "часы стенда — ровно 08:00:00.000");
    assert.eq(span(n0800), [t0800, t0800 + 12 * 3600e3, "Europe/Moscow"], "ровно в 08:00 — уже дневная смена");
    assert.eq(mine(n0800), [0, null], "в начале смены итогов ещё нет");
  });

  test("«Сейчас»: строки — все люди с правом incident:accept без отбора по группам; состояние, причина, с какого времени, группы; числа — по всем инцидентам человека; фильтр по дежурной группе; неизвестная группа — строк нет (§23.2, решение 9 плана 90)", async () => {
    const env = await makeEnv();
    const fx = window.IM_FIXTURE;
    const rights = Object.fromEntries(fx.roles.map((r) => [r.name, r.permissions]));
    const accepts = fx.people.operators.filter((o) => o.roles.some((r) => (rights[r] || []).includes("incident:accept"))).map((o) => o.id).sort();
    const n = await supervisorNow(env);
    const at = Date.parse(n.at);
    assert.eq(n.operators.map((o) => o.person.id).sort(), accepts, "строки — все, кто может принять");
    const person = (id) => fx.people.operators.find((o) => o.id === id);
    const shifted = (time) => at - (Date.parse(fx.capturedAt) - Date.parse(time));
    const orlova = nowRow(n, "orlova");
    assert.eq(
      [orlova.person.name, orlova.state, orlova.reasonId, orlova.reasonLabel, Date.parse(orlova.since), orlova.breakOverdue],
      [person("orlova").name, "not_ready", "lunch", window.IM_STRINGS.ru["workflow.session.break.lunch"], shifted(person("orlova").stateSince), false],
      "Орлова — на обеде, с какого времени — из набора; срок обеда (60 мин) ещё не вышел"
    );
    assert.eq([nowRow(n, "kuznetsov").state, nowRow(n, "kuznetsov").since], ["offline", null], "Кузнецов не входил — «Вышел», без времени");
    assert.eq([nowRow(n, "petrova").state, Date.parse(nowRow(n, "petrova").since)], ["busy", shifted(person("petrova").stateSince)], "Петрова — «Занят»: есть свои в работе");
    assert.eq([nowRow(n, ME).state, nowRow(n, ME).reasonId], ["ready", null], "я — «Готов»: свои только отложены");
    assert.eq(nowRow(n, ME).dutyGroups.map((g) => g.id), ["grp-leads"], "мои дежурные группы");
    assert.eq(nowRow(n, "sidorov").dutyGroups.map((g) => [g.id, g.name]), [["grp-response", "Группа реагирования"]], "группы Сидорова — с названием");
    const all = await env.all("all");
    const count = (id, st) => all.filter((e) => e.owner && e.owner.id === id && e.state === st).length;
    accepts.forEach((id) => assert.eq([nowRow(n, id).inProgress, nowRow(n, id).onHold], [count(id, "in_progress"), count(id, "on_hold")], `${id}: в работе и отложено`));
    const s = n.summary;
    assert.eq(s.present + s.onBreak + s.noLink + s.signedOut, n.operators.length, "четыре числа сводки — все строки");
    assert.eq([s.onBreak, s.noLink, s.signedOut], [1, 0, 1], "на перерыве Орлова, вышел Кузнецов");
    const unowned = all.filter((e) => e.state === "new" || (e.state === "pending_acceptance" && !e.owner && e.assignmentGroup)).length;
    assert.eq(s.unowned, unowned, "ничьих — новые и ждущие группу; ждущий человека (INC-1843) — не ничей");

    const g = await supervisorNow(env, "?dutyGroup=grp-response");
    assert.eq(g.operators.map((o) => o.person.id).sort(), ["gusev", "sidorov"], "фильтр — участники группы");
    assert.eq([g.summary.present, g.summary.onBreak, g.summary.noLink, g.summary.signedOut], [2, 0, 0, 0], "числа состояний — по оставшимся строкам");
    assert.eq([g.summary.unowned, g.summary.overdue], [s.unowned, s.overdue], "ничьих и просрочено фильтр не меняет");
    const none = await supervisorNow(env, "?dutyGroup=nobody");
    assert.eq([none.operators.length, none.summary.present + none.summary.onBreak + none.summary.noLink + none.summary.signedOut, none.summary.unowned], [0, 0, s.unowned], "неизвестная группа — строк нет, без ошибки");

    // Решение 9: числа в строке — по всем инцидентам человека, сводка — по видимым старшему
    assert.status(await env.call("PUT", "/test/operators/me/roles", { roles: ["Оператор ТЦ"] }), 200, null, "мне — только «Торговый центр»");
    const narrow = await supervisorNow(env);
    const nums = (r) => [r.inProgress, r.onHold, r.overdue, r.closedThisShift, r.medianReactionSec];
    accepts.filter((id) => id !== ME).forEach((id) => assert.eq(nums(nowRow(narrow, id)), nums(nowRow(n, id)), `${id}: числа не зависят от того, что видит старший`));
    assert.ok(narrow.summary.unowned < s.unowned, `ничьих — по видимым старшему: ${narrow.summary.unowned} из ${s.unowned}`);
    // Тот же INC-1843, но ждущий группу, — ничей: значит, ждущий человека не был посчитан
    const incidents = JSON.parse(JSON.stringify(fx.incidents));
    const inc1843 = incidents.find((e) => e.number === "INC-1843");
    assert.eq([inc1843.state, inc1843.owner], ["pending_acceptance", ME], "INC-1843 в наборе ждёт принятия человеком");
    Object.assign(inc1843, { owner: null, assignmentGroup: "grp-response" });
    const toGroup = await makeEnv({ fixturePatch: { incidents } });
    assert.eq((await supervisorNow(toGroup)).summary.unowned, s.unowned + 1, "INC-1843, ждущий группу, — ничей, ждущий человека — нет");
  });

  test("«Сейчас»: просрочено в строке — только в работе и отложенные, просрочено всего — открытые; свой перерыв и «нет связи» с какого времени; без права supervisor:view — 403 (§23.2, план 90)", async () => {
    const incidents = JSON.parse(JSON.stringify(window.IM_FIXTURE.incidents));
    const by = (number) => incidents.find((e) => e.number === number);
    by("INC-1846").slaBreached = true; // Петрова, в работе
    by("INC-1832").breaches = [{ kind: "resolution", at: "2026-10-03T11:50:00Z" }]; // Петрова, отложен
    Object.assign(by("INC-1843"), { owner: "petrova", slaBreached: true }); // ждёт принятия Петровой — не её в работе
    const env = await makeEnv({ fixturePatch: { incidents } });
    const n = await supervisorNow(env);
    assert.eq(nowRow(n, "petrova").overdue, 2, "у Петровой просрочено — в работе и отложенный, ждущий принятия не считается");
    const all = await env.all("all");
    const overdue = all.filter((e) => ["new", "pending_acceptance", "in_progress", "on_hold"].includes(e.state) && (e.slaBreached || e.breaches.length)).length;
    assert.ok(overdue >= 3, `просроченных открытых в наборе: ${overdue}`);
    assert.eq(n.summary.overdue, overdue, "просрочено всего — открытые с нарушением");

    await env.advance(30);
    assert.status(await env.call("PUT", "/operator/session/agent-state", { agentState: "not_ready", reasonId: "patrol" }), 200, null, "перерыв");
    const breakAt = env.now;
    await env.advance(30);
    const onBreak = nowRow(await supervisorNow(env), ME);
    assert.eq([onBreak.state, onBreak.reasonId, Date.parse(onBreak.since)], ["not_ready", "patrol", breakAt], "на перерыве — с его начала");
    assert.status(await env.call("PUT", "/operator/session/agent-state", { agentState: "ready" }), 200, null, "вернуться");
    const backAt = env.now;
    const back = await supervisorNow(env);
    assert.eq([nowRow(back, ME).state, Date.parse(nowRow(back, ME).since)], ["ready", backAt], "на месте — с возврата");
    await env.heartbeat();
    const seen = env.now;
    assert.status(await env.call("POST", "/test/clock", { advanceSec: W.session.idleHoldSec + 5 }), 200, null, "молчит дольше idleHoldSec");
    const lost = await supervisorNow(env);
    assert.eq([nowRow(lost, ME).state, Date.parse(nowRow(lost, ME).since), lost.summary.noLink], ["no_link", seen, 1], "нет связи — с последнего признака активности");
    // Связь вернулась: в журнале действий — потеря и восстановление, на месте — с восстановления (§12.3, §12.4, §23.2)
    await env.heartbeat();
    const restoredAt = Date.parse((await supervisorNow(env)).at);
    const restored = await supervisorNow(env);
    assert.eq([nowRow(restored, ME).state, Date.parse(nowRow(restored, ME).since), restored.summary.noLink], ["ready", restoredAt, 0], "связь вернулась — на месте с её восстановления, а не с возврата с перерыва");
    const linkLog = async (kind) => (await env.ok("GET", `/operator/admin/audit/actions?person=${ME}&kind=${kind}`)).items.map((r) => Date.parse(r.at));
    assert.eq([await linkLog("link_lost"), await linkLog("link_restored")], [[seen + W.session.idleHoldSec * 1000], [restoredAt]], "в журнале действий — потеря связи (по истечении idleHoldSec) и её восстановление");
    // Перерыв без связи — всё ещё перерыв
    assert.status(await env.call("PUT", "/operator/session/agent-state", { agentState: "not_ready", reasonId: "patrol" }), 200, null, "снова перерыв");
    const break2 = Date.parse((await supervisorNow(env)).at);
    assert.status(await env.call("POST", "/test/clock", { advanceSec: W.session.idleHoldSec + 5 }), 200, null, "на перерыве молчит дольше idleHoldSec");
    const silent = await supervisorNow(env);
    assert.eq([nowRow(silent, ME).state, Date.parse(nowRow(silent, ME).since), silent.summary.noLink, silent.summary.onBreak], ["not_ready", break2, 0, 2], "перерыв без связи — перерыв, не «нет связи»");

    const bare = await makeEnv({ permissions: W.permissions.map((p) => p.key).filter((k) => k !== "supervisor:view") });
    assert.status(await bare.call("GET", "/operator/supervisor/now"), 403, "PERMISSION_DENIED", "без права — 403");
  });

  test("«Сейчас»: у коллеги «нет связи» — с его последнего признака активности, на перерыве — перерыв; привязанный и закрытый вместе с основным не считаются ни в «закрыл за смену», ни в медиане реакции (§12.3, §23.2, план 90)", async () => {
    const fx = window.IM_FIXTURE;
    // Смена — сутки, началась почти сутки назад: все времена набора — в ней, где бы ни шли часы
    const at = Date.parse((await supervisorNow(await makeEnv())).at);
    const msk = new Date(at + MSK + 600e3);
    const start = `${String(msk.getUTCHours()).padStart(2, "0")}:${String(msk.getUTCMinutes()).padStart(2, "0")}`;
    const shifted = (time) => at - (Date.parse(fx.capturedAt) - Date.parse(time));
    const lastSeen = new Date(Date.parse(fx.capturedAt) - (W.session.idleHoldSec + 60) * 1000).toISOString();
    const people = JSON.parse(JSON.stringify(fx.people));
    people.operators.forEach((o) => ["gusev", "orlova"].includes(o.id) && (o.lastSeenAt = lastSeen));
    const env = await makeEnv({ workflowPatch: { shift: { starts: [start] } }, fixturePatch: { people } });
    const n = await supervisorNow(env);
    assert.ok(Date.parse(n.at) - Date.parse(n.shift.from) > 23 * 3600e3, `смена — сутки: ${n.shift.from}–${n.shift.to}`);
    const gusev = nowRow(n, "gusev");
    assert.eq([gusev.state, Date.parse(gusev.since), n.summary.noLink], ["no_link", shifted(lastSeen), 1], "Гусев молчит дольше idleHoldSec — нет связи с последнего признака");
    assert.eq([nowRow(n, "orlova").state, nowRow(n, "orlova").reasonId, n.summary.onBreak], ["not_ready", "lunch", 1], "Орлова молчит на обеде — всё ещё перерыв");
    assert.eq(nowRow(n, "sidorov").state, "busy", "Сидоров без lastSeenAt — на связи: «Занят», свои в работе");

    // Мои закрытые и принятые: INC-1837 — закрыл и принял я; привязанный к INC-1829 — уже не мой результат
    const median = (xs) => {
      const v = xs.slice().sort((a, b) => a - b);
      return v.length ? (v.length % 2 ? v[(v.length - 1) / 2] : (v[v.length / 2 - 1] + v[v.length / 2]) / 2) : null;
    };
    const expect = (incidents) => {
      const own = incidents.filter((e) => !e.linkedGuid);
      return [
        own.filter((e) => e.state === "closed" && e.closedBy === ME).length,
        median(own.filter((e) => e.acceptedBy === ME).map((e) => (Date.parse(e.acceptedAt) - Date.parse(e.occurredAt)) / 1000)),
      ];
    };
    const mine = (x) => [nowRow(x, ME).closedThisShift, nowRow(x, ME).medianReactionSec];
    assert.eq(mine(n), expect(fx.incidents), "мои закрытые и медиана — по набору");
    const incidents = JSON.parse(JSON.stringify(fx.incidents));
    const inc1837 = incidents.find((e) => e.number === "INC-1837");
    assert.eq([inc1837.state, inc1837.closedBy, inc1837.acceptedBy], ["closed", ME, ME], "INC-1837 закрыл и принял я");
    inc1837.linkedGuid = incidents.find((e) => e.number === "INC-1829").guid;
    const linked = await supervisorNow(await makeEnv({ workflowPatch: { shift: { starts: [start] } }, fixturePatch: { incidents } }));
    assert.eq(mine(linked), expect(incidents), "привязанный INC-1837 не считается ни в закрытых, ни в медиане");
    assert.ok(mine(linked)[0] === mine(n)[0] - 1 && mine(linked)[1] !== mine(n)[1], `без INC-1837 — на одного закрытого меньше и другая медиана: ${mine(n)} → ${mine(linked)}`);
  });

  /* ===== Затянувшийся перерыв (§12.2, §14.10, §22.4, §23.2, план 90, часть В) ===== */

  // Коллега уходит на перерыв и возвращается (стенд); события потока у оператора стенда — по типу
  const breakOf = (env, id, body) => env.call("PUT", `/test/operators/${id}/agent-state`, body);
  // По человеку: Орлова в наборе на обеде (60 мин) — в долгих тестах её обед тоже затягивается
  const overdueEvents = (got, id) => got.filter((m) => m.type === "supervisor.break_overdue" && (!id || m.payload.personId === id));
  const clearedEvents = (got, id) => got.filter((m) => m.type === "supervisor.break_overdue_cleared" && (!id || m.payload.personId === id));
  const settle = () => new Promise((r) => setTimeout(r, 300));
  const PATROL = () => W.session.breakReasons.find((r) => r.id === "patrol");
  // Срок «Обхода» — из стартового набора (§20): 20 мин
  const PATROL_SEC = () => PATROL().maxMinutes * 60;
  async function watchStream(env, body) {
    const got = [];
    const stop = env.api.subscribe((m) => got.push(m));
    try {
      await body(got);
    } finally {
      stop();
    }
  }

  test("Перерыв затянулся: «Обход» 20 мин — через 20 мин старшему supervisor.break_overdue один раз, без инцидента и автора; вернулся — supervisor.break_overdue_cleared; новый перерыв — новое оповещение; вышел из МИ — тоже снятие (§12.2, §14.10, план 90)", async () => {
    assert.eq(PATROL().maxMinutes, 20, "у «Обхода» срок 20 мин — стартовый набор");
    const env = await makeEnv();
    await watchStream(env, async (got) => {
      assert.status(await breakOf(env, "sidorov", { agentState: "not_ready", reasonId: "patrol" }), 200, null, "Сидоров ушёл на обход");
      const since = env.now;
      assert.status(await breakOf(env, "petrova", { agentState: "not_ready", reasonId: "patrol" }), 200, null, "Петрова ушла на обход");
      await env.advance(300);
      assert.status(await breakOf(env, "petrova", { agentState: "ready" }), 200, null, "Петрова вернулась через 5 мин");
      await env.advance(PATROL_SEC() - 301);
      await settle();
      assert.eq(overdueEvents(got).length, 0, "за секунду до срока оповещения нет");
      assert.eq(nowRow(await supervisorNow(env), "sidorov").breakOverdue, false, "за секунду до срока — «нет»");
      await env.advance(2);
      await settle();
      const sent = overdueEvents(got);
      assert.eq(sent.length, 1, "срок вышел — одно оповещение");
      assert.eq(
        [sent[0].incidentGuid, sent[0].actor, sent[0].incident, sent[0].payload],
        [null, null, null, { personId: "sidorov", reasonId: "patrol", since: new Date(since).toISOString(), maxMinutes: 20 }],
        "о человеке: кто, причина, с какого времени, срок; инцидента и автора нет"
      );
      const late = nowRow(await supervisorNow(env), "sidorov");
      assert.eq([late.state, late.breakOverdue], ["not_ready", true], "в «Сейчас» — срок вышел");
      await env.advance(600);
      await settle();
      assert.eq(overdueEvents(got).length, 1, "второй раз за тот же перерыв — нет");
      assert.eq(clearedEvents(got, "petrova").length, 0, "вернулась до срока — снятия нет: оповещения не было и быть не могло");

      assert.status(await breakOf(env, "sidorov", { agentState: "ready" }), 200, null, "Сидоров вернулся");
      await settle();
      assert.eq(clearedEvents(got).map((m) => [m.incidentGuid, m.actor, m.incident, m.payload]), [[null, null, null, { personId: "sidorov" }]], "вернулся — снятие");
      const back = nowRow(await supervisorNow(env), "sidorov");
      assert.eq([back.state === "not_ready", back.breakOverdue], [false, false], "вернулся — не на перерыве, «нет»");

      assert.status(await breakOf(env, "sidorov", { agentState: "not_ready", reasonId: "patrol" }), 200, null, "снова на обход");
      await env.advance(PATROL_SEC());
      await settle();
      assert.eq(overdueEvents(got, "sidorov").length, 2, "новый перерыв — свой срок и новое оповещение; ровно в срок — уже затянулся");
      assert.status(await breakOf(env, "sidorov", { agentState: "offline" }), 200, null, "вышел из МИ с перерыва");
      await settle();
      assert.eq(clearedEvents(got, "sidorov").length, 2, "вышел из МИ — тоже снятие");
      await env.advance(PATROL_SEC() + 60);
      await settle();
      assert.eq([overdueEvents(got, "sidorov").length, clearedEvents(got, "sidorov").length], [2, 2], "после конца перерыва — ничего");
    });
  });

  test("Перерыв затянулся: кому — только с правом supervisor:view; о своём перерыве — ничего, а своя строка в «Сейчас» — «да»; о человеке без incident:accept — оповещения нет, снятие — есть, и когда роль забрали после оповещения (§12.2, §23.2, план 90)", async () => {
    const bare = await makeEnv({ permissions: W.permissions.map((p) => p.key).filter((k) => k !== "supervisor:view") });
    await watchStream(bare, async (got) => {
      assert.status(await breakOf(bare, "sidorov", { agentState: "not_ready", reasonId: "patrol" }), 200, null, "Сидоров ушёл на обход");
      await bare.advance(PATROL_SEC() + 1);
      assert.status(await breakOf(bare, "sidorov", { agentState: "ready" }), 200, null, "вернулся");
      await settle();
      assert.eq([overdueEvents(got).length, clearedEvents(got).length], [0, 0], "без права supervisor:view — ни оповещения, ни снятия");
    });

    const env = await makeEnv();
    await watchStream(env, async (got) => {
      assert.status(await env.call("PUT", "/operator/session/agent-state", { agentState: "not_ready", reasonId: "patrol" }), 200, null, "старший сам ушёл на обход");
      await env.advance(PATROL_SEC() + 1);
      await settle();
      assert.eq(overdueEvents(got).length, 0, "о своём перерыве — оповещения нет");
      assert.eq(nowRow(await supervisorNow(env), ME).breakOverdue, true, "своя строка — «да»: это таблица, а не оповещение");
      assert.status(await env.call("PUT", "/operator/session/agent-state", { agentState: "ready" }), 200, null, "вернулся");
      await settle();
      assert.eq(clearedEvents(got).length, 0, "о своём перерыве — и снятия нет");
    });

    // Оповещение — только о людях из строк «Сейчас»: без incident:accept человека там нет
    const env2 = await makeEnv();
    // Стенд — как собственный запрос коллеги: без права agent:set_not_ready на перерыв не уйти
    assert.status(await env2.call("PUT", "/test/operators/sidorov/roles", { roles: [] }), 200, null, "у Сидорова нет ролей");
    assert.status(await breakOf(env2, "sidorov", { agentState: "not_ready", reasonId: "patrol" }), 403, "PERMISSION_DENIED", "без права на перерыв — 403");
    await watchStream(env2, async (got) => {
      assert.status(await breakOf(env2, "gusev", { agentState: "not_ready", reasonId: "patrol" }), 200, null, "Гусев ушёл на обход");
      assert.status(await env2.call("PUT", "/test/operators/gusev/roles", { roles: [] }), 200, null, "у Гусева забрали роли — нет и incident:accept");
      await env2.advance(PATROL_SEC() + 1);
      assert.status(await breakOf(env2, "gusev", { agentState: "ready" }), 200, null, "вернулся");
      await settle();
      // Снятие — без проверки incident:accept человека: лишнее снятие ничего не меняет (§12.2)
      assert.eq([overdueEvents(got, "gusev").length, clearedEvents(got, "gusev").length], [0, 1], "о человеке без incident:accept — оповещения нет, снятие лишнее");
    });

    // Роль забрали после оповещения: вернулся — снятие приходит, пункт у старшего не висит (§12.2)
    const env3 = await makeEnv();
    await watchStream(env3, async (got) => {
      assert.status(await breakOf(env3, "petrova", { agentState: "not_ready", reasonId: "patrol" }), 200, null, "Петрова ушла на обход");
      await env3.advance(PATROL_SEC() + 1);
      await settle();
      assert.eq(overdueEvents(got, "petrova").length, 1, "срок вышел — оповещение о Петровой");
      assert.status(await env3.call("PUT", "/test/operators/petrova/roles", { roles: [] }), 200, null, "у Петровой забрали роли — нет и incident:accept");
      assert.status(await breakOf(env3, "petrova", { agentState: "ready" }), 200, null, "вернулась");
      await settle();
      assert.eq(clearedEvents(got, "petrova").length, 1, "роль забрали после оповещения — снятие всё равно приходит");
    });
  });

  test("Перерыв затянулся: вернулся раньше такта планировщика — оповещения не было, а снятие приходит; после простоя сервиса — сразу после старта; перерыв из набора — с его начала (§12.2, §14.3, план 90)", async () => {
    const env = await makeEnv();
    const start = env.now;
    await watchStream(env, async (got) => {
      assert.status(await breakOf(env, "sidorov", { agentState: "not_ready", reasonId: "patrol" }), 200, null, "Сидоров ушёл на обход");
      assert.status(await env.call("POST", "/test/clock", { advanceSec: PATROL_SEC() + 1, runScheduler: false, serviceRestart: true }), 200, null, "срок вышел, такт не наступил");
      const row = nowRow(await supervisorNow(env), "sidorov");
      assert.eq(row.breakOverdue, true, "по времени срок вышел — «да» и до такта");
      await settle();
      assert.eq(overdueEvents(got).length, 0, "такта не было — оповещения нет");
      assert.status(await breakOf(env, "sidorov", { agentState: "ready", runScheduler: false }), 200, null, "вернулся до такта");
      await settle();
      assert.eq([overdueEvents(got).length, clearedEvents(got).map((m) => m.payload)], [0, [{ personId: "sidorov" }]], "снятие — и без оповещения: срок по времени вышел");
      await env.advance(60);
      await settle();
      assert.eq(overdueEvents(got, "sidorov").length, 0, "после возврата оповещение уже не уходит");

      // Сервис лежал, срок вышел за время простоя: догон — сразу после старта
      assert.status(await breakOf(env, "petrova", { agentState: "not_ready", reasonId: "patrol" }), 200, null, "Петрова ушла на обход");
      assert.status(await env.call("POST", "/test/clock", { advanceSec: PATROL_SEC() + 300, serviceRestart: true }), 200, null, "сервис лежал дольше срока");
      await settle();
      assert.eq(overdueEvents(got, "petrova").length, 1, "после старта — сразу");
      // Орлова в наборе на обеде (60 мин) с stateSince: перерыв идёт с него, срок — по настройкам на момент загрузки
      const fx = window.IM_FIXTURE;
      const orlova = fx.people.operators.find((o) => o.id === "orlova");
      const shifted = Date.parse(orlova.stateSince) - Date.parse(fx.capturedAt) + start;
      assert.eq(overdueEvents(got, "orlova").map((m) => [m.payload.reasonId, Date.parse(m.payload.since), m.payload.maxMinutes]), [["lunch", shifted, 60]], "перерыв из набора — с его начала");
    });
  });

  test("Перерыв затянулся: причина без срока и перерыв без причины не затягиваются; срок и причина — на начало перерыва: смена срока и удаление причины идущий перерыв не меняют; breakOverdue — строго true/false (§12.2, §23.2, план 90)", async () => {
    const noLimit = await makeEnv({ workflowPatch: { session: { breakReasons: [{ id: "patrol", labelKey: "workflow.session.break.patrol" }] } } });
    await watchStream(noLimit, async (got) => {
      assert.status(await breakOf(noLimit, "sidorov", { agentState: "not_ready", reasonId: "patrol" }), 200, null, "обход без срока");
      assert.status(await noLimit.call("POST", "/test/clock", { advanceSec: 480 * 60 + 1, serviceRestart: true }), 200, null, "прошло больше 8 часов");
      await settle();
      assert.eq([overdueEvents(got).length, nowRow(await supervisorNow(noLimit), "sidorov").breakOverdue], [0, false], "у причины без срока перерыв не затягивается");
    });
    const noReasons = await makeEnv({ workflowPatch: { session: { breakReasons: [] } } });
    await watchStream(noReasons, async (got) => {
      assert.status(await breakOf(noReasons, "sidorov", { agentState: "not_ready" }), 200, null, "перерыв без причины");
      assert.status(await noReasons.call("POST", "/test/clock", { advanceSec: 480 * 60 + 1, serviceRestart: true }), 200, null, "прошло больше 8 часов");
      await settle();
      assert.eq([overdueEvents(got).length, nowRow(await supervisorNow(noReasons), "sidorov").breakOverdue], [0, false], "без причины перерыв не затягивается");
    });

    const env = await makeEnv();
    await watchStream(env, async (got) => {
      assert.status(await breakOf(env, "sidorov", { agentState: "not_ready", reasonId: "patrol" }), 200, null, "Сидоров ушёл на обход (20 мин)");
      const longer = W.session.breakReasons.map((r) => (r.id === "patrol" ? Object.assign({}, r, { maxMinutes: 60 }) : r));
      const version = (await env.ok("GET", "/operator/workflow/active")).schema.version;
      const saved = await env.call("PUT", "/test/workflow", { workflowPatch: { session: { breakReasons: longer } } });
      assert.status(saved, 200, null, "администратор поменял срок «Обхода» на 60 мин");
      assert.eq([saved.body.schemaVersion, (await env.ok("GET", "/operator/workflow/active")).schema.version], [version + 1, version + 1], "новые настройки — новая версия схемы");
      await env.advance(PATROL_SEC() + 1);
      await settle();
      assert.eq(overdueEvents(got, "sidorov").map((m) => m.payload.maxMinutes), [20], "срок — на начало перерыва: 20 мин, а не 60");
      assert.status(await breakOf(env, "sidorov", { agentState: "ready" }), 200, null, "вернулся");
      assert.status(await breakOf(env, "sidorov", { agentState: "not_ready", reasonId: "patrol" }), 200, null, "новый перерыв — по новому сроку");
      await env.advance(PATROL_SEC() + 1);
      await settle();
      assert.eq(overdueEvents(got, "sidorov").length, 1, "через 20 мин нового перерыва — ещё не затянулся: срок теперь 60");

      assert.status(await breakOf(env, "petrova", { agentState: "not_ready", reasonId: "briefing" }), 200, null, "Петрова ушла на инструктаж (30 мин)");
      const without = W.session.breakReasons.filter((r) => r.id !== "briefing");
      assert.status(await env.call("PUT", "/test/workflow", { workflowPatch: { session: { breakReasons: without } } }), 200, null, "причину «Инструктаж» удалили");
      await env.advance(30 * 60 + 1);
      await settle();
      assert.eq(overdueEvents(got, "petrova").map((m) => [m.payload.reasonId, m.payload.maxMinutes]), [["briefing", 30]], "у идущего перерыва срок остался");
      const row = nowRow(await supervisorNow(env), "petrova");
      assert.eq([row.reasonId, row.reasonLabel, row.breakOverdue], [null, null, true], "причины в настройках нет — без причины, срок вышел");
      (await supervisorNow(env)).operators.forEach((r) => assert.eq(typeof r.breakOverdue, "boolean", `${r.person.id}: breakOverdue — true или false`));
    });
  });

  test("Перерыв затянулся: потеря связи на перерыве его не прерывает; одно на перерыв — и после перезапуска сервиса (§12.2, §12.3, §14.3, план 90)", async () => {
    const fx = window.IM_FIXTURE;
    // Орлова в наборе на обеде (60 мин, с 20 мин до снимка) и молчит дольше idleHoldSec
    const people = JSON.parse(JSON.stringify(fx.people));
    const orlova = people.operators.find((o) => o.id === "orlova");
    orlova.lastSeenAt = new Date(Date.parse(fx.capturedAt) - (W.session.idleHoldSec + 60) * 1000).toISOString();
    const env = await makeEnv({ fixturePatch: { people } });
    await watchStream(env, async (got) => {
      await env.advance(40 * 60 + 1);
      await settle();
      assert.eq(overdueEvents(got, "orlova").length, 1, "без связи на обеде — оповещение по сроку");
      const row = nowRow(await supervisorNow(env), "orlova");
      assert.eq([row.state, row.breakOverdue], ["not_ready", true], "без связи — всё ещё перерыв, срок вышел");
      await env.advance(W.session.idleHoldSec * 2);
      await settle();
      assert.eq(overdueEvents(got, "orlova").length, 1, "молчание дальше перерыв не прерывает: второго нет");
      assert.status(await env.call("POST", "/test/clock", { advanceSec: 3600, serviceRestart: true }), 200, null, "сервис перезапущен после ушедшего оповещения");
      await settle();
      assert.eq([overdueEvents(got, "orlova").length, clearedEvents(got, "orlova").length], [1, 0], "после перезапуска — ни второго оповещения, ни снятия");
    });
  });

  /* ===== Передать (§8, RULE-19, RULE-20) ===== */

  test("Передачи не расходуют цепочку автоэскалации и не продлевают реакцию: две передачи нового — не принят, уходит на уровень 1 (§8.3, RULE-76)", async () => {
    const env = await makeEnv();
    const inc = await newFire(env);
    const due = inc.timer.dueAt;
    for (const [n, target] of [[1, "sidorov"], [2, "gusev"]]) {
      // Часть срока уже прошла: начни реакция заново — срок бы сдвинулся
      await env.advance(20);
      const res = await env.act(inc.guid, "transfer", { targetId: target, comment: `передача ${n}` }, "queue");
      assert.status(res, 200, null, `передача ${n}`);
      const c = res.body.incident;
      assert.eq([c.escalationLevel, c.transferCount], [0, n], `после передачи ${n}: уровень 0, передач ${n}`);
      assert.eq([c.timer.id, c.timer.dueAt], ["reaction", due], `после передачи ${n}: реакция продолжается с того же срока`);
    }
    await env.advance(Math.ceil((Date.parse(due) - env.now) / 1000) + GRACE + 1);
    const c = await env.card(inc.guid);
    const first = W.escalation.levels.find((l) => l.level === 1).target;
    assert.eq([c.state, c.owner && c.owner.id, c.escalationLevel, c.transferCount], ["pending_acceptance", first, 1, 2], "автоэскалация — на уровень 1, а не пропуском на 2 и не потолок");
  });

  test("Передать из «В работе»: реакция запускается по нормативу текущего уровня (RULE-76)", async () => {
    const env = await makeEnv();
    const inc = await newFire(env);
    await env.act(inc.guid, "claim", {}, "queue");
    const res = await env.act(inc.guid, "transfer", { targetId: "sidorov", comment: "нужен допуск" });
    assert.status(res, 200);
    const timer = W.timers.find((t) => t.id === "reaction");
    const sec = (timer.overrides.find((o) => o.priority === inc.priority && Object.keys(o).length === 2) || {}).sec || timer.defaultSec;
    const left = Math.round((Date.parse(res.body.incident.timer.dueAt) - env.now) / 1000);
    assert.eq([res.body.incident.timer.id, left], ["reaction", sec], "реакция — полный норматив уровня 0");
  });

  test("Передать человеку: ожидает принятия, адресат в owner, уровень не меняется, передач +1, норматив закрытия на паузе (RULE-76)", async () => {
    const env = await makeEnv();
    const inc = await newFire(env);
    await env.act(inc.guid, "claim", {}, "queue");
    const res = await env.act(inc.guid, "transfer", { targetId: "sidorov", comment: "нужен допуск" });
    assert.status(res, 200);
    const c = res.body.incident;
    assert.eq(c.state, "pending_acceptance", "состояние");
    assert.eq(c.owner && c.owner.id, "sidorov", "owner — человек");
    assert.eq(c.assignmentGroup, null, "группы нет");
    assert.eq([c.escalationLevel, c.transferCount], [0, 1], "уровень не меняется, передач — одна");
    assert.eq(c.ownership, "other", "для меня — чужой");
    assert.eq(c.timer.id, "reaction", "идёт реакция адресата");
    assert.eq(res.body.navigate, "queue", "возврат к очереди");
  });

  test("Передать себе и своей дежурной группе нельзя: нет в вариантах и отказ сервера (§10.1)", async () => {
    const env = await makeEnv();
    const inc = await newFire(env);
    await env.act(inc.guid, "claim", {}, "queue");
    const transfer = actionOf(await env.card(inc.guid), "transfer");
    const ids = transfer.fieldOptions.targetId.options.map((o) => o.id);
    assert.ok(!ids.includes(ME) && !ids.includes("grp-leads"), `варианты: ${ids.join(", ")}`);
    assert.status(await env.act(inc.guid, "transfer", { targetId: ME, comment: "x" }), 403, "TRANSFER_TO_SELF_FORBIDDEN", "себе");
    assert.status(await env.act(inc.guid, "transfer", { targetId: "grp-leads", comment: "x" }), 403, "TRANSFER_TO_SELF_FORBIDDEN", "своей группе");
  });

  test("Строка очереди без вариантов людей: у «Передать» нет targetId, у карточки он есть, «Закрыть» на месте; выборка — с адресатами; размер страницы не больше 200 (решение 74)", async () => {
    const env = await makeEnv();
    const inc = await newFire(env);
    await env.act(inc.guid, "claim", {}, "queue");
    const row = (await env.all("mine")).find((e) => e.guid === inc.guid);
    const inRow = actionOf(row, "transfer");
    assert.ok(inRow.enabled, "в строке «Передать» доступна");
    assert.eq(inRow.fieldOptions.targetId, undefined, "в строке нет вариантов адресата");
    assert.ok(inRow.fieldRules && inRow.fieldRules.comment, "остальные поля формы в строке на месте");
    const inCard = actionOf(await env.card(inc.guid), "transfer").fieldOptions.targetId;
    assert.ok(inCard && inCard.options.length > 0, "в карточке варианты адресата есть");
    assert.ok(actionOf(row, "close").fieldOptions.resultId.options.length > 0, "результаты закрытия в строке на месте");
    // Форма выборки — по-прежнему с адресатами
    const two = (await env.all("open")).filter((e) => e.state === "new" && siteOf(e) === "Главный офис").slice(0, 2).map((e) => e.guid);
    const sel = await env.ok("POST", "/operator/incidents/selection", { mode: "explicit", incidentGuids: two });
    const bulk = sel.actions.find((a) => a.id === "transfer");
    assert.ok(bulk && bulk.fieldOptions.targetId && bulk.fieldOptions.targetId.options.length > 0, "на выборке адресаты есть");
    assert.eq((await env.ok("GET", "/operator/incidents?filter=all&pageSize=1000")).pageSize, 200, "размер страницы урезан до 200");
    assert.eq((await env.ok("GET", `/operator/incidents/${enc(inc.guid)}/linked?pageSize=1000`)).pageSize, 200, "размер страницы привязанных урезан до 200");
  });

  test("Бейдж чужого инцидента в работе — ФИО владельца, ключом каталога: в очереди и в карточке (§2.4, BUG-51)", async () => {
    const env = await makeEnv();
    const guid = await env.guidOf("INC-1846");
    const owner = window.IM_FIXTURE.people.operators.find((o) => o.id === "petrova");
    const row = (await env.all("foreign")).find((e) => e.guid === guid);
    const card = await env.card(guid);
    assert.eq([card.state, card.owner && card.owner.id], ["in_progress", owner.id], "в работе у коллеги");
    for (const [where, inc] of [["очередь", row], ["карточка", card]]) {
      assert.eq(inc.badge.template, "workflow.badge.in_progress.other", `${where}: ключ бейджа`);
      assert.eq(inc.badge.label, owner.name, `${where}: текст бейджа`);
    }
  });

  test("Пояснение в карточке — от сервера по правилам cardNotes машины (§6.3, BUG-80)", async () => {
    const env = await makeEnv();
    const fresh = (await env.all("open")).find((e) => e.state === "new");
    const c1 = await env.card(fresh.guid);
    assert.eq(c1.note && c1.note.key, "workflow.card.note.new", "новый ничей — «никто не взял», а не «обрабатывает Не назначен»");
    const foreign = await env.card(await env.guidOf("INC-1846"));
    assert.ok(foreign.note && /^workflow\.card\.note\.foreign_/.test(foreign.note.key), `чужой в работе: ${foreign.note && foreign.note.key}`);
    assert.ok(foreign.note.text.includes(foreign.owner.name) && !foreign.note.text.includes(".."), `текст: «${foreign.note.text}»`);
    const takeover = actionOf(foreign, "takeover");
    assert.eq(foreign.note.key.endsWith("_takeover"), Boolean(takeover && takeover.enabled), "«перехватите» — только если «Перехватить» доступна");
    await env.act(fresh.guid, "claim", {}, "queue");
    assert.eq((await env.card(fresh.guid)).note, null, "свой в работе — без пояснения");
    await env.act(fresh.guid, "close", { resultId: "false_alarm", causeId: "animal", comment: "тест" }, "card");
    const closed = await env.card(fresh.guid);
    assert.ok(closed.note && closed.note.key.startsWith("workflow.card.note.closed_why_") && closed.note.style === "ok", `закрыт не обработкой: ${closed.note && closed.note.key}`);
    // «Перехватить» видна, но недоступна (лимит активных занят) — «перехватите» не предлагается
    const limited = await makeEnv({ workflowPatch: { limits: { maxActive: 1 } } });
    const mine = (await limited.all("open")).find((e) => e.state === "new");
    await limited.act(mine.guid, "claim", {}, "queue");
    const busy = await limited.card(await limited.guidOf("INC-1846"));
    const t = actionOf(busy, "takeover");
    assert.ok(t && !t.enabled, "«Перехватить» недоступна при занятом лимите");
    assert.ok(busy.note && !busy.note.key.endsWith("_takeover"), `пояснение: ${busy.note && busy.note.key}`);
  });

  test("Чужой в работе: не в «Моих»; в форме «Передать» — без владельца, пояснение про чужой (forms машины, §8.1)", async () => {
    const env = await makeEnv();
    const guid = await env.guidOf("INC-1846");
    assert.ok(!(await env.all("mine")).some((e) => e.guid === guid), "чужой не в «Моих»");
    assert.ok((await env.all("mine")).every((e) => e.owner && e.owner.id === ME), "в «Моих» — только мои");
    const transfer = actionOf(await env.card(guid), "transfer");
    assert.ok(transfer && transfer.enabled, "чужой можно передать");
    const ids = transfer.fieldOptions.targetId.options.map((o) => o.id);
    assert.ok(ids.length && !ids.includes("petrova"), `без текущего владельца: ${ids.join(", ")}`);
    assert.eq(transfer.formNote.key, "workflow.form.transfer.note.1", "пояснение — про чужой");
  });

  test("В форме «Отложить» — только причины оператора: перерыв и потерю связи ставит система (setBy, §4)", async () => {
    const env = await makeEnv();
    const inc = await newFire(env);
    await env.act(inc.guid, "claim", {}, "queue");
    const ids = actionOf(await env.card(inc.guid), "hold").fieldOptions.reasonId.options.map((o) => o.id);
    const own = W.reasonCatalogs.hold.items.filter((i) => i.setBy !== "system").map((i) => i.id);
    assert.eq(ids, own, "причины");
    assert.ok(own.length < W.reasonCatalogs.hold.items.length, "в справочнике есть системные");
  });

  test("«Перехватить» — не адресату: переданное моей группе принимают, а не перехватывают — ни в карточке, ни на панели выборки (§6.1, §7, BUG-55)", async () => {
    const env = await makeEnv();
    const guid = await env.guidOf("INC-1836");
    const card = await env.card(guid);
    assert.eq([card.state, card.ownership], ["pending_acceptance", "target"], "передано моей группе");
    const visible = (acts) => (acts || []).filter((a) => a.visible !== false).map((a) => a.id);
    assert.ok(visible(card.actions).includes("accept") && !visible(card.actions).includes("takeover"), `в карточке: ${visible(card.actions).join(", ")}`);
    const sel = await env.ok("POST", "/operator/incidents/selection", { mode: "explicit", incidentGuids: [guid] });
    assert.ok(!visible(sel.actions).includes("takeover"), `на панели выборки: ${visible(sel.actions).join(", ")}`);
    const res = await env.act(guid, "takeover", { comment: "тест" });
    assert.ok(res.status >= 400, `сервер перехват адресату отклоняет: ${res.status}`);
    assert.eq((await env.card(guid)).state, "pending_acceptance", "состояние не изменилось");
  });

  test("Адресат открывает карточку до «Принять»; «Принять» в строке первой (§6.3, §7, BUG-60)", async () => {
    const env = await makeEnv();
    const inbox = await env.all("inbox");
    for (const n of ["INC-1843", "INC-1836"]) {
      const guid = await env.guidOf(n);
      const row = inbox.find((e) => e.guid === guid);
      assert.eq(row.actions.map((a) => a.id).slice(0, 2), ["accept", "view"], `${n}: начало строки`);
      const card = await env.card(guid);
      const ids = card.actions.filter((a) => a.visible !== false).map((a) => a.id);
      assert.ok(["accept", "reject", "transfer"].every((a) => ids.includes(a)) && !ids.includes("takeover"), `${n}: в карточке ${ids.join(", ")}`);
    }
  });

  test("«Посмотреть» — значок у каждого инцидента очереди, без отдельного права; ничего не меняет (§6.3, §7, RULE-80, RULE-81)", async () => {
    assert.ok(!W.permissions.some((p) => p.key.startsWith("incident:read")), "в каталоге нет права на просмотр");
    // Только права для работы — «Посмотреть» от прав не зависит
    const env = await makeEnv({ permissions: ["incident:claim", "incident:accept"] });
    const all = await env.all("all");
    const states = new Set();
    for (const e of all) {
      const v = e.actions.find((a) => a.id === "view");
      assert.ok(v, `${e.number} (${e.state}/${e.ownership}): нет «Посмотреть»`);
      assert.eq([v.kind, v.style, v.icon, v.enabled], ["nav", "icon", "visibility", true], `${e.number}: «Посмотреть» — значок`);
      states.add(`${e.state}/${e.ownership}`);
    }
    for (const kind of ["new/other", "pending_acceptance/target", "on_hold/owner", "in_progress/other", "closed/owner"]) assert.ok(states.has(kind), `в наборе есть ${kind}`);
    // Свой в работе: основная — «Продолжить», значок тоже есть
    const fresh = all.find((e) => e.state === "new");
    await env.act(fresh.guid, "claim", {}, "queue");
    const mine = (await env.all("mine")).find((e) => e.guid === fresh.guid);
    assert.eq(mine.actions.slice(0, 2).map((a) => a.id), ["open_card", "view"], "свой в работе");
    // Карточка нового — на просмотр, с «Взять»; просмотр ничего не меняет
    const other = all.find((e) => e.state === "new" && e.guid !== fresh.guid);
    const card = await env.card(other.guid);
    assert.eq([card.state, card.readOnly, card.actions.some((a) => a.id === "claim" && a.enabled)], ["new", true, true], "карточка нового");
    assert.eq((await env.card(other.guid)).version, card.version, "просмотр не меняет инцидент");
  });

  test("Передача группе: owner пуст, адресат в assignment_group, бейдж «Вашей группе», «Принять» делает меня владельцем", async () => {
    const env = await makeEnv();
    const inc = await env.card(await env.guidOf("INC-1836"));
    assert.eq(inc.state, "pending_acceptance", "состояние");
    assert.eq(inc.owner, null, "owner пуст");
    assert.eq(inc.assignmentGroup && inc.assignmentGroup.id, "grp-leads", "группа");
    assert.eq(inc.ownership, "target", "адресован мне через группу");
    assert.ok(inc.badge.label.startsWith("Вашей группе"), `бейдж: ${inc.badge.label}`);
    const res = await env.act(inc.guid, "accept", {}, "queue");
    assert.status(res, 200);
    assert.eq(res.body.incident.owner.id, ME, "владелец");
    assert.eq(res.body.incident.assignmentGroup, null, "группа очищена");
  });

  test("Выход из МИ (§8.1, RULE-28): адресованный лично и не принятый уходит дежурной группе, норматив реакции продолжается", async () => {
    const env = await makeEnv();
    const personal = await env.card(await env.guidOf("INC-1843"));
    const forGroup = await env.card(await env.guidOf("INC-1836"));
    assert.eq([personal.state, personal.owner && personal.owner.id], ["pending_acceptance", ME], "INC-1843 адресован мне лично");
    const myGroup = (await env.session()).operator.dutyGroupGuids[0];
    const res = await env.call("PUT", "/operator/session/agent-state", { agentState: "offline" });
    assert.status(res, 200, null, "выйти");
    assert.eq(res.body.session.agentState, "offline", "состояние оператора");
    assert.ok(res.body.affectedIncidents.some((i) => i.guid === personal.guid), "INC-1843 среди изменённых");
    const after = await env.card(personal.guid);
    assert.eq([after.state, after.owner, after.assignmentGroup && after.assignmentGroup.id], ["pending_acceptance", null, myGroup], "передан моей дежурной группе");
    assert.eq(after.escalationLevel, personal.escalationLevel, "уровень эскалации не меняется");
    assert.eq(after.timer && after.timer.dueAt, personal.timer && personal.timer.dueAt, "норматив реакции продолжается, а не начинается заново");
    const group = await env.card(forGroup.guid);
    assert.eq([group.owner, group.assignmentGroup && group.assignmentGroup.id], [null, forGroup.assignmentGroup.id], "адресованный группе не меняется");
    assert.status(await env.call("PUT", "/operator/session/agent-state", { agentState: "ready" }), 200, null, "снова вошёл");
  });

  test("Смены состояния оператора — только переходами машины (session.transitions, §12, BUG-81): перерыв — из «Готов» и с причиной", async () => {
    const env = await makeEnv();
    const put = (body) => env.call("PUT", "/operator/session/agent-state", body);
    const reason = W.session.breakReasons[0].id;
    assert.status(await put({ agentState: "not_ready" }), 422, "FORM_FIELD_REQUIRED", "перерыв без причины");
    assert.status(await put({ agentState: "not_ready", reasonId: "no_such_reason" }), 422, "FORM_FIELD_REQUIRED", "причины нет в справочнике");
    assert.status(await put({ agentState: "not_ready", reasonId: reason }), 200, null, "перерыв с причиной");
    assert.status(await put({ agentState: "offline" }), 200, null, "выйти с перерыва");
    const res = await put({ agentState: "not_ready", reasonId: reason });
    assert.status(res, 409, "TRANSITION_NOT_ALLOWED_FROM_STATE", "из «Вышел» — сразу на перерыв");
    assert.eq(res.body.messageKey, "workflow.error.agent_state_not_allowed", "причина — смена не разрешена");
    assert.eq((await env.session()).agentState, "offline", "состояние не изменилось");
    assert.status(await put({ agentState: "ready" }), 200, null, "войти");
  });

  test("«Занят» — производное от «Готов» (derived машины, §12.1, RULE-99): занятый уходит на перерыв и выходит, как из «Готов»", async () => {
    const env = await makeEnv();
    const put = (body) => env.call("PUT", "/operator/session/agent-state", body);
    const reason = W.session.breakReasons[0].id;
    const busy = W.session.states.find((s) => s.derived);
    assert.ok(busy && busy.derived.of === "ready", "в машине «Занят» — производное от «Готов»");
    const makeBusy = async () => {
      if ((await env.session()).agentState !== busy.id) {
        const x = (await env.all("open")).find((e) => e.state === "new");
        assert.status(await env.act(x.guid, "claim", {}, "queue"), 200, null, "взять в работу");
      }
      assert.eq((await env.session()).agentState, busy.id, "свой в работе — «Занят»");
    };
    await makeBusy();
    const res = await put({ agentState: "not_ready", reasonId: reason });
    assert.status(res, 200, null, "перерыв из «Занят»");
    assert.ok(res.body.affectedIncidents.length > 0, "свои в работе отложены системой");
    assert.status(await put({ agentState: "ready" }), 200, null, "вернуться с перерыва");
    assert.eq((await env.session()).agentState, "ready", "своих в работе нет — «Готов»");
    await makeBusy();
    assert.status(await put({ agentState: "offline" }), 200, null, "выйти из «Занят»");
    assert.eq((await env.session()).agentState, "offline", "вышел");
  });

  test("То же состояние оператора — ничего не меняется (§12.2): ни причины перерыва, ни события в потоке", async () => {
    const env = await makeEnv();
    const put = (body) => env.call("PUT", "/operator/session/agent-state", body);
    const reason = W.session.breakReasons[0].id;
    const got = [];
    const stop = env.api.subscribe((m) => got.push(m));
    const changes = () => got.filter((m) => m.type === "session.agent_state_changed").length;
    assert.status(await put({ agentState: "ready" }), 200, null, "«Готов» из «Готов»");
    assert.status(await put({ agentState: "not_ready", reasonId: reason }), 200, null, "перерыв с причиной");
    await new Promise((r) => setTimeout(r, 300));
    const before = changes();
    for (const reasonId of ["no_such_reason", undefined]) {
      const res = await put({ agentState: "not_ready", reasonId });
      assert.status(res, 200, null, `снова перерыв, причина ${reasonId}`);
      assert.eq([res.body.session.agentState, res.body.session.agentStateReasonId], ["not_ready", reason], `причина прежняя, а не ${reasonId}`);
    }
    await new Promise((r) => setTimeout(r, 300));
    stop();
    assert.eq([before, changes()], [1, 1], "событие смены — только у настоящей смены");
  });

  test("Выход из МИ (§12.1, RULE-37): свои в работе и отложенные сразу возвращаются в очередь; дальше — только просмотр", async () => {
    const env = await makeEnv();
    const taken = (await env.all("open")).find((e) => e.state === "new");
    assert.status(await env.act(taken.guid, "claim", {}, "queue"), 200, null, "взять");
    const mine = (await env.all("open")).filter((e) => ["in_progress", "on_hold"].includes(e.state) && e.owner && e.owner.id === ME);
    assert.ok(mine.some((e) => e.state === "in_progress") && mine.some((e) => e.state === "on_hold"), `у меня есть и в работе, и отложенные: ${mine.map((e) => e.number)}`);
    const res = await env.call("PUT", "/operator/session/agent-state", { agentState: "offline" });
    assert.status(res, 200, null, "выйти");
    for (const inc of mine) {
      assert.ok(res.body.affectedIncidents.some((i) => i.guid === inc.guid), `${inc.number}: среди изменённых`);
      const c = await env.card(inc.guid);
      assert.eq([c.state, c.owner, c.holdReasonId], ["new", null, null], `${inc.number}: новый, ничей, без причины`);
      assert.ok(c.journal.some((j) => /оператор вышел/.test(jt(j))), `${inc.number}: запись в журнале`);
    }
    assert.eq((await env.session()).usage.activeCount + (await env.session()).usage.onHoldCount, 0, "у меня ничего не осталось");
    // Вышедшему — только просмотр, как на перерыве (§10.4); войти — снова «Готов»
    assert.status(await env.act(taken.guid, "claim", {}, "queue"), 403, "AGENT_NOT_READY", "вышел — взять нельзя");
    assert.ok((await env.card(taken.guid)).guid === taken.guid, "просмотр доступен");
    assert.status(await env.call("PUT", "/operator/session/agent-state", { agentState: "ready" }), 200, null, "войти");
    assert.status(await env.act(taken.guid, "claim", {}, "queue"), 200, null, "после входа — снова можно");
  });

  test("Простой сервиса — не молчание оператора: после старта инцидент не отложен «нет связи», норматив закрытия срабатывает (§14.3, RULE-113, RULE-119)", async () => {
    const about = (fired, guid) => fired.filter((f) => f.incidentGuid === guid).map((f) => f.transitionId);
    for (const down of [false, true]) {
      const env = await makeEnv();
      const inc = (await env.all("open")).find((e) => e.state === "new");
      assert.status(await env.act(inc.guid, "claim", {}, "queue"), 200, null, "взять");
      await env.heartbeat(null);
      // Два часа: сервис работал, а оператор молчал — или лежал сам сервис
      const res = await env.call("POST", "/test/clock", { advanceSec: 7200, serviceRestart: down });
      assert.status(res, 200, null, "часы");
      const fired = about(res.body.fired, inc.guid);
      if (down) {
        assert.ok(!fired.includes("system_hold_idle"), `простой: не отложен «нет связи» — ${fired}`);
        assert.ok(fired.some((t) => t.startsWith("resolution_")), `простой: норматив закрытия сработал — ${fired}`);
      } else {
        assert.ok(fired.includes("system_hold_idle"), `молчание: отложен «нет связи» — ${fired}`);
        assert.ok(!fired.some((t) => t.startsWith("resolution_")), `молчание: норматив закрытия на паузе — ${fired}`);
      }
    }
  });

  test("«Карточка только для просмотра» — только тому, у кого она открыта, и не за своё действие (§9, контракт, BUG-105)", async () => {
    const evicted = (got) => got.filter((m) => m.type === "incident.card_evicted");
    // Свой перерыв: инциденты в работе отложены, одна карточка открыта — увёл сам, события нет
    const env = await makeEnv();
    const taken = (await env.all("open")).filter((e) => e.state === "new").slice(0, 2);
    for (const e of taken) assert.status(await env.act(e.guid, "claim", {}, "queue"), 200, null, `взять ${e.number}`);
    await env.heartbeat(taken[0].guid);
    let got = [];
    let stop = env.api.subscribe((m) => got.push(m));
    const res = await env.call("PUT", "/operator/session/agent-state", { agentState: "not_ready", reasonId: W.session.breakReasons[0].id });
    assert.status(res, 200, null, "перерыв");
    assert.ok(taken.every((e) => res.body.affectedIncidents.some((i) => i.guid === e.guid)), "оба отложены системой");
    await new Promise((r) => setTimeout(r, 300));
    stop();
    assert.eq(evicted(got).length, 0, "свой перерыв — событий нет");

    // Свой выход: инциденты в работе ушли в очередь, одна карточка открыта — увёл сам, события нет (BUG-117)
    const out = await makeEnv();
    const mine = (await out.all("open")).filter((e) => e.state === "new").slice(0, 2);
    for (const e of mine) assert.status(await out.act(e.guid, "claim", {}, "queue"), 200, null, `взять ${e.number}`);
    await out.heartbeat(mine[0].guid);
    got = [];
    stop = out.api.subscribe((m) => got.push(m));
    assert.status(await out.call("PUT", "/operator/session/agent-state", { agentState: "offline" }), 200, null, "выйти");
    await new Promise((r) => setTimeout(r, 300));
    stop();
    assert.eq(evicted(got).length, 0, "свой выход — событий нет");

    // Автоэскалация адресованного мне INC-1843: карточка не открыта — события нет; открыта — одно, о нём
    for (const open of [false, true]) {
      const env2 = await makeEnv();
      const guid = await env2.guidOf("INC-1843");
      const card = await env2.card(guid);
      await env2.heartbeat(open ? guid : null);
      got = [];
      stop = env2.api.subscribe((m) => got.push(m));
      const fired = await env2.advance(Math.ceil((Date.parse(card.timer.dueAt) - env2.now) / 1000) + GRACE + 1);
      await new Promise((r) => setTimeout(r, 300));
      stop();
      assert.ok(fired.some((f) => f.incidentGuid === guid && f.transitionId === "auto_escalate"), `${open ? "открыта" : "не открыта"}: автоэскалация сработала`);
      const about = evicted(got).map((m) => [m.incidentGuid, m.payload.transitionId]);
      assert.eq(about, open ? [[guid, "auto_escalate"]] : [], open ? "открыта — одно событие о ней" : "не открыта — событий нет");
    }
  });

  test("Передача адресату, который уже вышел, — сразу его дежурной группе (§8.1, RULE-47)", async () => {
    const env = await makeEnv();
    const mall = (await env.all("open")).find((e) => e.state === "new" && siteOf(e) === "Торговый центр");
    // Кузнецов в наборе вышел, но передать ему можно: список это показывает, но не запрещает
    const target = (await env.ok("GET", `/operator/transfer-targets?incidentGuid=${enc(mall.guid)}`)).find((t) => t.id === "kuznetsov");
    assert.eq([target && target.available], [false], "Кузнецов в списке, не на месте");
    const got = [];
    const stop = env.api.subscribe((m) => got.push(m));
    const sent = await env.act(mall.guid, "transfer", { targetId: "kuznetsov", comment: "тест" }, "queue");
    assert.status(sent, 200, null, "передать Кузнецову");
    // Сразу — в том же запросе, без такта планировщика (§14.3, ARCH-10): в ответе уже его группа
    const r = sent.body.incident;
    assert.eq([r.state, r.owner, r.assignmentGroup && r.assignmentGroup.id], ["pending_acceptance", null, "grp-tc"], "в ответе передачи — у его группы «Охрана ТЦ»");
    await new Promise((res) => setTimeout(res, 300));
    stop();
    const moves = got.filter((m) => m.type === "incident.transitioned" && m.incidentGuid === mall.guid).map((m) => m.payload.transitionId);
    assert.eq(moves, ["transfer", "addressee_signed_out_to_group"], "в потоке — передача, затем «адресат вышел»");
    const c = await env.card(mall.guid);
    assert.eq([c.state, c.owner, c.assignmentGroup && c.assignmentGroup.id], ["pending_acceptance", null, "grp-tc"], "у его группы «Охрана ТЦ»");
    assert.ok(c.journal.some((j) => /Адресат вышел, не приняв/.test(jt(j))), "запись в журнале");
  });

  test("Вышедшему коллеге из своей дежурной группы передать нельзя: передача вернулась бы себе (§10.1, RULE-107)", async () => {
    // Петрова — в «Старших операторах», как и я, и вышла из МИ
    const people = JSON.parse(JSON.stringify(window.IM_FIXTURE.people));
    people.operators.find((o) => o.id === "petrova").agentState = "offline";
    const env = await makeEnv({ fixturePatch: { people } });
    const inc = await env.find((e) => e.state === "new" && e.eventType.id === "fire");
    assert.status(await env.act(inc.guid, "claim", {}, "queue"), 200, null, "взять");
    const options = actionOf(await env.card(inc.guid), "transfer").fieldOptions.targetId.options.map((o) => o.id);
    assert.ok(!options.includes("petrova"), `Петровой нет среди адресатов: ${options}`);
    assert.ok(options.includes("kuznetsov") || options.includes("sidorov"), "другие адресаты есть");
    const res = await env.act(inc.guid, "transfer", { targetId: "petrova", comment: "тест" });
    assert.status(res, 422, "FORM_FIELD_INVALID", "передача вышедшей Петровой");
    assert.eq((await env.card(inc.guid)).state, "in_progress", "инцидент у меня");
  });

  test("Выход из МИ без дежурной группы: адресованный лично возвращается в общую очередь, реакция продолжается с того же срока (§8.1, §6.2, PROC-49)", async () => {
    // Свой набор данных: оператор стенда не состоит ни в одной группе
    const fixture = JSON.parse(JSON.stringify(window.IM_FIXTURE));
    fixture.people.dutyGroups.forEach((g) => (g.members = g.members.filter((m) => m !== ME)));
    const api = (await standWith({ fixture })).api;
    const guid = fixture.incidents.find((i) => i.number === "INC-1843").guid;
    const before = await api.get(`/operator/incidents/${enc(guid)}`);
    assert.eq([before.state, before.timer && before.timer.id], ["pending_acceptance", "reaction"], "ждёт моего принятия, идёт реакция");
    // Минута реакции прошла: перезапуск дал бы другой срок, чем продолжение
    await api.raw("POST", "/operator/session/heartbeat", { openIncidentGuid: null });
    assert.status(await api.raw("POST", "/test/clock", { advanceSec: 60 }), 200, null, "минута прошла");
    const res = await api.raw("PUT", "/operator/session/agent-state", { agentState: "offline" });
    assert.status(res, 200, null, "выйти");
    const card = await api.get(`/operator/incidents/${enc(guid)}`);
    assert.eq([card.state, card.owner, card.assignmentGroup], ["new", null, null], "в общей очереди, ничей");
    assert.eq([card.timer && card.timer.id, card.timer && card.timer.dueAt], ["reaction", before.timer.dueAt], "реакция продолжается с того же срока, а не заново");
    assert.ok(card.journal.some((j) => /Адресат вышел/.test(jt(j))), "запись в журнале");
  });

  test("Закрытый из «Ожидает принятия» группой и переоткрытый — у человека, без группы (§8.1)", async () => {
    const env = await makeEnv();
    const inc = await env.card(await env.guidOf("INC-1836"));
    const close = actionOf((await env.all("inbox")).find((e) => e.guid === inc.guid), "close");
    const res = await env.act(inc.guid, "close", formFor(close, { resultId: "mass" }), "queue");
    assert.status(res, 200);
    assert.eq(res.body.incident.assignmentGroup, null, "после закрытия группы нет");
    const again = await env.act(inc.guid, "reopen", { comment: "вернули" });
    assert.status(again, 200);
    assert.eq(again.body.incident.owner.id, ME, "в работе у меня");
    assert.eq(again.body.incident.assignmentGroup, null, "и не у группы");
    const entry = again.body.incident.journal[again.body.incident.journal.length - 1];
    assert.ok(entry.vars.closeResultLabel, `в записи о переоткрытии — прежний результат: ${entry.text}`);
  });

  test("Отклонить: инцидент снова новый, ничей, уровень эскалации сохранён, реакция продолжается (RULE-82)", async () => {
    const env = await makeEnv();
    const inc = await env.card(await env.guidOf("INC-1843"));
    assert.eq(inc.badge.label, "Вам на принятие", "бейдж личной передачи");
    // Часть срока прошла: начни реакция заново — срок бы сдвинулся
    await env.advance(20);
    const res = await env.act(inc.guid, "reject", { comment: "не мой профиль" });
    assert.status(res, 200);
    const c = res.body.incident;
    assert.eq(c.state, "new", "состояние");
    assert.eq(c.owner, null, "владелец");
    assert.eq(c.escalationLevel, inc.escalationLevel, "уровень сохранён");
    assert.eq([c.timer.id, c.timer.dueAt], ["reaction", inc.timer.dueAt], "реакция продолжается с того же срока");
  });

  test("Права own и any: без incident:transfer:any своё передать можно, чужое — нет (§5)", async () => {
    const all = W.permissions.map((p) => p.key).filter((k) => k !== "incident:schema:admin" && k !== "incident:transfer:any");
    const env = await makeEnv({ permissions: all });
    const inc = await newFire(env);
    await env.act(inc.guid, "claim", {}, "queue");
    assert.status(await env.act(inc.guid, "transfer", { targetId: "sidorov", comment: "своё" }), 200, null, "своё");
    const foreign = await env.find((e) => e.state === "in_progress" && e.ownership === "other");
    const transfer = actionOf(foreign, "transfer");
    assert.ok(!transfer || !transfer.enabled, "у чужого «Передать» недоступно");
    const res = await env.act(foreign.guid, "transfer", { targetId: "sidorov", comment: "чужое" }, "queue");
    assert.status(res, 403, "PERMISSION_DENIED", "чужое");
    assert.ok(/transfer:any/.test(res.body.message), `причина: ${res.body.message}`);
  });

  test("Адресаты передачи: без себя и своих групп; для инцидента — без текущего адресата", async () => {
    const env = await makeEnv();
    const all = await env.ok("GET", "/operator/transfer-targets");
    const ids = all.map((x) => x.id);
    assert.ok(!ids.includes(ME) && !ids.includes("grp-leads"), `список: ${ids.join(", ")}`);
    const inc = await newFire(env);
    await env.act(inc.guid, "claim", {}, "queue");
    await env.act(inc.guid, "transfer", { targetId: "petrova", comment: "x" });
    const forInc = await env.ok("GET", `/operator/transfer-targets?incidentGuid=${enc(inc.guid)}`);
    assert.ok(!forInc.some((x) => x.id === "petrova"), "текущий адресат исключён");
  });

  /* ===== Перехват (§6.1) ===== */

  test("Перехватить чужой: владелец — я, прогресс сценария сохранён; чужая карточка — только просмотр", async () => {
    const env = await makeEnv();
    const foreign = await env.find((e) => e.state === "in_progress" && e.ownership === "other");
    const before = await env.card(foreign.guid);
    assert.ok(before.readOnly, "чужая карточка — просмотр");
    const patch = await env.answer(foreign.guid, { stepId: before.scenario.result.currentStepId, value: null });
    assert.status(patch, 403, "PERMISSION_DENIED", "править чужой сценарий");
    const res = await env.act(foreign.guid, "takeover", { comment: "срочно" });
    assert.status(res, 200);
    const c = res.body.incident;
    assert.eq(c.owner.id, ME, "владелец");
    assert.eq(c.scenarioProgress, before.scenarioProgress, "прогресс сохранён");
    assert.ok(!c.readOnly, "теперь можно править");
  });

  /* ===== Закрыть (§2.2, RULE-23) ===== */

  test("«Обработан» недоступен без обязательных шагов; с ними — выбран по умолчанию и закрывает", async () => {
    const env = await makeEnv();
    const inc = await newFire(env);
    await env.act(inc.guid, "claim", {}, "queue");
    let card = await env.card(inc.guid);
    let results = actionOf(card, "close").fieldOptions.resultId;
    const processed = results.options.find((o) => o.id === "processed");
    assert.ok(processed.disabled && processed.reason, "«Обработан» недоступен и объяснено почему");
    assert.eq(results.defaultValue, null, "по умолчанию ничего не выбрано");
    assert.status(await env.act(inc.guid, "close", { resultId: "processed" }), 403, null, "закрыть «Обработан» без шагов");
    assert.ok((await env.passScenario(inc.guid)).result.completedAt, "сценарий пройден до finish");
    card = await env.card(inc.guid);
    results = actionOf(card, "close").fieldOptions.resultId;
    assert.eq(results.defaultValue, "processed", "по умолчанию «Обработан»");
    const res = await env.act(inc.guid, "close", { resultId: "processed" });
    assert.status(res, 200);
    const c = res.body.incident;
    assert.eq(c.state, "closed", "состояние");
    assert.eq(c.closeResultId, "processed", "результат");
    assert.eq(c.timer, null, "нормативы не идут");
    assert.ok(c.closedAt, "время закрытия");
  });

  test("Результаты по поверхности: в очереди свой инцидент закрывают только «Массовым сбоем», в карточке — любым (§2.2, §7)", async () => {
    const env = await makeEnv();
    const inc = await newFire(env);
    await env.act(inc.guid, "claim", {}, "queue");
    const row = (await env.all("mine")).find((e) => e.guid === inc.guid);
    assert.eq(actionOf(row, "close").fieldOptions.resultId.options.map((o) => o.id), ["mass"], "в очереди");
    const inCard = actionOf(await env.card(inc.guid), "close").fieldOptions.resultId.options.map((o) => o.id);
    assert.ok(inCard.includes("false_alarm") && inCard.includes("processed") && inCard.includes("mass"), `в карточке: ${inCard.join(", ")}`);
    assert.status(await env.act(inc.guid, "close", { resultId: "false_alarm", causeId: "animal", comment: "x" }, "queue"), 403, null, "«Ложная тревога» из очереди");
  });

  test("Чужой инцидент в работе «Массовым сбоем» не закрыть: только свой (ownerOnlyInStates, §2.2)", async () => {
    const env = await makeEnv();
    const foreign = await env.find((e) => e.state === "in_progress" && e.ownership === "other");
    const close = actionOf(foreign, "close");
    assert.ok(!close || !close.enabled, "«Закрыть» у чужого в работе недоступно");
    const cause = W.reasonCatalogs.mass_fault.items[0].id;
    assert.status(await env.act(foreign.guid, "close", { resultId: "mass", causeId: cause, comment: "x" }, "queue"), 403, null, "сервер отказывает");
  });

  test("Чужой в работе не отложить: «Отложить» — только владельцу (§6.1; PROC-73, К1)", async () => {
    const env = await makeEnv();
    const foreign = await env.find((e) => e.state === "in_progress" && e.ownership === "other");
    const hold = actionOf(foreign, "hold");
    assert.ok(!hold || !hold.enabled, "«Отложить» у чужого недоступно");
    const reason = W.reasonCatalogs.hold.items.find((r) => r.setBy !== "system").id;
    assert.status(await env.act(foreign.guid, "hold", { reasonId: reason, comment: "x" }, "card"), 403, null, "сервер отказывает");
    const c = await env.card(foreign.guid);
    assert.eq([c.state, c.owner && c.owner.id], ["in_progress", foreign.owner && foreign.owner.id], "чужой в работе у прежнего владельца");
  });

  test("Чужой отложенный «Массовым сбоем» не закрыть, свой — можно (ownerOnlyInStates, §2.2, §6.1; PROC-73)", async () => {
    const env = await makeEnv();
    const cause = W.reasonCatalogs.mass_fault.items[0].id;
    const foreign = await env.find((e) => e.state === "on_hold" && e.ownership === "other");
    const close = actionOf(foreign, "close");
    assert.ok(!close || !close.enabled, "«Закрыть» у чужого отложенного недоступно");
    assert.status(await env.act(foreign.guid, "close", { resultId: "mass", causeId: cause, comment: "x" }, "queue"), 403, null, "сервер отказывает");
    assert.eq((await env.card(foreign.guid)).state, "on_hold", "чужой остался отложенным");
    const own = await env.find((e) => e.state === "on_hold" && e.ownership === "owner");
    const res = await env.act(own.guid, "close", { resultId: "mass", causeId: cause, comment: "x" }, "queue");
    assert.status(res, 200, null, "свой отложенный — можно");
    assert.eq(res.body.incident.closeResultId, "mass", "закрыт «Массовым сбоем»");
  });

  test("«Ложная тревога» требует причину; комментарий — только у причины «Другое»; комментарий сохраняется как result (ТЗ-4)", async () => {
    const env = await makeEnv();
    const inc = await newFire(env);
    await env.act(inc.guid, "claim", {}, "queue");
    assert.status(await env.act(inc.guid, "close", { resultId: "false_alarm", comment: "x" }), 422, "FORM_FIELD_REQUIRED", "без причины");
    assert.status(await env.act(inc.guid, "close", { resultId: "false_alarm", causeId: "other", comment: "" }), 403, "CLOSE_CAUSE_INVALID", "«Другое» без комментария");
    const res = await env.act(inc.guid, "close", { resultId: "false_alarm", causeId: "other", comment: "уборщик" });
    assert.status(res, 200);
    assert.eq([res.body.incident.closeResultId, res.body.incident.closeCauseId], ["false_alarm", "other"], "результат и причина");
    assert.eq(res.body.incident.result, "уборщик", "комментарий");
    assert.ok(res.body.incident.closeCauseLabel, "снимок названия причины");
  });

  test("Снимок причины — текст названия на языке закрывшего, в инциденте и в записи журнала закрытия (ТЗ-4)", async () => {
    const env = await makeEnv();
    const inc = await newFire(env);
    await env.act(inc.guid, "claim", {}, "queue");
    const res = await env.act(inc.guid, "close", { resultId: "false_alarm", causeId: "animal", comment: "" });
    assert.status(res, 200);
    const animal = window.IM_STRINGS.ru["workflow.catalog.false_alarm_cause.animal"];
    assert.eq(res.body.incident.closeCauseLabel, animal, "снимок в инциденте — текст");
    const card = await env.card(inc.guid);
    const close = card.journal.filter((j) => j.templateKey === "workflow.journal.close").pop();
    assert.eq(close.vars.closeCauseLabel, animal, "снимок в записи журнала");
    assert.ok(close.text.includes(animal), `текст записи: ${close.text}`);
    const options = actionOf(inc, "close").fieldOptions;
    const other = (options.causeId || { options: [] }).options.find((o) => o.id === "other");
    assert.ok(other && other.commentRequired === true, "у «Другое» — commentRequired из машины");
  });

  test("Значение поля-списка проверяет сервер, а не только форма: вне вариантов или в невидимом поле — 422 FORM_FIELD_INVALID (ARCH-09)", async () => {
    const env = await makeEnv();
    const inc = await newFire(env);
    assert.status(await env.act(inc.guid, "claim", {}, "queue"), 200, null, "взять");
    // Причина удержания: системную ставит только система (setBy, §2.2), неизвестной нет в справочнике (§4, правило 7)
    for (const reasonId of ["break", "bogus"]) {
      const res = await env.act(inc.guid, "hold", { reasonId, comment: "тест" });
      assert.status(res, 422, "FORM_FIELD_INVALID", `«Отложить» с причиной ${reasonId}`);
      assert.eq((await env.card(inc.guid)).state, "in_progress", `${reasonId}: не отложен`);
    }
    // Причина — из справочника выбранного результата: причина сбоя у ложной тревоги — отказ (closeCauseAllowed, ТЗ-4)
    const res = await env.act(inc.guid, "close", { resultId: "false_alarm", causeId: "animal", comment: "тест", causeId: "power" });
    assert.status(res, 403, "CLOSE_CAUSE_INVALID", "«Ложная тревога» с причиной сбоя");
    // Передать тому, у кого инцидент уже есть (§8.1, «исключение владельца»), — и одиночно, и выборкой
    const foreign = await env.guidOf("INC-1848");
    const before = await env.card(foreign);
    const owner = before.owner.id;
    assert.status(await env.act(foreign, "transfer", { targetId: owner, comment: "тест" }), 422, "FORM_FIELD_INVALID", "передать владельцу");
    const bulk = await env.call("POST", "/operator/incidents/transitions/transfer/bulk", { incidentGuids: [foreign], formValues: { targetId: owner, comment: "тест" } });
    assert.eq([bulk.status, bulk.body.succeeded.length, bulk.body.failed.map((f) => f.problem.code)], [200, 0, ["FORM_FIELD_INVALID"]], "выборкой — тоже нет");
    const c = await env.card(foreign);
    assert.eq([c.owner.id, c.transferCount, c.journal.length], [owner, before.transferCount, before.journal.length], "владелец тот же, передач и записей не прибавилось");
  });

  test("Видно ли поле формы и обязательно ли — таблицей сервера по выбранному варианту (fieldRules, CEL.md)", async () => {
    const env = await makeEnv();
    const inc = await newFire(env);
    const queue = actionOf(inc, "close").fieldRules;
    assert.eq([queue.resultId.visible, queue.resultId.required, queue.resultId.dependsOn || null], [true, true, null], "результат — всегда");
    assert.eq(queue.causeId.dependsOn, "resultId", "причина сбоя зависит от результата");
    assert.eq([queue.causeId.byValue.mass.visible, queue.causeId.byValue.mass.required], [true, true], "«Массовый сбой» — причина видна и обязательна");
    assert.eq([queue.causeId.byValue[""].visible, queue.causeId.byValue[""].required], [false, false], "результат не выбран — причины нет");
    await env.act(inc.guid, "claim", {}, "queue");
    const card = actionOf(await env.card(inc.guid), "close").fieldRules;
    assert.eq(card.comment.dependsOn, "resultId", "комментарий зависит от результата");
    assert.eq([card.comment.byValue.drill.required, card.comment.byValue.false_alarm.required, card.comment.byValue.processed.required], [true, false, false], "по commentRequired результата");
  });

  test("Из очереди закрывают только «Массовый сбой»: причина сбоя обязательна, подпись — причина", async () => {
    const env = await makeEnv();
    const inc = await newFire(env);
    const close = actionOf(inc, "close");
    assert.eq(close.fieldOptions.resultId.options.map((o) => o.id), ["mass"], "результаты в очереди");
    assert.status(await env.act(inc.guid, "close", { resultId: "mass", comment: "свет" }, "queue"), 422, null, "без причины сбоя");
    const cause = close.fieldOptions.causeId.options.find((o) => (o.forValues || []).includes("mass"));
    const res = await env.act(inc.guid, "close", { resultId: "mass", causeId: cause.id, comment: "свет" }, "queue");
    assert.status(res, 200);
    assert.eq(res.body.incident.closeCauseId, cause.id, "причина");
    assert.eq(res.body.incident.closeResultLabel, cause.label, "подпись — причина сбоя");
    assert.status(await env.act((await env.find((e) => e.state === "new")).guid, "close", { resultId: "false_alarm", causeId: "animal", comment: "x" }, "queue"), 403, null, "другой результат из очереди");
  });

  test("Права пути в работу (§5, RULE-36, RULE-38): «Принять» — по праву «Принимать», «Перехватить» и «Переоткрыть» — ещё и по праву взятия", async () => {
    const all = W.permissions.map((p) => p.key).filter((k) => k !== "incident:schema:admin");
    // Без права «Принимать»: принять нельзя, взять — можно. Инцидент — моей группе, где принять может Петрова:
    // адресованный лично мне сразу ушёл бы в очередь — адресат не может принять (RULE-39)
    let env = await makeEnv({ permissions: all.filter((k) => k !== "incident:accept") });
    const toGroup = await env.guidOf("INC-1836");
    const accept = await env.act(toGroup, "accept", {}, "queue");
    assert.status(accept, 403, "PERMISSION_DENIED", "принять без права «Принимать»");
    assert.ok(/incident:accept/.test(accept.body.message), `причина: ${accept.body.message}`);
    assert.status(await env.act((await newFire(env)).guid, "claim", {}, "queue"), 200, null, "взять — по праву взятия");
    // Без права взятия: перехватить и переоткрыть нельзя, даже с их собственными правами
    env = await makeEnv({ permissions: all.filter((k) => k !== "incident:claim") });
    const foreign = await env.find((e) => e.state === "in_progress" && e.ownership === "other");
    const card = await env.card(foreign.guid);
    assert.ok(!(card.actions || []).some((x) => x.id === "takeover" && x.visible !== false && x.enabled), "«Перехватить» без права взятия недоступно");
    assert.status(await env.act(foreign.guid, "takeover", { comment: "тест" }), 403, "PERMISSION_DENIED", "перехват без права взятия");
    const done = await env.find((e) => e.state === "closed");
    assert.status(await env.act(done.guid, "reopen", { comment: "тест" }), 403, "PERMISSION_DENIED", "переоткрытие без права взятия");
  });

  test("Передать можно только тому, кто может принять (§8.1, RULE-38); автоэскалация такого адресата пропускает (§8.3)", async () => {
    const env = await makeEnv();
    // У Петровой — только «Наблюдатель»: доступ ко всему есть, права «Принимать» нет
    assert.status(await env.call("PUT", "/test/operators/petrova/roles", { roles: ["Наблюдатель"] }), 200, null, "роли Петровой");
    const inc = await newFire(env);
    const targets = (await env.ok("GET", `/operator/transfer-targets?incidentGuid=${enc(inc.guid)}`)).map((t) => t.id);
    assert.ok(!targets.includes("petrova"), `Петровой нет среди адресатов: ${targets}`);
    const res = await env.act(inc.guid, "transfer", { targetId: "petrova", comment: "тест" }, "queue");
    assert.status(res, 403, "TARGET_CANNOT_ACCEPT", "передача тому, кто не может принять");
    assert.eq(res.body.guard, "targetCanAccept", "какое условие не выполнено");
    // Адресат первого уровня эскалации — Петрова: уровень пропускается, инцидент уходит на второй
    const first = W.escalation.levels[0].target;
    const second = W.escalation.levels[1].target;
    assert.eq(first, "petrova", "в машине первый уровень — Петрова");
    const left = Math.ceil((Date.parse(inc.timer.dueAt) - env.now) / 1000) + GRACE + 1;
    await env.advance(left);
    const c = await env.card(inc.guid);
    assert.eq([c.owner && c.owner.id, c.escalationLevel], [second, 2], "первый уровень пропущен — сразу второй");
  });

  test("«Передать», когда передать некому — недоступна с причиной, в очереди и в карточке (§8.1, BUG-85)", async () => {
    // Всем коллегам — «Оператор ТЦ»: у инцидента вне ТЦ принять некому, кроме меня
    const people = JSON.parse(JSON.stringify(window.IM_FIXTURE.people));
    people.operators.filter((o) => o.id !== ME).forEach((o) => (o.roles = ["Оператор ТЦ"]));
    people.dutyGroups.forEach((g) => (g.members = (g.members || []).filter((m) => m === ME)));
    const env = await makeEnv({ fixturePatch: { people } });
    const office = await env.guidOf("INC-1838");
    const targets = await env.ok("GET", `/operator/transfer-targets?incidentGuid=${enc(office)}`);
    assert.eq(targets.filter((t) => !t.disabled).map((t) => t.id), [], "адресатов нет");
    for (const surface of ["queue", "card"]) {
      const a = actionOf({ actions: await env.ok("GET", `/operator/incidents/${enc(office)}/actions?surface=${surface}`) }, "transfer");
      assert.eq([a && a.enabled, a && a.reasonKey], [false, "workflow.guard.no_transfer_target"], `${surface}: «Передать» недоступна, причина — некому`);
    }
    const res = await env.act(office, "transfer", { targetId: "sidorov", comment: "тест" }, "queue");
    assert.status(res, 403, "TARGET_CANNOT_ACCEPT", "передача отклонена");
  });

  test("Связи камер (§19.1, RULE-49, RULE-70): название, устройства и камеры по порядку, как в наборе; без права incident:schema:admin — 403", async () => {
    const env = await makeEnv();
    const links = await env.ok("GET", "/operator/admin/camera-links");
    assert.eq(
      links.map((l) => [l.guid, l.name, l.devices.map((d) => d.guid), l.cameras.map((c) => c.guid)]),
      window.IM_FIXTURE.cameraLinks.map((l) => [l.id, l.name, l.devices, l.cameras]),
      "связи, их порядок и порядок камер — из набора"
    );
    assert.ok(links.every((l) => l.devices.every((d) => d.name) && l.cameras.every((c) => c.name)), "с именами устройств и камер");
    const all = W.permissions.map((p) => p.key).filter((k) => k !== "incident:schema:admin");
    assert.status(await (await makeEnv({ permissions: all })).call("GET", "/operator/admin/camera-links"), 403, "PERMISSION_DENIED", "без права");
  });

  test("Связи камер (§19.1): камеры инцидента — из связи его источника, по порядку связи; камера — в нескольких связях; связи других устройств события не добавляют", async () => {
    const fx = window.IM_FIXTURE;
    // Камеры, доступные оператору стенда, — из ответов …/media эталонного набора
    const base = await makeEnv();
    const cams = [];
    for (const i of fx.incidents) {
      for (const c of (await base.ok("GET", `/operator/incidents/${enc(i.guid)}/media`)).cameras) if (!cams.includes(c.guid)) cams.push(c.guid);
      if (cams.length >= 4) break;
    }
    const [A, B, C, D] = cams;
    // Инцидент с источником и ещё одним устройством события; третий — с другим источником
    const inc = fx.incidents.find((i) => i.devices.length > 1);
    const [S, O] = inc.devices;
    const other = fx.incidents.find((i) => i.devices[0] !== S && i.devices[0] !== O);
    const T = other.devices[0];
    const third = fx.incidents.find((i) => ![S, O, T].includes(i.devices[0]));
    const link = (n, devices, cameras) => ({ id: `b0000000-0000-4000-8000-0000000000a${n}`, name: `Связь ${n}`, devices, cameras });
    // Устройство — не больше чем в одной связи; камера B — в двух связях
    const X = link(1, [S], [A, B]);
    const Y = link(2, [T], [B, C]);
    const Z = link(3, [O], [D]);
    const camerasOf = async (env, guid) => (await env.ok("GET", `/operator/incidents/${enc(guid)}/media`)).cameras.map((c) => c.guid);

    const env = await makeEnv({ fixturePatch: { cameraLinks: [X, Y, Z] } });
    assert.eq(await camerasOf(env, inc.guid), [A, B], "камеры связи источника по её порядку, главная — первая; связь другого устройства события — не добавляет");
    assert.eq(await camerasOf(env, other.guid), [B, C], "камера B — и в этой связи");
    assert.eq(await camerasOf(env, third.guid), [], "источник ни в одной связи — без камер");
    const res = await env.call("POST", "/test/incidents", { eventTypeId: inc.eventType.id, priority: TOP, deviceIds: [S, O] });
    assert.status(res, 201, null, "появился");
    assert.eq(await camerasOf(env, res.body.guid), [A, B], "появившийся инцидент — камеры из связи источника");

    const swapped = await makeEnv({ fixturePatch: { cameraLinks: [link(1, [S], [B, A]), Y, Z] } });
    assert.eq(await camerasOf(swapped, inc.guid), [B, A], "порядок камер в связи задаёт порядок и главную");
  });

  test("Справочные ссылки (§7, RULE-49, план 87а): с инцидентом — общие и ссылки групп его источника с предками; «не назначена» — никогда; весь справочник — только администратору", async () => {
    const fx = window.IM_FIXTURE;
    const ids = (list) => list.map((l) => l.id);
    const shared = ids(fx.helpLinks.filter((l) => l.scope === "shared"));
    // Порядок — как в справочнике: общие и ссылки группы вперемешку, как стоят
    const withGroup = ids(fx.helpLinks.filter((l) => l.scope === "shared" || l.scope === "group"));
    const groupLink = fx.helpLinks.find((l) => l.scope === "group");
    const lost = fx.helpLinks.find((l) => l.scope === "unassigned");
    assert.ok(groupLink && lost, "в наборе есть ссылка группы и ссылка «не назначена»");
    const env = await makeEnv();
    // Без инцидента администратору — весь справочник, с областью, группой и прежней площадкой
    const all = await env.ok("GET", "/operator/reference/help-links");
    assert.eq(ids(all), ids(fx.helpLinks), "администратору без инцидента — весь справочник");
    const g = all.find((l) => l.id === groupLink.id);
    assert.eq([g.scope, g.groupGuid, g.groupName, g.legacySite], ["group", groupLink.groupGuid, "Торговый центр", null], "ссылка группы — с группой и её названием");
    const u = all.find((l) => l.id === lost.id);
    assert.eq([u.scope, u.groupGuid, u.groupName, u.legacySite], ["unassigned", null, null, lost.legacySite], "«не назначена» — без группы, с прежней площадкой");
    // Источник INC-1847 — в «Магазине 1», вложенной в «Торговый центр»: ссылка группы-предка видна
    const mall = fx.incidents.find((i) => i.number === "INC-1847");
    const office = fx.incidents.find((i) => siteOf({ source: { guid: i.devices[0] } }) === "Главный офис");
    const warehouse = fx.incidents.find((i) => siteOf({ source: { guid: i.devices[0] } }) === lost.legacySite);
    const at = (inc) => env.ok("GET", `/operator/reference/help-links?incidentGuid=${enc(inc)}`);
    assert.eq(ids(await at(mall.guid)), withGroup, "инцидент ТЦ — общие и ссылка группы ТЦ");
    assert.eq(ids(await at(office.guid)), shared, "инцидент Главного офиса — только общие");
    assert.eq(ids(await at(warehouse.guid)), shared, "инцидент прежней площадки «не назначенной» — она не показывается");
    assert.eq(ids(await at("10000000-0000-4000-8000-00000000ffff")), shared, "инцидент не найден — только общие");
    // Ссылка вложенной группы — только у инцидентов этой группы, не у соседней
    const nested = { id: "nested", title: "Магазин 1", kind: "web", url: "https://example.com/1", scope: "group", groupGuid: "30000000-0000-4000-8000-000000000023", icon: null };
    const withNested = await makeEnv({ fixturePatch: { helpLinks: fx.helpLinks.concat(nested) } });
    const atNested = (inc) => withNested.ok("GET", `/operator/reference/help-links?incidentGuid=${enc(inc)}`);
    assert.ok(ids(await atNested(mall.guid)).includes("nested"), "источник в «Магазине 1» — ссылка «Магазина 1» есть");
    const find = (groups, id) => groups.reduce((hit, x) => hit || (x.id === id ? x : find(x.groups || [], id)), null);
    const store1 = new Set(find(fx.sourceGroups, nested.groupGuid).devices);
    const kino = fx.incidents.find((i) => siteOf({ source: { guid: i.devices[0] } }) === "Торговый центр" && !store1.has(i.devices[0]));
    const kinoLinks = ids(await atNested(kino.guid));
    assert.ok(kinoLinks.includes(groupLink.id) && !kinoLinks.includes("nested"), `${kino.number} не в «Магазине 1»: ссылка ТЦ есть, «Магазина 1» нет — ${kinoLinks.join(", ")}`);
    // Без права администратора схемы без инцидента — только общие
    const plain = await makeEnv({ permissions: window.IM_WORKFLOW.permissions.map((p) => p.key).filter((k) => k !== "incident:schema:admin") });
    assert.eq(ids(await plain.ok("GET", "/operator/reference/help-links")), shared, "без incident:schema:admin без инцидента — только общие");
    assert.eq(ids(await plain.ok("GET", `/operator/reference/help-links?incidentGuid=${enc(mall.guid)}`)), withGroup, "для меню право не нужно");
    // Невидимый инцидент — только общие: оператору ТЦ не виден Главный офис, ссылка группы офиса ему не уходит (§5)
    const officeLink = { id: "office", title: "Офис", kind: "web", url: "https://example.com/office", scope: "group", groupGuid: "30000000-0000-4000-8000-000000000001", icon: null };
    const mallOnly = await makeEnv({ roles: ["Оператор ТЦ"], fixturePatch: { helpLinks: fx.helpLinks.concat(officeLink) } });
    assert.eq(ids(await mallOnly.ok("GET", `/operator/reference/help-links?incidentGuid=${enc(office.guid)}`)), shared, "невидимый инцидент — только общие, без ссылки его группы");
    assert.eq(ids(await mallOnly.ok("GET", `/operator/reference/help-links?incidentGuid=${enc(mall.guid)}`)), withGroup, "свой инцидент ТЦ — со ссылкой группы");
  });

  test("Источник и адрес в сводке (§1, §7, §14.5, план 87а): устройство и действующий адрес на момент чтения; адрес МИ важнее; удалённое — deleted, адреса нет; поиск — по устройству и адресу", async () => {
    const fx = window.IM_FIXTURE;
    const dev = Object.fromEntries(fx.devices.map((d) => [d.id, d]));
    const env = await makeEnv();
    const items = await env.all("all");
    for (const e of items) {
      const inc = fx.incidents.find((i) => i.guid === e.guid);
      if (!inc) continue;
      const d = dev[inc.devices[0]];
      assert.eq([e.source && e.source.guid, e.source && e.source.name, e.source && e.source.deleted, e.address], [d.id, d.name, false, d.addressIm || d.address || null], `${e.number}: источник и адрес`);
      assert.ok(!("site" in e) && !("location" in e) && !("siteType" in e), `${e.number}: площадки и места в сводке нет`);
    }
    const typed = fx.devices.find((d) => d.addressIm && d.address && d.addressIm !== d.address && fx.incidents.some((i) => i.devices[0] === d.id));
    const bare = fx.devices.find((d) => !d.address && !d.addressIm && fx.incidents.some((i) => i.devices[0] === d.id));
    assert.ok(typed && bare, "в наборе есть устройство с адресом МИ и источник без адреса");
    const search = async (envx, text) => (await envx.api.get("/operator/incidents", { filter: "all", pageSize: 200, search: text })).items.map((e) => e.number);
    const mall = fx.incidents.find((i) => i.number === "INC-1847");
    const smoke = dev[mall.devices[0]];
    assert.ok((await search(env, smoke.address.slice(-12).toUpperCase())).includes("INC-1847"), "поиск по части адреса, без учёта регистра");
    assert.ok((await search(env, smoke.name)).includes("INC-1847"), "поиск по названию устройства");
    const typedInc = fx.incidents.find((i) => i.devices[0] === typed.id);
    assert.ok((await search(env, typed.addressIm)).includes(typedInc.number), "поиск по адресу МИ");
    assert.ok(!(await search(env, typed.address)).includes(typedInc.number), "заменённый адрес источника не ищется");
    // Карточка — то же: source из сводки
    const card = await env.ok("GET", `/operator/incidents/${enc(mall.guid)}`);
    assert.eq([card.source.name, card.source.typeId, card.address], [smoke.name, smoke.type, smoke.address], "карточка: источник и адрес");
    // Удалённое устройство: deleted, адреса нет, ни название, ни адрес не ищутся
    const gone = await makeEnv({ fixturePatch: { devices: fx.devices.map((d) => (d.id === smoke.id ? Object.assign({}, d, { deleted: true }) : d)) } });
    const goneCard = await gone.ok("GET", `/operator/incidents/${enc(mall.guid)}`);
    assert.eq([goneCard.source.guid, goneCard.source.deleted, goneCard.address], [smoke.id, true, null], "удалённый источник — deleted: true, адреса нет");
    assert.ok(!(await search(gone, smoke.address)).includes("INC-1847"), "адрес удалённого устройства не ищется");
    assert.ok(!(await search(gone, smoke.name)).includes("INC-1847"), "название удалённого устройства не ищется");
    assert.ok((await search(gone, "INC-1847")).includes("INC-1847"), "по номеру — находится");
  });

  test("Настройки администратора: группы доступа и дежурные группы (§20, RULE-44) — как в наборе; без права incident:schema:admin — 403", async () => {
    const env = await makeEnv();
    const fx = window.IM_FIXTURE;
    const access = await env.ok("GET", "/operator/admin/access-groups");
    // Оба чтения — до проверок: строка покрытия контракта не зависит от того, прошла ли проверка групп доступа
    const duty = await env.ok("GET", "/operator/admin/duty-groups");
    assert.eq(access.map((a) => [a.name, a.roles]), fx.accessGroups.map((a) => [a.name, a.roles]), "группы доступа и их роли — из набора");
    const mall = access.find((a) => a.roles.includes("Оператор ТЦ"));
    assert.eq(mall.sourceGroups.map((g) => g.name), ["Торговый центр"], "группы устройств — с именами");
    assert.eq(duty.map((g) => g.id), fx.people.dutyGroups.map((g) => g.id), "дежурные группы — в порядке набора");
    const leads = duty.find((g) => g.id === "grp-leads");
    assert.ok(leads.memberIds.includes(ME) && leads.memberIds.includes("petrova"), `состав: я — отдельно, Петрова — по роли: ${leads.memberIds}`);
    const all = W.permissions.map((p) => p.key).filter((k) => k !== "incident:schema:admin");
    const noAdmin = await makeEnv({ permissions: all });
    assert.status(await noAdmin.call("GET", "/operator/admin/access-groups"), 403, "PERMISSION_DENIED", "группы доступа без права");
    assert.status(await noAdmin.call("GET", "/operator/admin/duty-groups"), 403, "PERMISSION_DENIED", "дежурные группы без права");
  });

  test("Люди поста (BUG-124): все люди набора с именами, я и давно не заходивший — тоже; без права incident:schema:admin — 403", async () => {
    const env = await makeEnv();
    const people = await env.ok("GET", "/operator/admin/people");
    const fx = window.IM_FIXTURE;
    assert.eq(people.map((p) => [p.id, p.name]), fx.people.operators.map((o) => [o.id, o.name]), "люди — из набора, с именами");
    assert.ok(people.some((p) => p.id === ME), "вошедший — в списке, в отличие от «кому передать»");
    const stale = fx.people.operators.filter((o) => o.stale).map((o) => o.id);
    assert.ok(stale.length > 0, "в наборе нет давно не заходившего");
    assert.eq(people.filter((p) => p.stale).map((p) => p.id), stale, "давно не заходившие — как в наборе");
    const all = W.permissions.map((p) => p.key).filter((k) => k !== "incident:schema:admin");
    const noAdmin = await makeEnv({ permissions: all });
    assert.status(await noAdmin.call("GET", "/operator/admin/people"), 403, "PERMISSION_DENIED", "люди поста без права");
  });

  // Аудит (§12.4, план 71): журнал действий во встроенном сервере, журнал настроек пуст (§17)
  const AUDIT = "/operator/admin/audit";
  test("Аудит (§12.4): страницы журнала действий по курсору — без пропусков и повторов при одном времени; settings — пуст, запись — 404; usage — ok", async () => {
    const env = await makeEnv();
    const put = (body) => env.ok("PUT", "/operator/session/agent-state", body);
    const reason = W.session.breakReasons[0].id;
    // Часы стенда стоят: все записи — с одним временем
    for (let i = 0; i < 3; i++) {
      await put({ agentState: "not_ready", reasonId: reason });
      await put({ agentState: "ready" });
    }
    const all = (await env.ok("GET", `${AUDIT}/actions?limit=500`)).items;
    assert.eq(all.map((r) => r.kind), ["back", "break", "back", "break", "back", "break"], "сначала новые: перерывы и возвраты");
    assert.ok(new Set(all.map((r) => r.at)).size === 1, "у всех записей одно время");
    assert.eq(all.find((r) => r.kind === "break").reasonId, reason, "у перерыва — причина");
    const paged = [];
    let next = null;
    do {
      const page = await env.ok("GET", `${AUDIT}/actions?limit=2${next ? `&cursor=${enc(next)}` : ""}`);
      assert.ok(page.items.length <= 2, "не больше limit");
      paged.push(...page.items.map((r) => r.id));
      next = page.next;
    } while (next);
    assert.eq(paged, all.map((r) => r.id), "по страницам — те же записи в том же порядке");
    assert.eq((await env.ok("GET", `${AUDIT}/actions?kind=break`)).items.length, 3, "фильтр по виду");
    assert.eq((await env.ok("GET", `${AUDIT}/settings`)).items, [], "журнал настроек прототипа пуст");
    assert.status(await env.call("GET", `${AUDIT}/settings/1`), 404, "NOT_FOUND", "записи журнала настроек нет");
    const usage = await env.ok("GET", `${AUDIT}/usage`);
    assert.eq([usage.level, usage.rowsPerDay], ["ok", 6], "место: ok, строк за сутки — 6");
    const levels = await env.ok("GET", "/operator/reference/priorities");
    assert.ok(levels.length > 0 && levels.every((p) => /^[0-9a-f-]{36}$/.test(p.guid)), "у уровня приоритета — guid для истории настроек");
  });

  test("Аудит (§12.4): без права incident:schema:admin — журнал настроек 403; from позже to — 400; limit больше 500 — 400", async () => {
    const env = await makeEnv();
    const from = new Date(env.now).toISOString();
    const to = new Date(env.now - 86400000).toISOString();
    assert.status(await env.call("GET", `${AUDIT}/actions?from=${enc(from)}&to=${enc(to)}`), 400, "BAD_REQUEST", "from позже to");
    assert.status(await env.call("GET", `${AUDIT}/settings?from=${enc(from)}&to=${enc(to)}`), 400, "BAD_REQUEST", "from позже to — журнал настроек");
    assert.status(await env.call("GET", `${AUDIT}/actions/export?from=${enc(from)}&to=${enc(to)}`), 400, "BAD_REQUEST", "from позже to — выгрузка");
    assert.status(await env.call("GET", `${AUDIT}/actions?limit=501`), 400, "BAD_REQUEST", "limit больше 500");
    assert.status(await env.call("GET", `${AUDIT}/actions?from=${enc("вчера")}`), 400, "BAD_REQUEST", "from не разбирается");
    const all = W.permissions.map((p) => p.key).filter((k) => k !== "incident:schema:admin");
    const noAdmin = await makeEnv({ permissions: all });
    for (const path of ["settings", "settings/export", "settings/1", "usage", "objects", "people?log=settings"])
      assert.status(await noAdmin.call("GET", `${AUDIT}/${path}`), 403, "PERMISSION_DENIED", `${path} без права`);
  });

  // Права аудита (§5, §12.4, план 90 часть Е): журнал действий — audit:actions:view, журнал настроек — incident:schema:admin,
  // выгрузка — audit:export вместе с правом смотреть выгружаемый журнал
  test("Аудит (§5, §12.4): с одним audit:actions:view — журнал действий 200, журнал настроек и настройки 403; выгрузка — по audit:export", async () => {
    const only = await makeEnv({ permissions: ["audit:actions:view"] });
    for (const path of ["actions", "incidents", "people", "people?log=actions"])
      assert.status(await only.call("GET", `${AUDIT}/${path}`), 200, null, `${path} с одним audit:actions:view`);
    for (const path of ["settings", "settings/1", "objects", "people?log=settings", "usage", "actions/export", "settings/export"])
      assert.status(await only.call("GET", `${AUDIT}/${path}`), 403, "PERMISSION_DENIED", `${path} с одним audit:actions:view`);
    for (const path of ["/operator/admin/access-groups", "/operator/admin/duty-groups", "/operator/admin/people"])
      assert.status(await only.call("GET", path), 403, "PERMISSION_DENIED", `настройки ${path} с одним audit:actions:view`);
    const viewOnly = await only.call("GET", `${AUDIT}/actions/export`);
    assert.eq([viewOnly.body.messageKey, viewOnly.body.message], ["workflow.error.no_audit_export", window.IM_STRINGS.ru["workflow.error.no_audit_export"]], "смотреть можно, выгружать нет — свой текст отказа");
    const exporter = await makeEnv({ permissions: ["audit:actions:view", "audit:export"] });
    assert.status(await exporter.call("GET", `${AUDIT}/actions/export`), 200, null, "выгрузка журнала действий с audit:export");
    assert.status(await exporter.call("GET", `${AUDIT}/settings/export`), 403, "PERMISSION_DENIED", "выгрузка журнала настроек без права смотреть его");
    const exportOnly = await makeEnv({ permissions: ["audit:export"] });
    const noView = await exportOnly.call("GET", `${AUDIT}/actions/export`);
    assert.status(noView, 403, "PERMISSION_DENIED", "выгрузка журнала действий без права смотреть его");
    assert.eq(noView.body.messageKey, "workflow.error.no_audit_access", "без права смотреть — отказ «нет права смотреть аудит»");
    // incident:schema:admin прав журнала действий и выгрузки не даёт (§5)
    const admin = await makeEnv({ permissions: ["incident:schema:admin"] });
    assert.status(await admin.call("GET", `${AUDIT}/settings`), 200, null, "журнал настроек администратору");
    for (const path of ["actions", "incidents", "people", "actions/export", "settings/export"])
      assert.status(await admin.call("GET", `${AUDIT}/${path}`), 403, "PERMISSION_DENIED", `${path} с одним incident:schema:admin`);
    const adminExport = await makeEnv({ permissions: ["incident:schema:admin", "audit:export"] });
    assert.status(await adminExport.call("GET", `${AUDIT}/settings/export`), 200, null, "выгрузка журнала настроек администратору с audit:export");
  });

  // Права аудита — не права оператора (§5, §12.4): очередь, карточки и справочники они не открывают, как на сервере
  // (HasAnyMachinePermission); supervisor:view — право оператора, с ним очередь видна
  test("Аудит (§5, §12.4): с одними правами аудита очередь, карточки и справочники пусты; с supervisor:view очередь видна", async () => {
    const guid = (await (await makeEnv()).all("open"))[0].guid;
    for (const permissions of [["audit:actions:view"], ["audit:actions:view", "audit:export"]]) {
      const env = await makeEnv({ permissions });
      const what = `с ${permissions.join(" и ")}`;
      assert.eq(await env.all("all"), [], `очередь пуста ${what}`);
      assert.eq(await env.ok("GET", "/operator/reference/source-groups"), [], `дерево устройств пусто ${what}`);
      assert.eq(await env.ok("GET", "/operator/reference/scenarios"), [], `справочник сценариев пуст ${what}`);
      assert.status(await env.call("GET", `/operator/incidents/${enc(guid)}`), 404, "NOT_FOUND", `карточки нет ${what}`);
    }
    const supervisor = await makeEnv({ permissions: ["audit:actions:view", "supervisor:view"] });
    assert.ok((await supervisor.all("all")).length > 0, "с supervisor:view очередь не пуста");
    assert.ok((await supervisor.ok("GET", "/operator/reference/source-groups")).length > 0, "с supervisor:view дерево устройств не пусто");
  });

  test("Аудит (§12.4): выгрузка — CSV с BOM и «;»; 93 дня — 422 AUDIT_EXPORT_TOO_LARGE; выгрузка — запись audit_export с числом строк", async () => {
    const env = await makeEnv();
    await env.ok("PUT", "/operator/session/agent-state", { agentState: "not_ready", reasonId: W.session.breakReasons[0].id });
    const day = 86400000;
    const span = (days) => `from=${enc(new Date(env.now - days * day).toISOString())}&to=${enc(new Date(env.now).toISOString())}`;
    assert.status(await env.call("GET", `${AUDIT}/actions/export?${span(93)}`), 422, "AUDIT_EXPORT_TOO_LARGE", "93 дня");
    assert.status(await env.call("GET", `${AUDIT}/settings/export?${span(93)}`), 422, "AUDIT_EXPORT_TOO_LARGE", "93 дня — журнал настроек");
    const res = await env.call("GET", `${AUDIT}/actions/export?${span(92)}`);
    assert.status(res, 200, null, "92 дня");
    assert.ok(/^text\/csv/.test(res.headers["content-type"]), `Content-Type: ${res.headers["content-type"]}`);
    assert.ok(res.body.charCodeAt(0) === 0xfeff, "начинается с BOM");
    const lines = res.body.slice(1).trim().split("\r\n");
    assert.ok(lines[0].startsWith("id;at;personId;"), `заголовок через «;»: ${lines[0]}`);
    assert.eq(lines.length, 2, "заголовок и одна запись — перерыв");
    assert.status(await env.call("GET", `${AUDIT}/settings/export`), 200, null, "выгрузка журнала настроек");
    const exports = (await env.ok("GET", `${AUDIT}/actions?kind=audit_export`)).items;
    assert.eq(exports.map((r) => [r.personId, r.details.journal, r.details.rows]), [[ME, "settings", 0], [ME, "actions", 1]], "две выгрузки — кто, какой журнал, сколько строк");
  });

  test("Аудит (§12.4): переход и передача — с автором и адресатом; ответ сценария — шаг и вариант, свободного текста нет — только признак и длина", async () => {
    const env = await makeEnv();
    const inc = newFire(await env.all("open"));
    assert.status(await env.act(inc.guid, "claim", {}, "queue"), 200, null, "взять");
    const secret = "Секретный текст оператора";
    let step = null;
    for (let i = 0; i < 12; i++) {
      const sc = (await env.card(inc.guid)).scenario;
      step = sc.script.steps.find((x) => x.id === sc.result.currentStepId);
      if (!step || (step.type === "Comment" && !step.view.readonly)) break;
      assert.status(await env.answerCurrent(inc.guid), 200, null, `ответ на шаг ${step.id}`);
    }
    assert.ok(step && step.type === "Comment", "дошли до шага со свободным текстом");
    assert.status(await env.answer(inc.guid, { stepId: step.id, value: secret }), 200, null, "ответ текстом");
    const rows = (await env.ok("GET", `${AUDIT}/actions?incident=${enc(inc.guid)}&limit=500`)).items;
    const claim = rows.find((r) => r.transition === "claim");
    assert.eq(claim && [claim.kind, claim.personId, claim.actorKind, claim.toState, claim.incidentNumber], ["transition", ME, "person", "in_progress", inc.number], "взятие — переход оператора");
    const text = rows.find((r) => r.kind === "scenario_answer" && r.scenarioStep === step.id);
    assert.eq(text && text.answer, { skipped: false, hasText: true, textLength: secret.length }, "текст — только признак и длина");
    assert.ok(!JSON.stringify(rows).includes(secret), "самого текста в журнале нет");
    const radio = rows.find((r) => r.kind === "scenario_answer" && r.answer.option);
    assert.ok(radio && radio.answer.hasText === false, "у выбранного варианта — вариант, без текста");
    const res = await env.act(inc.guid, "transfer", { targetId: "sidorov", comment: "тест" }, "card");
    assert.status(res, 200, null, "передать Сидорову");
    const handover = (await env.ok("GET", `${AUDIT}/actions?incident=${enc(inc.guid)}&kind=handover`)).items;
    assert.eq(handover.map((r) => [r.transition, r.targetPersonId]), [["transfer", "sidorov"]], "передача — handover с адресатом");
    const hints = (await env.ok("GET", `${AUDIT}/incidents?q=${enc(String(inc.number).slice(-2))}`)).items;
    assert.ok(hints.some((x) => x.guid === inc.guid && x.number === inc.number), "подсказка инцидентов — по части номера");
    assert.eq((await env.ok("GET", `${AUDIT}/objects`)).items, [], "подсказка объектов — журнал настроек прототипа пуст");
    const people = (await env.ok("GET", `${AUDIT}/people?log=actions`)).items;
    assert.ok(people.some((x) => x.personId === ME && x.personName), "подсказка людей журнала действий — с именем");
    assert.status(await env.call("GET", `${AUDIT}/people?log=other`), 400, "BAD_REQUEST", "журнала other нет");
    assert.status(await env.call("GET", `${AUDIT}/incidents?limit=51`), 400, "BAD_REQUEST", "limit больше 50");
    const byNumber = (await env.ok("GET", `${AUDIT}/actions?incident=${enc(inc.number)}&kind=handover`)).items;
    assert.eq(byNumber.map((r) => r.id), handover.map((r) => r.id), "фильтр по номеру, как его видит оператор, — те же записи");
    const digits = String(inc.number).replace(/^INC-0*/i, "");
    assert.eq((await env.ok("GET", `${AUDIT}/actions?incident=${digits}&kind=handover`)).items.length, 1, "номер без INC-");
    assert.eq((await env.ok("GET", `${AUDIT}/actions?incident=99999999`)).items, [], "номера нет — пусто");
    assert.status(await env.call("GET", `${AUDIT}/actions?incident=${enc("вчера")}`), 400, "BAD_REQUEST", "не guid и не номер — 400");
  });

  test("Аудит (§12.4): у шага не выбора (дата) строка ответа — только признак и длина, без варианта", async () => {
    const fx = window.IM_FIXTURE;
    const fire = fx.scenarios.keys.fire;
    const rows = fx.scenarios.rows.map((r) =>
      r.guid !== fire ? r : Object.assign({}, r, { script: Object.assign({}, r.script, { steps: r.script.steps.map((st) => (st.id !== "note" ? st : Object.assign({}, st, { type: "Datetime", view: { label: "Когда", required: false } }))) }) })
    );
    const env = await makeEnv({ fixturePatch: { scenarios: { rows } } });
    const inc = newFire(await env.all("open"));
    assert.status(await env.act(inc.guid, "claim", {}, "queue"), 200, null, "взять");
    for (const id of ["visual", "verdict", "kind"]) assert.status(await env.answerCurrent(inc.guid), 200, null, `ответ на шаг ${id}`);
    const when = "2026-10-19T14:30:00Z";
    assert.status(await env.answer(inc.guid, { stepId: "note", value: when }), 200, null, "ответ датой");
    const row = (await env.ok("GET", `${AUDIT}/actions?incident=${enc(inc.guid)}&kind=scenario_answer`)).items.find((r) => r.scenarioStep === "note");
    assert.eq(row && row.answer, { skipped: false, hasText: true, textLength: when.length }, "дата — признак и длина, без варианта");
  });

  test("Аудит (§12.4): пропущенный шаг — answer.skipped = true; пустой текст — skipped = false", async () => {
    const env = await makeEnv();
    const inc = newFire(await env.all("open"));
    assert.status(await env.act(inc.guid, "claim", {}, "queue"), 200, null, "взять");
    for (const id of ["visual", "verdict", "kind"]) assert.status(await env.answerCurrent(inc.guid), 200, null, `ответ на шаг ${id}`);
    assert.status(await env.answer(inc.guid, { stepId: "note", skip: true }), 200, null, "пропустить шаг");
    const rows = (await env.ok("GET", `${AUDIT}/actions?incident=${enc(inc.guid)}&kind=scenario_answer`)).items;
    const row = rows.find((r) => r.scenarioStep === "note");
    assert.eq(row && row.answer, { skipped: true, hasText: false, textLength: 0 }, "пропуск — skipped, без текста");
    assert.ok(rows.filter((r) => r.scenarioStep !== "note").every((r) => r.answer.skipped === false), "ответы — skipped = false");
  });

  test("Аудит (§12.4, §14.9): выгрузка — время в поясе tz «ГГГГ-ММ-ДД ЧЧ:ММ:СС ±ЧЧ:ММ», без tz — UTC; неверный tz — 400; формулы — с апострофом", async () => {
    const fx = window.IM_FIXTURE;
    const operators = fx.people.operators.map((o) => (o.id !== ME ? o : Object.assign({}, o, { name: "=1+2" })));
    const env = await makeEnv({ fixturePatch: { people: { operators } } });
    await env.ok("PUT", "/operator/session/agent-state", { agentState: "not_ready", reasonId: W.session.breakReasons[0].id });
    const row = (await env.ok("GET", `${AUDIT}/actions?kind=break`)).items[0];
    const at = new Date(row.at);
    const pad = (n) => String(n).padStart(2, "0");
    const fmt = (d, off) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())} ${off}`;
    const cells = (res) => res.body.slice(1).trim().split("\r\n")[1].split(";");
    const utc = await env.call("GET", `${AUDIT}/actions/export?kind=break`);
    assert.status(utc, 200, null, "без tz");
    assert.eq(cells(utc)[1], fmt(at, "+00:00"), "без tz — UTC");
    assert.eq(cells(utc)[3], "'=1+2", "имя-формула — с апострофом");
    const alm = await env.call("GET", `${AUDIT}/actions/export?kind=break&tz=${enc("Asia/Almaty")}`);
    assert.status(alm, 200, null, "tz=Asia/Almaty");
    assert.eq(cells(alm)[1], fmt(new Date(at.getTime() + 5 * 3600000), "+05:00"), "Asia/Almaty — +05:00");
    assert.status(await env.call("GET", `${AUDIT}/actions/export?tz=${enc("Nope/Zone")}`), 400, "BAD_REQUEST", "неверный tz");
    assert.status(await env.call("GET", `${AUDIT}/settings/export?tz=${enc("Nope/Zone")}`), 400, "BAD_REQUEST", "неверный tz — журнал настроек");
  });

  test("Стенд: изменения схемы и набора на один прогон (PROC-13) — JSON Merge Patch в POST /test/reset", async () => {
    const env = await makeEnv({ workflowPatch: { escalation: { enabled: false } }, fixturePatch: { people: { dutyGroups: [] } } });
    const patched = await env.ok("GET", "/operator/workflow/active");
    assert.eq([patched.escalation.enabled, patched.escalation.maxLevel], [false, W.escalation.maxLevel], "в схеме изменено только указанное");
    assert.ok(!(await env.ok("GET", "/operator/transfer-targets")).some((t) => t.kind === "duty_group"), "дежурных групп в наборе нет");
    const plain = await makeEnv();
    assert.eq((await plain.ok("GET", "/operator/workflow/active")).escalation.enabled, W.escalation.enabled, "следующий сброс без изменений — исходная схема");
    assert.ok((await plain.ok("GET", "/operator/transfer-targets")).some((t) => t.kind === "duty_group"), "и исходный набор");
  });

  test("Автоэскалация выключена (§4, §9, RULE-40): истёкшая реакция — нарушение и оповещение без передачи; потолка нет", async () => {
    for (const [why, levels] of [
      ["уровни настроены", null],
      ["уровней нет", []],
    ]) {
      const w = JSON.parse(JSON.stringify(W));
      w.escalation.enabled = false;
      if (levels) w.escalation.levels = levels;
      const api = (await standWith({ workflow: w })).api;
      const inc = (await api.get("/operator/incidents", { filter: "open", pageSize: 1000 })).items.find((e) => e.state === "new");
      const got = [];
      const stop = api.subscribe((m) => got.push(m));
      const fired = [];
      // До конца реакции — по дедлайну карточки
      const card = await api.get(`/operator/incidents/${enc(inc.guid)}`);
      const now = Date.parse((await api.raw("POST", "/test/clock", { advanceSec: 0 })).body.now);
      for (let left = Math.ceil((Date.parse(card.timer.dueAt) - now) / 1000) + GRACE + 1; left > 0; left -= 240) {
        await api.raw("POST", "/operator/session/heartbeat", { openIncidentGuid: null });
        fired.push(...(await api.raw("POST", "/test/clock", { advanceSec: Math.min(240, left) })).body.fired);
      }
      await new Promise((r) => setTimeout(r, 300));
      stop();
      const mine = fired.filter((f) => f.incidentGuid === inc.guid).map((f) => f.transitionId);
      assert.eq(mine, ["reaction_overdue"], `${why}: сработало только нарушение реакции`);
      const c = await api.get(`/operator/incidents/${enc(inc.guid)}`);
      assert.eq([c.state, c.escalationLevel, c.owner], ["new", 0, null], `${why}: никому не передан`);
      assert.eq(c.breaches.filter((b) => b.kind === "reaction").length, 1, `${why}: нарушение реакции записано`);
      assert.ok(c.journal.some((j) => /Норматив реакции нарушен/.test(jt(j))), `${why}: запись в журнале`);
      assert.ok(got.some((m) => m.type === "incident.alert" && m.incidentGuid === inc.guid && m.payload.transitionId === "reaction_overdue"), `${why}: оповещение получателю — мне, я в группе старших операторов`);
    }
  });

  // Самый длинный норматив закрытия в машине: за это время он истечёт у любого инцидента
  const longestResolution = () => {
    const r = W.timers.find((x) => x.id === "resolution");
    return Math.max(r.defaultSec, ...Object.values(r.byPriority), ...r.overrides.map((o) => o.sec));
  };

  test("Оповещение получателю оповещений (§9, RULE-43): я в группе старших операторов, на месте и с доступом — приходит событие incident.alert", async () => {
    const env = await makeEnv();
    const inc = await newFire(env);
    assert.status(await env.act(inc.guid, "claim", {}, "queue"), 200, null, "взять");
    const got = [];
    const stop = env.api.subscribe((m) => got.push(m));
    await new Promise((r) => setTimeout(r, 300));
    const fired = await env.advance(longestResolution() + GRACE + 1);
    await new Promise((r) => setTimeout(r, 300));
    stop();
    assert.ok(fired.some((f) => f.incidentGuid === inc.guid && f.transitionId === "resolution_overdue"), "норматив закрытия нарушен");
    const alert = got.find((m) => m.type === "incident.alert" && m.incidentGuid === inc.guid);
    assert.ok(alert, "в поток пришло оповещение");
    assert.eq(alert.payload.transitionId, "resolution_overdue", "оповещение — о нарушении закрытия");
    const c = await env.card(inc.guid);
    assert.ok(!c.journal.some((j) => j.templateKey === W.alerts.noRecipientLog), "записи «оповещение не отправлено» нет");
  });

  test("Оповещение без получателя (§9, RULE-43): в группе старших операторов никого на месте с доступом — запись в журнале, события нет", async () => {
    for (const [why, patch] of [
      ["у Петровой нет доступа к объекту", (p) => (p.roles = ["Старший оператор"])],
      ["Петровой нет на месте", (p) => (p.agentState = "offline")],
      ["Петрова на перерыве", (p) => (p.agentState = "not_ready")],
    ]) {
      // Свой набор: в группе старших операторов только Петрова, меня нет
      const fixture = JSON.parse(JSON.stringify(window.IM_FIXTURE));
      fixture.people.dutyGroups.forEach((g) => (g.members = g.members.filter((m) => m !== ME)));
      patch(fixture.people.operators.find((o) => o.id === "petrova"));
      const api = (await standWith({ fixture })).api;
      const inc = (await api.get("/operator/incidents", { filter: "open", pageSize: 1000 })).items.find((e) => e.state === "new");
      const claim = await api.raw("POST", `/operator/incidents/${enc(inc.guid)}/transitions/claim`, Object.assign({ surface: "queue" }, IMTest.seenOf(inc)));
      assert.status(claim, 200, null, `${why}: взять`);
      const got = [];
      const stop = api.subscribe((m) => got.push(m));
      for (let left = longestResolution() + GRACE + 1; left > 0; left -= 240) {
        await api.raw("POST", "/operator/session/heartbeat", { openIncidentGuid: null });
        await api.raw("POST", "/test/clock", { advanceSec: Math.min(240, left) });
      }
      await new Promise((r) => setTimeout(r, 300));
      stop();
      const c = await api.get(`/operator/incidents/${enc(inc.guid)}`);
      assert.ok(c.journal.some((j) => /Норматив закрытия нарушен/.test(jt(j))), `${why}: нарушение записано`);
      assert.ok(c.journal.some((j) => j.templateKey === W.alerts.noRecipientLog), `${why}: в журнале «оповещение не отправлено»`);
      assert.ok(!got.some((m) => m.type === "incident.alert"), `${why}: оповещения в потоке нет`);
    }
  });

  test("Уведомление получателю оповещений (§9) — не оповещение: оповещение задаёт переход, а не совпадение получателя с alerts.target", async () => {
    assert.eq(W.alerts.target, "grp-leads", "получатель оповещений — группа старших операторов");
    // Автоэскалация на группу старших операторов, я в ней: уведомление новому адресату доставляется мне, но не оповещением
    const w = JSON.parse(JSON.stringify(W));
    w.escalation.levels[0] = Object.assign({}, w.escalation.levels[0], { targetKind: "group", target: "grp-leads" });
    const api = (await standWith({ workflow: w })).api;
    const inc = (await api.get("/operator/incidents", { filter: "open", pageSize: 1000 })).items.find((e) => e.state === "new");
    const got = [];
    const stop = api.subscribe((m) => got.push(m));
    const card = await api.get(`/operator/incidents/${enc(inc.guid)}`);
    const now = Date.parse((await api.raw("POST", "/test/clock", { advanceSec: 0 })).body.now);
    const fired = [];
    for (let left = Math.ceil((Date.parse(card.timer.dueAt) - now) / 1000) + GRACE + 1; left > 0; left -= 240) {
      await api.raw("POST", "/operator/session/heartbeat", { openIncidentGuid: null });
      fired.push(...(await api.raw("POST", "/test/clock", { advanceSec: Math.min(240, left) })).body.fired);
    }
    await new Promise((r) => setTimeout(r, 300));
    stop();
    assert.ok(fired.some((f) => f.incidentGuid === inc.guid && f.transitionId === "auto_escalate"), "сработала автоэскалация");
    const c = await api.get(`/operator/incidents/${enc(inc.guid)}`);
    assert.eq([c.state, c.assignmentGroup && c.assignmentGroup.id], ["pending_acceptance", "grp-leads"], "адресован группе старших операторов");
    assert.ok(!got.some((m) => m.type === "incident.alert" && m.incidentGuid === inc.guid), "оповещения в потоке нет");

    // Передача группе старших операторов, в ней только Петрова, она на перерыве: получить некому,
    // но записи «оповещение не отправлено» нет — это не оповещение
    const fixture = JSON.parse(JSON.stringify(window.IM_FIXTURE));
    fixture.people.dutyGroups.forEach((g) => (g.members = g.members.filter((m) => m !== ME)));
    fixture.people.operators.find((o) => o.id === "petrova").agentState = "not_ready";
    const api2 = (await standWith({ fixture })).api;
    const inc2 = (await api2.get("/operator/incidents", { filter: "open", pageSize: 1000 })).items.find((e) => e.state === "new");
    const res = await api2.raw("POST", `/operator/incidents/${enc(inc2.guid)}/transitions/transfer`, Object.assign({ surface: "queue", formValues: { targetId: "grp-leads", comment: "тест" } }, IMTest.seenOf(inc2)));
    assert.status(res, 200, null, "передать группе старших операторов");
    const c2 = await api2.get(`/operator/incidents/${enc(inc2.guid)}`);
    assert.ok(!c2.journal.some((j) => j.templateKey === W.alerts.noRecipientLog), "записи «оповещение не отправлено» нет");
  });

  test("Адресат больше не может принять (§8.1, RULE-39): отняли право «Принимать» — не принятый инцидент в очереди; в работе — не трогается", async () => {
    const env = await makeEnv();
    const inc = (await env.all("open")).find((e) => e.state === "new");
    assert.status(await env.act(inc.guid, "transfer", { targetId: "petrova", comment: "тест" }, "queue"), 200, null, "передать Петровой");
    const working = await env.guidOf("INC-1846");
    // «Наблюдатель» видит всё, но принимать не может
    const res = await env.call("PUT", "/test/operators/petrova/roles", { roles: ["Наблюдатель"] });
    assert.status(res, 200, null, "сменить роли Петровой");
    assert.ok(res.body.fired.some((f) => f.incidentGuid === inc.guid && f.transitionId === "addressee_cannot_accept"), "сработал возврат: адресат не может принять");
    const c = await env.card(inc.guid);
    assert.eq([c.state, c.owner, c.assignmentGroup], ["new", null, null], "снова новый, ничей");
    assert.ok(c.journal.some((j) => /не может принять/.test(jt(j))), "запись в журнале");
    const w = await env.card(working);
    assert.eq([w.state, w.owner && w.owner.id], ["in_progress", "petrova"], "INC-1846 у Петровой в работе — не трогается");
    // Группе старших операторов хватает меня: я в ней отдельным участником и могу принять
    const forGroup = await env.card(await env.guidOf("INC-1836"));
    assert.eq([forGroup.state, forGroup.assignmentGroup && forGroup.assignmentGroup.id], ["pending_acceptance", "grp-leads"], "INC-1836 остался группе");
  });

  test("Группа больше не может принять (§8.1, RULE-39): ни у одного участника нет и права, и доступа — инцидент в очереди", async () => {
    const all = W.permissions.map((p) => p.key).filter((k) => k !== "incident:schema:admin");
    // Я в группе старших операторов отдельным участником, но без права «Принимать»; Петрова — по роли «Старший оператор»
    const env = await makeEnv({ permissions: all.filter((k) => k !== "incident:accept") });
    const guid = await env.guidOf("INC-1836");
    const before = await env.ok("PUT", "/test/operators/petrova/roles", { roles: ["Оператор", "Старший оператор"] });
    assert.ok(!before.fired.some((f) => f.incidentGuid === guid), "пока Петрова в группе — группа может принять");
    const res = await env.call("PUT", "/test/operators/petrova/roles", { roles: ["Оператор"] });
    assert.ok(res.body.fired.some((f) => f.incidentGuid === guid && f.transitionId === "addressee_cannot_accept"), "в группе остался только я, без права «Принимать»");
    const c = await env.card(guid);
    assert.eq([c.state, c.owner, c.assignmentGroup], ["new", null, null], "снова новый, ничей, без группы");
  });

  test("Переоткрыть: в работе у меня, результат очищен, нарушения сохранены; после срока — нельзя", async () => {
    const env = await makeEnv();
    const done = await env.find((e) => e.state === "closed");
    const res = await env.act(done.guid, "reopen", { comment: "вернулись" });
    assert.status(res, 200);
    const c = res.body.incident;
    assert.eq(c.state, "in_progress", "состояние");
    assert.eq(c.owner.id, ME, "владелец");
    assert.eq(c.closeResultId, null, "результат очищен");
    // Закрытие снято целиком — время и комментарий тоже; прошлое закрытие — в журнале (RULE-103)
    assert.eq([c.closedAt, c.result], [null, null], "время и комментарий закрытия сняты");
    assert.ok(c.journal.some((j) => j.templateKey === "workflow.journal.reopen"), "переоткрытие — в журнале");
    assert.eq(c.slaBreached, done.slaBreached, "отметка нарушения не сбрасывается");
    const other = (await env.all("done"))[0];
    await env.advance(W.limits.reopenWindowMin * 60 + 60);
    await env.act(c.guid, "close", { resultId: "false_alarm", causeId: "animal", comment: "x" });
    assert.status(await env.act(other.guid, "reopen", { comment: "x" }), 403, "REOPEN_WINDOW_EXPIRED", "после срока переоткрытия");
  });

  test("Переоткрыть после нарушения закрытия и «Массового сбоя»: нарушения те же, причина сбоя снята, норматив закрытия — полный или из настройки (§6.1, RULE-103, PROC-48)", async () => {
    const full = W.timers.find((x) => x.id === "resolution").byPriority[TOP];
    // Второй стенд — с нормативом после переоткрытия из настройки (limits.reopenResolutionSec)
    for (const reopenSec of [null, 240]) {
      const env = await makeEnv(reopenSec ? { workflowPatch: { limits: { reopenResolutionSec: reopenSec } } } : undefined);
      const inc = await newFire(env);
      assert.status(await env.act(inc.guid, "claim", {}, "queue"), 200, null, "взять");
      await env.advance(full + GRACE + 1);
      const before = await env.card(inc.guid);
      assert.ok(before.breaches.some((b) => b.kind === "resolution"), "нарушение закрытия записано");
      const closed = await env.act(inc.guid, "close", { resultId: "mass", causeId: "power", comment: "сбой питания" });
      assert.status(closed, 200, null, "закрыть «Массовым сбоем»");
      assert.eq(closed.body.incident.closeCauseId, "power", "причина сбоя записана");
      const res = await env.act(inc.guid, "reopen", { comment: "вернулись" });
      assert.status(res, 200, null, "переоткрыть");
      const c = res.body.incident;
      assert.eq(c.breaches, before.breaches, "нарушения те же — переоткрытием просрочку не спрятать");
      assert.eq(c.slaBreached, true, "отметка нарушения осталась");
      assert.eq(c.closeCauseId, null, "причина сбоя снята вместе с закрытием (RULE-103)");
      assert.eq([c.timer && c.timer.id, c.timer && c.timer.running], ["resolution", true], "идёт норматив закрытия");
      const want = (reopenSec || full) * 1000;
      assert.near(Date.parse(c.timer.dueAt) - env.now, want, 1000, reopenSec ? "срок — из reopenResolutionSec" : "срок — полный норматив, а не остаток");
    }
  });

  /* ===== Автоэскалация и нормативы (§4, §9) ===== */

  test("Автоэскалация по уровням и потолок: адресаты уровней, затем нарушение реакции без новой передачи", async () => {
    const env = await makeEnv();
    const inc = await newFire(env);
    const reactionSec = W.timers.find((x) => x.id === "reaction").overrides.find((o) => o.priority === TOP).sec;
    await env.advance(reactionSec + GRACE + 1);
    let c = await env.card(inc.guid);
    const levels = W.escalation.levels;
    assert.eq(c.state, "pending_acceptance", "после реакции");
    assert.eq(c.escalationLevel, 1, "уровень");
    assert.eq(c.owner && c.owner.id, levels[0].target, "адресат уровня 1");
    // Реакция на уровне — с нормативом этого уровня, от момента эскалации: конец окна после срока прошлой реакции
    // (§8.3, RULE-76; PROC-86)
    assert.eq([c.timer.id, Date.parse(c.timer.dueAt) - Date.parse(inc.timer.dueAt)], ["reaction", (GRACE + levels[0].reactionSec) * 1000], "реакция уровня 1 — по его нормативу");
    const due1 = c.timer.dueAt;
    await env.advance(levels[0].reactionSec + GRACE + 1);
    c = await env.card(inc.guid);
    assert.eq(c.escalationLevel, 2, "уровень 2");
    assert.eq(c.owner && c.owner.id, levels[1].target, "адресат уровня 2");
    assert.eq([c.timer.id, Date.parse(c.timer.dueAt) - Date.parse(due1)], ["reaction", (GRACE + levels[1].reactionSec) * 1000], "реакция уровня 2 — по его нормативу");
    await env.advance(levels[1].reactionSec + GRACE + 1);
    c = await env.card(inc.guid);
    assert.eq(c.escalationLevel, W.escalation.maxLevel, "выше потолка не поднимается");
    assert.ok(c.breaches.some((b) => b.kind === "reaction"), "нарушение реакции записано");
    assert.ok(c.journal.some((j) => /Автоэскалация/.test(jt(j))), "автоэскалация в журнале");
  });

  test("Автоэскалация на перерыв не смотрит: адресат уровня на перерыве инцидент получает, уровень не пропускается (§8.3, §12.1; PROC-73)", async () => {
    // Орлова в наборе на перерыве и ни в одной дежурной группе: уровень держится только тем, что перерыв — не выход
    // (без группы ветка «в его группе есть кому принять», RULE-100, ничего не решает)
    const levels = W.escalation.levels.map((l, i) => (i === 0 ? Object.assign({}, l, to("user:orlova")) : l));
    const env = await makeEnv({ workflowPatch: { escalation: Object.assign({}, W.escalation, { levels }) } });
    assert.eq(window.IM_FIXTURE.people.operators.find((o) => o.id === "orlova").agentState, "not_ready", "Орлова на перерыве");
    const inc = await newFire(env);
    const reactionSec = W.timers.find((x) => x.id === "reaction").overrides.find((o) => o.priority === TOP).sec;
    await env.advance(reactionSec + GRACE + 1);
    const c = await env.card(inc.guid);
    assert.eq([c.state, c.owner && c.owner.id, c.escalationLevel], ["pending_acceptance", "orlova", 1], "адресату уровня 1 на перерыве, уровень 1");
  });

  test("Эскалация по нормативу закрытия (§9, RULE-27): при escalate — передача адресату уровня, на потолке — нарушение и оповещение", async () => {
    // Своя копия машины с другой настройкой — так правило проверяется из машины, а не из кода
    async function overdue(patch) {
      const w = JSON.parse(JSON.stringify(W));
      w.escalation.onResolutionOverdue = "escalate";
      patch(w);
      const api = (await standWith({ workflow: w })).api;
      const fire = (await api.get("/operator/incidents", { filter: "all", pageSize: 1000 })).items.find(
        (e) => e.state === "new" && e.eventType.id === "fire" && e.priority === TOP
      );
      const claimed = await api.raw("POST", `/operator/incidents/${enc(fire.guid)}/transitions/claim`, Object.assign({ formValues: {}, surface: "queue" }, IMTest.seenOf(fire)));
      assert.status(claimed, 200, null, "взять");
      // Оператор на месте: часы шагами короче idleHoldSec, перед каждым — heartbeat. Ровно до
      // истечения норматива критического пожара: дальше по времени пошла бы уже реакция уровня (RULE-41)
      let left = w.timers.find((t) => t.id === "resolution").byPriority[TOP] + GRACE + 1;
      const fired = [];
      while (left > 0) {
        const step = Math.min(left, w.session.idleHoldSec - 1);
        await api.raw("POST", "/operator/session/heartbeat", { openIncidentGuid: null });
        fired.push(...(await api.raw("POST", "/test/clock", { advanceSec: step })).body.fired.filter((f) => f.incidentGuid === fire.guid).map((f) => f.transitionId));
        left -= step;
      }
      return { fired, card: await api.get(`/operator/incidents/${enc(fire.guid)}`), w };
    }
    const up = await overdue(() => {});
    assert.eq(up.fired, ["resolution_escalate"], "сработала эскалация, а не оповещение");
    const level1 = up.w.escalation.levels[0].target;
    assert.eq([up.card.state, up.card.owner && up.card.owner.id, up.card.escalationLevel], ["pending_acceptance", level1, 1], "передан адресату первого уровня");
    assert.eq(up.card.breaches.filter((b) => b.kind === "resolution").length, 1, "нарушение закрытия записано");
    const top = await overdue((w) => (w.escalation.maxLevel = 0));
    assert.eq(top.fired, ["resolution_ceiling"], "на потолке — оповещение, без передачи");
    assert.eq([top.card.state, top.card.owner && top.card.owner.id], ["in_progress", ME], "остался в работе у меня");
    assert.eq(top.card.breaches.filter((b) => b.kind === "resolution").length, 1, "нарушение закрытия записано");
  });

  test("Автоэскалация пропускает уровни, у адресата которых нет доступа к объекту (§8.3); нет никого — никому не передаётся, нарушение и оповещение", async () => {
    // Своя копия машины: адресаты уровней — из targets. Ждём ровно до истечения реакции инцидента
    async function escalate(targets, pick) {
      const w = JSON.parse(JSON.stringify(W));
      targets.forEach((ref, i) => Object.assign(w.escalation.levels[i], to(ref)));
      const stand = await standWith({ workflow: w });
      const api = stand.api;
      const reset = { body: { now: new Date(stand.now).toISOString() } };
      const inc = (await api.get("/operator/incidents", { filter: "open", pageSize: 1000 })).items.find((e) => e.state === "new" && e.escalationLevel === 0 && pick(e));
      let left = Math.ceil((Date.parse(inc.timer.dueAt) - Date.parse(reset.body.now)) / 1000) + GRACE + 1;
      const fired = [];
      while (left > 0) {
        const step = Math.min(left, w.session.idleHoldSec - 1);
        await api.raw("POST", "/operator/session/heartbeat", { openIncidentGuid: null });
        fired.push(...(await api.raw("POST", "/test/clock", { advanceSec: step })).body.fired.filter((f) => f.incidentGuid === inc.guid).map((f) => f.transitionId));
        left -= step;
      }
      return { fired, card: await api.get(`/operator/incidents/${enc(inc.guid)}`) };
    }
    const inMall = (e) => siteOf(e) === "Торговый центр";
    const skip = await escalate(["user:kuznetsov", "user:noc"], (e) => !inMall(e));
    assert.eq([skip.fired, skip.card.owner && skip.card.owner.id, skip.card.escalationLevel], [["auto_escalate"], "noc", 2], "вне ТЦ: уровень 1 без доступа пропущен — сразу уровень 2");
    const keep = await escalate(["user:kuznetsov", "user:noc"], inMall);
    // Кузнецов в наборе вышел, а в его группе «Охрана ТЦ» больше никого: принять некому — уровень 1 пропущен (RULE-100).
    // Вышел, а в группе есть кто-то — эскалация на него и сразу его группе: сценарий im-fsm «реакция × адресат вышел»
    assert.eq([keep.fired, keep.card.owner && keep.card.owner.id, keep.card.escalationLevel], [["auto_escalate"], "noc", 2], "в ТЦ: Кузнецов вышел, в его группе никого — сразу уровень 2");
    const group = await escalate(["group:grp-tc", "user:noc"], inMall);
    assert.eq([group.fired, group.card.owner && group.card.owner.id, group.card.escalationLevel], [["auto_escalate"], "noc", 2], "в ТЦ: уровень 1 — группа, где все вышли, — пропущен");
    const none = await escalate(["user:kuznetsov", "user:kuznetsov"], (e) => !inMall(e));
    assert.eq(none.fired, ["escalation_ceiling"], "вне ТЦ и некому — сработал потолок эскалации: нарушение и оповещение");
    assert.eq([none.card.state, none.card.owner, none.card.escalationLevel], ["new", null, 0], "никому не передан");
    assert.ok(none.card.breaches.some((b) => b.kind === "reaction"), "нарушение реакции записано");
  });

  test("Автоэскалация пропускает уровень, где принять может только тот, у кого инцидент уже есть (§8.3, RULE-93)", async () => {
    const first = W.escalation.levels[0].target;
    const second = W.escalation.levels[1].target;
    const firedFor = (fired, guid) => fired.filter((f) => f.incidentGuid === guid).map((f) => f.transitionId);
    // Реакция: передан адресату уровня 1 и не принят — эскалация не возвращает инцидент ему же с новым сроком
    const env = await makeEnv();
    const inc = await newFire(env);
    const sent = await env.act(inc.guid, "transfer", { targetId: first, comment: "тест" }, "queue");
    assert.status(sent, 200, null, `передать ${first}`);
    const fired = firedFor(await env.advance(Math.ceil((Date.parse(sent.body.incident.timer.dueAt) - env.now) / 1000) + GRACE + 1), inc.guid);
    const c = await env.card(inc.guid);
    assert.eq([fired, c.owner && c.owner.id, c.escalationLevel], [["auto_escalate"], second, 2], `реакция: уровень 1 — ${first}, у кого инцидент уже есть, — пропущен`);
    // Закрытие: адресат уровня 1 — тот, кто ведёт инцидент, или группа, где принять может только он
    async function overdue(level1Ref, roles) {
      const levels = W.escalation.levels.map((l, i) => (i === 0 ? Object.assign({}, l, to(level1Ref)) : l));
      const esc = await standWith({ workflow: Object.assign({}, W, { escalation: Object.assign({}, W.escalation, { onResolutionOverdue: "escalate", levels }) }) });
      if (roles) assert.status(await esc.call("PUT", `/test/operators/${roles.id}/roles`, { roles: roles.roles }), 200, null, `роли ${roles.id}`);
      const fire = await newFire(esc);
      const claimed = await esc.act(fire.guid, "claim", {}, "queue");
      assert.status(claimed, 200, null, "взять");
      const got = firedFor(await esc.advance(Math.ceil((Date.parse(claimed.body.incident.timer.dueAt) - esc.now) / 1000) + GRACE + 1), fire.guid);
      return { fired: got, card: await esc.card(fire.guid) };
    }
    const self = await overdue(`user:${ME}`);
    assert.eq([self.fired, self.card.state, self.card.owner && self.card.owner.id, self.card.escalationLevel], [["resolution_escalate"], "pending_acceptance", second, 2], "закрытие: уровень 1 — я сам — пропущен, сразу уровень 2");
    assert.eq(self.card.breaches.filter((b) => b.kind === "resolution").length, 1, "нарушение закрытия записано");
    // В «Старших операторах» — я и Петрова по роли «Старший оператор»; без этой роли принять в группе могу только я
    const alone = await overdue("group:grp-leads", { id: "petrova", roles: ["Оператор"] });
    assert.eq([alone.fired, alone.card.owner && alone.card.owner.id, alone.card.escalationLevel], [["resolution_escalate"], second, 2], "группа, где принять могу только я, пропущена");
  });

  test("Истёкший норматив закрытия срабатывает один раз: возврат в работу не даёт нового срока (§4, RULE-50)", async () => {
    // «Отложить → Возобновить» после истечения — без второго нарушения и оповещения
    const env = await makeEnv();
    const inc = await newFire(env);
    const res = await env.act(inc.guid, "claim", {}, "queue");
    await env.advance(Math.ceil((Date.parse(res.body.incident.timer.dueAt) - env.now) / 1000) + GRACE + 1);
    assert.status(await env.act(inc.guid, "hold", { reasonId: "third_party", comment: "ждём" }), 200, null, "отложить");
    assert.status(await env.act(inc.guid, "resume"), 200, null, "возобновить");
    const again = await env.advance(5);
    assert.ok(!again.some((f) => f.incidentGuid === inc.guid), `после возобновления ничего не сработало: ${again.map((f) => f.transitionId)}`);
    assert.eq((await env.card(inc.guid)).breaches.filter((b) => b.kind === "resolution").length, 1, "нарушение закрытия одно");
    // Эскалация по закрытию на мою группу: принявший работает с инцидентом, его не уводят дальше
    const levels = W.escalation.levels.map((l, i) => (i === 0 ? Object.assign({}, l, to("group:grp-leads")) : l));
    const esc = await standWith({ workflow: Object.assign({}, W, { escalation: Object.assign({}, W.escalation, { onResolutionOverdue: "escalate", levels }) }) });
    const fire = await newFire(esc);
    const claimed = await esc.act(fire.guid, "claim", {}, "queue");
    const fired = await esc.advance(Math.ceil((Date.parse(claimed.body.incident.timer.dueAt) - esc.now) / 1000) + GRACE + 1);
    assert.ok(fired.some((f) => f.incidentGuid === fire.guid && f.transitionId === "resolution_escalate"), "эскалация по закрытию — моей группе");
    assert.status(await esc.act(fire.guid, "accept", {}, "queue"), 200, null, "принять");
    const after = await esc.advance(5);
    assert.ok(!after.some((f) => f.incidentGuid === fire.guid), `после «Принять» ничего не сработало: ${after.map((f) => f.transitionId)}`);
    const c = await esc.card(fire.guid);
    assert.eq([c.state, c.owner && c.owner.id, c.escalationLevel, c.breaches.filter((b) => b.kind === "resolution").length], ["in_progress", ME, 1, 1], "у меня в работе, уровень 1, нарушение одно");
  });

  test("Норматив закрытия истёк — нарушение «resolution» один раз, состояние не меняется", async () => {
    const env = await makeEnv();
    const inc = await newFire(env);
    const res = await env.act(inc.guid, "claim", {}, "queue");
    const left = Date.parse(res.body.incident.timer.dueAt) - env.now;
    await env.advance(Math.ceil(left / 1000) + GRACE + 1);
    let c = await env.card(inc.guid);
    assert.eq(c.state, "in_progress", "состояние");
    assert.eq(c.breaches.filter((b) => b.kind === "resolution").length, 1, "одно нарушение");
    await env.advance(60);
    c = await env.card(inc.guid);
    assert.eq(c.breaches.filter((b) => b.kind === "resolution").length, 1, "повторно не срабатывает");
  });

  /* ===== Перерыв (§12) ===== */

  test("Оператор замолчал (§12.3): через idleHoldSec — «Отложен, нет связи», через idleReleaseSec — снова в очереди, ничей", async () => {
    const env = await makeEnv();
    const inc = await newFire(env);
    assert.status(await env.act(inc.guid, "claim", {}, "queue"), 200, null, "взять");
    // Часы идут без heartbeat: оператор не на связи
    const silent = async (sec) => {
      const res = await env.call("POST", "/test/clock", { advanceSec: sec });
      assert.status(res, 200, null, "сдвиг часов");
      return res.body.fired.filter((f) => f.incidentGuid === inc.guid).map((f) => f.transitionId);
    };
    assert.eq(await silent(W.session.idleHoldSec - 10), [], "до idleHoldSec ничего не происходит");
    assert.eq(await silent(20), ["system_hold_idle"], "после idleHoldSec — системное «Отложить»");
    let c = await env.card(inc.guid);
    assert.eq([c.state, c.holdReasonId, c.owner && c.owner.id], ["on_hold", "no_link", ME], "отложен у оператора, причина «нет связи»");
    assert.eq(await silent(W.session.idleReleaseSec - W.session.idleHoldSec), ["system_release_idle"], "после idleReleaseSec — возврат в очередь");
    c = await env.card(inc.guid);
    assert.eq([c.state, c.owner], ["new", null], "снова новый, ничей");
  });

  test("Перерыв и молчание (§12.3, PROC-49): отложенный перерывом возвращается в очередь через idleReleaseSec молчания, раньше срока перерыва", async () => {
    const env = await makeEnv();
    const inc = await newFire(env);
    assert.status(await env.act(inc.guid, "claim", {}, "queue"), 200, null, "взять");
    assert.status(await env.call("PUT", "/operator/session/agent-state", { agentState: "not_ready", reasonId: W.session.breakReasons[0].id }), 200, null, "на перерыв");
    let c = await env.card(inc.guid);
    assert.eq([c.state, c.holdReasonId], ["on_hold", "break"], "отложен с причиной «Перерыв оператора»");
    // Вкладку закрыли: часы идут без heartbeat. Порог молчания короче срока перерыва — срабатывает он
    const breakSec = W.reasonCatalogs.hold.items.find((r) => r.id === "break").maxMinutes * 60;
    assert.ok(W.session.idleReleaseSec < breakSec, "порог молчания короче срока перерыва");
    const silent = async (sec) => {
      const res = await env.call("POST", "/test/clock", { advanceSec: sec });
      assert.status(res, 200, null, "сдвиг часов");
      return res.body.fired.filter((f) => f.incidentGuid === inc.guid).map((f) => f.transitionId);
    };
    assert.eq(await silent(W.session.idleReleaseSec - 10), [], "до idleReleaseSec ничего не происходит");
    assert.eq(await silent(20), ["system_release_idle"], "после idleReleaseSec — возврат в очередь");
    c = await env.card(inc.guid);
    assert.eq([c.state, c.owner, c.holdReasonId], ["new", null, null], "снова новый, ничей, без причины удержания");
  });

  test("Отложенный оператором молчание в очередь не возвращает (§12.3, PROC-87): idleReleaseSec — только для системных причин", async () => {
    const env = await makeEnv();
    const inc = await newFire(env);
    assert.status(await env.act(inc.guid, "claim", {}, "queue"), 200, null, "взять");
    assert.status(await env.act(inc.guid, "hold", { reasonId: "third_party", comment: "ждём" }), 200, null, "отложить");
    // Срок причины длиннее порога молчания — до него инцидент держит только причина
    const reasonSec = W.reasonCatalogs.hold.items.find((r) => r.id === "third_party").maxMinutes * 60;
    assert.ok(W.session.idleReleaseSec + 20 < reasonSec, "порог молчания короче срока причины");
    const res = await env.call("POST", "/test/clock", { advanceSec: W.session.idleReleaseSec + 20 });
    assert.status(res, 200, null, "сдвиг часов без heartbeat");
    assert.eq(res.body.fired.filter((f) => f.incidentGuid === inc.guid).map((f) => f.transitionId), [], "молчание ничего не делает");
    const c = await env.card(inc.guid);
    assert.eq([c.state, c.owner && c.owner.id, c.holdReasonId], ["on_hold", ME, "third_party"], "отложен у меня, причина та же");
  });

  test("У «Нет связи» нарушения удержания нет, срок — из порогов молчания: оператор молчит — в очередь ровно по порогу возврата при любых порогах (§4, правило 7; §12.3, RULE-116, RULE-118, RULE-129)", async () => {
    // Порог удержания не меньше порога возврата — срок 0, в очередь сразу по молчанию, без срока причины (RULE-132)
    for (const [holdSec, releaseSec] of [[300, 3600], [900, 1200], [1200, 300]]) {
      const env = await makeEnv({ workflowPatch: { session: Object.assign({}, W.session, { idleHoldSec: holdSec, idleReleaseSec: releaseSec }) } });
      const inc = await newFire(env);
      assert.status(await env.act(inc.guid, "claim", {}, "queue"), 200, null, "взять");
      const at = {};
      for (let sec = 60; sec <= Math.max(holdSec, releaseSec) + 60; sec += 60) {
        const fired = (await env.call("POST", "/test/clock", { advanceSec: 60 })).body.fired.filter((f) => f.incidentGuid === inc.guid).map((f) => f.transitionId);
        fired.forEach((t) => (at[t] = at[t] || sec));
      }
      const why = `пороги ${holdSec}/${releaseSec}: ${JSON.stringify(at)}`;
      assert.eq([at.system_hold_idle, at.system_release_idle], [holdSec, Math.max(holdSec, releaseSec)], `отложен по порогу удержания, в очередь — по порогу возврата; ${why}`);
      assert.ok(!at.no_link_hold_release && !at.hold_overdue, `ни срока причины раньше порога, ни нарушения; ${why}`);
      assert.eq((await env.card(inc.guid)).breaches.filter((b) => b.kind === "hold").length, 0, "нарушения удержания нет");
    }
  });

  test("«Нет связи»: связь вернулась раньше порога возврата, инцидент не возобновлён — по сроку причины в очередь, без нарушения (§4, правило 7; §12.3, RULE-118)", async () => {
    const env = await makeEnv();
    const inc = await newFire(env);
    assert.status(await env.act(inc.guid, "claim", {}, "queue"), 200, null, "взять");
    const claimedAt = env.now;
    // Молчание дольше порога удержания: отложен «нет связи»
    const silent = (await env.call("POST", "/test/clock", { advanceSec: W.session.idleHoldSec + 60 })).body.fired.filter((f) => f.incidentGuid === inc.guid).map((f) => f.transitionId);
    assert.eq(silent, ["system_hold_idle"], "отложен по молчанию");
    const held = await env.card(inc.guid);
    assert.eq([held.state, held.holdReasonId], ["on_hold", "no_link"], "отложен «нет связи»");
    assert.ok(held.holdTimer && held.holdTimer.dueAt, "срок удержания идёт");
    // Срок — порог возврата минус порог удержания от момента откладывания: ровно порог возврата от взятия (RULE-129)
    assert.eq(Date.parse(held.holdTimer.dueAt) - claimedAt, W.session.idleReleaseSec * 1000, "срок «нет связи» — порог возврата минус порог удержания");
    // Связь вернулась: признак активности идёт, инцидент оператор не трогает
    const fired = (await env.advance(Math.ceil((Date.parse(held.holdTimer.dueAt) - env.now) / 1000) + GRACE + 1)).filter((f) => f.incidentGuid === inc.guid).map((f) => f.transitionId);
    // Дальше реакция идёт заново: у пожара короткий норматив, автоэскалация может успеть
    assert.eq(fired[0], "no_link_hold_release", `по сроку причины — в очередь: ${fired}`);
    assert.ok(!fired.includes("hold_overdue"), `нарушения удержания нет: ${fired}`);
    const c = await env.card(inc.guid);
    assert.eq([c.holdReasonId, c.breaches.filter((b) => b.kind === "hold").length], [null, 0], "причина снята, нарушения удержания нет");
    assert.ok(c.journal.some((j) => /потере связи дольше срока/.test(jt(j))), "запись в журнале");
  });

  test("Действие — признак активности (§12.3, BUG-76): молчал дольше idleHoldSec и взял инцидент — он в работе, не отложен", async () => {
    // Эскалация выключена: за время молчания инцидент остаётся новым
    const env = await makeEnv({ workflowPatch: { escalation: { enabled: false } } });
    const inc = await newFire(env);
    // Часы идут без heartbeat: оператор не на связи, но инцидентов у него нет — откладывать нечего
    assert.status(await env.call("POST", "/test/clock", { advanceSec: W.session.idleHoldSec + 60 }), 200, null, "сдвиг часов");
    assert.status(await env.act(inc.guid, "claim", {}, "queue"), 200, null, "взять после долгого молчания");
    const res = await env.call("POST", "/test/clock", { advanceSec: 1 });
    assert.eq(res.body.fired.filter((f) => f.incidentGuid === inc.guid).map((f) => f.transitionId), [], "взял — значит, на связи: системного «Отложить» нет");
    assert.eq((await env.card(inc.guid)).state, "in_progress", "в работе");
  });

  test("Перерыв: инцидент в работе откладывается системой, действия недоступны; после возврата — доступны", async () => {
    const env = await makeEnv();
    const inc = await newFire(env);
    await env.act(inc.guid, "claim", {}, "queue");
    const res = await env.ok("PUT", "/operator/session/agent-state", { agentState: "not_ready", reasonId: "lunch" });
    assert.eq(res.session.agentState, "not_ready", "состояние оператора");
    assert.eq(res.affectedIncidents.map((x) => x.guid), [inc.guid], "отложенные системой");
    const c = await env.card(inc.guid);
    assert.eq(c.state, "on_hold", "состояние");
    assert.eq(c.holdReasonId, "break", "причина «перерыв»");
    assert.ok(c.readOnly, "на перерыве — просмотр");
    const other = await env.find((e) => e.state === "new");
    assert.ok(!actionOf(other, "claim").enabled, "«Взять» на перерыве недоступно");
    await env.ok("PUT", "/operator/session/agent-state", { agentState: "ready" });
    assert.status(await env.act(inc.guid, "resume", {}, "queue"), 200, null, "возобновить после возврата");
  });

  test("На перерыве не закрыть ничего, даже «Массовым сбоем» из очереди (§10.1, правило 2; PROC-73)", async () => {
    const env = await makeEnv();
    const inc = await newFire(env);
    const cause = W.reasonCatalogs.mass_fault.items[0].id;
    await env.ok("PUT", "/operator/session/agent-state", { agentState: "not_ready", reasonId: "lunch" });
    const close = actionOf(await env.card(inc.guid), "close");
    assert.ok(!close || !close.enabled, "«Закрыть» на перерыве недоступно");
    const res = await env.act(inc.guid, "close", { resultId: "mass", causeId: cause, comment: "x" }, "queue");
    assert.ok(res.status >= 400, `сервер отказывает: ${res.status}`);
    assert.eq((await env.card(inc.guid)).state, "new", "инцидент не закрыт");
  });

  test("Перерыв дольше срока: отложенный «Перерыв оператора» — в очередь, нарушения удержания нет (§12.2, RULE-106)", async () => {
    const env = await makeEnv();
    const inc = await newFire(env);
    assert.status(await env.act(inc.guid, "claim", {}, "queue"), 200, null, "взять");
    await env.ok("PUT", "/operator/session/agent-state", { agentState: "not_ready", reasonId: "lunch" });
    const held = await env.card(inc.guid);
    assert.eq([held.state, held.holdReasonId], ["on_hold", "break"], "отложен — перерыв");
    // Оператор на месте (признак активности идёт), но с перерыва не вернулся дольше срока
    const fired = (await env.advance(Math.ceil((Date.parse(held.holdTimer.dueAt) - env.now) / 1000) + GRACE + 1)).filter((f) => f.incidentGuid === inc.guid).map((f) => f.transitionId);
    assert.eq(fired, ["break_hold_release"], "по сроку перерыва — в очередь, а не нарушение");
    const c = await env.card(inc.guid);
    assert.eq([c.state, c.owner, c.holdReasonId, c.breaches.filter((b) => b.kind === "hold").length], ["new", null, null, 0], "новый, ничей, без нарушения удержания");
    assert.ok(c.timer && c.timer.id === "reaction", "реакция — заново");
  });

  test("Лимит отложенных — только для ручного «Отложить»: перерыв откладывает и сверх лимита (§10.2)", async () => {
    const env = await makeEnv();
    const max = W.limits.maxOnHold;
    let held = (await env.session()).usage.onHoldCount;
    while (held < max) {
      const inc = await env.find((e) => e.state === "new");
      await env.act(inc.guid, "claim", {}, "queue");
      await env.act(inc.guid, "hold", { reasonId: "no_data", comment: "x" });
      held = (await env.session()).usage.onHoldCount;
    }
    const inc = await env.find((e) => e.state === "new");
    await env.act(inc.guid, "claim", {}, "queue");
    assert.status(await env.act(inc.guid, "hold", { reasonId: "no_data", comment: "x" }), 403, "LIMIT_EXCEEDED", "ручное сверх лимита");
    await env.ok("PUT", "/operator/session/agent-state", { agentState: "not_ready", reasonId: "lunch" });
    assert.eq((await env.card(inc.guid)).state, "on_hold", "перерыв отложил сверх лимита");
  });

  test("Лимиты без ограничения (null или нет поля): взять больше одного, отложить больше пяти, выбрать и закрыть больше десяти (§10.2, §11, RULE-69)", async () => {
    const workflow = JSON.parse(JSON.stringify(W));
    Object.assign(workflow.limits, { maxActive: null, maxOnHold: null, maxBulk: null });
    const env = await standWith({ workflow });
    const news = (await env.all("open")).filter((e) => e.state === "new").slice(0, 3);
    for (const inc of news) assert.status(await env.act(inc.guid, "claim", {}, "queue"), 200, null, `взять ${inc.number}`);
    assert.ok((await env.session()).usage.activeCount >= 3, "в работе больше одного");
    // Отложить сверх прежних пяти: берём и откладываем, пока отложенных не станет на одно больше
    const target = (W.limits.maxOnHold || 5) + 1;
    for (let held = (await env.session()).usage.onHoldCount, guard = 0; held < target && guard < 10; guard++) {
      const inc = await env.find((e) => e.state === "new" || (e.state === "in_progress" && e.ownership === "mine"));
      if (inc.state === "new") assert.status(await env.act(inc.guid, "claim", {}, "queue"), 200, null, "взять");
      assert.status(await env.act(inc.guid, "hold", { reasonId: "no_data", comment: "x" }), 200, null, `отложить ${held + 1}-й`);
      held = (await env.session()).usage.onHoldCount;
    }
    assert.ok((await env.session()).usage.onHoldCount >= target, `отложено ${target} и больше`);
    const all = await env.ok("POST", "/operator/incidents/selection", { mode: "all_in_filter", filter: "open" });
    assert.ok(all.incidentGuids.length > 10 && !all.truncated, `«Выбрать все» — все ${all.incidentGuids.length}, без обрезки`);
    // «Закрыть без обработки» на выборке закрывает один сценарий — основного (§11.1, ARCH-15): больше десяти — пожаров,
    // выборка по фильтру сценария; в наборе пожаров меньше — добавить тестовые
    const FIRE = window.IM_FIXTURE.scenarios.keys.fire;
    for (let i = 0; i < 8; i++) assert.status(await env.call("POST", "/test/incidents", fireAt(S5)), 201, null, `тестовый пожар ${i + 1}`);
    const fires = await env.ok("POST", "/operator/incidents/selection", { mode: "all_in_filter", filter: "open", scenarioGuid: FIRE });
    assert.ok(fires.incidentGuids.length > 10 && !fires.truncated, `«Выбрать все» пожаров — все ${fires.incidentGuids.length}, без обрезки`);
    const cause = W.reasonCatalogs.mass_fault.items[0].id;
    const bulk = await env.call("POST", "/operator/incidents/transitions/close/bulk", { incidentGuids: fires.incidentGuids, formValues: { resultId: "mass", causeId: cause, comment: "тест" }, surface: "queue" });
    assert.status(bulk, 200, null, "массовое действие на всю выборку");
    assert.eq(bulk.body.skipped, [], "один сценарий — пропущенных нет");
    const handled = bulk.body.succeeded.length + bulk.body.failed.length;
    assert.eq(handled, fires.incidentGuids.length, "каждый инцидент выборки — в итоге");
    assert.ok(bulk.body.succeeded.length > 10, `закрыто больше 10: ${bulk.body.succeeded.length}`);
  });

  test("Сервер проверяет лимит выборки: в массовом действии больше maxBulk — 422 целиком (§11, BUG-40)", async () => {
    // Предел задаёт администратор; в эталонной схеме его нет (null) — здесь он 10
    const max = 10;
    const env = await makeEnv({ workflowPatch: { limits: { maxBulk: max } } });
    const guids = (await env.all("open")).map((e) => e.guid);
    assert.ok(guids.length > max, "открытых больше лимита");
    const cause = W.reasonCatalogs.mass_fault.items[0].id;
    const body = (list) => ({ incidentGuids: list, formValues: { resultId: "mass", causeId: cause, comment: "тест" }, surface: "queue" });
    const over = await env.call("POST", "/operator/incidents/transitions/close/bulk", body(guids.slice(0, max + 1)));
    assert.status(over, 422, "BULK_SELECTION_INVALID", `${max + 1} — больше лимита`);
    assert.eq(over.body.messageKey, "workflow.error.selection_too_large", "причина — размер выборки");
    assert.status(await env.call("POST", "/operator/incidents/transitions/close/bulk", body(guids.slice(0, max))), 200, null, `${max} — в пределах лимита`);
  });

  test("Лимит выборки — и у «Взять в работу» на выборке: больше maxBulk — на панели недоступно, объединение — 422 (§11, BUG-83)", async () => {
    const max = 2;
    const env = await makeEnv({ workflowPatch: { limits: { maxBulk: max } } });
    const fresh = (await env.all("open")).filter((e) => e.state === "new");
    const three = fresh.slice(0, max + 1).map((e) => e.guid);
    const sel = await env.ok("POST", "/operator/incidents/selection", { mode: "explicit", incidentGuids: three });
    const merge = sel.actions.find((a) => a.id === "merge");
    assert.eq([merge.enabled, merge.reasonKey], [false, "workflow.error.selection_too_large"], "на панели — недоступно, причина — размер выборки");
    const over = await env.call("POST", "/operator/incidents/merge", { incidentGuids: three });
    assert.status(over, 422, "BULK_SELECTION_INVALID", `${max + 1} — больше лимита`);
    assert.eq(over.body.messageKey, "workflow.error.selection_too_large", "причина — размер выборки");
    assert.eq((await env.all("open")).filter((e) => three.includes(e.guid)).map((e) => e.state), ["new", "new", "new"], "ничего не взято");
  });

  /* ===== Выборка (§11) ===== */

  test("Внешние эффекты перехода — в ответе со статусом queued; себе и некому уведомления нет (§14.2, BUG-30)", async () => {
    const env = await makeEnv();
    const [a, b] = (await env.all("open")).filter((e) => e.state === "new" && e.eventType.id === "fire").slice(0, 2);
    const effects = (res) => res.body.externalEffects.map((x) => [x.fn, x.target, x.status]);
    const sent = await env.act(a.guid, "transfer", { targetId: "petrova", comment: "тест" }, "card");
    assert.status(sent, 200, null, "передать новый");
    assert.eq(effects(sent), [["notify", "petrova", "queued"]], "«Передать» новый: только новому адресату — прежнего владельца нет");
    const taken = await env.act(a.guid, "takeover", { comment: "беру" }, "card");
    assert.status(taken, 200, null, "перехватить у Петровой");
    assert.eq(effects(taken), [["notify", "petrova", "queued"]], "«Перехватить»: прежнему владельцу");
    const closed = await env.act(a.guid, "close", { resultId: "false_alarm", causeId: "animal", comment: "тест" }, "card");
    assert.status(closed, 200, null, "закрыть");
    assert.eq(effects(closed), [["externalCommand", "axxondata.export_incident", "queued"]], "«Закрыть»: выгрузка в AxxonData");
    assert.status(await env.act(b.guid, "claim", {}, "queue"), 200, null, "взять второй");
    const own = await env.act(b.guid, "transfer", { targetId: "petrova", comment: "тест" }, "card");
    assert.eq(effects(own), [["notify", "petrova", "queued"]], "«Передать» свой: себе уведомления нет");
  });

  test("Переоткрыть на границе срока: ровно срок — можно, на 20 секунд больше — нельзя (§6.1, BUG-31)", async () => {
    const env = await makeEnv();
    const [a, b] = (await env.all("open")).filter((e) => e.state === "new" && e.eventType.id === "fire").slice(0, 2);
    const form = { resultId: "false_alarm", causeId: "animal", comment: "тест" };
    for (const inc of [a, b]) {
      assert.status(await env.act(inc.guid, "claim", {}, "queue"), 200, null, `взять ${inc.number}`);
      assert.status(await env.act(inc.guid, "close", form, "card"), 200, null, `закрыть ${inc.number}`);
    }
    await env.advance(W.limits.reopenWindowMin * 60);
    assert.status(await env.act(a.guid, "reopen", { comment: "ровно срок" }, "card"), 200, null, "ровно срок — можно");
    assert.status(await env.act(a.guid, "close", form, "card"), 200, null, "закрыть снова — освободить лимит");
    await env.advance(20);
    assert.status(await env.act(b.guid, "reopen", { comment: "поздно" }, "card"), 403, "REOPEN_WINDOW_EXPIRED", "срок плюс 20 секунд — нельзя");
  });

  test("Каталог строк: язык из запроса или настроек оператора, неизвестный язык — русский (§14.9, RULE-66)", async () => {
    const env = await makeEnv();
    const S = window.IM_STRINGS;
    const en = await env.ok("GET", "/operator/strings?locale=en");
    assert.eq(en.locale, "en", "язык");
    assert.eq(Object.keys(en.strings).sort(), Object.keys(S.ru).sort(), "все ключи каталога");
    assert.eq(en.strings["workflow.state.new"], S.en["workflow.state.new"], "строка на английском");
    assert.status(await env.call("PATCH", "/operator/session/preferences", { locale: "en" }), 200, null, "язык оператора");
    const es = await env.ok("GET", "/operator/strings");
    assert.eq([es.locale, es.strings["workflow.transition.claim"]], ["en", S.en["workflow.transition.claim"]], "без locale — язык из настроек");
    const xx = await env.ok("GET", "/operator/strings?locale=xx");
    assert.same(xx.strings, S.ru, "неизвестный язык — русские строки");
  });

  test("Появление инцидента: новый, ничей, уровень 0, норматив реакции от появления, запись журнала, событие потока (§6.2, RULE-61)", async () => {
    const env = await makeEnv();
    const got = [];
    const stop = env.api.subscribe((m) => got.push(m));
    await new Promise((r) => setTimeout(r, 300));
    const fire = (await env.all("open")).find((e) => e.eventType.id === "fire");
    const source = (await env.card(fire.guid)).source.guid;
    // Событие у источника — час назад: норматив реакции всё равно от появления в МИ
    const occurredAt = new Date(Date.parse(fire.occurredAt) - 3600 * 1000).toISOString();
    const res = await env.call("POST", "/test/incidents", { eventTypeId: "fire", priority: TOP, deviceIds: [source], occurredAt });
    assert.status(res, 201, null, "появился");
    const c = res.body;
    assert.eq([c.state, c.owner, c.assignmentGroup, c.escalationLevel], ["new", null, null, 0], "новый, ничей, уровень 0");
    assert.ok(Date.parse(c.createdAt) > Date.parse(c.occurredAt), "время появления позже времени события");
    const norm = W.timers.find((t) => t.id === "reaction").overrides.find((o) => o.priority === TOP).sec;
    assert.ok(c.timer && c.timer.id === "reaction" && c.timer.running, "идёт норматив реакции");
    assert.eq(Date.parse(c.timer.dueAt) - Date.parse(c.createdAt), norm * 1000, "норматив реакции — от появления, а не от времени события");
    assert.eq(lastJournal(c).templateKey, "workflow.journal.create", "запись в журнале");
    assert.ok((await env.all("open")).some((e) => e.guid === c.guid), "в очереди");
    await new Promise((r) => setTimeout(r, 300));
    assert.ok(got.some((m) => m.type === "incident.created" && m.incidentGuid === c.guid), "событие потока incident.created");
    assert.status(await env.call("POST", "/test/incidents", { eventTypeId: "nope", priority: TOP, deviceIds: [source] }), 422, null, "неизвестный тип");
    stop();
  });

  /* ===== Приоритеты — настраиваемый справочник (§2.5, RULE-68) ===== */

  // Появился инцидент пожара с этим приоритетом от источника; ответ — его карточка
  async function fireWith(env, priority) {
    const fire = (await env.all("open")).find((e) => e.eventType.id === "fire");
    const source = (await env.card(fire.guid)).source.guid;
    return env.call("POST", "/test/incidents", Object.assign({ eventTypeId: "fire", deviceIds: [source] }, priority === undefined ? {} : { priority }));
  }
  const reactionSec = (card) => (Date.parse(card.timer.dueAt) - Date.parse(card.createdAt)) / 1000;

  test("Уточнения норматива — только по признакам из overridesBy: строка по приоритету без «priority» в списке не действует (§4, правило 2; ARCH-11)", async () => {
    const reaction = W.timers.find((t) => t.id === "reaction");
    const row = reaction.overrides.find((o) => o.priority === TOP);
    assert.ok(row && row.sec !== reaction.defaultSec, "в машине есть уточнение реакции по самому срочному приоритету");
    const timers = (overridesBy) => W.timers.map((t) => (t.id === "reaction" ? Object.assign({}, t, { overridesBy }) : t));
    for (const [by, sec] of [[reaction.overridesBy, row.sec], [reaction.overridesBy.filter((k) => k !== "priority"), reaction.defaultSec]]) {
      const env = await makeEnv({ workflowPatch: { timers: timers(by) } });
      const fire = await newFire(env);
      const source = (await env.card(fire.guid)).source.guid;
      const created = await env.call("POST", "/test/incidents", { eventTypeId: "fire", priority: TOP, deviceIds: [source] });
      assert.status(created, 201, null, "появился инцидент");
      const c = created.body;
      assert.eq((Date.parse(c.timer.dueAt) - Date.parse(c.createdAt)) / 1000, sec, `overridesBy ${JSON.stringify(by)}: норматив реакции`);
    }
  });

  test("Приоритет тестового инцидента приводится к уровню справочника: есть — как есть, нет — ближайший не выше, ниже самого низкого — самый низкий; без числа — приоритет правила (§2.5)", async () => {
    const env = await makeEnv();
    const lowest = LEVELS[LEVELS.length - 1];
    // Число между уровнями — ближайший не выше: инцидент не кажется срочнее, чем по настройке
    const between = LEVELS[1] + 1;
    // Без числа — приоритет базового правила пожара (§2.5, ARCH-15: приоритет задаёт правило)
    for (const [sent, expected] of [[TOP, TOP], [between, LEVELS[1]], [lowest - 1, lowest], [undefined, 75]]) {
      const res = await fireWith(env, sent);
      assert.status(res, 201, null, `приоритет ${sent}`);
      assert.eq(res.body.priority, expected, `${sent} → ${expected}`);
    }
    for (const bad of [101, -1, 50.5, "high"]) assert.status(await fireWith(env, bad), 422, null, `приоритет ${JSON.stringify(bad)} — не целое 0–100`);
  });

  /* ===== Одно событие — несколько инцидентов (§14.5, ARCH-15) ===== */

  // Датчик дыма 5 — в торговом центре (правило медпункта), датчик дыма 2 — у него своё правило пожара
  const S5 = "20000000-0002-4000-8000-000000000005";
  const S2 = "20000000-0002-4000-8000-000000000002";
  const RULE = (tail) => `80000000-0000-4000-8000-00000000000${tail}`;
  // Сценарии набора по ключу (scenarios.keys): только имя файла сценария и ключ для тестов — выбирают правила
  const KEYS = window.IM_FIXTURE.scenarios.keys;
  const scenarioOf = (card) => card.scenario.scenarioGuid;
  const pause = (ms) => new Promise((r) => setTimeout(r, ms));
  const fireAt = (device, extra) => Object.assign({ eventTypeId: "fire", deviceIds: [device] }, extra || {});
  // Правило набора с изменёнными полями — для патча стенда (правила заменяются списком целиком)
  const rulesWith = (change) => window.IM_FIXTURE.rules.map((r) => (change[r.guid] ? Object.assign({}, r, change[r.guid]) : r));
  // Победитель среди правил одного сценария: стенд с этими правилами, событие пожара на S5 — один инцидент
  async function winnerOf(rules) {
    const env = await makeEnv({ fixturePatch: { rules } });
    const res = await env.call("POST", "/test/events", fireAt(S5));
    assert.status(res, 201, null, "событие с инцидентом");
    assert.eq(res.body.created, 1, "один сценарий — один инцидент");
    return res.body.incidents[0];
  }

  test("Событие через правила: инцидент на каждый сценарий подошедших правил, один номер тревоги, приоритет — от правила (§14.5, ARCH-15)", async () => {
    const env = await makeEnv();
    const got = [];
    const stop = env.api.subscribe((m) => got.push(m));
    await pause(300);
    const res = await env.call("POST", "/test/events", { eventTypeId: "fire", deviceIds: [S5] });
    assert.status(res, 201, null, "событие с инцидентами");
    const { eventGuid, alarmNumber, created, incidents } = res.body;
    assert.eq(created, 2, "создано инцидентов");
    assert.eq(incidents.map(scenarioOf).sort(), [KEYS.fire, KEYS.medical].sort(), "сценарии — пожар и медпункт");
    assert.ok(eventGuid && incidents.every((c) => c.eventGuid === eventGuid), "у обоих — событие ответа");
    // Первым — медпункт: его условие (группа) точнее условия базового правила (только тип), хотя пожар — тоже
    assert.eq([incidents[0].number, scenarioOf(incidents[0])], ["INC-1854", KEYS.medical], "первым создан медпункт");
    assert.eq([alarmNumber, ...incidents.map((c) => c.alarmNumber)], ["INC-1854", "INC-1854", "INC-1854"], "номер тревоги — номер первого");
    const fire = incidents.find((c) => scenarioOf(c) === KEYS.fire);
    const med = incidents.find((c) => scenarioOf(c) === KEYS.medical);
    assert.eq([fire.number, fire.priority, fire.ruleGuid], ["INC-1855", 75, RULE(1)], "пожар — по базовому правилу");
    assert.eq([med.priority, med.ruleGuid], [100, RULE(9)], "медпункт — по своему правилу");
    await pause(300);
    stop();
    incidents.forEach((c) => assert.ok(got.some((m) => m.type === "incident.created" && m.incidentGuid === c.guid), `событие потока incident.created у ${c.number}`));
  });

  // Адресация из правила (§8.1, §6.2, М1): у базового правила пожара — дежурная группа, событие на датчике дыма 1
  // (приёмная главного офиса, вне ТЦ); состояния коллег — поверх набора
  const S1 = "20000000-0002-4000-8000-000000000001";
  const GROUP_NAME = (id) => window.IM_FIXTURE.people.dutyGroups.find((g) => g.id === id).name;
  const BORN = /^workflow\.journal\.(create|create_to_group|rule_group_cannot_accept)$/;
  async function addressed(dutyGroupId, states) {
    const people = JSON.parse(JSON.stringify(window.IM_FIXTURE.people));
    people.operators.forEach((o) => Object.assign(o, (states || {})[o.id] || {}));
    const rule = Object.assign({}, window.IM_FIXTURE.rules.find((r) => r.guid === RULE(1)), dutyGroupId ? { dutyGroupId } : {});
    const env = await makeEnv({ fixturePatch: { people, rules: [rule] } });
    const got = [];
    const stop = env.api.subscribe((m) => got.push(m));
    await pause(300);
    const res = await env.call("POST", "/test/events", fireAt(S1));
    assert.status(res, 201, null, "событие с инцидентом");
    assert.eq(res.body.created, 1, "одно правило — один инцидент");
    await pause(300);
    stop();
    const card = (await env.call("GET", `/operator/incidents/${res.body.incidents[0].guid}`)).body;
    return { card, got, born: card.journal.filter((j) => BORN.test(j.templateKey)) };
  }

  test("Адресация из правила: в группе кто-то может принять — сразу «Ожидает принятия» у группы, уровень 0, уведомление как при передаче (§8.1, §6.2, М1)", async () => {
    const { card, got, born } = await addressed("grp-leads");
    assert.eq([card.state, card.owner, card.assignmentGroup && card.assignmentGroup.id], ["pending_acceptance", null, "grp-leads"], "состояние, владелец, адресат");
    assert.eq([card.escalationLevel, card.transferCount], [0, 0], "уровень и передачи");
    assert.eq(born.map((j) => j.templateKey), ["workflow.journal.create_to_group"], "запись появления");
    assert.eq(born[0].vars.targetName, GROUP_NAME("grp-leads"), "в записи — группа");
    assert.ok(got.some((m) => m.type === "incident.created" && m.incidentGuid === card.guid), "incident.created");
    assert.ok(!got.some((m) => m.type === "incident.alert" && m.incidentGuid === card.guid), "оповещения нет");
    // Перерыв не мешает: Сидоров на перерыве, Гусев вышел — у «Группы реагирования»
    const pause1 = await addressed("grp-response", { sidorov: { agentState: "not_ready" }, gusev: { agentState: "offline" } });
    assert.eq([pause1.card.state, pause1.card.assignmentGroup && pause1.card.assignmentGroup.id], ["pending_acceptance", "grp-response"], "участник на перерыве — у группы");
  });

  test("Адресация из правила: принять некому, нет доступа к устройству или группы нет — «Новое» в очереди и оповещение с названием группы после incident.created (§8.1, §6.2, М1)", async () => {
    for (const [why, group, states] of [
      ["все вышли", "grp-response", { sidorov: { agentState: "offline" }, gusev: { agentState: "offline" } }],
      ["нет доступа", "grp-tc", { kuznetsov: { agentState: "ready" } }],
      ["группы нет", "grp-missing", {}],
    ]) {
      const { card, got, born } = await addressed(group, states);
      assert.eq([card.state, card.owner, card.assignmentGroup], ["new", null, null], `${why}: состояние, владелец, адресат`);
      assert.eq(born.map((j) => j.templateKey), ["workflow.journal.rule_group_cannot_accept"], `${why}: запись появления`);
      const name = group === "grp-missing" ? group : GROUP_NAME(group);
      assert.eq(born[0].vars.ruleGroupName, name, `${why}: в записи — группа правила`);
      // Получатель оповещений (alerts.target) — «Старшие операторы», оператор стенда в ней
      const created = got.findIndex((m) => m.type === "incident.created" && m.incidentGuid === card.guid);
      const alert = got.findIndex((m) => m.type === "incident.alert" && m.incidentGuid === card.guid);
      assert.ok(created >= 0 && alert > created, `${why}: оповещение после incident.created (${created}, ${alert})`);
      assert.eq([got[alert].payload.transitionId, got[alert].payload.groupName], ["rule_group_cannot_accept", name], `${why}: переход и группа оповещения`);
    }
  });

  test("Адресация из правила: incident.created — переход появления и адресат; участнику группы addressedToMe, у ui.observerNotice — newAddressee (§8.1, §9, М1)", async () => {
    const { card, got } = await addressed("grp-leads");
    const m = got.find((x) => x.type === "incident.created" && x.incidentGuid === card.guid);
    assert.eq([m.payload.transitionId, m.payload.trigger, m.payload.state.from, m.payload.state.to], ["create_to_group", "event", null, "pending_acceptance"], "переход появления");
    assert.eq([m.payload.addressee && m.payload.addressee.id, m.payload.addressedToMe], ["grp-leads", true], "адресат — моя группа");
    assert.eq(W.transitions.find((t) => t.id === "create_to_group").ui.observerNotice.audience, "newAddressee", "уведомление — как у передачи");
    // Не участник: «Группа реагирования», я в ней не состою
    const other = await addressed("grp-response");
    const n = other.got.find((x) => x.type === "incident.created" && x.incidentGuid === other.card.guid);
    assert.eq([n.payload.transitionId, n.payload.addressedToMe], ["create_to_group", false], "чужая группа — не мне");
    // Без группы — create, адресата нет
    const none = await addressed(null);
    const z = none.got.find((x) => x.type === "incident.created" && x.incidentGuid === none.card.guid);
    assert.eq([z.payload.transitionId, z.payload.addressee, z.payload.addressedToMe], ["create", null, false], "без группы");
  });

  test("Адресация из правила: одно событие, два правила — у каждого инцидента группа своего победителя (§14.5 п. 3–4, §8.1, М1)", async () => {
    const people = JSON.parse(JSON.stringify(window.IM_FIXTURE.people));
    people.operators.forEach((o) => ["sidorov", "gusev"].includes(o.id) && (o.agentState = "offline"));
    const base = window.IM_FIXTURE.rules.find((r) => r.guid === RULE(1));
    const medical = (dutyGroupId) => Object.assign({ guid: RULE("d"), active: true, name: "медпункт — пожар", priority: 50, createdAt: "2026-09-01T09:00:00Z", scenarios: [KEYS.medical], conditions: [{ eventTypeId: "fire" }] }, dutyGroupId ? { dutyGroupId } : {});
    for (const [why, second, outcome] of [
      ["второе без группы", medical(null), { state: "new", key: "workflow.journal.create", group: null }],
      ["у второго все вышли", medical("grp-response"), { state: "new", key: "workflow.journal.rule_group_cannot_accept", group: null }],
    ]) {
      const env = await makeEnv({ fixturePatch: { people, rules: [Object.assign({}, base, { dutyGroupId: "grp-leads" }), second] } });
      const res = await env.call("POST", "/test/events", fireAt(S1));
      assert.status(res, 201, null, `${why}: событие`);
      assert.eq(res.body.created, 2, `${why}: два инцидента`);
      const cards = await Promise.all(res.body.incidents.map(async (c) => (await env.call("GET", `/operator/incidents/${c.guid}`)).body));
      const fire = cards.find((c) => scenarioOf(c) === KEYS.fire);
      const med = cards.find((c) => scenarioOf(c) === KEYS.medical);
      assert.eq([fire.state, fire.assignmentGroup && fire.assignmentGroup.id], ["pending_acceptance", "grp-leads"], `${why}: пожар — у группы своего правила`);
      assert.eq([med.state, med.assignmentGroup, med.journal.filter((j) => BORN.test(j.templateKey)).map((j) => j.templateKey)], [outcome.state, outcome.group, [outcome.key]], `${why}: медпункт — по своему правилу`);
      assert.eq(res.body.alarmNumber, res.body.incidents[0].number, `${why}: номер тревоги — первого`);
    }
  });

  test("Адресация из правила в окне работ mark: инцидент с окном и низшим приоритетом — всё равно у группы (§14.12, §8.1, М1)", async () => {
    const rule = Object.assign({}, window.IM_FIXTURE.rules.find((r) => r.guid === RULE(1)), { dutyGroupId: "grp-leads" });
    const env = await makeEnv({ workflowPatch: { maintenance: { mode: "mark" } }, fixturePatch: { rules: [rule] } });
    const w = await mwMake(env, { deviceGuid: S1, startsAt: mwIso(env.now), endsAt: mwIso(env.now + MW_H) });
    assert.status(w, 201, null, "окно");
    const res = await env.call("POST", "/test/events", fireAt(S1));
    assert.status(res, 201, null, "создан");
    assert.eq(res.body.maintenance, { windowId: w.body.id, mode: "mark" }, "итог окна");
    const inc = res.body.incidents[0];
    assert.eq([inc.maintenanceWindowId, inc.priority, inc.state, inc.assignmentGroup && inc.assignmentGroup.id], [w.body.id, mwLowest, "pending_acceptance", "grp-leads"], "помечен и у группы");
  });

  test("Адресация из правила: у правила нет группы — как раньше, «Новое», запись create, без оповещения (§8.1, М1)", async () => {
    const { card, got, born } = await addressed(null);
    assert.eq([card.state, card.assignmentGroup], ["new", null], "состояние и адресат");
    assert.eq(born.map((j) => j.templateKey), ["workflow.journal.create"], "запись появления");
    assert.ok(!got.some((m) => m.type === "incident.alert" && m.incidentGuid === card.guid), "оповещения нет");
  });

  test("Порядок создания и номер тревоги — по точности победителя, а не по приоритету; сценарии одного правила — по его списку (§14.5, ARCH-15, решение 2026-10-28)", async () => {
    // Медпункт с приоритетом ниже пожара и условием по самому датчику: точнее (устройство против типа устройства у
    // базового пожара) — всё равно первый и номер тревоги. В наборе точность у обоих одна — тип устройства (§14.5)
    const env = await makeEnv({ fixturePatch: { rules: rulesWith({ [RULE(9)]: { priority: 25, conditions: [{ eventTypeId: "fire", deviceGuid: S5 }] } }) } });
    const res = await env.call("POST", "/test/events", fireAt(S5));
    assert.status(res, 201, null, "событие с инцидентами");
    const order = res.body.incidents.map((c) => [c.number, scenarioOf(c), c.priority]);
    assert.eq(order, [["INC-1854", KEYS.medical, 25], ["INC-1855", KEYS.fire, 75]], "первым — медпункт (точнее), хотя пожар срочнее");
    assert.eq(res.body.alarmNumber, "INC-1854", "номер тревоги — номер медпункта, а не самого срочного");
    // Одно правило с двумя сценариями — два инцидента, по порядку его списка (В4)
    const both = (scenarios) => [{ guid: RULE("b"), name: "Два сценария", priority: 50, createdAt: "2026-09-01T09:00:00Z", scenarios, conditions: [{ eventTypeId: "fire" }] }];
    for (const scenarios of [[KEYS.medical, KEYS.fire], [KEYS.fire, KEYS.medical]]) {
      const two = await makeEnv({ fixturePatch: { rules: both(scenarios) } });
      const got = await two.call("POST", "/test/events", fireAt(S5));
      assert.status(got, 201, null, "событие с инцидентами");
      assert.eq(got.body.incidents.map(scenarioOf), scenarios, "сценарии одного правила — по порядку его списка");
      assert.eq(got.body.incidents.map((c) => c.ruleGuid), [RULE("b"), RULE("b")], "оба — по этому правилу");
    }
  });

  test("Событие — всё или ничего: не создался один инцидент — нет ни одного, событие не записано, повтор снова обрабатывается (§14.5, ARCH-15)", async () => {
    // Третье правило пожара — со сценарием, которого нет в наборе; по ранжированию его инцидент создавался бы последним
    const broken = { guid: RULE("b"), name: "Без сценария в наборе", priority: 25, createdAt: "2026-09-20T09:00:00Z", scenarios: ["60000000-0000-4000-8000-0000000000ff"], conditions: [{ eventTypeId: "fire" }] };
    const env = await makeEnv({ fixturePatch: { rules: window.IM_FIXTURE.rules.concat(broken) } });
    const before = (await env.all("all")).map((e) => e.guid).sort();
    const body = fireAt(S5, { eventGuid: "70000000-0000-4000-8000-0000000000ee" });
    for (const attempt of ["первая доставка", "повтор того же события"]) {
      const res = await env.call("POST", "/test/events", body);
      assert.status(res, 422, null, attempt);
      assert.eq(res.body.messageKey, "workflow.error.test.event_failed", `${attempt}: причина — не создался инцидент, а не неверный запрос`);
      assert.eq((await env.all("all")).map((e) => e.guid).sort(), before, `${attempt}: в очереди нового нет — медпункт и пожар не созданы`);
    }
  });

  test("Пересекающиеся правила одного сценария — один инцидент; побеждает самое точное, даже с приоритетом ниже (§14.5, ARCH-15)", async () => {
    for (const [patch, priority] of [[null, 100], [{ [RULE("a")]: { priority: 25 } }, 25]]) {
      const env = await makeEnv(patch ? { fixturePatch: { rules: rulesWith(patch) } } : undefined);
      const res = await env.call("POST", "/test/events", fireAt(S2));
      assert.status(res, 201, null, "событие с инцидентом");
      assert.eq(res.body.created, 1, "базовое правило и правило датчика — один сценарий, один инцидент");
      const c = res.body.incidents[0];
      assert.eq([c.ruleGuid, c.priority], [RULE("a"), priority], `правило датчика (устройство) точнее базового, приоритет ${priority}`);
    }
  });

  test("Ключ уникальности — из машины (intake.uniqueKey): ключ «только событие» — событие даёт один инцидент, первый по порядку создания (§14.5, PROC-93)", async () => {
    // По машине ключ — событие + сценарий: пожар на S5 даёт медпункт и пожар. Ключ «только событие» — один инцидент на событие:
    // остаётся тот, что создавался бы первым, — медпункт (его условие точнее). Исполнитель берёт ключ из машины, а не из кода
    const env = await makeEnv({ workflowPatch: { intake: { uniqueKey: ["eventGuid"] } } });
    const body = fireAt(S5, { eventGuid: "70000000-0000-4000-8000-0000000000ed" });
    const res = await env.call("POST", "/test/events", body);
    assert.status(res, 201, null, "событие с инцидентом");
    assert.eq(res.body.created, 1, "ключ — только событие: на событие один инцидент");
    assert.eq([res.body.incidents[0].number, scenarioOf(res.body.incidents[0]), res.body.alarmNumber], ["INC-1854", KEYS.medical, "INC-1854"], "остался первый по порядку создания — медпункт");
    const again = await env.call("POST", "/test/events", body);
    assert.status(again, 200, null, "повтор события");
    assert.eq([again.body.created, again.body.incidents.map((c) => c.number)], [0, ["INC-1854"]], "повтор — прежний инцидент, нового нет");
  });

  test("Ранжирование: вложенная группа точнее родителя; при равной точности — выше приоритет, затем раньше созданное (§14.5, ARCH-15)", async () => {
    const env = await makeEnv();
    const tree = await env.ok("GET", "/operator/reference/source-groups");
    const has = (n, d) => n.devices.some((x) => x.guid === d) || n.children.some((c) => has(c, d));
    const mall = tree.find((n) => n.name === "Торговый центр");
    const nested = mall.children.find((c) => has(c, S5));
    assert.ok(nested, "в торговом центре есть вложенная группа с датчиком S5");
    const rule = (guid, group, priority, createdAt) => ({
      guid, name: `тест ${guid.slice(-1)}`, priority, createdAt, scenarios: [KEYS.fire], conditions: [{ eventTypeId: "fire", sourceGroupGuid: group }],
    });
    const parent = rule(RULE("b"), mall.guid, 100, "2026-09-01T09:00:00Z");
    const child = rule(RULE("c"), nested.guid, 25, "2026-09-02T09:00:00Z");
    const deep = await winnerOf([parent, child]);
    assert.eq([deep.ruleGuid, deep.priority], [RULE("c"), 25], "вложенная группа точнее родителя, хотя приоритет ниже");
    // Равная точность: выше приоритет; равный приоритет — раньше созданное (раньше в списке — позже созданное)
    const later = rule(RULE("d"), mall.guid, 50, "2026-09-03T09:00:00Z");
    const earlier = rule(RULE("e"), mall.guid, 50, "2026-09-02T09:00:00Z");
    assert.eq((await winnerOf([later, earlier])).ruleGuid, RULE("e"), "равные точность и приоритет — раньше созданное");
    assert.eq((await winnerOf([earlier, Object.assign({}, later, { priority: 75 })])).ruleGuid, RULE("d"), "равная точность — выше приоритет");
  });

  test("Полное равенство правил решает guid, а не порядок строк набора: победитель и порядок создания (§14.5, intake.ruleOrder машины)", async () => {
    const tie = (guid, scenarios) => ({ guid, name: `ничья ${guid.slice(-1)}`, priority: 50, createdAt: "2026-09-01T09:00:00Z", scenarios, conditions: [{ eventTypeId: "fire" }] });
    for (const rules of [[tie(RULE("e"), [KEYS.fire]), tie(RULE("d"), [KEYS.fire])], [tie(RULE("d"), [KEYS.fire]), tie(RULE("e"), [KEYS.fire])]]) {
      assert.eq((await winnerOf(rules)).ruleGuid, RULE("d"), `меньший guid — победитель при любом порядке набора (${rules.map((r) => r.guid.slice(-1)).join(", ")})`);
    }
    // Два сценария, правила равны во всём: первым создан инцидент правила с меньшим guid, его номер — номер тревоги
    const env = await makeEnv({ fixturePatch: { rules: [tie(RULE("e"), [KEYS.fire]), tie(RULE("d"), [KEYS.medical])] } });
    const res = await env.call("POST", "/test/events", fireAt(S5));
    assert.status(res, 201, null, "событие с инцидентами");
    assert.eq(res.body.incidents.map((c) => [c.ruleGuid, c.number]), [[RULE("d"), "INC-1854"], [RULE("e"), "INC-1855"]], "первым — правило с меньшим guid");
    assert.eq(res.body.alarmNumber, "INC-1854", "номер тревоги — номер первого");
  });

  test("Повтор события ничего не создаёт: тот же eventGuid — 200, created 0, те же инциденты и номер тревоги (§14.5, ARCH-15)", async () => {
    const env = await makeEnv();
    const first = await env.call("POST", "/test/events", fireAt(S5));
    assert.status(first, 201, null, "первая доставка");
    const before = (await env.all("all")).length;
    const again = await env.call("POST", "/test/events", fireAt(S5, { eventGuid: first.body.eventGuid }));
    assert.status(again, 200, null, "повтор");
    assert.eq(again.body.created, 0, "повтор ничего не создаёт");
    assert.eq(again.body.alarmNumber, first.body.alarmNumber, "номер тревоги — прежний");
    assert.eq(again.body.incidents.map((c) => c.guid), first.body.incidents.map((c) => c.guid), "те же инциденты, в том же порядке");
    assert.eq((await env.all("all")).length, before, "в очереди нового нет");
  });

  test("Норматив по сценарию: строка со scenario даёт свой срок; при равной точности строка со сценарием точнее, строка с большим числом условий — точнее всех (§4, правило 2; ARCH-15)", async () => {
    const reaction = W.timers.find((t) => t.id === "reaction");
    const rows = reaction.overrides.concat([{ scenario: KEYS.medical, sec: 120 }, { scenario: KEYS.medical, priority: TOP, sec: 90 }]);
    const timers = (overridesBy, overrides) => W.timers.map((t) => (t.id === "reaction" ? Object.assign({}, t, { overrides: overrides || rows, overridesBy }) : t));
    const sec = async (by, overrides) => {
      const env = await makeEnv({ workflowPatch: { timers: timers(by, overrides) } });
      const res = await env.call("POST", "/test/events", fireAt(S5));
      assert.status(res, 201, null, "событие с инцидентами");
      const of = (key) => reactionSec(res.body.incidents.find((c) => scenarioOf(c) === key));
      return { med: of(KEYS.medical), fire: of(KEYS.fire) };
    };
    // Медпункт (приоритет 100): две строки по сценарию и строка по приоритету — побеждает строка из двух ключей; пожар (75) своей строки по сценарию не имеет
    assert.eq(await sec(reaction.overridesBy), { med: 90, fire: 420 }, "норматив реакции: медпункт — по строке из двух ключей, пожар — по приоритету");
    // Решение 2026-10-28: прежние строки плюс только {сценарий, срок} — одно условие, как у строки по приоритету, но со сценарием она точнее
    assert.eq(await sec(reaction.overridesBy, reaction.overrides.concat([{ scenario: KEYS.medical, sec: 90 }])), { med: 90, fire: 420 }, "при равном числе условий строка со сценарием точнее строки по приоритету; пожар — по приоритету");
    // Строка из двух условий без сценария точнее строки по сценарию из одного
    assert.eq(await sec(reaction.overridesBy, reaction.overrides.concat([{ scenario: KEYS.medical, sec: 90 }, { eventType: "fire", priority: TOP, sec: 200 }])), { med: 200, fire: 420 }, "два условия без сценария точнее одного со сценарием");
    // Без «scenario» в overridesBy строки по сценарию не действуют — остаётся строка по приоритету
    assert.eq(await sec(reaction.overridesBy.filter((k) => k !== "scenario")), { med: 240, fire: 420 }, "без scenario в overridesBy — по приоритету");
    // Одна строка по сценарию медпункта: другой сценарий (пожар) её не получает — у него срок по умолчанию
    assert.eq(await sec(reaction.overridesBy, [{ scenario: KEYS.medical, sec: 120 }]), { med: 120, fire: reaction.defaultSec }, "строка по сценарию — только своему сценарию");
  });

  test("Правило без сценария не участвует; не подошло ни одно — инцидентов и номера тревоги нет (§14.5, ARCH-15)", async () => {
    const sabotage = window.IM_FIXTURE.incidents.find((i) => i.eventType.id === "sabotage" && i.state === "new");
    const device = sabotage.devices[0];
    const bare = { guid: RULE("b"), name: "Саботаж без сценария", priority: 100, createdAt: "2026-09-01T09:00:00Z", scenarios: [], conditions: [{ eventTypeId: "sabotage", deviceGuid: device }] };
    const env = await makeEnv({ fixturePatch: { rules: window.IM_FIXTURE.rules.concat(bare) } });
    const res = await env.call("POST", "/test/events", { eventTypeId: "sabotage", deviceIds: [device] });
    assert.status(res, 201, null, "событие с инцидентом");
    assert.eq(res.body.created, 1, "один инцидент");
    assert.eq([res.body.incidents[0].ruleGuid, res.body.incidents[0].priority], [RULE(3), 50], "по базовому правилу саботажа, правило без сценария не в счёт");
    // Без базового правила разбития стекла событию не подходит ни одно правило
    const glass = window.IM_FIXTURE.incidents.find((i) => i.eventType.id === "glass");
    const none = await makeEnv({ fixturePatch: { rules: window.IM_FIXTURE.rules.filter((r) => r.guid !== RULE(7)) } });
    const before = (await none.all("all")).length;
    const quiet = await none.call("POST", "/test/events", { eventTypeId: "glass", deviceIds: [glass.devices[0]] });
    assert.status(quiet, 200, null, "событие без инцидентов");
    assert.eq([quiet.body.created, quiet.body.alarmNumber, quiet.body.incidents], [0, null, []], "ни инцидентов, ни номера тревоги");
    assert.eq((await none.all("all")).length, before, "в очереди нового нет");
    assert.status(await none.call("POST", "/test/events", { eventTypeId: "nope", deviceIds: [glass.devices[0]] }), 422, null, "неизвестный тип события");
    assert.status(await none.call("POST", "/test/events", { eventTypeId: "glass", deviceIds: [] }), 422, null, "без устройства");
  });

  test("Тестовый инцидент: по базовому правилу типа или по ruleGuid; приоритет — правила, priority в теле — подмена (§2.5, ARCH-15)", async () => {
    const env = await makeEnv();
    const plain = await env.call("POST", "/test/incidents", fireAt(S5));
    assert.status(plain, 201, null, "без priority");
    assert.eq([plain.body.priority, plain.body.ruleGuid, scenarioOf(plain.body)], [75, RULE(1), KEYS.fire], "базовое правило пожара");
    assert.eq(plain.body.alarmNumber, plain.body.number, "своё событие — номер тревоги свой");
    const med = await env.call("POST", "/test/incidents", fireAt(S5, { ruleGuid: RULE(9) }));
    assert.status(med, 201, null, "с ruleGuid");
    assert.eq([med.body.priority, med.body.ruleGuid, scenarioOf(med.body)], [100, RULE(9), KEYS.medical], "правило медпункта — его сценарий и приоритет");
    assert.ok(med.body.eventGuid !== plain.body.eventGuid, "каждый вызов — новое событие");
    const forced = await env.call("POST", "/test/incidents", fireAt(S5, { priority: 83 }));
    assert.status(forced, 201, null, "с priority");
    assert.eq(forced.body.priority, 75, "подмена приводится к уровню справочника: 83 → 75");
    assert.status(await env.call("POST", "/test/incidents", fireAt(S5, { ruleGuid: RULE("f") })), 422, null, "неизвестное правило");
  });

  // Тревога INC-1847 набора: пожар INC-1847 и его сосед — медпункт INC-1853 (§14.5, ARCH-15)
  const siblingsOfCard = (card) => card.alarm.siblings.map((s) => [s.number, s.state]);

  test("Соседи: siblingCount — видимые незакрытые, в карточке — все соседи и статус тревоги (§5, §7, ARCH-15)", async () => {
    const env = await makeEnv();
    const fire = await env.guidOf("INC-1847");
    const med = await env.guidOf("INC-1853");
    let card = await env.card(fire);
    assert.eq(card.siblingCount, 1, "у INC-1847 один незакрытый сосед");
    assert.eq([card.alarm.eventGuid, card.alarm.number, card.alarm.status, card.alarm.allFalseAlarm], [card.eventGuid, "INC-1847", "open", false], "тревога открыта");
    assert.eq(siblingsOfCard(card), [["INC-1853", "new"]], "сосед — медпункт");
    const s = card.alarm.siblings[0];
    assert.eq([s.guid, s.scenarioTitle, s.badge && s.badge.label, s.owner, s.closeResultLabel], [med, (await env.card(med)).scenarioTitle, (await env.card(med)).badge.label, null, null], "строка соседа — сценарий, бейдж, без владельца и результата");
    assert.eq((await env.find((e) => e.guid === fire, "open")).siblingCount, 1, "в строке очереди — тоже");
    // Сосед закрыт «Ложной тревогой» — в «ещё N» не считается, в карточке остаётся
    assert.status(await env.act(med, "claim", {}, "queue"), 200, null, "взять INC-1853");
    assert.status(await env.act(med, "close", { resultId: "false_alarm", causeId: "animal", comment: "тест" }), 200, null, "закрыть INC-1853");
    card = await env.card(fire);
    assert.eq(card.siblingCount, 0, "закрытый сосед не считается");
    assert.eq(siblingsOfCard(card), [["INC-1853", "closed"]], "закрытый сосед в карточке остаётся");
    assert.eq([card.alarm.siblings[0].owner && card.alarm.siblings[0].owner.id, card.alarm.siblings[0].closeResultLabel], [ME, jt({ templateKey: "workflow.catalog.close_result.false_alarm" })], "кто закрыл и результат");
    assert.eq(card.alarm.status, "open", "сам открыт — тревога открыта");
    // Закрыты все «Ложной тревогой» — тревога закрыта и ложная
    assert.status(await env.act(fire, "claim", {}, "queue"), 200, null, "взять INC-1847");
    assert.status(await env.act(fire, "close", { resultId: "false_alarm", causeId: "animal", comment: "тест" }), 200, null, "закрыть INC-1847");
    card = await env.card(fire);
    assert.eq([card.alarm.status, card.alarm.allFalseAlarm], ["closed", true], "тревога закрыта, вся ложная");
    const other = await env.card(med);
    assert.eq([other.siblingCount, other.alarm.number, siblingsOfCard(other), other.alarm.status], [0, "INC-1847", [["INC-1847", "closed"]], "closed"], "у соседа — та же тревога");
    // Без соседей: пустой список, своя тревога
    const alone = (await env.all("open")).find((e) => e.eventGuid !== card.eventGuid);
    const solo = await env.card(alone.guid);
    assert.eq([solo.siblingCount, solo.alarm.siblings, solo.alarm.number, solo.alarm.status], [0, [], solo.number, "open"], "без соседей");
  });

  test("Не тот результат — тревога закрыта, но не ложная; невидимый сосед не виден ни в числе, ни в карточке, ни в поиске (§5, ARCH-15)", async () => {
    // Медпункт — на датчике дыма 2 (главный офис): оператору ТЦ его не видно
    const fixture = JSON.parse(JSON.stringify(window.IM_FIXTURE));
    fixture.incidents.find((i) => i.number === "INC-1853").devices = [S2];
    const env = await makeEnv({ fixturePatch: { incidents: fixture.incidents } });
    const fire = await env.guidOf("INC-1847");
    const med = await env.guidOf("INC-1853");
    assert.eq((await env.card(fire)).siblingCount, 1, "со всеми объектами — сосед виден");
    assert.status(await env.act(med, "claim", {}, "queue"), 200, null, "взять INC-1853");
    assert.status(await env.act(med, "close", { resultId: "duplicate", comment: "тест" }), 200, null, "закрыть INC-1853 «Дубликатом»");
    assert.status(await env.act(fire, "claim", {}, "queue"), 200, null, "взять INC-1847");
    assert.status(await env.act(fire, "close", { resultId: "false_alarm", causeId: "animal", comment: "тест" }), 200, null, "закрыть INC-1847");
    const all = await env.card(fire);
    assert.eq([all.alarm.status, all.alarm.allFalseAlarm], ["closed", false], "сосед закрыт другим результатом — тревога не ложная");
    assert.status(await env.call("PUT", "/test/operators/me/roles", { roles: ["Оператор ТЦ"] }), 200, null, "только ТЦ");
    const card = await env.card(fire);
    assert.eq([card.siblingCount, card.alarm.siblings, card.alarm.status, card.alarm.allFalseAlarm], [0, [], "closed", true], "невидимого соседа нет: ни числа, ни строки, статус — по видимым");
    const found = (await env.ok("GET", "/operator/incidents?filter=all&search=INC-1847&pageSize=100")).items.map((e) => e.number);
    assert.eq(found, ["INC-1847"], "поиск по номеру тревоги невидимого не находит");
  });

  test("Поиск находит инциденты по номеру тревоги (§7, ARCH-15)", async () => {
    const env = await makeEnv();
    const found = (await env.ok("GET", "/operator/incidents?filter=all&search=INC-1847&pageSize=100")).items.map((e) => e.number).sort();
    assert.eq(found, ["INC-1847", "INC-1853"], "по номеру тревоги — и сосед");
    const by = (await env.ok("GET", "/operator/incidents?filter=all&search=inc-1853&pageSize=100")).items.map((e) => e.number);
    assert.eq(by, ["INC-1853"], "по номеру соседа — только он: его номер тревоги — не его номер");
  });

  // Предупреждения вариантов результата в форме «Закрыть без обработки» карточки: id → ключ или null
  const closeWarnings = async (env, guid) =>
    Object.fromEntries(actionOf(await env.card(guid), "close").fieldOptions.resultId.options.map((o) => [o.id, o.warning ? o.warning.key : null]));

  test("Дубликат при соседях: предупреждение у варианта, закрытие не запрещено; без соседей — без предупреждения (§2.2, §7, ARCH-15)", async () => {
    const env = await makeEnv();
    const fire = await env.guidOf("INC-1847");
    const med = await env.guidOf("INC-1853");
    assert.status(await env.act(fire, "claim", {}, "queue"), 200, null, "взять INC-1847");
    const options = actionOf(await env.card(fire), "close").fieldOptions.resultId.options;
    const dup = options.find((o) => o.id === "duplicate");
    assert.ok(dup && dup.warning, "у «Дубликата» есть предупреждение");
    assert.eq([dup.warning.key, dup.warning.vars.n], ["workflow.form.close.warn.duplicate_siblings", 1], "ключ и число соседей");
    assert.ok(/другие службы той же тревоги/.test(dup.warning.text), `текст предупреждения: «${dup.warning.text}»`);
    assert.eq(options.filter((o) => o.id !== "duplicate").map((o) => [o.id, o.warning]), options.filter((o) => o.id !== "duplicate").map((o) => [o.id, null]), "у остальных вариантов — null");
    const res = await env.act(fire, "close", { resultId: "duplicate", comment: "тест" });
    assert.status(res, 200, null, "закрыть INC-1847 «Дубликатом»");
    assert.eq([res.body.incident.state, res.body.incident.closeResultId], ["closed", "duplicate"], "закрыт «Дубликатом»");
    assert.eq((await env.card(med)).state, "new", "сосед INC-1853 не тронут");
    // Закрытый сосед — тоже другая служба той же тревоги: предупреждение есть, но свой текст — они уже закрыты (решение 2026-10-29)
    assert.status(await env.act(med, "claim", {}, "queue"), 200, null, "взять INC-1853");
    const back = actionOf(await env.card(med), "close").fieldOptions.resultId.options.find((o) => o.id === "duplicate");
    assert.eq([back.warning && back.warning.key, back.warning && back.warning.vars.n], ["workflow.form.close.warn.duplicate_siblings_closed", 1], "у INC-1853 сосед INC-1847 закрыт — предупреждение о закрытых");
    assert.ok(/уже закрыты/.test(back.warning.text), `текст предупреждения о закрытых: «${back.warning.text}»`);
    // Без соседей — без предупреждения
    const solo = await env.guidOf("INC-1851");
    assert.status(await env.act(solo, "claim", {}, "queue"), 200, null, "взять INC-1851");
    assert.eq((await closeWarnings(env, solo)).duplicate, null, "у INC-1851 соседей нет — предупреждения нет");
  });

  test("Дубликат: невидимый сосед не даёт предупреждения (§5, ARCH-15)", async () => {
    // Медпункт — на датчике дыма 2 (главный офис): оператору ТЦ его не видно
    const fixture = JSON.parse(JSON.stringify(window.IM_FIXTURE));
    fixture.incidents.find((i) => i.number === "INC-1853").devices = [S2];
    const env = await makeEnv({ fixturePatch: { incidents: fixture.incidents } });
    const fire = await env.guidOf("INC-1847");
    assert.status(await env.act(fire, "claim", {}, "queue"), 200, null, "взять INC-1847");
    assert.eq((await closeWarnings(env, fire)).duplicate, "workflow.form.close.warn.duplicate_siblings", "со всеми объектами — сосед виден, предупреждение есть");
    assert.status(await env.call("PUT", "/test/operators/me/roles", { roles: ["Оператор ТЦ"] }), 200, null, "только ТЦ");
    assert.eq((await closeWarnings(env, fire)).duplicate, null, "сосед не виден — предупреждения нет");
  });

  test("Дубликат: в числе соседей — только видимые (§5, ARCH-15)", async () => {
    // У тревоги INC-1847 второй сосед INC-9953 — на датчике дыма 2 (главный офис), своя служба; медпункт INC-1853 — в ТЦ
    const fixture = JSON.parse(JSON.stringify(window.IM_FIXTURE));
    const med = fixture.incidents.find((i) => i.number === "INC-1853");
    const far = Object.assign(JSON.parse(JSON.stringify(med)), {
      guid: "10000000-0000-4000-8000-000000009953",
      number: "INC-9953",
      scenarioGuid: fixture.scenarios.keys.abandoned,
      devices: [S2],
    });
    const env = await makeEnv({ fixturePatch: { incidents: fixture.incidents.concat([far]) } });
    const fire = await env.guidOf("INC-1847");
    assert.status(await env.act(fire, "claim", {}, "queue"), 200, null, "взять INC-1847");
    const n = async () => {
      const dup = actionOf(await env.card(fire), "close").fieldOptions.resultId.options.find((o) => o.id === "duplicate");
      return dup.warning ? dup.warning.vars.n : null;
    };
    assert.eq(await n(), 2, "со всеми объектами — оба соседа");
    assert.status(await env.call("PUT", "/test/operators/me/roles", { roles: ["Оператор ТЦ"] }), 200, null, "только ТЦ");
    assert.eq(await n(), 1, "невидимый сосед в число не входит");
  });

  test("Дубликат: в числе — открытые соседи, как у «событие: ещё N»; все закрыты — другой текст (§2.2, §7, ARCH-15)", async () => {
    // У тревоги INC-1847 два соседа: медпункт INC-1853 и INC-9953 (своя служба), оба в торговом центре — оба видны
    const fixture = JSON.parse(JSON.stringify(window.IM_FIXTURE));
    const med = fixture.incidents.find((i) => i.number === "INC-1853");
    const other = Object.assign(JSON.parse(JSON.stringify(med)), {
      guid: "10000000-0000-4000-8000-000000009953",
      number: "INC-9953",
      scenarioGuid: fixture.scenarios.keys.abandoned,
    });
    const env = await makeEnv({ fixturePatch: { incidents: fixture.incidents.concat([other]) } });
    const [fire, medGuid] = await Promise.all(["INC-1847", "INC-1853"].map((n) => env.guidOf(n)));
    const warning = async () => {
      const dup = actionOf(await env.card(fire), "close").fieldOptions.resultId.options.find((o) => o.id === "duplicate");
      return dup.warning ? [dup.warning.key, dup.warning.vars.n] : null;
    };
    // INC-9953 закрыт, медпункт открыт: в числе — только открытый
    assert.status(await env.act(other.guid, "claim", {}, "queue"), 200, null, "взять INC-9953");
    assert.status(await env.act(other.guid, "close", { resultId: "drill", comment: "тест" }), 200, null, "закрыть INC-9953");
    assert.status(await env.act(fire, "claim", {}, "queue"), 200, null, "взять INC-1847");
    assert.eq(await warning(), ["workflow.form.close.warn.duplicate_siblings", 1], "открытый сосед один — n = 1, закрытый в число не входит");
    assert.eq((await env.card(fire)).siblingCount, 1, "столько же, сколько у «событие: ещё N»");
    // Закрыт и медпункт: открытых нет — текст о закрытых, n — сколько закрытых
    assert.status(await env.act(medGuid, "close", { resultId: "mass", causeId: W.reasonCatalogs.mass_fault.items[0].id, comment: "тест" }, "queue"), 200, null, "закрыть INC-1853 массовым сбоем");
    assert.eq(await warning(), ["workflow.form.close.warn.duplicate_siblings_closed", 2], "все соседи закрыты — текст о закрытых, n = 2");
  });

  // Ложная тревога у соседа (§6.1, ARCH-15, В9): записи «… того же события закрыт: …» в журнале
  const siblingNotices = (card) => card.journal.filter((j) => j.templateKey === "workflow.journal.sibling_closed");
  // Действие коллеги — служебной операцией стенда: переход машины от его имени, с его правами и проверками (§17)
  const asColleague = (env, who, guid, transitionId, formValues) =>
    env.call("POST", `/test/operators/${enc(who)}/incidents/${enc(guid)}/transitions/${enc(transitionId)}`, { formValues: formValues || {}, surface: "card" });
  // Стенд: пожар INC-1847 в работе — у меня или у коллеги (closer), его сосед медпункт INC-1853 «Ожидает принятия» у группы
  // старших операторов (я и Петрова) — уровень 1 эскалации — эта группа, 120 с; часы — за реакцию медпункта и окно после дедлайна
  async function medPendingAtLeads(closer) {
    const levels = W.escalation.levels.map((l, i) => (i === 0 ? Object.assign({}, l, to("group:grp-leads"), { reactionSec: 120 }) : l));
    const env = await makeEnv({ workflowPatch: { escalation: Object.assign({}, W.escalation, { levels }) } });
    const fire = await env.guidOf("INC-1847");
    const med = await env.guidOf("INC-1853");
    if (closer && closer !== ME) assert.status(await asColleague(env, closer, fire, "claim"), 200, null, `${closer} берёт INC-1847`);
    else assert.status(await env.act(fire, "claim", {}, "queue"), 200, null, "взять INC-1847");
    const due = Date.parse((await env.card(med)).timer.dueAt);
    await env.advance(Math.max(1, Math.ceil((due - env.now) / 1000) + GRACE + 1));
    const c = await env.card(med);
    assert.eq([c.state, c.assignmentGroup && c.assignmentGroup.id], ["pending_acceptance", "grp-leads"], "INC-1853 ждёт принятия у группы старших операторов");
    return { env, fire, med };
  }
  // Собрать события incident.sibling_closed потока, пока идёт действие
  async function watching(env, action) {
    const got = [];
    const stop = env.api.subscribe((m) => got.push(m));
    await new Promise((r) => setTimeout(r, 300));
    const res = await action();
    await new Promise((r) => setTimeout(r, 300));
    stop();
    return { res, got: got.filter((m) => m.type === "incident.sibling_closed") };
  }
  // Закрыть — мне или коллеге — и собрать события потока за это время
  const closeWatching = (env, guid, resultId, who) =>
    watching(env, () => (who && who !== ME ? asColleague(env, who, guid, "close", { resultId, causeId: resultId === "false_alarm" ? "animal" : "", comment: "тест" }) : env.act(guid, "close", { resultId, causeId: resultId === "false_alarm" ? "animal" : "", comment: "тест" })));

  test("Ложная тревога у соседа: запись в журнал открытых соседей и уведомление их адресату; себе, закрытым и при другом результате — нет (§6.1, ARCH-15)", async () => {
    // Петрова закрыла «Ложной тревогой» — у соседа запись, его адресату (группа, я в ней) — событие потока
    let { env, fire, med } = await medPendingAtLeads("petrova");
    const before = await env.card(med);
    let { res, got } = await closeWatching(env, fire, "false_alarm", "petrova");
    assert.status(res, 200, null, "Петрова закрывает INC-1847 «Ложной тревогой»");
    let card = await env.card(med);
    const last = lastJournal(card);
    assert.eq([last.templateKey, last.vars && last.vars.number], ["workflow.journal.sibling_closed", "INC-1847"], "у INC-1853 последняя запись — о ложной тревоге соседа");
    assert.ok(/INC-1847 того же события закрыт: Ложная тревога/.test(last.text), `текст записи: «${last.text}»`);
    assert.eq([card.state, card.assignmentGroup && card.assignmentGroup.id], ["pending_acceptance", "grp-leads"], "сосед не закрыт и адресат прежний");
    assert.ok(Number(card.version) > Number(before.version), `у соседа новая версия — журнал изменился: ${before.version} → ${card.version}`);
    assert.eq(
      got.map((m) => [m.incidentGuid, m.payload.siblingGuid, m.payload.siblingNumber, m.payload.closeResultId, m.actor && m.actor.id]),
      [[med, fire, "INC-1847", "false_alarm", "petrova"]],
      "в потоке — incident.sibling_closed о моём INC-1853, в payload — закрытый сосед, закрыла Петрова"
    );

    // Другой результат — «Плановая проверка»: ни записи, ни события
    ({ env, fire, med } = await medPendingAtLeads("petrova"));
    ({ res, got } = await closeWatching(env, fire, "drill", "petrova"));
    assert.status(res, 200, null, "Петрова закрывает INC-1847 «Плановой проверкой»");
    assert.eq([siblingNotices(await env.card(med)).length, got.length], [0, 0], "«Плановая проверка» — у соседа записи нет, события нет");

    // Сосед уже закрыт — ему ничего
    env = await makeEnv();
    assert.status(await env.act(med, "claim", {}, "queue"), 200, null, "взять INC-1853");
    assert.status(await env.act(med, "close", { resultId: "drill", comment: "тест" }), 200, null, "закрыть INC-1853");
    const closed = await env.card(med);
    assert.status(await env.act(fire, "claim", {}, "queue"), 200, null, "взять INC-1847");
    ({ res, got } = await closeWatching(env, fire, "false_alarm"));
    assert.status(res, 200, null, "закрыть INC-1847 «Ложной тревогой»");
    card = await env.card(med);
    assert.eq([siblingNotices(card).length, card.version, got.length], [0, closed.version, 0], "закрытому соседу — ни записи, ни новой версии, ни события");

    // Оба мои в работе — запись есть, уведомления себе нет (как BUG-30)
    env = await makeEnv();
    assert.status(await env.act(fire, "claim", {}, "queue"), 200, null, "взять INC-1847");
    assert.status(await env.act(med, "claim", {}, "queue"), 200, null, "взять INC-1853");
    ({ res, got } = await closeWatching(env, fire, "false_alarm"));
    assert.status(res, 200, null, "закрыть INC-1847 «Ложной тревогой»");
    card = await env.card(med);
    assert.eq([siblingNotices(card).length, card.state], [1, "in_progress"], "у моего INC-1853 запись есть, он в работе");
    assert.eq(got.length, 0, "себе не уведомляется");
  });

  test("Ложная тревога у соседа: закрывший в дежурной группе-адресате уведомления не получает, другой участник группы — получает (§6.1, ARCH-15)", async () => {
    // Медпункт INC-1853 ждёт принятия у группы старших операторов: в ней я и Петрова, оба на месте и с доступом
    // Закрываю я — запись у соседа есть, а события мне нет: о своём действии закрывший не уведомляется
    let { env, fire, med } = await medPendingAtLeads(ME);
    let { res, got } = await closeWatching(env, fire, "false_alarm");
    assert.status(res, 200, null, "закрыть INC-1847 «Ложной тревогой»");
    assert.eq(siblingNotices(await env.card(med)).length, 1, "у INC-1853 запись о ложной тревоге соседа");
    assert.eq(got.length, 0, "закрывшему, хоть он и в группе-адресате, — события нет");
    // Закрывает Петрова — я другой участник той же группы: событие мне есть
    ({ env, fire, med } = await medPendingAtLeads("petrova"));
    ({ res, got } = await closeWatching(env, fire, "false_alarm", "petrova"));
    assert.status(res, 200, null, "Петрова закрывает INC-1847 «Ложной тревогой»");
    assert.eq(got.map((m) => [m.incidentGuid, m.actor && m.actor.id]), [[med, "petrova"]], "другому участнику группы — событие о INC-1853");
  });

  test("Переход от имени коллеги: инцидент вне его доступа — 404, ничего не меняется (§5, служебная операция стенда)", async () => {
    // Петрова — только «Оператор ТЦ»: инцидент другой площадки ей не виден
    const env = await makeEnv();
    assert.status(await env.call("PUT", "/test/operators/petrova/roles", { roles: ["Оператор ТЦ"] }), 200, null, "Петрова — только ТЦ");
    const far = (await env.all("open")).find((e) => e.state === "new" && siteOf(e) !== "Торговый центр");
    assert.ok(far, "есть новый инцидент не в торговом центре");
    const before = await env.card(far.guid);
    const res = await asColleague(env, "petrova", far.guid, "claim");
    assert.status(res, 404, "NOT_FOUND", `${far.number} вне доступа Петровой`);
    const after = await env.card(far.guid);
    assert.eq([after.state, after.owner, after.version, after.journal.length], [before.state, before.owner, before.version, before.journal.length], "инцидент не тронут");
    // В торговом центре — доступ есть, тот же запрос проходит
    assert.status(await asColleague(env, "petrova", await env.guidOf("INC-1847"), "claim"), 200, null, "INC-1847 в торговом центре — Петрова берёт");
  });

  test("Ложная тревога у основного: открытым соседям привязанных — запись и уведомление, как при «Закрыть» (§6.1, §11.4, ARCH-15)", async () => {
    // A — пожар INC-1851 (своё событие), B — пожар INC-1847, привязан к A; C — медпункт INC-1853, сосед B по событию, у меня в работе.
    // A закрывает Петрова: я передаю ей A вместе с привязанным, она принимает и закрывает
    async function stand() {
      const env = await makeEnv();
      const [a, b, c] = await Promise.all(["INC-1851", "INC-1847", "INC-1853"].map((n) => env.guidOf(n)));
      const merged = await env.call("POST", "/operator/incidents/merge", { incidentGuids: [a, b] });
      assert.status(merged, 200, null, "взять INC-1851 и INC-1847 одним инцидентом");
      assert.eq([merged.body.incident.guid, (await env.card(b)).linkedTo], [a, a], "основной — INC-1851, INC-1847 привязан к нему");
      assert.status(await env.act(c, "claim", {}, "queue"), 200, null, "взять INC-1853");
      assert.status(await env.act(a, "transfer", { targetId: "petrova", comment: "тест" }, "card"), 200, null, "передать INC-1851 Петровой");
      assert.status(await asColleague(env, "petrova", a, "accept"), 200, null, "Петрова принимает INC-1851");
      return { env, a, b, c };
    }
    let { env, a, b, c } = await stand();
    const before = await env.card(c);
    let { res, got } = await closeWatching(env, a, "false_alarm", "petrova");
    assert.status(res, 200, null, "Петрова закрывает INC-1851 «Ложной тревогой»");
    const linked = await env.card(b);
    assert.eq([linked.state, linked.closeResultId], ["closed", "false_alarm"], "привязанный INC-1847 закрыт вместе с основным");
    const card = await env.card(c);
    const notes = siblingNotices(card);
    assert.eq(notes.map((j) => j.vars && j.vars.number), ["INC-1847"], "у INC-1853 запись о закрытом соседе — номер привязанного INC-1847");
    assert.eq(card.state, "in_progress", "сосед не закрыт");
    assert.ok(Number(card.version) > Number(before.version), `у соседа новая версия: ${before.version} → ${card.version}`);
    assert.eq(
      got.map((m) => [m.incidentGuid, m.payload.siblingGuid, m.payload.siblingNumber, m.payload.closeResultId]),
      [[c, b, "INC-1847", "false_alarm"]],
      "адресату INC-1853 — событие о закрытом привязанном INC-1847"
    );
    // «Плановая проверка» у основного — соседям привязанных ничего
    ({ env, a, b, c } = await stand());
    ({ res, got } = await closeWatching(env, a, "drill", "petrova"));
    assert.status(res, 200, null, "Петрова закрывает INC-1851 «Плановой проверкой»");
    assert.eq((await env.card(b)).state, "closed", "привязанный закрыт");
    assert.eq([siblingNotices(await env.card(c)).length, got.length], [0, 0], "у INC-1853 записи нет, события нет");
  });

  test("Ложная тревога у соседа, привязанного к чужому основному: запись у соседа, уведомление — адресату основного, закрывшему — нет (§6.1, §11.4, RULE-138)", async () => {
    // P — второй медпункт, своё событие, у меня в работе; C — медпункт INC-1853, сосед пожара INC-1847 по событию, привязан к P.
    // Своего адресата у привязанного нет: его ведёт тот, кто ведёт основной (§11.4), — ему и уведомление о C
    async function stand() {
      const env = await makeEnv();
      const [fire, c] = await Promise.all(["INC-1847", "INC-1853"].map((n) => env.guidOf(n)));
      const made = await env.call("POST", "/test/incidents", { eventTypeId: "fire", deviceIds: [S5], ruleGuid: RULE(9) });
      assert.status(made, 201, null, "второй медпункт — своим событием");
      const p = made.body.guid;
      assert.status(await env.act(p, "claim", {}, "queue"), 200, null, `взять ${made.body.number}`);
      const merged = await env.call("POST", "/operator/incidents/merge", { incidentGuids: [p, c] });
      assert.status(merged, 200, null, `взять ${made.body.number} и INC-1853 одним инцидентом`);
      const linked = await env.card(c);
      assert.eq([merged.body.incident.guid, linked.state, linked.linkedTo, linked.owner, linked.assignmentGroup], [p, "linked", p, null, null], "INC-1853 привязан ко второму медпункту, своего адресата нет");
      return { env, fire, c };
    }
    // Закрывает Петрова: у C запись, мне — адресату основного — событие о C
    let { env, fire, c } = await stand();
    assert.status(await asColleague(env, "petrova", fire, "claim"), 200, null, "Петрова берёт INC-1847");
    const before = await env.card(c);
    let { res, got } = await closeWatching(env, fire, "false_alarm", "petrova");
    assert.status(res, 200, null, "Петрова закрывает INC-1847 «Ложной тревогой»");
    const card = await env.card(c);
    assert.eq(siblingNotices(card).map((j) => j.vars && j.vars.number), ["INC-1847"], "у привязанного INC-1853 — запись о ложной тревоге соседа");
    assert.eq(card.state, "linked", "привязанный не закрыт и остаётся привязанным");
    assert.ok(Number(card.version) > Number(before.version), `у привязанного новая версия: ${before.version} → ${card.version}`);
    assert.eq(
      got.map((m) => [m.incidentGuid, m.payload.siblingGuid, m.payload.siblingNumber, m.payload.closeResultId, m.actor && m.actor.id]),
      [[c, fire, "INC-1847", "false_alarm", "petrova"]],
      "мне, адресату основного, — incident.sibling_closed о привязанном INC-1853"
    );
    // Закрываю я — я и адресат основного: запись у C есть, события мне нет
    ({ env, fire, c } = await stand());
    assert.status(await env.act(fire, "claim", {}, "queue"), 200, null, "взять INC-1847");
    ({ res, got } = await closeWatching(env, fire, "false_alarm"));
    assert.status(res, 200, null, "закрыть INC-1847 «Ложной тревогой»");
    assert.eq([siblingNotices(await env.card(c)).length, got.length], [1, 0], "запись у привязанного есть, закрывшему — события нет");
  });

  test("Ложная тревога у соседа: journal.appended всем, кто видит соседа, а не только адресату — следующее действие без неожиданного 412 (§6.1, ARCH-15)", async () => {
    // Медпункт INC-1853 — новый, адресата нет: уведомления никому, но я его вижу — мне событие потока о новой версии
    const env = await makeEnv();
    const [fire, med] = await Promise.all(["INC-1847", "INC-1853"].map((n) => env.guidOf(n)));
    assert.status(await env.act(fire, "claim", {}, "queue"), 200, null, "взять INC-1847");
    const before = await env.card(med);
    assert.eq([before.state, before.owner, before.assignmentGroup], ["new", null, null], "INC-1853 новый, без адресата");
    const got = [];
    const stop = env.api.subscribe((m) => got.push(m));
    await pause(300);
    assert.status(await env.act(fire, "close", { resultId: "false_alarm", causeId: "animal", comment: "тест" }), 200, null, "закрыть INC-1847 «Ложной тревогой»");
    await pause(300);
    stop();
    const about = got.filter((m) => m.incidentGuid === med);
    assert.eq(about.filter((m) => m.type === "incident.sibling_closed").length, 0, "адресата нет — уведомления нет");
    const appended = about.filter((m) => m.type === "journal.appended");
    const card = await env.card(med);
    assert.eq(appended.length, 1, "тому, кто видит соседа, — одно событие journal.appended");
    assert.eq([appended[0].incident.version, appended[0].actor && appended[0].actor.id], [card.version, "me"], "в событии — новая версия соседа и кто закрыл");
    // Запись о соседе — не то, на чём основано «Взять» (RULE-142): действие по карточке до неё проходит
    assert.status(await env.act(med, "claim", {}, "queue", undefined, { state: before.state, addressee: "", journalSeen: before.journalSeq, ifMatch: `"${before.version}"` }), 200, null, "взять INC-1853 по карточке до записи о соседе");
  });

  // «Массовый сбой» на выборке: закрывается только сценарий основного выборки (§11.1, §11.3, ARCH-15, В8)
  const massClose = (guids) => ({ incidentGuids: guids, formValues: { resultId: "mass", causeId: W.reasonCatalogs.mass_fault.items[0].id, comment: "тест" }, surface: "queue" });

  test("Массовый сбой на выборке: закрывает только сценарий основного, другие пропускает и называет (§11.1, ARCH-15)", async () => {
    const env = await makeEnv();
    const [fire, solo, med] = await Promise.all(["INC-1847", "INC-1851", "INC-1853"].map((n) => env.guidOf(n)));
    const guids = [fire, solo, med];
    // Все новые, приоритет 100; основной — INC-1851: появился раньше всех (11:58:43 против 11:59:00), сценарий — пожар
    const sel = await env.ok("POST", "/operator/incidents/selection", { mode: "explicit", incidentGuids: guids });
    const close = sel.actions.find((a) => a.id === "close");
    assert.eq(close.enabled, true, "«Закрыть без обработки» на выборке доступно");
    assert.eq(close.formNote && close.formNote.key, "workflow.form.close.bulk.note.scenario", "пояснение формы — о сценарии");
    const v = close.formNote.vars;
    assert.eq([v.n, v.total, v.skipped], [2, 3, 1], "закроются 2 из 3, другого сценария — 1");
    assert.eq(v.scenario, FIRE_TITLE, "сценарий — пожар, сценарий основного");
    const medBefore = await env.card(med);
    const res = await env.call("POST", "/operator/incidents/transitions/close/bulk", massClose(guids));
    assert.status(res, 200, null, "массовый сбой на выборке");
    assert.eq(res.body.succeeded.map((e) => e.number).sort(), ["INC-1847", "INC-1851"], "закрыты пожары");
    assert.eq(res.body.failed, [], "отказов нет");
    assert.eq(
      (res.body.skipped || []).map((s) => [s.incidentGuid, s.number, s.reasonKey]),
      [[med, "INC-1853", "workflow.error.selection.other_scenario"]],
      "медпункт INC-1853 пропущен — другой сценарий"
    );
    const medAfter = await env.card(med);
    assert.eq([medAfter.state, medAfter.version, medAfter.journal.length], [medBefore.state, medBefore.version, medBefore.journal.length], "INC-1853 не тронут: то же состояние, та же версия, журнал прежний");
    assert.eq(medAfter.state, "new", "INC-1853 — новый");
  });

  test("Массовый сбой на выборке: основной — мой в работе медпункт, закрыт он, пожар пропущен; прямой запрос не обходит (§11.1, §11.3, ARCH-15)", async () => {
    const env = await makeEnv();
    const fire = await env.guidOf("INC-1847");
    const med = await env.guidOf("INC-1853");
    assert.status(await env.act(med, "claim", {}, "queue"), 200, null, "взять INC-1853");
    const sel = await env.ok("POST", "/operator/incidents/selection", { mode: "explicit", incidentGuids: [fire, med] });
    const close = sel.actions.find((a) => a.id === "close");
    assert.eq(close.enabled, true, "«Закрыть без обработки» доступно");
    assert.eq([close.formNote.key, close.formNote.vars.n, close.formNote.vars.total, close.formNote.vars.skipped], ["workflow.form.close.bulk.note.scenario", 1, 2, 1], "закроется 1 из 2");
    const fireBefore = await env.card(fire);
    const res = await env.call("POST", "/operator/incidents/transitions/close/bulk", massClose([fire, med]));
    assert.status(res, 200, null, "массовый сбой на выборке");
    assert.eq(res.body.succeeded.map((e) => e.number), ["INC-1853"], "закрыт медпункт — сценарий основного");
    assert.eq((res.body.skipped || []).map((s) => [s.number, s.reasonKey]), [["INC-1847", "workflow.error.selection.other_scenario"]], "пожар пропущен");
    const fireAfter = await env.card(fire);
    assert.eq([fireAfter.state, fireAfter.version], [fireBefore.state, fireBefore.version], "INC-1847 не тронут");
  });

  test("Массовый сбой на выборке: основного по §11.3 нет — основной среди тех, что можно закрыть (§11.1, ARCH-15)", async () => {
    // Пожар INC-1847 (приоритет 100) — в работе у Петровой: мне его не закрыть. Медпункт INC-1853 (приоритет 75) — мой, отложен.
    // Основного по §11.3 нет (нет моего в работе и нового); самый срочный — чужой пожар, но основной — медпункт: его закрыть можно
    const fixture = JSON.parse(JSON.stringify(window.IM_FIXTURE));
    fixture.incidents.find((i) => i.number === "INC-1853").priority = 75;
    const env = await makeEnv({ fixturePatch: { incidents: fixture.incidents } });
    const [fire, med] = await Promise.all(["INC-1847", "INC-1853"].map((n) => env.guidOf(n)));
    assert.status(await asColleague(env, "petrova", fire, "claim"), 200, null, "Петрова берёт INC-1847");
    assert.status(await env.act(med, "claim", {}, "queue"), 200, null, "взять INC-1853");
    assert.status(await env.act(med, "hold", { reasonId: "third_party", comment: "тест" }), 200, null, "отложить INC-1853");
    const sel = await env.ok("POST", "/operator/incidents/selection", { mode: "explicit", incidentGuids: [fire, med] });
    const close = sel.actions.find((a) => a.id === "close");
    assert.eq(close.enabled, true, `«Закрыть без обработки» на выборке доступно: ${close.reason}`);
    assert.eq([close.formNote && close.formNote.vars.n, close.formNote && close.formNote.vars.skipped], [1, 1], "закроется 1, пропущен 1");
    const res = await env.call("POST", "/operator/incidents/transitions/close/bulk", Object.assign(massClose([fire, med]), { expected: sel.expected, expectedScenario: sel.actions.find((a) => a.id === "close").scopeScenarioGuid }));
    assert.status(res, 200, null, "массовый сбой на выборке");
    assert.eq(res.body.succeeded.map((e) => e.number), ["INC-1853"], "закрыт мой медпункт");
    assert.eq((res.body.skipped || []).map((s) => [s.number, s.reasonKey]), [["INC-1847", "workflow.error.selection.other_scenario"]], "пожар Петровой пропущен — другой сценарий");
    assert.eq((await env.card(fire)).state, "in_progress", "INC-1847 — у Петровой в работе");
    // Закрыть нечего: отмечены только инциденты Петровой в работе — действие недоступно, как раньше
    const theirs = await env.ok("POST", "/operator/incidents/selection", { mode: "explicit", incidentGuids: [fire, await env.guidOf("INC-1846")] });
    const none = theirs.actions.find((a) => a.id === "close");
    assert.eq(none && none.enabled, false, "у отмеченных только чужие в работе — «Закрыть без обработки» недоступно");
  });

  test("Массовый сбой на выборке: основной по §11.3 есть, но его не закрыть — основной среди тех, что можно закрыть (§11.1, §11.3, RULE-140)", async () => {
    // Справочник сужен: «Массовый сбой» — только из «Новый». Пожар INC-1847 — мой в работе: основной по §11.3, но «Массовым
    // сбоем» его не закрыть. Медпункт INC-1853 — новый: его закрыть можно — основной выборки он, закрывается его сценарий
    const workflow = JSON.parse(JSON.stringify(W));
    workflow.reasonCatalogs.close_result.items.find((i) => i.id === "mass").fromStates = ["new"];
    const env = await standWith({ workflow });
    const [fire, med] = await Promise.all(["INC-1847", "INC-1853"].map((n) => env.guidOf(n)));
    assert.status(await env.act(fire, "claim", {}, "queue"), 200, null, "взять INC-1847");
    const sel = await env.ok("POST", "/operator/incidents/selection", { mode: "explicit", incidentGuids: [fire, med] });
    const close = sel.actions.find((a) => a.id === "close");
    assert.eq(close.enabled, true, `«Закрыть без обработки» на выборке доступно: ${close.reason}`);
    const medTitle = window.IM_FIXTURE.scenarios.rows.find((r) => r.guid === KEYS.medical).name;
    const v = close.formNote && close.formNote.vars;
    assert.eq(v && [v.scenario, v.n, v.skipped], [medTitle, 1, 1], "закроется медпункт, пожар пропущен");
    const res = await env.call("POST", "/operator/incidents/transitions/close/bulk", Object.assign(massClose([fire, med]), { expected: sel.expected, expectedScenario: sel.actions.find((a) => a.id === "close").scopeScenarioGuid }));
    assert.status(res, 200, null, "массовый сбой на выборке");
    assert.eq(res.body.succeeded.map((e) => e.number), ["INC-1853"], "закрыт медпункт");
    assert.eq((res.body.skipped || []).map((s) => [s.number, s.reasonKey]), [["INC-1847", "workflow.error.selection.other_scenario"]], "мой пожар пропущен — другой сценарий");
    assert.eq((await env.card(fire)).state, "in_progress", "INC-1847 — у меня в работе");
  });

  test("Массовый сбой по устаревшей выборке: основной ушёл к коллеге после отметки — действие отклоняется целиком, другой сценарий не закрыт (§11.1, BUG-84, ARCH-15, RULE-142)", async () => {
    const env = await makeEnv();
    // Пожар INC-1851 (новый, появился раньше) — основной выборки, медпункт INC-1853 (новый) — другой сценарий
    const fire = await env.guidOf("INC-1851");
    const med = await env.guidOf("INC-1853");
    const sel = await env.ok("POST", "/operator/incidents/selection", { mode: "explicit", incidentGuids: [fire, med] });
    const close = sel.actions.find((a) => a.id === "close");
    assert.eq([close.enabled, close.formNote.vars.scenario, close.formNote.vars.n], [true, FIRE_TITLE, 1], "форма: закроется пожар");
    // После отметки пожар ушёл к коллеге: новым он больше не основной — по нынешним отмеченным основным стал бы медпункт
    assert.status(await env.act(fire, "transfer", { targetId: "petrova", comment: "тест" }, "queue"), 200, null, "INC-1851 — Петровой");
    const medBefore = await env.card(med);
    const res = await env.call("POST", "/operator/incidents/transitions/close/bulk", Object.assign(massClose([fire, med]), { expected: sel.expected, expectedScenario: sel.actions.find((a) => a.id === "close").scopeScenarioGuid }));
    assert.status(res, 412, "INCIDENT_CHANGED", "основной сменился — массовый сбой не выполняется");
    assert.eq([res.body.details && res.body.details.changed, res.body.messageKey], ["primary", "workflow.error.changed.primary"], "что изменилось");
    const medAfter = await env.card(med);
    assert.eq([medAfter.state, medAfter.version], ["new", medBefore.version], "INC-1853 — новый, версия прежняя");
    assert.eq((await env.card(fire)).state, "pending_acceptance", "INC-1851 — у коллеги, не закрыт");
  });

  test("Другой справочник приоритетов — без правки кода: порядок, фильтр, самый срочный, нормативы, событие reference.priorities_changed (§2.5, RULE-68)", async () => {
    // Пять уровней, ни одного прежнего числа; у двух — один цвет; свои нормативы — только у двух
    const levels = [
      { value: 95, name: { ru: "Угроза", en: "Threat" }, color: "red" },
      { value: 80, name: { ru: "Повышенный", en: "Elevated" }, color: "red" },
      { value: 60, name: { ru: "Обычный", en: "Regular" }, color: "amber" },
      { value: 40, name: { ru: "Пониженный", en: "Reduced" }, color: "blue" },
      { value: 10, name: { ru: "Информация", en: "Info" }, color: "grey" },
    ];
    const remap = Object.fromEntries(LEVELS.map((v, i) => [v, [95, 80, 60, 10][i]]));
    const fixture = JSON.parse(JSON.stringify(window.IM_FIXTURE));
    fixture.priorities = levels;
    fixture.incidents.forEach((inc) => (inc.priority = remap[inc.priority]));
    // У правил тоже: приоритет правила — ссылка на справочник, прежних чисел в нём уже нет
    fixture.rules.forEach((r) => (r.priority = remap[r.priority]));
    const workflow = JSON.parse(JSON.stringify(W));
    const reaction = workflow.timers.find((t) => t.id === "reaction");
    reaction.overrides = [{ priority: 95, sec: 120 }, { priority: 60, sec: 600 }];
    workflow.timers.find((t) => t.id === "resolution").byPriority = { 95: 600, 60: 1500 };

    const base = await makeEnv();
    const got = [];
    const stop = base.api.subscribe((m) => got.push(m));
    await new Promise((r) => setTimeout(r, 300));
    const env = await standWith({ workflow, fixture });
    await new Promise((r) => setTimeout(r, 300));
    stop();
    assert.ok(got.some((m) => m.type === "reference.priorities_changed"), "событие reference.priorities_changed");

    const ref = await env.ok("GET", "/operator/reference/priorities");
    assert.eq(ref.map((p) => p.value), [95, 80, 60, 40, 10], "справочник — новый, по убыванию числа");
    const all = await queueOf(env);
    assert.ok(all.every((i, n) => !n || all[n - 1].priority >= i.priority), "очередь — по числу, большее выше");
    const elevated = await queueOf(env, "&priority=80");
    assert.ok(elevated.length && elevated.length === all.filter((i) => i.priority === 80).length, "фильтр по новому уровню");

    // Самый срочный — наибольшее число нового справочника, а не прежний «критический»
    const tree = await env.ok("GET", "/operator/reference/source-groups?withCounters=true");
    const nodes = [];
    const walk = (list) => list.forEach((n) => (nodes.push(n), n.devices.forEach((d) => d.counters && nodes.push(d)), walk(n.children || [])));
    walk(tree);
    assert.ok(nodes.some((n) => n.counters.topPriority > 0), "в дереве есть инциденты самого срочного уровня 95");
    assert.ok(nodes.every((n) => n.counters.topPriority <= n.counters.open), "срочных не больше открытых");

    // Нормативы: у уровня со своей строкой — она, без строки — по умолчанию (§4, правило 2)
    assert.eq(reactionSec((await fireWith(env, 95)).body), 120, "95 — своя строка норматива");
    const plain = (await fireWith(env, 85)).body;
    assert.eq([plain.priority, reactionSec(plain)], [80, reaction.defaultSec], "85 → 80, без своей строки — норматив по умолчанию");
  });

  test("Поток событий: ручной переход, нарушение, ответы сценария, макрос — каждый своим событием (§9, RULE-60)", async () => {
    const escalation = Object.assign({}, W.escalation, { enabled: false });
    const env = await makeEnv({ workflowPatch: { escalation } });
    const got = [];
    const stop = env.api.subscribe((m) => got.push(m));
    await new Promise((r) => setTimeout(r, 300));
    const [a, b] = (await env.all("open")).filter((e) => e.state === "new" && e.eventType.id === "fire");
    assert.status(await env.act(a.guid, "claim", {}, "queue"), 200, null, "взять");
    assert.status(await env.answer(a.guid, { stepId: "visual", value: ["confirmed"] }), 200, null, "ответ сценария");
    // Ответ «Реальная» запускает макрос площадки (макрос исхода, §14.5)
    assert.status(await env.answer(a.guid, { stepId: "verdict", value: "real" }), 200, null, "ответ с макросами");
    const macro = true;
    await env.advance(W.timers.find((x) => x.id === "reaction").overrides.find((o) => o.priority === b.priority).sec + GRACE + 1);
    await new Promise((r) => setTimeout(r, 300));
    stop();
    const of = (type, guid, tid) => got.find((m) => m.type === type && m.incidentGuid === guid && (!tid || m.payload.transitionId === tid));
    const claim = of("incident.transitioned", a.guid, "claim");
    assert.ok(claim, `«Взять»: ${got.map((m) => m.type).join(", ")}`);
    assert.eq([claim.payload.trigger, claim.payload.state.from, claim.payload.state.to, claim.payload.owner.from, claim.payload.owner.to.id, claim.payload.breach], ["manual", "new", "in_progress", null, ME, null], "«Взять»: было → стало");
    const overdue = of("incident.transitioned", b.guid, "reaction_overdue");
    assert.ok(overdue && overdue.payload.breach === "reaction" && overdue.payload.state.from === overdue.payload.state.to, "нарушение реакции: breach, состояние не меняется");
    assert.ok(of("incident.updated", a.guid) && of("incident.updated", a.guid).payload.stepIds.includes("visual"), "ответы сценария — incident.updated");
    if (macro) assert.ok(of("macro.completed", a.guid), "макрос — macro.completed");
    const old = got.filter((m) => ["incident.state_changed", "incident.owner_changed", "incident.auto_escalated", "incident.sla_breached"].includes(m.type));
    assert.eq(old.map((m) => m.type), [], "старых типов событий нет");
  });

  test("Окно после дедлайна: «Взять» в окне выигрывает у таймера, после окна — нет (§10.1, правило 5; RULE-63)", async () => {
    assert.ok(GRACE > 0, "окно задано в машине");
    const norm = (inc) => W.timers.find((x) => x.id === "reaction").overrides.find((o) => o.priority === inc.priority).sec;
    // Автоэскалация включена: отменённая эскалация — запись в журнале, без нарушения (эскалация его и не пишет)
    let env = await makeEnv();
    let inc = await newFire(env);
    let due = Date.parse(inc.timer.dueAt);
    await env.advance(norm(inc) + 1);
    let res = await env.act(inc.guid, "claim", {}, "queue");
    assert.status(res, 200, null, "«Взять» через секунду после дедлайна");
    let c = res.body.incident;
    assert.eq([res.body.canceledTimerTrigger, c.state, c.escalationLevel, c.breaches.length], ["auto_escalate", "in_progress", 0, 0], "эскалация отменена, нарушения нет");
    assert.ok(c.journal.some((j) => j.templateKey === "workflow.journal.timer_overridden"), "отмена — в журнале");
    // Автоэскалация выключена: отменённое «Норматив реакции нарушен» — нарушение на момент дедлайна
    env = await makeEnv({ workflowPatch: { escalation: Object.assign({}, W.escalation, { enabled: false }) } });
    inc = await newFire(env);
    due = Date.parse(inc.timer.dueAt);
    await env.advance(norm(inc) + 1);
    res = await env.act(inc.guid, "claim", {}, "queue");
    assert.status(res, 200, null, "«Взять» в окне при выключенной эскалации");
    c = res.body.incident;
    assert.eq(res.body.canceledTimerTrigger, "reaction_overdue", "отменено «норматив реакции нарушен»");
    assert.ok(c.breaches.length === 1 && c.breaches[0].kind === "reaction" && Date.parse(c.breaches[0].at) === due, `нарушение реакции на момент дедлайна: ${JSON.stringify(c.breaches)}`);
    // После окна таймер уже сработал: инцидент ушёл по эскалации, «Взять» не из этого состояния
    env = await makeEnv();
    inc = await newFire(env);
    await env.advance(norm(inc) + GRACE + 1);
    assert.eq((await env.card(inc.guid)).state, "pending_acceptance", "после окна — автоэскалация");
    assert.status(await env.act(inc.guid, "claim", {}, "queue"), 409, "TRANSITION_NOT_ALLOWED_FROM_STATE", "«Взять» после окна");
  });

  test("Действие после окна, но до такта планировщика, нарушение не стирает: сервер догоняет таймеры перед запросом (§14.3, BUG-82, ARCH-10, RULE-142)", async () => {
    // Часы — за окно после дедлайна без такта планировщика (runScheduler: false), затем действие оператора
    // по карточке, прочитанной до этого. Запись о нарушении состояние и адресата не меняет: действие выполняется
    // (RULE-142), нарушение — в журнале, как если бы такт успел раньше
    const past = async (env, due) => {
      const left = Math.ceil((due - env.now) / 1000);
      await env.advance(left - 1);
      assert.status(await env.call("POST", "/test/clock", { advanceSec: GRACE + 2, runScheduler: false }), 200, null, "часы без такта");
    };
    const actAfter = async (env, guid, transition, form, surface) => {
      const seen = await env.card(guid);
      return env.act(guid, transition, form, surface, undefined, { state: seen.state, addressee: (seen.addressee && seen.addressee.id) || "", journalSeen: seen.journalSeq, ifMatch: `"${seen.version}"` });
    };
    // Реакция при выключенной автоэскалации: «Взять» после окна — нарушение реакции на момент дедлайна
    let env = await makeEnv({ workflowPatch: { escalation: Object.assign({}, W.escalation, { enabled: false }) } });
    const inc = await newFire(env);
    await past(env, Date.parse(inc.timer.dueAt));
    let res = await actAfter(env, inc.guid, "claim", {}, "queue");
    assert.status(res, 200, null, "«Взять» после окна");
    let c = res.body.incident;
    assert.eq([c.state, res.body.canceledTimerTrigger, c.breaches.map((b) => b.kind)], ["in_progress", null, ["reaction"]], "взят, нарушение реакции записано");
    assert.eq(Date.parse(c.breaches[0].at), Date.parse(inc.timer.dueAt), "нарушение — на момент дедлайна");
    // Закрытие при настройках по умолчанию: «Закрыть» после окна — нарушение закрытия
    env = await makeEnv();
    const fire = await newFire(env);
    const claimed = await env.act(fire.guid, "claim", {}, "queue");
    assert.status(claimed, 200, null, "взять");
    const due = Date.parse(claimed.body.incident.timer.dueAt);
    await past(env, due);
    res = await actAfter(env, fire.guid, "close", { resultId: "false_alarm", causeId: "animal", comment: "тест" }, "card");
    assert.status(res, 200, null, "«Закрыть» после окна");
    c = res.body.incident;
    assert.eq([c.state, c.breaches.map((b) => b.kind)], ["closed", ["resolution"]], "закрыт, нарушение закрытия записано");
    assert.eq(Date.parse(c.breaches[0].at), due, "нарушение — на момент дедлайна");
  });

  test("Окно после дедлайна: «Передать» и «Отклонить» таймер не отменяют — реакция продолжается, автоэскалация по окончании окна (RULE-83)", async () => {
    assert.ok(GRACE > 0, "окно задано в машине");
    const toDue = (env, inc) => Math.round((Date.parse(inc.timer.dueAt) - env.now) / 1000);
    const levelZero = (env) => env.find((e) => e.state === "new" && e.eventType.id === "fire" && e.priority === TOP && e.escalationLevel === 0);
    const [first, second] = W.escalation.levels;
    const idOf = (level) => level.target;
    // «Передать» Сидорову через секунду после дедлайна: эскалация не отменена — по окончании окна уровню 1
    let env = await makeEnv();
    let inc = await levelZero(env);
    await env.advance(toDue(env, inc) + 1);
    let res = await env.act(inc.guid, "transfer", { targetId: "sidorov", comment: "тест" }, "card");
    assert.status(res, 200, null, "«Передать» в окне");
    assert.eq(res.body.canceledTimerTrigger, null, "срабатывание не отменено");
    await env.advance(GRACE);
    let c = await env.card(inc.guid);
    assert.eq([c.state, c.owner && c.owner.id, c.escalationLevel], ["pending_acceptance", idOf(first), 1], "по окончании окна — автоэскалация уровню 1");
    // «Отклонить» адресатом уровня 1 через секунду после его дедлайна: по окончании окна — уровню 2
    env = await standWith({ workflow: Object.assign({}, W, { escalation: Object.assign({}, W.escalation, { levels: [Object.assign({}, first, to(`user:${ME}`)), second] }) }) });
    inc = await levelZero(env);
    await env.advance(toDue(env, inc) + GRACE + 1);
    c = await env.card(inc.guid);
    assert.eq([c.state, c.owner && c.owner.id, c.escalationLevel], ["pending_acceptance", ME, 1], "автоэскалация на меня");
    await env.advance(toDue(env, c) + 1);
    res = await env.act(inc.guid, "reject", { comment: "тест" }, "card");
    assert.status(res, 200, null, "«Отклонить» в окне");
    assert.eq(res.body.canceledTimerTrigger, null, "срабатывание не отменено");
    await env.advance(GRACE);
    c = await env.card(inc.guid);
    assert.eq([c.state, c.owner && c.owner.id, c.escalationLevel], ["pending_acceptance", idOf(second), 2], "по окончании окна — автоэскалация уровню 2");
  });

  test("После потолка и нарушения реакции: «Передать» запускает её по нормативу уровня, «Отклонить» — нет (RULE-84)", async () => {
    const toDue = (env, inc) => Math.round((Date.parse(inc.timer.dueAt) - env.now) / 1000);
    const firedFor = (fired, guid) => fired.filter((f) => f.incidentGuid === guid).map((f) => f.transitionId);
    const reactions = (card) => card.breaches.filter((b) => b.kind === "reaction").length;
    // Эскалация выключена: нарушение реакции остановило её; «Передать» — у адресата новый срок, истёк — второе нарушение
    let env = await standWith({ workflow: Object.assign({}, W, { escalation: Object.assign({}, W.escalation, { enabled: false }) }) });
    let inc = await newFire(env);
    assert.eq(firedFor(await env.advance(toDue(env, inc) + GRACE + 1), inc.guid), ["reaction_overdue"], "нарушение реакции");
    let res = await env.act(inc.guid, "transfer", { targetId: "sidorov", comment: "тест" }, "card");
    assert.status(res, 200, null, "передать после нарушения");
    let c = res.body.incident;
    assert.ok(c.timer && Date.parse(c.timer.dueAt) > env.now, `у адресата новый срок реакции: ${JSON.stringify(c.timer)}`);
    assert.eq(firedFor(await env.advance(toDue(env, c) + GRACE + 1), inc.guid), ["reaction_overdue"], "срок адресата истёк — снова нарушение");
    assert.eq(reactions(await env.card(inc.guid)), 2, "два нарушения реакции");
    // Потолок: единственный уровень — я; не принял — потолок остановил реакцию; «Отклонить» — новый без срока
    const [first] = W.escalation.levels;
    env = await standWith({ workflow: Object.assign({}, W, { escalation: Object.assign({}, W.escalation, { levels: [Object.assign({}, first, to(`user:${ME}`))], maxLevel: 1 }) }) });
    inc = await env.find((e) => e.state === "new" && e.eventType.id === "fire" && e.priority === TOP && e.escalationLevel === 0);
    assert.eq(firedFor(await env.advance(toDue(env, inc) + GRACE + 1), inc.guid), ["auto_escalate"], "эскалация на меня");
    c = await env.card(inc.guid);
    assert.eq(firedFor(await env.advance(toDue(env, c) + GRACE + 1), inc.guid), ["escalation_ceiling"], "потолок");
    res = await env.act(inc.guid, "reject", { comment: "тест" }, "card");
    assert.status(res, 200, null, "отклонить после потолка");
    c = res.body.incident;
    assert.eq([c.state, Boolean(c.timer && c.timer.dueAt)], ["new", false], "новый в очереди без срока реакции");
    assert.eq(firedFor(await env.advance(3600), inc.guid), [], "за час ничего не сработало");
    assert.eq(reactions(await env.card(inc.guid)), 1, "нарушение реакции одно — от потолка");
  });

  test("Окно после дедлайна: «Взять в работу одним» в окне — нарушение не теряется ни у привязанного, ни у основного (BUG-62)", async () => {
    assert.ok(GRACE > 0, "окно задано в машине");
    const noEscalation = { workflow: Object.assign({}, W, { escalation: Object.assign({}, W.escalation, { enabled: false }) }) };
    // Основного выбирает сервер (mergePrimary, RULE-101): свой в работе, иначе самый срочный новый
    const merge = (env, primary, other) => env.call("POST", "/operator/incidents/merge", { incidentGuids: [primary, other] });
    const overriddenAt = (card, kind, due) => {
      assert.eq(card.breaches.map((b) => [b.kind, Date.parse(b.at)]), [[kind, due]], `${card.number}: нарушение ${kind} на момент дедлайна`);
      assert.ok(card.journal.some((j) => j.templateKey === "workflow.journal.timer_overridden"), `${card.number}: отмена — в журнале`);
    };
    // Норматив реакции истёк секунду назад: инцидент привязывается к другому новому — и он же как основной
    for (const asPrimary of [false, true]) {
      const env = await standWith(noEscalation);
      const [late, other] = (await env.all("open"))
        .filter((e) => e.state === "new" && e.eventType.id === "fire")
        .sort((x, y) => Date.parse(x.timer.dueAt) - Date.parse(y.timer.dueAt));
      const due = Date.parse(late.timer.dueAt);
      // Основной — другой: он свой в работе, и сервер выберет его
      if (!asPrimary) assert.status(await env.act(other.guid, "claim", {}, "queue"), 200, null, "взять будущий основной");
      await env.advance(Math.round((due - env.now) / 1000) + 1);
      const res = asPrimary ? await merge(env, late.guid, other.guid) : await merge(env, other.guid, late.guid);
      assert.status(res, 200, null, asPrimary ? "объединить, основной — с истёкшей реакцией" : "объединить, привязанный — с истёкшей реакцией");
      const c = await env.card(late.guid);
      assert.eq(c.state, asPrimary ? "in_progress" : "linked", "состояние после объединения");
      overriddenAt(c, "reaction", due);
      // Дедлайн основного прошёл до объединения: присоединённому его нарушение не достаётся (RULE-97)
      if (asPrimary) {
        const own = Date.parse(other.timer.dueAt);
        const foreign = (await env.card(other.guid)).breaches.filter((b) => Date.parse(b.at) !== own);
        assert.eq(foreign, [], "у только что присоединённого нарушения основного нет");
      }
    }
    // Срок удержания истёк секунду назад: свой отложенный привязывается к своему в работе
    const env = await makeEnv();
    const [held, primary] = (await env.all("open")).filter((e) => e.state === "new" && e.eventType.id === "fire");
    assert.status(await env.act(held.guid, "claim", {}, "queue"), 200, null, "взять будущий привязанный");
    assert.status(await env.act(primary.guid, "claim", {}, "queue"), 200, null, "взять основной");
    const onHold = await env.act(held.guid, "hold", { reasonId: "third_party", comment: "ждём" });
    assert.status(onHold, 200, null, "отложить");
    const due = Date.parse(onHold.body.incident.holdTimer.dueAt);
    await env.advance(Math.round((due - env.now) / 1000) + 1);
    assert.status(await merge(env, primary.guid, held.guid), 200, null, "объединить с отложенным");
    overriddenAt(await env.card(held.guid), "hold", due);
  });

  test("Сбой эффекта перехода — не меняется ничего (§14.1): таймер, отменённый окном после дедлайна, срабатывает потом; объединение с «Взять» основного — целиком", async () => {
    assert.ok(GRACE > 0, "окно задано в машине");
    // У «Взять» эффект, которого нет в ядре: переход падает после условий, на эффектах
    const w = JSON.parse(JSON.stringify(W));
    w.escalation.enabled = false;
    w.transitions.find((t) => t.id === "claim").effects.push({ kind: "transactional", fn: "noSuchEffect", args: [] });
    const env = await standWith({ workflow: w });
    const [late, primary, other] = (await env.all("open"))
      .filter((e) => e.state === "new" && e.eventType.id === "fire")
      .sort((x, y) => Date.parse(x.timer.dueAt) - Date.parse(y.timer.dueAt));
    // Норматив реакции истёк секунду назад, «Взять» в окне — сбой: срабатывание таймера не отменено
    const due = Date.parse(late.timer.dueAt);
    await env.advance(Math.round((due - env.now) / 1000) + 1);
    const claim = await env.act(late.guid, "claim", {}, "queue");
    assert.ok(claim.status >= 400, `«Взять» со сбоем эффекта — ошибка, а не ${claim.status}`);
    const failed = await env.card(late.guid);
    assert.eq([failed.state, failed.breaches.length], ["new", 0], "после сбоя — как было");
    const fired = await env.advance(GRACE + 1);
    assert.ok(fired.some((f) => f.incidentGuid === late.guid && f.transitionId === "reaction_overdue"), "по окончании окна таймер сработал");
    assert.eq((await env.card(late.guid)).breaches.map((b) => [b.kind, Date.parse(b.at)]), [["reaction", due]], "нарушение реакции записано на момент дедлайна");
    // Основной новый: объединение и «Взять» основного — одна транзакция; «Взять» падает — привязанного нет
    const res = await env.call("POST", "/operator/incidents/merge", { incidentGuids: [primary.guid, other.guid] });
    assert.ok(res.status >= 400, `объединение со сбоем «Взять» — ошибка, а не ${res.status}`);
    assert.eq([(await env.card(other.guid)).state, (await env.card(primary.guid)).state], ["new", "new"], "оба — новые, как были");
    const linked = await env.ok("GET", `/operator/incidents/${enc(primary.guid)}/linked?pageSize=10`);
    assert.eq(linked.items.length, 0, "у основного привязанных нет");
  });

  test("Параметры контракта работают: счётчики дерева групп — только по запросу, журнал постранично (BUG-37)", async () => {
    const env = await makeEnv();
    const plain = await env.ok("GET", "/operator/reference/source-groups");
    const counted = await env.ok("GET", "/operator/reference/source-groups?withCounters=true");
    assert.ok(plain.length && plain.every((n) => n.counters == null), "без withCounters счётчиков нет");
    assert.ok(counted.every((n) => n.counters && typeof n.counters.open === "number"), "с withCounters — счётчики");
    const inc = (await env.all("all")).find((e) => e.state === "closed");
    const all = await env.ok("GET", `/operator/incidents/${enc(inc.guid)}/journal`);
    assert.ok(all.total >= 2 && all.items.length === all.total, `без pageSize — весь журнал: ${all.items.length} из ${all.total}`);
    const second = await env.ok("GET", `/operator/incidents/${enc(inc.guid)}/journal?page=2&pageSize=1`);
    assert.eq([second.items.length, second.total, second.items[0].guid], [1, all.total, all.items[1].guid], "вторая страница по одной записи");
  });

  /* ===== Порядок очереди (§7, RULE-62) ===== */

  const queueOf = async (env, query) => (await env.ok("GET", `/operator/incidents?filter=all&pageSize=1000${query || ""}`)).items;
  // Больше число — выше (§2.5, §7)
  const rankOf = (inc) => -inc.priority;
  const num = (inc) => Number(inc.number.replace(/\D/g, ""));
  const at = (inc) => Date.parse(inc.occurredAt);
  const running = (inc) => Boolean(inc.timer && inc.timer.id === "reaction" && inc.timer.running);
  const ORDER = {
    priority_then_oldest: (a, b) => rankOf(a) - rankOf(b) || at(a) - at(b),
    priority_then_newest: (a, b) => rankOf(a) - rankOf(b) || at(b) - at(a),
    oldest_first: (a, b) => at(a) - at(b),
    reaction_deadline: (a, b) =>
      Number(!running(a)) - Number(!running(b)) || (running(a) ? Date.parse(a.timer.dueAt) - Date.parse(b.timer.dueAt) : at(a) - at(b)),
  };
  const sortedBy = (list, id) => list.slice().sort((a, b) => ORDER[id](a, b) || num(a) - num(b)).map((i) => i.number);

  test("Порядок очереди по умолчанию — приоритет, внутри старые выше; свой порядок оператору без разрешения не дан (§7, RULE-62)", async () => {
    assert.eq(W.queueSort.operatorMayChange, true, "по умолчанию оператор может менять порядок");
    const env = await makeEnv({ workflowPatch: { queueSort: { operatorMayChange: false } } });
    const list = await queueOf(env);
    assert.eq(list.map((i) => i.number), sortedBy(list, "priority_then_oldest"), "по умолчанию");
    assert.eq((await queueOf(env, "&sort=oldest_first")).map((i) => i.number), sortedBy(list, "priority_then_oldest"), "sort без разрешения не учитывается");
    assert.status(await env.call("PATCH", "/operator/session/preferences", { queueSort: "oldest_first" }), 200, null, "выбор оператора");
    assert.eq((await queueOf(env)).map((i) => i.number), sortedBy(list, "priority_then_oldest"), "выбор оператора без разрешения не учитывается");
  });

  test("Порядок очереди: каждый из четырёх, если оператору разрешено выбирать; выбор из настроек — без параметра (§7, RULE-62)", async () => {
    const queueSort = Object.assign({}, W.queueSort, { operatorMayChange: true });
    const env = await makeEnv({ workflowPatch: { queueSort } });
    const list = await queueOf(env);
    for (const id of W.queueSort.options) {
      assert.eq((await queueOf(env, `&sort=${id}`)).map((i) => i.number), sortedBy(list, id), id);
    }
    assert.ok(list.some(running) && list.some((i) => !running(i)), "в наборе есть и с идущим нормативом реакции, и без");
    assert.status(await env.call("PATCH", "/operator/session/preferences", { queueSort: "oldest_first" }), 200, null, "выбор оператора");
    assert.eq((await queueOf(env)).map((i) => i.number), sortedBy(list, "oldest_first"), "без параметра — выбор оператора");
  });

  test("Фильтры очереди по приоритету и состоянию (RULE-62)", async () => {
    const env = await makeEnv();
    const all = await queueOf(env);
    const high = await queueOf(env, `&priority=${LEVELS[1]}`);
    assert.ok(high.length && high.every((i) => i.priority === LEVELS[1]) && high.length === all.filter((i) => i.priority === LEVELS[1]).length, "только второй по срочности");
    const states = await queueOf(env, "&state=new,on_hold");
    assert.ok(states.length && states.every((i) => ["new", "on_hold"].includes(i.state)) && states.length === all.filter((i) => ["new", "on_hold"].includes(i.state)).length, "только новые и отложенные");
  });

  /* ===== Объединение: основной и привязанные инциденты (§11) ===== */

  test("«Выделить по фильтру» с «Одинаковый сценарий»: только то, что можно взять как одно; по умолчанию — где таких больше; чужие не включены; «Взять в работу» доступна (§11)", async () => {
    const env = await makeEnv();
    const body = { sourceGroupGuid: null, filter: { any: [] }, queueFilter: "open" };
    const plain = await env.ok("POST", "/operator/incidents/filter", body);
    const sc = plain.options.scenarios;
    assert.ok(sc.length > 1, "среди открытых — несколько сценариев");
    assert.eq([plain.scenarioGuid, plain.excluded], [null, 0], "без галочки — без отбора по сценарию");
    const top = sc.reduce((a, b) => (b.count > a.count ? b : a));
    const same = await env.ok("POST", "/operator/incidents/filter", Object.assign({}, body, { sameScenario: true }));
    assert.eq([same.scenarioGuid, same.count], [top.id, top.count], "по умолчанию — сценарий, где больше всего можно взять");
    let total = 0;
    let left = 0;
    for (const x of sc.filter((y) => y.count > 0)) {
      const r = await env.ok("POST", "/operator/incidents/filter", Object.assign({}, body, { sameScenario: true, scenarioGuid: x.id }));
      assert.eq([r.scenarioGuid, r.count], [x.id, x.count], `выбранный сценарий «${x.label}»`);
      total += r.count + r.excluded;
      left += r.excluded;
      const sel = await env.ok("POST", "/operator/incidents/selection", { mode: "explicit", incidentGuids: r.incidentGuids });
      const merge = sel.actions.find((a) => a.id === "merge");
      assert.ok(merge.enabled, `«${x.label}»: «Взять в работу» недоступна — ${merge.reason}`);
      const cards = await Promise.all(r.incidentGuids.map((g) => env.card(g)));
      assert.ok(cards.every((c) => c.state === "new" || (c.owner && c.owner.id === ME)), `«${x.label}»: включены чужие`);
    }
    assert.ok(total <= plain.count, "подходят + не включены — не больше всех подходящих");
    assert.ok(left > 0, "в демо-данных есть чужие среди сценариев — их не включили");
    // Без галочки чужой среди отмеченных: причина на «Взять в работу» — его номер, а не основного
    const mixed = await env.ok("POST", "/operator/incidents/selection", { mode: "explicit", incidentGuids: await Promise.all(["INC-1830", "INC-1840"].map((n) => env.guidOf(n))) });
    const blocked = mixed.actions.find((a) => a.id === "merge");
    assert.ok(!blocked.enabled && /^INC-1840: /.test(blocked.reason), `причина: ${blocked.reason}`);
    // Сценарий, где взять нечего, не остаётся выбранным — «Выделить 0» не бывает
    const empty = sc.find((x) => x.count === 0);
    assert.ok(empty, "в демо-данных есть сценарий, где взять нечего");
    const fallback = await env.ok("POST", "/operator/incidents/filter", Object.assign({}, body, { sameScenario: true, scenarioGuid: empty.id }));
    assert.eq([fallback.scenarioGuid, fallback.count], [top.id, top.count], "сценарий без того, что можно взять, — заменён");
    // С галочкой варианты условий — только из того, что можно взять в сценарии: любой выбор что-то оставляет
    for (const x of sc.filter((y) => y.count > 0)) {
      const withBlank = Object.assign({}, body, { filter: { any: [{ deviceTypeId: null, eventTypeIds: [], deviceGuids: [] }] }, sameScenario: true, scenarioGuid: x.id });
      const r = await env.ok("POST", "/operator/incidents/filter", withBlank);
      for (const d of r.options.conditions[0].deviceTypes) {
        const one = await env.ok("POST", "/operator/incidents/filter", Object.assign({}, withBlank, { filter: { any: [{ deviceTypeId: d.id, eventTypeIds: [], deviceGuids: [] }] } }));
        assert.ok(one.count > 0 && one.scenarioGuid === x.id, `«${x.label}», тип «${d.label}»: подходит ${one.count}, сценарий ${one.scenarioGuid}`);
      }
      for (const ev of r.options.conditions[0].eventTypes) {
        const one = await env.ok("POST", "/operator/incidents/filter", Object.assign({}, withBlank, { filter: { any: [{ deviceTypeId: null, eventTypeIds: [ev.id], deviceGuids: [] }] } }));
        assert.ok(one.count > 0 && one.scenarioGuid === x.id, `«${x.label}», события «${ev.label}»: подходит ${one.count}`);
      }
      for (const dev of r.options.conditions[0].devices) {
        const one = await env.ok("POST", "/operator/incidents/filter", Object.assign({}, withBlank, { filter: { any: [{ deviceTypeId: null, eventTypeIds: [], deviceGuids: [dev.id] }] } }));
        assert.ok(one.count > 0 && one.scenarioGuid === x.id, `«${x.label}», устройство «${dev.label}»: подходит ${one.count}`);
      }
    }
    const gone = await env.ok("POST", "/operator/incidents/filter", Object.assign({}, body, { sameScenario: true, scenarioGuid: "нет-такого" }));
    assert.eq(gone.scenarioGuid, top.id, "сценария нет среди подходящих — где больше всего можно взять");
  });

  test("«Выделить по фильтру»: условия через «ИЛИ» — подходит под любое; в условии — каскад: события и устройства только выбранного типа (§11)", async () => {
    const env = await makeEnv();
    const filter = async (any) => env.ok("POST", "/operator/incidents/filter", { sourceGroupGuid: null, filter: { any } });
    const all = await filter([{}]);
    const types = all.options.conditions[0].deviceTypes.filter((o) => o.count);
    assert.ok(types.length >= 2, "событий хотя бы двух типов устройств");
    const [a, b] = types;
    const one = await filter([{ deviceTypeId: a.id }]);
    assert.eq(one.count, a.count, "условие по типу — столько, сколько у варианта");
    const both = await filter([{ deviceTypeId: a.id }, { deviceTypeId: b.id }]);
    assert.eq(both.count, a.count + b.count, "«ИЛИ» — сумма двух типов");
    const cascade = one.options.conditions[0];
    assert.ok(cascade.eventTypes.length && cascade.eventTypes.every((o) => o.count > 0), "события — только того типа, с числами");
    assert.ok(cascade.devices.length && cascade.devices.every((o) => o.count > 0), "устройства — только того типа");
    const narrow = await filter([{ deviceTypeId: a.id, eventTypeIds: [cascade.eventTypes[0].id] }]);
    assert.eq(narrow.count, cascade.eventTypes[0].count, "тип и событие — «И»");
    assert.status(await env.call("POST", "/operator/incidents/filter", { sourceGroupGuid: "nope" }), 404, null, "узла нет");
    assert.status(await env.call("POST", "/operator/incidents/filter", { filter: { color: ["red"] } }), 422, null, "неизвестный признак фильтра");
    // Фильтр очереди: выделяется то, что видно в очереди при этом фильтре
    const done = await env.ok("POST", "/operator/incidents/filter", { filter: { any: [{}] }, queueFilter: "done" });
    const closed = (await env.all("done")).map((e) => e.guid);
    assert.ok(done.count === closed.length && done.incidentGuids.every((g) => closed.includes(g)), "фильтр «Закрытые» — только закрытые");
  });

  test("Панель выборки: недоступное кому-то из отмеченных — с причиной и номером; не относящееся ни к одному — не показано", async () => {
    const env = await makeEnv({ workflowPatch: { limits: { maxActive: 1 } } });
    const news = (await env.all("open")).filter((e) => e.state === "new");
    // Передал свой инцидент Сидорову, взял другой: лимит 1 занят — перехват передачи недоступен
    assert.status(await env.act(news[0].guid, "claim", {}, "queue"), 200);
    assert.status(await env.act(news[0].guid, "transfer", { targetId: "sidorov", comment: "нужен допуск" }), 200, null, "передать Сидорову");
    assert.status(await env.act(news[1].guid, "claim", {}, "queue"), 200);
    const one = await env.ok("POST", "/operator/incidents/selection", { mode: "explicit", incidentGuids: [news[0].guid] });
    const card = actionOf(await env.card(news[0].guid), "takeover");
    const solo = one.actions.find((a) => a.id === "takeover");
    assert.ok(solo.visible && !solo.enabled && solo.reason === card.reason && /Лимит активных/.test(solo.reason), `одно отмеченное — причина как в карточке: ${solo.reason}`);
    // Новый отмечен первым, но причина — того, к кому перехват относится: лимит, а не «не то состояние»
    const two = await env.ok("POST", "/operator/incidents/selection", { mode: "explicit", incidentGuids: [news[2].guid, news[0].guid] });
    const take = two.actions.find((a) => a.id === "takeover");
    assert.ok(take.visible && !take.enabled, "«Перехватить» видна, но недоступна");
    assert.eq(take.reason, `${news[0].number}: ${card.reason}`, "причина — с номером инцидента");
    assert.ok(!two.actions.find((a) => a.id === "accept").visible, "«Принять» ни к одному не относится — не показана");
    assert.ok(two.actions.find((a) => a.id === "close").enabled, "«Закрыть» доступна обоим");
  });

  test("Стенд: /test/clock по контракту — без advanceSec, дробное, не число или отрицательное — 422, часы не двигаются (BUG-99)", async () => {
    const env = await makeEnv();
    for (const body of [{}, { advanceSec: 0.5 }, { advanceSec: "abc" }, { advanceSec: -1 }]) {
      const res = await env.call("POST", "/test/clock", body);
      assert.status(res, 422, "FORM_FIELD_REQUIRED", `advanceSec: ${JSON.stringify(body.advanceSec)}`);
    }
    const ok = await env.call("POST", "/test/clock", { advanceSec: 0 });
    assert.status(ok, 200, null, "advanceSec: 0");
    assert.eq(Date.parse(ok.body.now), env.now, "часы не сдвинулись");
  });

  test("Пустая выборка: explicit без отмеченных — 422; пустой результат — 200 без действий; сервер не падает (§11, BUG-98)", async () => {
    const env = await makeEnv();
    for (const body of [{ mode: "explicit", incidentGuids: [] }, { mode: "explicit" }]) {
      const res = await env.call("POST", "/operator/incidents/selection", body);
      assert.status(res, 422, "BULK_SELECTION_INVALID", `explicit: ${JSON.stringify(body.incidentGuids)}`);
    }
    // Ничего не подходит: «Все в фильтре» с поиском, который ничего не находит
    const none = await env.call("POST", "/operator/incidents/selection", { mode: "all_in_filter", filter: "open", search: "щщщщ" });
    assert.status(none, 200, null, "пустой результат");
    assert.eq([none.body.incidentGuids, none.body.actions], [[], []], "пусто — и действий нет");
  });

  test("«Взять в работу» на панели выборки — только если относится к кому-то из отмеченных; свои отложенные — бледная с причиной словами кнопки (§11.1, RULE-78, BUG-90)", async () => {
    const env = await makeEnv();
    const merge = async (guids) => (await env.ok("POST", "/operator/incidents/selection", { mode: "explicit", incidentGuids: guids })).actions.find((a) => a.id === "merge");
    const closed = (await env.all("all")).filter((e) => e.state === "closed").slice(0, 2).map((e) => e.guid);
    assert.eq(closed.length, 2, "в наборе два закрытых");
    const none = await merge(closed);
    assert.ok(!none || !none.visible, "два закрытых — «Взять в работу» не показана");
    // Только свои отложенные: основного нет — видна, недоступна, причина про «Взять в работу»
    const news = (await env.all("open")).filter((e) => e.state === "new").slice(0, 2).map((e) => e.guid);
    for (const g of news) {
      assert.status(await env.act(g, "claim", {}, "queue"), 200, null, "взять");
      assert.status(await env.act(g, "hold", { reasonId: "third_party", comment: "тест" }), 200, null, "отложить");
    }
    const held = await merge(news);
    assert.ok(held && held.visible && !held.enabled, "свои отложенные — видна и недоступна");
    assert.ok(/Взять в работу/.test(held.reason), `причина словами кнопки: ${held.reason}`);
  });

  test("Взять в работу как одно: основной — самый срочный новый, взят мной; привязанные пропали из списков; лимит — одна единица; сценарии разные — нельзя", async () => {
    const env = await makeEnv();
    // Пожары разной срочности: основной — самый срочный, а не первый попавшийся
    const order = (a, b) => b.priority - a.priority || Date.parse(a.occurredAt) - Date.parse(b.occurredAt);
    const all = (await env.all("open")).filter((e) => e.state === "new" && e.eventType.id === "fire").sort(order);
    const fires = [all[all.length - 1], all[0], all[1]];
    assert.ok(fires[0].priority < fires[1].priority, "есть пожары разной срочности");
    const expected = fires.slice().sort(order)[0];
    const other = (await env.all("open")).find((e) => e.state === "new" && e.eventType.id !== "fire");
    const mixed = await env.ok("POST", "/operator/incidents/selection", { mode: "explicit", incidentGuids: [fires[0].guid, other.guid] });
    const take = mixed.actions.find((a) => a.id === "merge");
    // Причина — условие перехода объединения машины (sameScenarioAsPrimary), с номером того, кто мешает
    assert.ok(!take.enabled && take.reasonKey === "workflow.error.selection.item" && /^INC-\d+: .*Сценарий другой/.test(take.reason), `разные сценарии: ${take.reason}`);
    assert.status(await env.call("POST", "/operator/incidents/merge", { incidentGuids: [fires[0].guid, other.guid] }), 403, null, "разные сценарии — отказ");
    const sel = await env.ok("POST", "/operator/incidents/selection", { mode: "explicit", incidentGuids: fires.map((e) => e.guid) });
    assert.ok(sel.actions.find((a) => a.id === "merge").enabled, "«Взять в работу» на выборке одного сценария");
    const res = await env.call("POST", "/operator/incidents/merge", { incidentGuids: fires.map((e) => e.guid) });
    assert.status(res, 200, null, "взять как одно");
    const primary = res.body.incident;
    assert.eq([primary.guid, primary.state, primary.owner.id, primary.linkedCount], [expected.guid, "in_progress", ME, 2], "основной — самый срочный, у меня в работе, привязанных двое");
    assert.eq(primary.priority, expected.priority, "приоритет основного — свой, объединение его не меняет");
    const others = fires.filter((e) => e.guid !== primary.guid).map((e) => e.guid);
    for (const filter of ["open", "all", "done", "mine", "foreign", "inbox"]) {
      assert.ok((await env.all(filter)).every((e) => !others.includes(e.guid)), `привязанные не в фильтре ${filter}`);
    }
    const linked = await env.card(others[0]);
    assert.eq([linked.state, linked.linkedTo, linked.owner], ["linked", primary.guid, null], "привязанный — «Привязан», ссылка на основной");
    assert.eq((await env.session()).usage.activeCount, 1, "в лимите — одна единица");
  });

  test("Взять в работу как одно: лимит занят — ничего не меняется; к моему в работе — новые присоединяются, приоритет и срок основного — свои", async () => {
    const env = await makeEnv({ workflowPatch: { limits: { maxActive: 1 } } });
    const news = (await env.all("open")).filter((e) => e.state === "new" && e.eventType.id === "fire");
    // В работу — самый несрочный пожар: присоединяемые срочнее его
    const [b, c] = news;
    const a = news[news.length - 1];
    assert.ok(a.priority < b.priority, "есть пожары разной срочности");
    assert.status(await env.act(a.guid, "claim", {}, "queue"), 200, null, "взять один");
    assert.status(await env.call("POST", "/operator/incidents/merge", { incidentGuids: [b.guid, c.guid] }), 403, "LIMIT_EXCEEDED", "лимит занят — взять новые как одно нельзя");
    const after = await Promise.all([b, c].map((e) => env.card(e.guid)));
    assert.ok(after.every((x) => x.state === "new" && !x.linkedTo), "ничего не изменилось");
    const mine = await env.card(a.guid);
    // Присоединяем новый более срочный: срок его реакции раньше срока закрытия моего — основной всё равно свой
    const urgent = b;
    assert.ok(urgent.priority > mine.priority, "присоединяемый срочнее моего");
    assert.ok(Date.parse(urgent.timer.dueAt) < Date.parse(mine.timer.dueAt), "срок реакции нового раньше срока закрытия моего");
    const res = await env.ok("POST", "/operator/incidents/merge", { incidentGuids: [a.guid, urgent.guid] });
    assert.eq([res.incident.guid, res.incident.linkedCount], [a.guid, 1], "новый присоединён к моему в работе");
    assert.eq([res.incident.timer.id, res.incident.timer.dueAt, res.incident.priority], [mine.timer.id, mine.timer.dueAt, mine.priority], "норматив, срок и приоритет основного — свои");
  });

  test("Привязанные: закрыли основной — закрыты его результатом; переоткрыли — остались закрытыми; «Отсоединить» — снова новое; передача — только с доступом к объектам привязанных (§5)", async () => {
    const people = JSON.parse(JSON.stringify(window.IM_FIXTURE.people));
    people.operators.find((o) => o.id === "kuznetsov").agentState = "ready";
    const env = await makeEnv({ fixturePatch: { people } });
    const [mall, office, third] = await Promise.all(["INC-1847", "INC-1838", "INC-1828"].map((n) => env.guidOf(n)));
    assert.status(await env.call("POST", "/operator/incidents/merge", { incidentGuids: [] }), 422, "BULK_SELECTION_INVALID", "ничего не отмечено");
    // Основной — в ТЦ: свой в работе, его и выберет сервер (mergePrimary, RULE-101)
    assert.status(await env.act(mall, "claim", {}, "queue"), 200, null, "взять INC-1847");
    assert.status(await env.call("POST", "/operator/incidents/merge", { incidentGuids: [mall, office, third] }), 200, null, "взять как одно с основным в ТЦ");
    const detached = await env.call("DELETE", `/operator/incidents/${enc(mall)}/linked/${enc(third)}`);
    assert.status(detached, 200, null, "отсоединить");
    const back = await env.card(third);
    assert.eq([back.state, back.linkedTo], ["new", null], "отсоединённый — новый, без связи");
    assert.ok((await env.all("open")).some((e) => e.guid === third), "снова в очереди");
    // В форме Кузнецов есть, но заблокирован с причиной: передача ему не пройдёт (BUG-88)
    const transfer = actionOf(await env.card(mall), "transfer");
    const k = transfer.fieldOptions.targetId.options.find((o) => o.id === "kuznetsov");
    assert.eq([k && k.disabled, k && k.reason], [true, jt({ templateKey: "workflow.guard.target_no_access_linked" })], "Кузнецов в форме — недоступен с причиной");
    const denied = await env.act(mall, "transfer", { targetId: "kuznetsov", comment: "тест" }, "card");
    assert.status(denied, 403, "TARGET_NO_ACCESS", "у Кузнецова нет доступа к объекту привязанного");
    assert.eq(denied.body.messageKey, "workflow.guard.target_no_access_linked", `причина: ${denied.body.message}`);
    assert.status(await env.act(mall, "close", { resultId: "false_alarm", causeId: "animal", comment: "тест" }, "card"), 200, null, "закрыть основной");
    const closed = await env.card(office);
    assert.eq([closed.state, closed.closeResultId, closed.linkedTo], ["closed", "false_alarm", mall], "привязанный закрыт результатом основного, связь — история");
    assert.eq([closed.owner && closed.owner.id, closed.ownership], [ME, "owner"], "владелец закрытого — тот, кто закрыл основной (§2.1, BUG-89)");
    assert.eq(closed.journal[closed.journal.length - 1].templateKey, "workflow.journal.close_linked", "в журнале — закрыто вместе с основным");
    assert.status(await env.act(mall, "reopen", { comment: "ещё" }, "card"), 200, null, "переоткрыть основной");
    assert.eq((await env.card(office)).state, "closed", "привязанный остался закрытым");
    // Доступа к офису нет — закрытый вместе с основным привязанный не виден ни в списке, ни в счётчике (ARCH-08 в15)
    assert.status(await env.call("PUT", "/test/operators/me/roles", { roles: ["Оператор ТЦ"] }), 200, null, "только «Торговый центр»");
    const page = await env.ok("GET", `/operator/incidents/${enc(mall)}/linked`);
    assert.eq([(await env.card(mall)).linkedCount, page.total], [page.total, page.items.length], "linkedCount — как список привязанных");
    assert.ok(!page.items.some((x) => x.guid === office), "офис не виден");
  });

  test("Основного не назвали — сервер выбирает по mergePrimary машины: свой в работе, иначе самый срочный новый, у равных — появившийся раньше, у совсем равных — меньший номер (§11)", async () => {
    const env = await makeEnv();
    const levels = (await env.ok("GET", "/operator/reference/priorities")).map((p) => p.value).sort((a, b) => b - a);
    const sample = (await env.all("all")).find((e) => e.eventType.id === "fire");
    const source = (await env.card(sample.guid)).source.guid;
    const at = Date.parse((await env.session()).serverTime || new Date().toISOString());
    const fire = async (priority, minutesAgo) => {
      const res = await env.call("POST", "/test/incidents", { eventTypeId: "fire", deviceIds: [source], priority, occurredAt: new Date(at - minutesAgo * 60000).toISOString() });
      assert.status(res, 201, null, "инцидент появился");
      return res.body.guid;
    };
    const primaryOf = async (guids) => {
      const res = await env.call("POST", "/operator/incidents/merge", { incidentGuids: guids });
      assert.status(res, 200, null, "взять как одно");
      return res.body.incident.guid;
    };
    const calm = await fire(levels[levels.length - 1], 1);
    const urgent = await fire(levels[0], 0);
    assert.eq(await primaryOf([calm, urgent]), urgent, "самый срочный");
    const later = await fire(levels[0], 0);
    const earlier = await fire(levels[0], 5);
    assert.eq(await primaryOf([later, earlier]), earlier, "у равных — появившийся раньше");
    // Совсем равные: основной — меньший номер, в каком порядке ни отмечали
    const twins = [await fire(levels[0], 3), await fire(levels[0], 3)];
    const numbers = await Promise.all(twins.map(async (g) => (await env.card(g)).number));
    const lower = numbers[0].localeCompare(numbers[1], undefined, { numeric: true }) < 0 ? twins[0] : twins[1];
    assert.eq(await primaryOf([lower === twins[0] ? twins[1] : twins[0], lower]), lower, "у совсем равных — меньший номер, отмеченный вторым");
    const mine = await fire(levels[levels.length - 1], 0);
    assert.status(await env.act(mine, "claim", {}, "queue"), 200);
    const fresh = await fire(levels[0], 10);
    assert.eq(await primaryOf([fresh, mine]), mine, "свой в работе — раньше нового");
  });

  test("Два основных со привязанными — «Взять в работу» как одно: все привязанные у нового основного, цепочек нет, у перешедших — запись в журнале (§11)", async () => {
    const env = await makeEnv();
    // Пожары сценария пожара: у соседа INC-1853 тип события тоже «пожар», а сценарий — медпункта (§14.5, ARCH-15)
    const [a, b, c, d] = (await env.all("open")).filter((e) => e.state === "new" && e.eventType.id === "fire" && e.scenarioTitle === FIRE_TITLE);
    assert.ok(d, "в демо-данных четыре новых пожара");
    await (await mergeInto(env, a.guid, [b.guid])).body;
    await (await mergeInto(env, c.guid, [d.guid])).body;
    await (await mergeInto(env, a.guid, [c.guid])).body;
    const cards = await Promise.all([b, c, d].map((e) => env.card(e.guid)));
    assert.ok(cards.every((x) => x.state === "linked" && x.linkedTo === a.guid), "B, C и D привязаны к A напрямую");
    // В списках — инциденты хоть одного фильтра очереди машины: и при фильтре, и без него
    for (const listed of [(await env.all("all")).map((e) => e.guid), (await env.ok("GET", "/operator/incidents?pageSize=1000")).items.map((e) => e.guid)]) {
      assert.ok(listed.includes(a.guid) && ![b, c, d].some((e) => listed.includes(e.guid)), "в списках — основной, привязанные — нет");
    }
    const moved = cards[2].journal[cards[2].journal.length - 1];
    assert.eq([moved.templateKey, moved.vars.primaryNumber], ["workflow.journal.merge", a.number], "у D — запись о новом основном");
    const page = await env.ok("GET", `/operator/incidents/${enc(a.guid)}/linked`);
    assert.eq(page.items.map((x) => x.guid).sort(), [b.guid, c.guid, d.guid].sort(), "у A трое привязанных");
    assert.eq((await env.card(c.guid)).linkedCount, 0, "у C привязанных не осталось");
    // Закрытые вместе с прежним основным остаются при нём как история: E + F, закрыть, переоткрыть E, к A
    const fx = window.IM_FIXTURE;
    const base = fx.incidents.find((i) => i.number === "INC-1847");
    // Копии — каждая своё событие и своя тревога: ключ «событие + сценарий» (ARCH-15)
    const [e, f] = [0, 1].map((k) =>
      Object.assign(JSON.parse(JSON.stringify(base)), { guid: `10000000-0000-4000-8000-0000000098${k}0`, number: `INC-98${k}0`, eventGuid: `70000000-0000-4000-8000-0000000098${k}0`, alarmNumber: `INC-98${k}0` })
    );
    const env2 = await makeEnv({ fixturePatch: { incidents: fx.incidents.concat([e, f]) } });
    const lead = (await env2.all("open")).find((x) => x.number === "INC-1838");
    await (await mergeInto(env2, e.guid, [f.guid])).body;
    assert.status(await env2.act(e.guid, "close", { resultId: "false_alarm", causeId: "animal", comment: "тест" }, "card"), 200, null, "закрыть E");
    assert.status(await env2.act(e.guid, "reopen", { comment: "ещё" }, "card"), 200, null, "переоткрыть E");
    await (await mergeInto(env2, lead.guid, [e.guid])).body;
    const closed = await env2.card(f.guid);
    assert.eq([closed.state, closed.linkedTo], ["closed", e.guid], "закрытый F остался при E как история");
  });

  // Срок у группы один — срок основного, самый ранний из сроков объединённых (§11.3, §11.4, RULE-97)
  const fireTrio = async (env) => {
    const fires = (await env.all("open")).filter((e) => e.state === "new" && e.eventType.id === "fire");
    const [urgent, fresh, calm] = [fires[0], fires[1], fires[fires.length - 1]];
    assert.ok(urgent.priority > calm.priority, "есть пожары разной срочности");
    return { urgent, fresh, calm };
  };
  const resolutionBreaches = (card) => card.breaches.filter((b) => b.kind === "resolution");
  // «Взять в работу» одним с этим основным. Основного выбирает сервер (mergePrimary, RULE-101): свой в работе — самый
  // срочный, при равенстве — появившийся раньше; иначе самый срочный новый. Свой в работе, который обогнал бы нужного,
  // откладывается в тот же миг: остаток его срока тот же, и отложенный присоединяется так же
  async function mergeInto(env, primary, others) {
    const p = await env.card(primary);
    const mineInWork = (c) => c.state === "in_progress" && c.ownership === "owner";
    for (const g of others) {
      const c = await env.card(g);
      const ahead = !mineInWork(p) || c.priority > p.priority || (c.priority === p.priority && Date.parse(c.occurredAt) < Date.parse(p.occurredAt));
      if (mineInWork(c) && ahead) assert.status(await env.act(g, "hold", { reasonId: "third_party", comment: "в группу" }), 200, null, `отложить ${c.number}`);
    }
    const res = await env.call("POST", "/operator/incidents/merge", { incidentGuids: [primary].concat(others) });
    if (res.status === 200) assert.eq(res.body.incident.guid, primary, "основной — тот, кого ждёт тест");
    return res;
  }

  test("Срок группы — самый ранний из объединённых; у привязанных своего нет; истёк — нарушение у основного и у каждого привязанного, на владельца основного (§11.4, RULE-97)", async () => {
    const env = await makeEnv();
    const { urgent, fresh, calm } = await fireTrio(env);
    for (const e of [urgent, calm]) assert.status(await env.act(e.guid, "claim", {}, "queue"), 200, null, `взять ${e.number}`);
    await env.advance(30);
    const early = (await env.card(urgent.guid)).timer.dueAt;
    assert.ok(Date.parse(early) < Date.parse((await env.card(calm.guid)).timer.dueAt), "у срочного срок раньше");
    const res = await (await mergeInto(env, calm.guid, [urgent.guid, fresh.guid])).body;
    assert.eq(res.incident.timer.dueAt, early, "срок основного — самый ранний из объединённых");
    // Срок стал раньше — запись в журнал основного, одна, по тому, чей срок стал сроком группы (RULE-98)
    const tightened = (await env.card(calm.guid)).journal.filter((j) => j.templateKey === "workflow.journal.group_deadline");
    assert.eq(tightened.map((j) => j.vars.number), [urgent.number], "в журнале основного — «Срок закрытия — по …» срочного");
    assert.ok(!("linkedDueAt" in res.incident), "отдельного срока привязанных нет");
    for (const e of [urgent, fresh]) {
      const card = await env.card(e.guid);
      assert.eq([card.state, card.timer], ["linked", null], `у привязанного ${e.number} своего срока нет`);
    }
    const versions = await Promise.all([urgent, fresh].map(async (e) => (await env.card(e.guid)).version));
    await env.advance(Math.ceil((Date.parse(early) - env.now) / 1000) + 5);
    for (const e of [calm, urgent, fresh]) {
      const b = resolutionBreaches(await env.card(e.guid));
      assert.eq([b.length, b[0] && b[0].owner && b[0].owner.id, b[0] && b[0].at], [1, ME, early], `нарушение срока группы у ${e.number} — на владельца основного, на момент срока`);
    }
    for (const e of [urgent, fresh]) {
      const rec = (await env.card(e.guid)).journal.filter((j) => j.templateKey === "workflow.journal.group_breach");
      assert.eq(rec.map((j) => j.vars.primaryNumber), [calm.number], `в журнале ${e.number} — «Нарушен срок группы …» основного (RULE-98)`);
    }
    const after = await Promise.all([urgent, fresh].map(async (e) => (await env.card(e.guid)).version));
    assert.ok(after.every((v, i) => Number(v) > Number(versions[i])), "у привязанных с нарушением — новая версия");
    // Более поздний привязанный срок основного не трогает
    const env2 = await makeEnv();
    for (const e of [urgent, calm]) await env2.act(e.guid, "claim", {}, "queue");
    const own = (await env2.card(urgent.guid)).timer.dueAt;
    const res2 = await (await mergeInto(env2, urgent.guid, [calm.guid])).body;
    assert.eq(res2.incident.timer.dueAt, own, "привязанный с более поздним сроком срок основного не меняет");
    assert.ok(!(await env2.card(urgent.guid)).journal.some((j) => j.templateKey === "workflow.journal.group_deadline"), "срок не стал раньше — записи о сроке группы нет");
    // Два присоединённых сжимают срок по очереди — запись одна, по тому, чей срок стал сроком группы (RULE-98)
    const env5 = await makeEnv();
    await env5.act(urgent.guid, "claim", {}, "queue");
    await env5.advance(30);
    for (const e of [fresh, calm]) await env5.act(e.guid, "claim", {}, "queue");
    await (await mergeInto(env5, calm.guid, [fresh.guid, urgent.guid])).body;
    const twice = (await env5.card(calm.guid)).journal.filter((j) => j.templateKey === "workflow.journal.group_deadline");
    assert.eq(twice.map((j) => j.vars.number), [urgent.number], "одна запись о сроке группы — по самому раннему");
    // Основной новый — берётся тем же действием, срок тоже самый ранний
    const env4 = await makeEnv();
    await env4.act(urgent.guid, "claim", {}, "queue");
    await env4.advance(30);
    const urgentDue = (await env4.card(urgent.guid)).timer.dueAt;
    const res4 = await (await mergeInto(env4, fresh.guid, [urgent.guid])).body;
    assert.eq([res4.incident.state, res4.incident.timer.dueAt], ["in_progress", urgentDue], "новый основной взят, срок — самый ранний");
    // Закрыли основной раньше срока — нарушений нет
    const env3 = await makeEnv();
    for (const e of [urgent, calm]) await env3.act(e.guid, "claim", {}, "queue");
    await (await mergeInto(env3, calm.guid, [urgent.guid])).body;
    assert.status(await env3.act(calm.guid, "close", { resultId: "false_alarm", causeId: "animal", comment: "тест" }, "card"), 200, null, "закрыть основной");
    await env3.advance(900);
    const closed = await env3.card(urgent.guid);
    assert.eq([closed.state, closed.breaches.length], ["closed", 0], "закрыт вместе с основным, нарушения нет");
  });

  test("Группу никто не ведёт — срок стоит: основной вернули в очередь или передали — нарушения закрытия нет ни у кого; отсоединённый — с остатком срока группы (§11.4, RULE-97)", async () => {
    for (const away of ["release", "transfer"]) {
      const env = await makeEnv();
      const { urgent, calm } = await fireTrio(env);
      for (const e of [urgent, calm]) await env.act(e.guid, "claim", {}, "queue");
      await (await mergeInto(env, calm.guid, [urgent.guid])).body;
      const due = (await env.card(calm.guid)).timer.dueAt;
      const form = away === "release" ? { comment: "не моё" } : { targetId: "petrova", comment: "тест" };
      assert.status(await env.act(calm.guid, away, form, "card"), 200, null, `основной: ${away}`);
      await env.advance(Math.ceil((Date.parse(due) - env.now) / 1000) + 60);
      for (const e of [calm, urgent]) assert.eq(resolutionBreaches(await env.card(e.guid)).length, 0, `${away}: у ${e.number} нарушения закрытия нет`);
    }
    // Отсоединённый получает остаток срока группы, а не свой прежний
    const env = await makeEnv();
    const { urgent, calm } = await fireTrio(env);
    for (const e of [urgent, calm]) await env.act(e.guid, "claim", {}, "queue");
    await (await mergeInto(env, urgent.guid, [calm.guid])).body;
    await env.advance(60);
    const groupDue = (await env.card(urgent.guid)).timer.dueAt;
    assert.status(await env.call("DELETE", `/operator/incidents/${enc(urgent.guid)}/linked/${enc(calm.guid)}`), 200, null, "отсоединить");
    assert.status(await env.act(calm.guid, "claim", {}, "queue"), 200, null, "взять отсоединённый");
    assert.eq((await env.card(calm.guid)).timer.dueAt, groupDue, "у отсоединённого — остаток срока группы");
  });

  test("Просроченный привязанный срок группы не сжимает; основной закрыли в окне после срока — нарушение записано и привязанным, потом закрыты вместе (§11.4, RULE-97, RULE-63)", async () => {
    const env = await makeEnv();
    const { urgent, calm } = await fireTrio(env);
    for (const e of [urgent, calm]) assert.status(await env.act(e.guid, "claim", {}, "queue"), 200, null, `взять ${e.number}`);
    await env.advance(Math.ceil((Date.parse((await env.card(urgent.guid)).timer.dueAt) - env.now) / 1000) + 5);
    assert.eq(resolutionBreaches(await env.card(urgent.guid)).length, 1, "у срочного свой срок нарушен");
    const own = (await env.card(calm.guid)).timer.dueAt;
    const res = await (await mergeInto(env, calm.guid, [urgent.guid])).body;
    assert.eq(res.incident.timer.dueAt, own, "просроченный срок группы не сжимает");
    assert.eq(resolutionBreaches(await env.card(urgent.guid)).length, 1, "второго нарушения за свой срок нет");
    // Срок группы истёк, привязанный отсоединили и взяли: отработанный срок не даёт второго нарушения (RULE-50)
    const env3 = await makeEnv();
    for (const e of [urgent, calm]) await env3.act(e.guid, "claim", {}, "queue");
    await (await mergeInto(env3, urgent.guid, [calm.guid])).body;
    await env3.advance(Math.ceil((Date.parse((await env3.card(urgent.guid)).timer.dueAt) - env3.now) / 1000) + 5);
    assert.eq(resolutionBreaches(await env3.card(calm.guid)).length, 1, "нарушение срока группы у привязанного");
    assert.status(await env3.call("DELETE", `/operator/incidents/${enc(urgent.guid)}/linked/${enc(calm.guid)}`), 200, null, "отсоединить");
    assert.status(await env3.act(calm.guid, "claim", {}, "queue"), 200, null, "взять отсоединённый");
    await env3.advance(5);
    assert.eq(resolutionBreaches(await env3.card(calm.guid)).length, 1, "после отсоединения и взятия второго нарушения нет");
    // Окно после дедлайна: закрытие основного выигрывает у таймера, нарушение — на момент срока, и привязанным
    const env2 = await makeEnv();
    for (const e of [urgent, calm]) await env2.act(e.guid, "claim", {}, "queue");
    await (await mergeInto(env2, calm.guid, [urgent.guid])).body;
    const due = (await env2.card(calm.guid)).timer.dueAt;
    await env2.advance(Math.ceil((Date.parse(due) - env2.now) / 1000) + 1);
    const closing = await env2.act(calm.guid, "close", { resultId: "false_alarm", causeId: "animal", comment: "тест" }, "card");
    assert.status(closing, 200, null, "закрыть основной в окне");
    assert.ok(closing.body.canceledTimerTrigger, "срабатывание по таймеру отменено");
    const linked = await env2.card(urgent.guid);
    const b = resolutionBreaches(linked);
    assert.eq([linked.state, b.length, b[0] && b[0].at], ["closed", 1, due], "привязанный закрыт вместе с основным, нарушение срока группы — на момент срока");
    assert.ok(linked.journal.some((j) => j.templateKey === "workflow.journal.group_breach" && j.vars.primaryNumber === calm.number), "в окне — и запись «Нарушен срок группы …» (RULE-98)");
  });

  test("Окно после срока группы: отсоединённому в окне нарушение группы записано, присоединённому в окне — нет (§11.4, BUG-73)", async () => {
    assert.ok(GRACE > 1, "окно после дедлайна больше секунды");
    const env = await makeEnv();
    const { urgent, calm } = await fireTrio(env);
    for (const e of [urgent, calm]) await env.act(e.guid, "claim", {}, "queue");
    await (await mergeInto(env, calm.guid, [urgent.guid])).body;
    const due = (await env.card(calm.guid)).timer.dueAt;
    await env.advance(Math.ceil((Date.parse(due) - env.now) / 1000) + 1);
    assert.status(await env.call("DELETE", `/operator/incidents/${enc(calm.guid)}/linked/${enc(urgent.guid)}`), 200, null, "отсоединить в окне");
    const version = (await env.card(urgent.guid)).version;
    await env.advance(GRACE + 2);
    const left = await env.card(urgent.guid);
    const b = resolutionBreaches(left);
    assert.eq([b.length, b[0] && b[0].at, b[0] && b[0].owner && b[0].owner.id], [1, due, ME], "отсоединённому в окне — нарушение группы на момент срока, на владельца основного");
    assert.ok(Number(left.version) > Number(version), "у отсоединённого с нарушением — новая версия");
    assert.status(await env.act(urgent.guid, "claim", {}, "queue"), 200, null, "взять отсоединённый");
    await env.advance(5);
    assert.eq(resolutionBreaches(await env.card(urgent.guid)).length, 1, "взявшему второго нарушения нет");
    // Присоединённый в окне — нарушение группы ему не достаётся, прежнему привязанному — да. Свой срок
    // у присоединяемого позже срока группы: норматив длиннее
    const env2 = await makeEnv();
    const rain = (await env2.all("open")).find((e) => e.state === "new" && e.eventType.id === "fire" && e.priority < urgent.priority && e.guid !== calm.guid);
    assert.ok(rain, "есть пожар с нормативом длиннее срочного");
    for (const e of [urgent, calm, rain]) await env2.act(e.guid, "claim", {}, "queue");
    await (await mergeInto(env2, calm.guid, [urgent.guid])).body;
    const due2 = (await env2.card(calm.guid)).timer.dueAt;
    await env2.advance(Math.ceil((Date.parse(due2) - env2.now) / 1000) + 1);
    await (await mergeInto(env2, calm.guid, [rain.guid])).body;
    await env2.advance(GRACE + 2);
    assert.eq(resolutionBreaches(await env2.card(urgent.guid)).length, 1, "прежнему привязанному — нарушение группы");
    assert.eq(resolutionBreaches(await env2.card(rain.guid)).length, 0, "присоединённому после срока — нет");
  });

  test("Отсоединённый ровно в миг срока группы — ещё в группе: нарушение группы записано ему (§11.4, BUG-75; PROC-75)", async () => {
    const env = await makeEnv();
    const { urgent, calm } = await fireTrio(env);
    for (const e of [urgent, calm]) await env.act(e.guid, "claim", {}, "queue");
    await (await mergeInto(env, calm.guid, [urgent.guid])).body;
    const due = (await env.card(calm.guid)).timer.dueAt;
    await env.advance((Date.parse(due) - env.now) / 1000);
    assert.eq(env.now, Date.parse(due), "часы — ровно на сроке группы");
    assert.status(await env.call("DELETE", `/operator/incidents/${enc(calm.guid)}/linked/${enc(urgent.guid)}`), 200, null, "отсоединить в миг срока");
    await env.advance(GRACE + 2);
    const b = resolutionBreaches(await env.card(urgent.guid));
    assert.eq([b.length, b[0] && b[0].at], [1, due], "отсоединённому в миг срока — нарушение группы на момент срока");
  });

  // Присоединяется новый, только что появившийся: своего норматива закрытия у него ещё нет — срок группы от
  // объединения не сдвигается, — и реакция не истекла — он ещё «Новый», его можно присоединить
  test("Состав группы в момент срока: отсоединённому до срока нарушения группы нет; присоединённому ровно в миг срока — есть, и если отсоединили в окне (§11.4, PROC-89)", async () => {
    const run = async (mergeAtDue, detachAfterSec) => {
      const env = await makeEnv();
      const { calm } = await fireTrio(env);
      await env.act(calm.guid, "claim", {}, "queue");
      const due = (await env.card(calm.guid)).timer.dueAt;
      if (mergeAtDue) await env.advance((Date.parse(due) - env.now) / 1000);
      const source = (await env.card(calm.guid)).source.guid;
      const born = await env.call("POST", "/test/incidents", { eventTypeId: "fire", deviceIds: [source], priority: calm.priority });
      assert.status(born, 201, null, "появился новый");
      const fresh = { guid: born.body.guid };
      assert.status(await mergeInto(env, calm.guid, [fresh.guid]), 200, null, "присоединить новый");
      if (detachAfterSec !== null) {
        await env.advance(detachAfterSec);
        assert.status(await env.call("DELETE", `/operator/incidents/${enc(calm.guid)}/linked/${enc(fresh.guid)}`), 200, null, "отсоединить");
      }
      await env.advance(Math.max(0, Math.ceil((Date.parse(due) - env.now) / 1000)) + GRACE + 2);
      assert.eq(resolutionBreaches(await env.card(calm.guid)).length, 1, "основному — нарушение срока");
      return { due, b: resolutionBreaches(await env.card(fresh.guid)) };
    };
    let r = await run(false, 0);
    assert.eq(r.b.length, 0, "отсоединённому до срока — нарушения группы нет");
    r = await run(true, null);
    assert.eq([r.b.length, r.b[0] && r.b[0].at], [1, r.due], "присоединённому ровно в миг срока — нарушение группы на момент срока");
    r = await run(true, 1);
    assert.eq([r.b.length, r.b[0] && r.b[0].at], [1, r.due], "присоединённому в миг срока и отсоединённому в окне — тоже");
  });

  test("Окно после срока группы: отсоединённый в окне и взятый в нём же — одно нарушение, группы; своего нет (§11.4, BUG-75)", async () => {
    assert.ok(GRACE > 1, "окно после дедлайна больше секунды");
    const env = await makeEnv();
    const { urgent, calm } = await fireTrio(env);
    for (const e of [urgent, calm]) await env.act(e.guid, "claim", {}, "queue");
    await (await mergeInto(env, calm.guid, [urgent.guid])).body;
    const due = (await env.card(calm.guid)).timer.dueAt;
    await env.advance(Math.ceil((Date.parse(due) - env.now) / 1000) + 1);
    assert.status(await env.call("DELETE", `/operator/incidents/${enc(calm.guid)}/linked/${enc(urgent.guid)}`), 200, null, "отсоединить в окне");
    assert.status(await env.act(urgent.guid, "claim", {}, "queue"), 200, null, "взять отсоединённый, пока окно не кончилось");
    await env.advance(GRACE + 5);
    const b = resolutionBreaches(await env.card(urgent.guid));
    assert.eq([b.length, b[0] && b[0].at], [1, due], "одно нарушение — группы, на момент её срока");
  });

  test("Окно после срока группы: основной со своими привязанными присоединили в окне после его срока — его привязанные получают его нарушение (BUG-73, PROC-37)", async () => {
    const env = await makeEnv();
    // Три пожара одной срочности. Новым основным сервер выбирает появившегося раньше (mergePrimary, RULE-101) — сам,
    // без «Отложить» в окне: иначе нарушение записало бы «Отложить» до перепривязки, и left_group не проверялся бы
    const fires = (await env.all("open")).filter((e) => e.state === "new" && e.eventType.id === "fire");
    const top = Math.max(...fires.map((e) => e.priority));
    const [next, first, fresh] = fires.filter((e) => e.priority === top).sort((a, b) => Date.parse(a.occurredAt) - Date.parse(b.occurredAt));
    assert.ok(fresh, "есть три пожара одной срочности");
    for (const e of [first, fresh]) assert.status(await env.act(e.guid, "claim", {}, "queue"), 200, null, `взять ${e.number}`);
    // Группа «прежний основной + привязанный»; новый основной взят позже — его срок позже
    await (await mergeInto(env, first.guid, [fresh.guid])).body;
    const due = (await env.card(first.guid)).timer.dueAt;
    await env.advance(30);
    assert.status(await env.act(next.guid, "claim", {}, "queue"), 200, null, `взять ${next.number}`);
    // Срок группы проходит, в окне прежнего основного присоединяют к новому
    await env.advance(Math.ceil((Date.parse(due) - env.now) / 1000) + 1);
    await (await mergeInto(env, next.guid, [first.guid])).body;
    await env.advance(GRACE + 2);
    const moved = await env.card(fresh.guid);
    assert.eq(moved.linkedTo, next.guid, "привязанный перешёл к новому основному");
    const b = resolutionBreaches(moved);
    assert.eq([b.length, b[0] && b[0].at], [1, due], "нарушение прежнего основного — и его привязанному, на момент срока");
    assert.ok(moved.journal.some((j) => j.templateKey === "workflow.journal.group_breach" && j.vars.primaryNumber === first.number), "запись «Нарушен срок группы …» прежнего основного");
    assert.eq(resolutionBreaches(await env.card(next.guid)).length, 0, "у нового основного нарушения нет: его срок позже");
  });

  test("Переоткрыли событие, закрытое вместе с основным, — оно само по себе: связи нет, у основного его нет, запись в журнале обоих (§11.4, BUG-42)", async () => {
    const env = await makeEnv();
    const [a, b, c] = (await env.all("open")).filter((e) => e.state === "new" && e.eventType.id === "fire");
    for (const e of [a, b]) assert.status(await env.act(e.guid, "claim", {}, "queue"), 200, null, `взять ${e.number}`);
    await (await mergeInto(env, a.guid, [b.guid])).body;
    assert.status(await env.act(a.guid, "close", { resultId: "false_alarm", causeId: "animal", comment: "тест" }, "card"), 200, null, "закрыть основной");
    assert.eq((await env.card(b.guid)).linkedTo, a.guid, "закрытый вместе с основным — при нём как история");
    assert.status(await env.act(b.guid, "reopen", { comment: "тест" }, "queue"), 200, null, "переоткрыть привязанный");
    const reopened = await env.card(b.guid);
    assert.eq([reopened.state, reopened.linkedTo], ["in_progress", null], "в работе, связи нет");
    assert.eq(reopened.journal[reopened.journal.length - 1].templateKey, "workflow.journal.reopen_unlinked", "запись в журнале события");
    const primary = await env.card(a.guid);
    const note = primary.journal.filter((j) => j.templateKey === "workflow.journal.linked_reopened").pop();
    assert.ok(note && note.vars.number === b.number, "запись в журнале основного");
    assert.eq((await env.ok("GET", `/operator/incidents/${enc(a.guid)}/linked`)).items.map((x) => x.guid), [], "у основного его нет");
    // Основной переоткрыли и объединили с другим — переоткрытый не трогается
    assert.status(await env.act(a.guid, "reopen", { comment: "тест" }, "queue"), 200, null, "переоткрыть основной");
    assert.status(await env.act(c.guid, "claim", {}, "queue"), 200, null, "взять третий");
    await (await mergeInto(env, c.guid, [a.guid])).body;
    const after = await env.card(b.guid);
    assert.eq([after.state, after.linkedTo], ["in_progress", null], "переоткрытый остался сам по себе");
    // Обычное переоткрытие — без записей о связи
    const plain = (await env.card(c.guid)).journal.some((j) => /reopen_unlinked|linked_reopened/.test(j.templateKey));
    assert.ok(!plain, "у непривязанного записей о связи нет");
  });

  test("У адресата основного нет доступа к привязанному — после эскалации или смены ролей привязанный отсоединяется и уходит в очередь (§11.4, §5, RULE-71)", async () => {
    const W = window.IM_WORKFLOW;
    const levels = W.escalation.levels.map((l, i) => (i === 0 ? Object.assign({}, l, to("user:kuznetsov")) : l));
    // Кузнецов (только ТЦ) на этот прогон — на месте: вышедшему, у которого в группе никого, эскалация не отдаёт (RULE-100)
    const people = JSON.parse(JSON.stringify(window.IM_FIXTURE.people));
    people.operators.find((o) => o.id === "kuznetsov").agentState = "ready";
    const env = await makeEnv({ workflowPatch: { escalation: Object.assign({}, W.escalation, { onResolutionOverdue: "escalate", levels }) }, fixturePatch: { people } });
    const fires = (await env.all("open")).filter((e) => e.state === "new" && e.eventType.id === "fire");
    const mall = fires.find((e) => siteOf(e) === "Торговый центр");
    const office = fires.find((e) => siteOf(e) !== "Торговый центр");
    assert.ok(mall && office, "пожары в ТЦ и вне его");
    assert.status(await env.act(mall.guid, "claim", {}, "queue"), 200, null, "взять пожар ТЦ");
    await (await mergeInto(env, mall.guid, [office.guid])).body;
    const due = (await env.card(mall.guid)).timer.dueAt;
    // Вручную Кузнецову (только ТЦ) нельзя: нет доступа к привязанному
    const manual = await env.act(mall.guid, "transfer", { targetId: "kuznetsov", comment: "тест" }, "card");
    assert.status(manual, 403, "TARGET_NO_ACCESS", "ручная передача без доступа к привязанному");
    // Норматив закрытия истёк — эскалация Кузнецову: доступа к офису у него нет
    await env.advance(Math.ceil((Date.parse(due) - env.now) / 1000) + 10);
    const primary = await env.card(mall.guid);
    assert.eq([primary.state, primary.owner && primary.owner.id], ["pending_acceptance", "kuznetsov"], "основной — Кузнецову");
    const freed = await env.card(office.guid);
    assert.eq([freed.state, freed.linkedTo, freed.owner], ["new", null, null], "привязанный — снова новый, ничей, без связи");
    assert.eq(freed.timer && freed.timer.id, "reaction", "реакция — заново");
    assert.ok(freed.journal.some((j) => j.templateKey === "workflow.journal.linked_lost_access"), "запись в журнале привязанного");
    const note = primary.journal.filter((j) => j.templateKey === "workflow.journal.linked_lost_access_primary").pop();
    assert.ok(note && note.vars.number === office.number, "запись в журнале основного");
    assert.eq(primary.linkedCount, 0, "у основного привязанных нет");

    // Смена ролей: у владельца основного больше нет доступа к объекту привязанного
    const env2 = await makeEnv();
    assert.status(await env2.act(mall.guid, "claim", {}, "queue"), 200, null, "взять пожар ТЦ");
    await (await mergeInto(env2, mall.guid, [office.guid])).body;
    // Срок группы уже идёт: полный норматив отсоединённого был бы позже остатка группы
    await env2.advance(60);
    const roles = await env2.call("PUT", "/test/operators/me/roles", { roles: ["Оператор", "Оператор ТЦ"] });
    assert.ok(!roles.body.fired.some((f) => f.transitionId === "linked_lost_access"), "доступ остался — привязанный на месте");
    const res = await env2.call("PUT", "/test/operators/me/roles", { roles: ["Оператор ТЦ"] });
    assert.ok(res.body.fired.some((f) => f.incidentGuid === office.guid && f.transitionId === "linked_lost_access"), "без доступа к офису — отсоединён");
    const kept = await env2.card(mall.guid);
    assert.eq([kept.state, kept.owner && kept.owner.id, kept.linkedCount], ["in_progress", ME, 0], "основной у меня, привязанных нет");
    // Отсоединённый уносит остаток срока группы (§6.2, PROC-91): доступ вернули, взятый — со сроком основного
    assert.status(await env2.call("PUT", "/test/operators/me/roles", { roles: ["Оператор", "Оператор ТЦ"] }), 200, null, "доступ вернули");
    assert.status(await env2.act(office.guid, "claim", {}, "queue"), 200, null, "взять отсоединённый");
    assert.eq((await env2.card(office.guid)).timer.dueAt, kept.timer.dueAt, "у отсоединённого — остаток срока группы");
  });

  test("Ответы сценария привязанного — в незаполненные шаги основного; заполненное в основном не перезаписывается; запись в журнале (§11)", async () => {
    const env = await makeEnv();
    const [a, b] = (await env.all("open")).filter((e) => e.state === "new" && e.eventType.id === "fire");
    const answer = async (id, stepId, value, why) => assert.status(await env.answer(id, { stepId, value }), 200, null, why);
    assert.status(await env.act(a.guid, "claim", {}, "queue"), 200, null, "взять A");
    await answer(a.guid, "visual", ["confirmed"], "A: подтверждение");
    await answer(a.guid, "verdict", "dispatch", "A: классификация");
    await answer(a.guid, "kind", { kind: ["smoke"] }, "A: тип сработки");
    assert.status(await env.act(b.guid, "claim", {}, "queue"), 200, null, "взять B");
    await answer(b.guid, "visual", ["confirmed"], "B: подтверждение");
    await answer(b.guid, "verdict", "false_alarm", "B: классификация");
    const res = await (await mergeInto(env, b.guid, [a.guid])).body;
    const primary = await env.card(res.incident.guid);
    const state = primary.scenario.result.state;
    assert.eq([state.verdict.value, state.kind.value], ["false_alarm", { kind: ["smoke"] }], "тип сработки из A перенесён, своя классификация B осталась");
    assert.eq(primary.scenario.result.currentStepId, "note", "прохождение основного пошло дальше по перенесённому ответу");
    const entry = primary.journal.filter((e) => e.templateKey === "workflow.journal.answers_moved").pop();
    assert.ok(entry && entry.vars.number === a.number && entry.vars.n === 1, `запись в журнале основного: ${entry && entry.text}`);
    assert.eq((await env.card(a.guid)).scenario.result.state.verdict.value, "dispatch", "у привязанного ответы остались как история");
  });

  test("Ответы привязанного переносятся только в шаги пути основного: шаг впереди разрыва не заполняется, «N из M» честное (§14.5, BUG-87)", async () => {
    const env = await makeEnv();
    // Пожар v1 (visual → verdict → kind → note) пройден до конца и отложен
    const old = await env.guidOf("INC-1834");
    assert.status(await env.act(old, "resume"), 200, null, "возобновить INC-1834");
    const done = await env.passScenario(old);
    assert.ok(done.result.completedAt && done.result.state.note, "INC-1834 пройден до конца, с заметкой");
    assert.status(await env.act(old, "hold", { reasonId: "third_party", comment: "тест" }), 200, null, "отложить");
    // Новый пожар — последняя версия сценария, v2: после kind — evacuation, потом note
    const source = (await env.card(old)).source.guid;
    const created = await env.call("POST", "/test/incidents", { eventTypeId: "fire", priority: TOP, deviceIds: [source] });
    assert.status(created, 201, null, "новый пожар");
    assert.ok(created.body.scenario.script.steps.some((s) => s.id === "evacuation"), "у нового — сценарий с шагом evacuation");
    const res = await env.ok("POST", "/operator/incidents/merge", { incidentGuids: [created.body.guid, old] });
    const sc = (await env.card(res.incident.guid)).scenario;
    const answered = Object.keys(sc.result.state);
    assert.ok(answered.every((id) => sc.path.includes(id)), `ответы только на пути: ${answered} при пути ${sc.path}`);
    assert.eq([sc.result.currentStepId, answered.includes("note")], ["evacuation", false], "перенос дошёл до evacuation, заметка не перенесена впереди разрыва");
    assert.ok(sc.progress.filled <= sc.path.length && !sc.requiredStepsFilled.closing, `«${sc.progress.filled} из ${sc.progress.total}», сценарий не пройден`);
  });

  test("Поиск находит привязанный инцидент — строкой основного с «найдено в привязанных»; страница найденного среди привязанных (§11)", async () => {
    const fx = window.IM_FIXTURE;
    const base = fx.incidents.find((i) => i.number === "INC-1847");
    // Копии — каждая своё событие и своя тревога: иначе номер тревоги INC-1847 нашёл бы их все (ARCH-15)
    const extra = Array.from({ length: 12 }, (_, k) => {
      const n = `99${String(k).padStart(2, "0")}`;
      return Object.assign(JSON.parse(JSON.stringify(base)), { guid: `10000000-0000-4000-8000-00000000${n}`, number: `INC-${n}`, eventGuid: `70000000-0000-4000-8000-00000000${n}`, alarmNumber: `INC-${n}` });
    });
    const env = await makeEnv({ fixturePatch: { incidents: fx.incidents.concat(extra) } });
    await env.ok("POST", "/operator/incidents/merge", { incidentGuids: [base.guid].concat(extra.map((e) => e.guid)) });
    const last = extra[extra.length - 1];
    const res = await env.ok("GET", `/operator/incidents?filter=open&search=${encodeURIComponent(last.number)}`);
    assert.eq(res.items.map((e) => e.guid), [base.guid], "найден основной, привязанного строкой нет");
    assert.eq(res.items[0].matchedLinked, [{ guid: last.guid, number: last.number }], "в строке — какой привязанный подошёл");
    const plain = await env.ok("GET", `/operator/incidents?filter=open&search=${encodeURIComponent(base.number)}`);
    // Номер основного — и номер его тревоги: строкой находится и сосед INC-1853 (§7, ARCH-15)
    assert.eq(plain.items.map((e) => e.number).sort(), ["INC-1847", "INC-1853"], "по номеру основного — он и сосед его тревоги");
    assert.ok(plain.items.every((e) => !e.matchedLinked), "поиск по самому основному — без «найдено в привязанных»");
    const p1 = await env.ok("GET", `/operator/incidents/${enc(base.guid)}/linked?pageSize=5&focusGuid=${enc(last.guid)}`);
    assert.eq(p1.focusPage, 3, "найденное — на третьей странице по 5");
    const none = await env.ok("GET", `/operator/incidents/${enc(base.guid)}/linked?pageSize=5&focusGuid=${enc(base.guid)}`);
    assert.eq(none.focusPage, null, "не привязанный — без страницы");
  });

  test("Журнал основного: присоединено много — первые пять номеров и «и ещё N»; мало — все номера (§11)", async () => {
    const fx = window.IM_FIXTURE;
    const base = fx.incidents.find((i) => i.number === "INC-1847");
    // Копии — каждая своё событие и своя тревога: ключ «событие + сценарий» (ARCH-15)
    const extra = Array.from({ length: 6 }, (_, k) => {
      const n = `99${String(k).padStart(2, "0")}`;
      return Object.assign(JSON.parse(JSON.stringify(base)), { guid: `10000000-0000-4000-8000-00000000${n}`, number: `INC-${n}`, eventGuid: `70000000-0000-4000-8000-00000000${n}`, alarmNumber: `INC-${n}` });
    });
    const env = await makeEnv({ fixturePatch: { incidents: fx.incidents.concat(extra) } });
    const many = await env.ok("POST", "/operator/incidents/merge", { incidentGuids: [base.guid].concat(extra.map((e) => e.guid)) });
    const entry = (c) => c.journal.filter((e) => /merged_in/.test(e.templateKey)).pop();
    const big = entry(await env.card(many.incident.guid));
    assert.eq([big.templateKey, big.vars.ids.split(", ").length, big.vars.more], ["workflow.journal.merged_in_more", 5, 1], "пять номеров и ещё один");
    assert.ok(/и ещё 1$/.test(big.text), `текст: ${big.text}`);
    const env2 = await makeEnv();
    const fires = (await env2.all("open")).filter((e) => e.state === "new" && e.eventType.id === "fire").slice(0, 3);
    const few = await env2.ok("POST", "/operator/incidents/merge", { incidentGuids: fires.map((e) => e.guid) });
    const small = entry(await env2.card(few.incident.guid));
    assert.eq([small.templateKey, small.vars.ids.split(", ").length], ["workflow.journal.merged_in", 2], "оба номера");
  });

  test("«Отсоединить все»: все привязанные — снова новые, у основного привязанных нет; нельзя — не меняется ничего (§11)", async () => {
    const env = await makeEnv();
    const fires = (await env.all("open")).filter((e) => e.state === "new" && e.eventType.id === "fire").slice(0, 3);
    const res = await env.ok("POST", "/operator/incidents/merge", { incidentGuids: fires.map((e) => e.guid) });
    const lead = res.incident.guid;
    const others = fires.map((e) => e.guid).filter((g) => g !== lead);
    // Привязанные — постранично: по одному на странице, вместе — все
    const p1 = await env.ok("GET", `/operator/incidents/${enc(lead)}/linked?page=1&pageSize=1`);
    const p2 = await env.ok("GET", `/operator/incidents/${enc(lead)}/linked?page=2&pageSize=1`);
    assert.eq([p1.total, p1.items.length, p2.items.length, p2.page], [2, 1, 1, 2], "две страницы по одному");
    assert.eq([p1.items[0].guid, p2.items[0].guid].sort(), others.slice().sort(), "на страницах — все привязанные");
    assert.status(await env.call("GET", `/operator/incidents/${enc("00000000-0000-4000-8000-000000000000")}/linked`), 404, "NOT_FOUND", "нет такого основного");
    // На перерыве отсоединять нельзя: отказ — и ни одно не отсоединено
    await env.ok("PUT", "/operator/session/agent-state", { agentState: "not_ready", reasonId: "lunch" });
    assert.status(await env.call("DELETE", `/operator/incidents/${enc(lead)}/linked`), 403, null, "на перерыве");
    assert.eq((await Promise.all(others.map((g) => env.card(g)))).map((c) => c.state), others.map(() => "linked"), "ничего не отсоединено");
    await env.ok("PUT", "/operator/session/agent-state", { agentState: "ready" });
    const all = await env.call("DELETE", `/operator/incidents/${enc(lead)}/linked`);
    assert.status(all, 200, null, "отсоединить все");
    assert.eq(all.body.guid, lead, "ответ — основной");
    assert.eq((await env.ok("GET", `/operator/incidents/${enc(lead)}/linked`)).items.filter((x) => x.state === "linked").length, 0, "привязанных не осталось");
    const back = await Promise.all(others.map((g) => env.card(g)));
    assert.ok(back.every((c) => c.state === "new" && !c.linkedTo), "все — новые, без связи");
    const open = (await env.all("open")).map((e) => e.guid);
    assert.ok(others.every((g) => open.includes(g)), "все снова в очереди");
    assert.status(await env.call("DELETE", `/operator/incidents/${enc(lead)}/linked`), 200, null, "привязанных нет — без изменений");
    assert.status(await env.call("DELETE", `/operator/incidents/${enc("00000000-0000-4000-8000-000000000000")}/linked`), 404, "NOT_FOUND", "нет такого");
  });

  test("Основной «Ожидает принятия»: отсоединять — только после «Принять», и человеку, и группе (§11.4, RULE-78)", async () => {
    // Основной адресован мне автоэскалацией: первая ступень — я сам или моя группа
    for (const [who, ref, ownership] of [["лично", `user:${ME}`, "target"], ["группе", "group:grp-leads", "target"]]) {
      const env = await makeEnv({ workflowPatch: { escalation: { levels: [Object.assign({ level: 1 }, to(ref), { reactionSec: 600 })], maxLevel: 1 } } });
      const fires = (await env.all("open")).filter((e) => e.state === "new" && e.eventType.id === "fire").slice(0, 2);
      const res = await env.ok("POST", "/operator/incidents/merge", { incidentGuids: fires.map((e) => e.guid) });
      const lead = res.incident.guid;
      const other = fires.map((e) => e.guid).find((g) => g !== lead);
      assert.status(await env.act(lead, "release", { comment: "тест" }, "card"), 200, null, `${who}: основной — в очередь`);
      await env.advance(W.timers.find((t) => t.id === "reaction").defaultSec + 60);
      const pending = await env.card(lead);
      assert.eq([pending.state, pending.ownership], ["pending_acceptance", ownership], `${who}: основной ждёт моего принятия`);
      assert.eq((await env.card(other)).state, "linked", `${who}: привязанный на месте`);
      const before = await env.call("DELETE", `/operator/incidents/${enc(lead)}/linked/${enc(other)}`);
      assert.ok(before.status >= 400, `${who}: до «Принять» отсоединить нельзя — ${before.status}`);
      assert.eq((await env.card(other)).state, "linked", `${who}: не отсоединён`);
      assert.status(await env.act(lead, "accept", {}, "card"), 200, null, `${who}: «Принять»`);
      assert.status(await env.call("DELETE", `/operator/incidents/${enc(lead)}/linked/${enc(other)}`), 200, null, `${who}: после «Принять» — можно`);
      assert.eq((await env.card(other)).state, "new", `${who}: отсоединённый — снова новый`);
    }
  });

  test("Выборка: «Взять» выборкой недоступно — как одно только «Взять в работу»; режима «однотипные» нет (§11)", async () => {
    const env = await makeEnv();
    const all = await env.all();
    const fires = all.filter((e) => e.state === "new" && e.eventType.id === "fire").slice(0, 2);
    const sel = await env.ok("POST", "/operator/incidents/selection", { mode: "explicit", incidentGuids: fires.map((e) => e.guid) });
    const claim = sel.actions.find((a) => a.id === "claim");
    assert.ok(!claim.enabled && !claim.bulkAllowed, "«Взять» на двух однотипных новых");
    assert.status(await env.call("POST", "/operator/incidents/transitions/claim/bulk", { incidentGuids: fires.map((e) => e.guid), formValues: {}, surface: "queue" }), 422, "BULK_SELECTION_INVALID", "«Взять» выборкой — отказ сервера");
    assert.ok(fires.length === 2 && (await env.all("open")).filter((e) => fires.some((f) => f.guid === e.guid)).every((e) => e.state === "new"), "никто не взят");
    const capped = await makeEnv({ workflowPatch: { limits: { maxBulk: 10 } } });
    const allIn = await capped.ok("POST", "/operator/incidents/selection", { mode: "all_in_filter", filter: "open" });
    assert.ok(allIn.incidentGuids.length <= 10, "не больше лимита выборки");
    assert.eq(allIn.truncated, (await capped.all("open")).length > 10, "признак усечения");
  });

  test("Повтор массового действия с тем же ключом — прежний ответ, второй раз не применяется (idempotencyKey, BUG-84)", async () => {
    const env = await makeEnv();
    const two = (await env.all("open")).filter((e) => e.state === "new" && siteOf(e) === "Главный офис").slice(0, 2).map((e) => e.guid);
    assert.eq(two.length, 2, "два новых в офисе");
    const body = { incidentGuids: two, formValues: { targetId: "sidorov", comment: "тест" }, idempotencyKey: "bug-84-once" };
    const first = await env.call("POST", "/operator/incidents/transitions/transfer/bulk", body);
    assert.eq([first.status, first.body.succeeded.length], [200, 2], "первый раз — оба переданы");
    const again = await env.call("POST", "/operator/incidents/transitions/transfer/bulk", body);
    assert.eq(again.body, first.body, "повтор — тот же ответ");
    for (const g of two) {
      const c = await env.card(g);
      assert.eq([c.transferCount, c.journal.filter((j) => j.templateKey === "workflow.journal.transfer").length], [1, 1], "одна передача и одна запись");
    }
  });

  test("Устаревшая выборка не уводит то, что изменилось после отметки: массовое действие — в failed с INCIDENT_CHANGED, объединение — 412 (expected, BUG-84, RULE-142)", async () => {
    const env = await makeEnv();
    const sel = await env.ok("POST", "/operator/incidents/selection", { mode: "explicit", incidentGuids: [await env.guidOf("INC-1838"), await env.guidOf("INC-1851")] });
    assert.eq(Object.keys(sel.expected).sort(), sel.incidentGuids.slice().sort(), "у выборки — что видно у отмеченных");
    // После отметки инциденты ушли по автоэскалации к Петровой
    const reaction = W.timers.find((t) => t.id === "reaction");
    await env.advance(Math.max(...reaction.overrides.map((o) => o.sec), reaction.defaultSec) + GRACE + 1);
    const moved = await Promise.all(sel.incidentGuids.map((g) => env.card(g)));
    assert.ok(moved.every((c) => c.addressee && c.addressee.id !== sel.expected[c.guid].addressee), "после отметки у инцидентов другой адресат");
    const bulk = await env.call("POST", "/operator/incidents/transitions/transfer/bulk", { incidentGuids: sel.incidentGuids, formValues: { targetId: "sidorov", comment: "тест" }, expected: sel.expected });
    assert.eq([bulk.status, bulk.body.succeeded.length, bulk.body.failed.map((f) => f.problem.code)], [200, 0, ["INCIDENT_CHANGED", "INCIDENT_CHANGED"]], "массовая передача — ни один не уведён");
    assert.eq(bulk.body.failed.map((f) => f.problem.details && f.problem.details.changed), ["addressee", "addressee"], "изменился адресат");
    for (const c of moved) assert.eq((await env.card(c.guid)).owner, c.owner, `${c.number}: у прежнего адресата`);
    const merge = await env.call("POST", "/operator/incidents/merge", { incidentGuids: sel.incidentGuids, expected: sel.expected });
    assert.status(merge, 412, "INCIDENT_CHANGED", "объединение по устаревшей выборке");
  });

  test("Выборка: после отметки у одного сменился приоритет — массовая передача проходит у всех (§14.1, RULE-142)", async () => {
    const env = await seniorPriority();
    const sel = await env.ok("POST", "/operator/incidents/selection", { mode: "explicit", incidentGuids: [await env.guidOf("INC-1838"), await env.guidOf("INC-1851")] });
    const [first] = sel.incidentGuids;
    const was = await env.card(first);
    const other = LEVELS.find((l) => l !== was.priority);
    assert.status(await env.call("POST", `/test/operators/petrova/incidents/${enc(first)}/transitions/change_priority`, { formValues: { priority: String(other), comment: "тест" }, surface: "card" }), 200, null, "Петрова меняет приоритет");
    const bulk = await env.call("POST", "/operator/incidents/transitions/transfer/bulk", { incidentGuids: sel.incidentGuids, formValues: { targetId: "sidorov", comment: "тест" }, expected: sel.expected });
    assert.eq([bulk.status, bulk.body.succeeded.length, bulk.body.failed.length], [200, 2, 0], `передано обоим: ${JSON.stringify(bulk.body.failed)}`);
  });

  test("Массовое действие: передача выборки — каждому, кому доступно; результат по каждому", async () => {
    const env = await makeEnv();
    const news = (await env.all("open")).filter((e) => e.state === "new").slice(0, 3);
    const res = await env.call("POST", "/operator/incidents/transitions/transfer/bulk", {
      incidentGuids: news.map((e) => e.guid),
      formValues: { targetId: "sidorov", comment: "выборкой" },
      surface: "queue",
    });
    assert.status(res, 200);
    assert.eq(res.body.succeeded.length, 3, "передано");
    assert.ok(res.body.succeeded.every((e) => e.state === "pending_acceptance" && e.owner.id === "sidorov"), "все у адресата");
  });

  /* ===== Сценарий (§10.4, §14.5) ===== */

  test("Сценарий: курсор — только по пути, дальше текущего шага не пройти; ответы двигают прогресс; макрос ответа — в журнале", async () => {
    const env = await makeEnv();
    const inc = await newFire(env);
    await env.act(inc.guid, "claim", {}, "queue");
    const card = await env.card(inc.guid);
    assert.eq(card.scenario.path, ["visual"], "путь — начальный шаг");
    const jump = await env.call("PUT", `/operator/incidents/${enc(inc.guid)}/scenario/cursor`, { stepId: "kind", expectedOwner: ME });
    assert.status(jump, 409, "STEP_NOT_ON_PATH", "курсор дальше текущего шага");
    const saved = await env.answer(inc.guid, { stepId: "visual", value: ["confirmed"] });
    assert.status(saved, 200, null, "ответ на шаг");
    assert.eq(saved.body.progress.filled, card.scenario.progress.filled + 1, "прогресс");
    assert.eq([saved.body.path, saved.body.cursorStepId], [["visual", "verdict"], "verdict"], "путь и курсор — следующий шаг");
    const back = await env.call("PUT", `/operator/incidents/${enc(inc.guid)}/scenario/cursor`, { stepId: "visual", expectedOwner: ME });
    assert.status(back, 200, null, "курсор назад по пути");
    assert.eq(back.body.cursorStepId, "visual");
    assert.status(await env.answer(inc.guid, { stepId: "verdict", value: "real" }), 200, null, "ответ «Реальная»");
    const c = await env.card(inc.guid);
    const name = "Оповещение и эвакуационные выходы";
    assert.ok(c.scenario.result.history.some((h) => h.action === "macro" && h.name === name), "макрос — в прохождении");
    assert.ok(c.journal.some((j) => j.templateKey === "workflow.journal.macro.launched" && j.vars.name === name), "макрос в журнале");
  });

  /* ===== Очередь: фильтры, счётчики, страницы (§7, §19) ===== */

  test("Счётчики фильтров совпадают с очередью; страницы и focusPage", async () => {
    const env = await makeEnv();
    const counters = await env.ok("GET", "/operator/incidents/counters");
    for (const f of W.queueFilters) {
      const page = await env.ok("GET", `/operator/incidents?filter=${f.id}&pageSize=1000`);
      // У фильтров с завершёнными счётчика нет (counted: false, §7): их число — только total списка
      if (f.counted === false) assert.ok(!(f.id in counters) && page.total > 0, `у фильтра «${f.id}» нет счётчика`);
      else assert.eq(page.total, counters[f.id], `фильтр «${f.id}»`);
    }
    const inbox = (await env.all("inbox")).map((e) => e.number).sort();
    assert.eq(inbox, ["INC-1836", "INC-1843"], "мне на принятие");
    // Переданный коллеге — не «мне на принятие», а чужой (отношение к смотрящему, §7)
    const inc = await newFire(env);
    await env.act(inc.guid, "transfer", { targetId: "sidorov", comment: "x" }, "queue");
    assert.ok(!(await env.all("inbox")).some((e) => e.guid === inc.guid), "переданный коллеге не во «Мне на принятие»");
    assert.ok((await env.all("foreign")).some((e) => e.guid === inc.guid), "он в «Чужих»");
    const open = await env.all("open");
    const last = open[open.length - 1];
    const page1 = await env.ok("GET", `/operator/incidents?filter=open&page=1&pageSize=5&focusGuid=${enc(last.guid)}`);
    assert.eq(page1.page, 1, "страница не перелистывается сама");
    assert.eq(page1.focusPage, Math.ceil(open.length / 5), "страница выбранного");
    const hidden = await env.ok("GET", `/operator/incidents?filter=done&focusGuid=${enc(last.guid)}`);
    assert.eq(hidden.focusPage, null, "невидимый при фильтре — null");
  });

  test("Фильтры группы, типа события, типа устройства и поиск сужают очередь", async () => {
    const env = await makeEnv();
    const tree = await env.ok("GET", "/operator/reference/source-groups?withCounters=true");
    const all = await env.all();
    const byGroup = await env.ok("GET", `/operator/incidents?filter=all&sourceGroupGuid=${enc(tree[0].guid)}&pageSize=1000`);
    assert.ok(byGroup.total > 0 && byGroup.total < all.length, `группа «${tree[0].name}»: ${byGroup.total} из ${all.length}`);
    // Фильтр по типу события — по guid из справочника; машинный id (fire) — для нормативов и сценария
    const fireType = (await env.ok("GET", "/operator/reference/event-types")).find((t) => t.id === "fire");
    const fire = await env.ok("GET", `/operator/incidents?filter=all&eventTypeGuid=${enc(fireType.guid)}&pageSize=1000`);
    assert.eq(fire.total, all.filter((e) => e.eventType.id === "fire").length, "тип события: все пожарные и только они");
    const dev = await env.ok("GET", "/operator/incidents?filter=all&deviceTypeId=fire-detector&pageSize=1000");
    assert.ok(dev.items.every((e) => e.sourceDeviceTypeId === "fire-detector"), "тип устройства-источника");
    // Без соседей: у INC-1847 номер — и номер тревоги соседа INC-1853, его ищет свой тест (ARCH-15)
    const search = await env.ok("GET", "/operator/incidents?filter=all&search=INC-1838");
    assert.eq(search.items.map((e) => e.number), ["INC-1838"], "поиск по номеру");
    const open = tree[0].counters.open;
    assert.eq(open, (await env.ok("GET", `/operator/incidents?filter=open&sourceGroupGuid=${enc(tree[0].guid)}&pageSize=1000`)).total, "счётчик группы в дереве");
  });

  test("Фильтр очереди по сценарию: в очереди, счётчиках и выборке «Все в фильтре» — только инциденты сценария (§19.2, ARCH-15)", async () => {
    const env = await makeEnv();
    const MED = window.IM_FIXTURE.scenarios.keys.medical;
    const FIRE = window.IM_FIXTURE.scenarios.keys.fire;
    const med = await env.ok("GET", `/operator/incidents?filter=all&scenarioGuid=${enc(MED)}&pageSize=1000`);
    assert.eq(med.items.map((e) => e.number), ["INC-1853"], "очередь: только медпункт");
    const both = await env.ok("GET", `/operator/incidents?filter=all&scenarioGuid=${enc(MED)},${enc(FIRE)}&pageSize=1000`);
    assert.ok(both.items.some((e) => e.number === "INC-1853") && both.items.some((e) => e.number === "INC-1847"), "несколько сценариев через запятую");
    const titles = [MED, FIRE].map((g) => window.IM_FIXTURE.scenarios.rows.find((r) => r.guid === g).name);
    assert.ok(both.items.every((e) => titles.includes(e.scenarioTitle)), "в отборе только два названных сценария");
    assert.eq(["INC-1847", "INC-1853"].filter((n) => !both.items.some((e) => e.number === n)), [], "оба соседа в отборе");
    const counted = await env.ok("GET", `/operator/incidents/counters?scenarioGuid=${enc(MED)}`);
    assert.eq(counted.open, 1, "счётчики с тем же параметром");
    const sel = await env.ok("POST", "/operator/incidents/selection", { mode: "all_in_filter", filter: "all", scenarioGuid: MED });
    assert.eq(sel.incidentGuids, [await env.guidOf("INC-1853")], "выборка «Все в фильтре» — один инцидент");
  });

  test("Справочник сценариев: сценарии правил и открытых инцидентов, по названию (§19.2, ARCH-15)", async () => {
    const env = await makeEnv();
    const list = await env.ok("GET", "/operator/reference/scenarios");
    const keys = window.IM_FIXTURE.scenarios.keys;
    assert.ok(list.some((s) => s.guid === keys.medical), "есть медпункт");
    assert.ok(list.some((s) => s.guid === keys.fire), "есть пожар");
    assert.ok(list.every((s) => s.guid && s.name), "у каждого guid и название");
    assert.eq(new Set(list.map((s) => s.guid)).size, list.length, "без повторов");
    assert.eq(list.map((s) => s.name), list.map((s) => s.name).slice().sort((a, b) => a.localeCompare(b, "ru")), "по названию");
  });

  test("Счётчик открытых в дереве — те же, что «Открытые» под узлом: привязанные не в счёт (BUG-77)", async () => {
    const env = await makeEnv();
    const same = async (when) => {
      const tree = await env.ok("GET", "/operator/reference/source-groups?withCounters=true");
      for (const node of tree) {
        const queue = await env.ok("GET", `/operator/incidents?filter=open&sourceGroupGuid=${enc(node.guid)}&pageSize=1000`);
        assert.eq(node.counters.open, queue.total, `${when}: «${node.name}»`);
      }
    };
    await same("до объединения");
    const [a, b] = (await env.all("open")).filter((e) => e.state === "new" && e.eventType.id === "fire");
    await (await mergeInto(env, a.guid, [b.guid])).body;
    assert.eq((await env.card(b.guid)).state, "linked", "второй привязан");
    await same("после объединения");
  });

  test("Группа и устройство — по устройству-источнику: камеры рядом тревогой не считаются (§19.1, RULE-85)", async () => {
    const env = await makeEnv();
    const fx = window.IM_FIXTURE;
    // Пожар от датчика, в устройствах события — и камеры рядом (INC-1838, конференц-зал)
    const inc = fx.incidents.find((i) => i.number === "INC-1838");
    const [source, ...nearby] = inc.devices;
    assert.ok(nearby.length > 0, "у INC-1838 есть устройства рядом с источником");
    const tree = await env.ok("GET", "/operator/reference/source-groups?withCounters=true");
    const devicesById = new Map();
    const walk = (nodes) => nodes.forEach((n) => (n.devices.forEach((d) => devicesById.set(d.guid, d)), walk(n.children)));
    walk(tree);
    const openAt = (id) => (devicesById.get(id).counters || {}).open || 0;
    assert.ok(openAt(source) > 0, "у источника — открытый инцидент");
    // Устройство рядом краснеет, только если оно само источник какого-то открытого инцидента
    const sources = new Set(fx.incidents.filter((i) => !["closed", "linked"].includes(i.state)).map((i) => i.devices[0]));
    nearby.filter((id) => devicesById.has(id) && !sources.has(id)).forEach((id) => assert.eq(openAt(id), 0, `${devicesById.get(id).name}: камера рядом без тревоги`));
    // Очередь группы — только инциденты её устройств-источников: группы, где есть камера рядом, но нет источника, INC-1838 не показывают
    const groups = [];
    const collect = (nodes) => nodes.forEach((g) => (groups.push(g), collect(g.groups || [])));
    collect(fx.sourceGroups);
    const deep = (g) => (g.devices || []).concat(...(g.groups || []).map(deep));
    const foreign = groups.filter((g) => !deep(g).includes(source) && nearby.some((id) => deep(g).includes(id)));
    assert.ok(foreign.length > 0, "есть группа с камерой рядом, но без источника");
    for (const g of foreign) {
      const items = (await env.ok("GET", `/operator/incidents?filter=all&sourceGroupGuid=${enc(g.id)}&pageSize=1000`)).items;
      assert.ok(!items.some((e) => e.number === "INC-1838"), `группа «${g.name}»: без INC-1838`);
    }
    const own = groups.find((g) => (g.devices || []).includes(source));
    const items = (await env.ok("GET", `/operator/incidents?filter=all&sourceGroupGuid=${enc(own.id)}&pageSize=1000`)).items;
    assert.ok(items.some((e) => e.number === "INC-1838"), `группа источника «${own.name}»: INC-1838 есть`);
  });

  /* ===== Справочники, схема, сессия, карточка по частям ===== */

  test("Схема workflow и справочники — те, что в машине; приоритеты — из справочника набора (§2.5)", async () => {
    const env = await makeEnv();
    const wf = await env.ok("GET", "/operator/workflow/active");
    assert.eq(wf.transitions.map((t) => t.id), W.transitions.map((t) => t.id), "переходы схемы");
    const hold = await env.ok("GET", "/operator/reference/reasons/hold");
    assert.eq(hold.map((r) => r.id), W.reasonCatalogs.hold.items.map((r) => r.id), "причины удержания");
    assert.status(await env.call("GET", "/operator/reference/reasons/nothing"), 404, "NOT_FOUND", "неизвестный справочник");
    const types = await env.ok("GET", "/operator/reference/event-types");
    assert.ok(types.some((x) => x.id === "fire") && types.every((x) => x.defaultReactionSec > 0), "типы событий с нормативом реакции");
    const devices = await env.ok("GET", "/operator/reference/device-types");
    assert.ok(devices.some((x) => x.id === "camera") && devices.every((x) => x.label), "типы устройств");
    const priorities = await env.ok("GET", "/operator/reference/priorities");
    assert.eq(priorities.map((x) => x.value), LEVELS, "приоритеты — по убыванию числа");
    assert.ok(priorities.every((x) => x.name.ru && x.color), "у каждого — название и цвет");
  });

  test("Форма «Передать» подставляет адресата прошлой передачи этого оператора; настройки нет; автоэскалация не запоминается (§8.2)", async () => {
    const env = await makeEnv();
    const preset = window.IM_FIXTURE.operatorPreferences;
    const initial = await env.session();
    Object.entries(preset).forEach(([key, value]) => assert.eq(initial.preferences[key], value, `после сброса ${key} — из эталонного набора`));
    assert.eq(initial.lastTransferTargetId, null, "после сброса — никого");
    const [a, b] = (await env.all("open")).filter((e) => e.state === "new" && siteOf(e) !== "Торговый центр");
    assert.eq(actionOf(await env.card(a.guid), "transfer").fieldOptions.targetId.defaultValue || null, null, "передач ещё не было — поле пустое");
    assert.status(await env.act(a.guid, "transfer", { targetId: "noc", comment: "тест" }, "queue"), 200, null, "передать Дежурному ЦОД");
    assert.eq((await env.session()).lastTransferTargetId, "noc", "сервер запомнил");
    const again = await env.card(b.guid);
    assert.eq(actionOf(again, "transfer").fieldOptions.targetId.defaultValue, "noc", "в следующей форме — он же");
    // Адресату, которому этот инцидент передать нельзя (нет доступа), не подставляется
    const mall = (await env.all("open")).find((e) => e.state === "new" && siteOf(e) === "Торговый центр");
    assert.status(await env.act(mall.guid, "transfer", { targetId: "kuznetsov", comment: "тест" }, "queue"), 200, null, "передать Кузнецову событие ТЦ");
    assert.eq((await env.session()).lastTransferTargetId, "kuznetsov", "последний — Кузнецов");
    const office = await env.card(b.guid);
    assert.eq(actionOf(office, "transfer").fieldOptions.targetId.defaultValue || null, null, "Кузнецову вне ТЦ нельзя — не подставлен");
    assert.status(await env.heartbeat(a.guid), 204, null, "признак активности");
  });

  test("Действия карточки и очереди различаются по поверхности; сценарий, журнал и камеры — те же, что в карточке", async () => {
    const env = await makeEnv();
    const inc = await newFire(env);
    await env.act(inc.guid, "claim", {}, "queue");
    const card = await env.card(inc.guid);
    const inCard = (await env.ok("GET", `/operator/incidents/${enc(inc.guid)}/actions?surface=card`)).map((a) => a.id);
    const inQueue = (await env.ok("GET", `/operator/incidents/${enc(inc.guid)}/actions?surface=queue`)).map((a) => a.id);
    assert.ok(inCard.includes("hold") && !inQueue.includes("hold"), `«Отложить» только в карточке: ${inCard} / ${inQueue}`);
    assert.eq(await env.ok("GET", `/operator/incidents/${enc(inc.guid)}/scenario`), card.scenario, "сценарий");
    const journal = await env.ok("GET", `/operator/incidents/${enc(inc.guid)}/journal`);
    assert.eq(journal.items.length, card.journal.length, "журнал");
    assert.eq(journal.total, journal.items.length, "всего записей");
    assert.eq(await env.ok("GET", `/operator/incidents/${enc(inc.guid)}/media`), card.media, "камеры и карта");
  });

  test("Камеры и план (GET …/media): картинки камер, план, значки с положением — из эталонного набора", async () => {
    const env = await makeEnv();
    const fx = window.IM_FIXTURE;
    const dev = Object.fromEntries(fx.devices.map((d) => [d.guid || d.id, d]));
    let markers = 0;
    // Камеры инцидента — из всех связей его источника без повторов (§19.1, RULE-70), первая — главная
    const camerasOf = (inc) => [...new Set(fx.cameraLinks.filter((l) => l.devices.includes(inc.devices[0])).flatMap((l) => l.cameras))];
    for (const inc of fx.incidents) {
      const media = await env.ok("GET", `/operator/incidents/${enc(inc.guid)}/media`);
      const ids = [...new Set([...inc.devices, ...camerasOf(inc)])];
      const source = inc.devices[0];
      assert.eq(
        media.cameras.map((c) => [c.guid, c.thumbnailUrl, c.isSource]),
        camerasOf(inc).map((id) => [id, dev[id].thumbnailUrl || null, id === source]),
        `${inc.number}: камеры из связей источника`
      );
      // План — там, где источник или первое устройство с положением; положения нет ни у кого — плана нет
      const placed = [source, ...ids].map((id) => dev[id] && dev[id].position).find(Boolean);
      const plan = (placed && fx.plans.find((p) => p.id === placed.plan)) || null;
      if (!plan) {
        assert.eq(media.map, null, `${inc.number}: плана нет`);
        continue;
      }
      assert.eq([media.map.planGuid, media.map.planName, media.map.imageUrl], [plan.guid || plan.id, plan.name, plan.imageUrl], `${inc.number}: план`);
      const expected = ids
        .filter((id) => dev[id].position && dev[id].position.plan === plan.id)
        .map((id) => [id, dev[id].position.x, dev[id].position.y, id === source]);
      const got = media.map.markers.map((m) => [m.deviceGuid, m.x, m.y, m.isSource]);
      assert.eq(got.slice().sort(), expected.slice().sort(), `${inc.number}: значки на плане`);
      markers += got.length;
    }
    return `инцидентов ${fx.incidents.length}, значков ${markers}`;
  });

  test("Группы доступа (§5): с ролью «Оператор ТЦ» видно только «Торговый центр» — в очереди, счётчиках, выборке, дереве, потоке; чужое — 404", async () => {
    const fx = window.IM_FIXTURE;
    const role = "Оператор ТЦ";
    // Доступные роли устройства — по группам доступа набора, с вложенными группами
    const byId = {};
    const index = (groups) => groups.forEach((g) => ((byId[g.id] = g), index(g.groups || [])));
    index(fx.sourceGroups);
    const devicesOf = (g) => (g.devices || []).concat(...(g.groups || []).map(devicesOf));
    const allowed = new Set(
      fx.accessGroups.filter((a) => a.roles.includes(role)).flatMap((a) => a.sourceGroups.flatMap((id) => devicesOf(byId[id])).concat(a.devices))
    );
    const sourceOf = (i) => i.devices[0];
    const seen = fx.incidents.filter((i) => allowed.has(sourceOf(i)));
    const hidden = fx.incidents.filter((i) => !allowed.has(sourceOf(i)));
    assert.ok(seen.length && hidden.length, "в наборе есть и доступные роли инциденты, и недоступные");

    const env = await makeEnv({ roles: [role] });
    const got = [];
    const stop = env.api.subscribe((m) => got.push(m));
    assert.eq((await env.all("all")).map((e) => e.guid).sort(), seen.map((i) => i.guid).sort(), "в очереди — только доступные");
    // У «Всех» счётчика нет (§7): права проверяет счётчик «Открытые» — только доступные открытые
    const open = await env.all("open");
    assert.ok(open.length && open.every((e) => seen.some((i) => i.guid === e.guid)), "в «Открытых» — только доступные");
    assert.eq((await env.ok("GET", "/operator/incidents/counters")).open, open.length, "счётчик «Открытые»");
    const other = hidden[0];
    assert.status(await env.call("GET", `/operator/incidents/${enc(other.guid)}`), 404, "NOT_FOUND", "карточка недоступного");
    assert.status(await env.call("GET", `/operator/incidents/${enc(other.guid)}/actions`), 404, "NOT_FOUND", "действия недоступного");
    assert.status(await env.act(other.guid, "claim", {}, "queue"), 404, "NOT_FOUND", "переход над недоступным");
    const all = await env.ok("POST", "/operator/incidents/selection", { mode: "all_in_filter", filter: "all" });
    assert.ok(all.incidentGuids.every((g) => seen.some((i) => i.guid === g)), "«Выбрать все» — только доступные");
    const bulk = await env.call("POST", "/operator/incidents/transitions/transfer/bulk", {
      incidentGuids: [seen.find((i) => i.state === "new").guid, other.guid],
      formValues: { targetId: "petrova", comment: "тест" },
      surface: "queue",
    });
    assert.ok(bulk.body.failed.some((f) => f.incidentGuid === other.guid && f.problem.code === "NOT_FOUND"), "массовое действие: недоступный — NOT_FOUND");
    const tree = await env.ok("GET", "/operator/reference/source-groups");
    const treeDevices = [];
    const walk = (nodes) => nodes.forEach((n) => (treeDevices.push(...n.devices.map((d) => d.guid)), walk(n.children)));
    walk(tree);
    assert.ok(tree.length > 0 && treeDevices.every((d) => allowed.has(d)), `дерево групп — только доступные устройства: ${tree.map((n) => n.name)}`);
    // Время идёт: недоступные новые эскалируются, но в поток о них ничего не приходит
    await env.advance(W.timers.find((x) => x.id === "reaction").overrides.find((o) => o.priority === TOP).sec + GRACE + 1);
    await new Promise((r) => setTimeout(r, 300));
    stop();
    assert.ok(got.length > 0, "события о доступных пришли");
    // Кроме потери доступа к моим: в наборе есть инциденты вне ТЦ, адресованные мне (BUG-24)
    assert.ok(got.every((m) => !m.incidentGuid || seen.some((i) => i.guid === m.incidentGuid) || (m.type === "incident.access_lost" && !m.incident)), "о недоступных событий нет");
  });

  test("Дежурная группа с доступом ко всем объектам — в адресатах передачи у любого инцидента; своей группы там нет (§8.1)", async () => {
    const env = await makeEnv();
    const office = (await env.all("open")).find((e) => e.state === "new" && siteOf(e) !== "Торговый центр");
    const options = actionOf(await env.card(office.guid), "transfer").fieldOptions.targetId.options;
    const group = options.find((o) => o.id === "grp-response");
    assert.ok(group && !group.disabled, `«Группа реагирования» в форме передачи ${office.number}: ${options.map((o) => o.id)}`);
    const listed = (await env.ok("GET", `/operator/transfer-targets?incidentGuid=${enc(office.guid)}`)).find((t) => t.id === "grp-response");
    assert.ok(listed && listed.kind === "duty_group" && listed.available, "в адресатах — дежурная группа, на месте есть кто принять");
    assert.ok(!options.some((o) => o.id === "grp-leads"), "своей группы «Старшие операторы» нет");
    assert.status(await env.act(office.guid, "transfer", { targetId: "grp-response", comment: "группе" }, "queue"), 200, null, "передать группе");
    const card = await env.card(office.guid);
    assert.eq([card.state, card.owner, card.assignmentGroup && card.assignmentGroup.id], ["pending_acceptance", null, "grp-response"], "ждёт принятия группой, владельца нет");
  });

  test("Передача только адресату с доступом (§8.1): Кузнецов и «Охрана ТЦ» видят только «Торговый центр»", async () => {
    const env = await makeEnv();
    const news = (await env.all("open")).filter((e) => e.state === "new");
    const mall = news.filter((e) => siteOf(e) === "Торговый центр");
    const elsewhere = news.filter((e) => siteOf(e) !== "Торговый центр");
    assert.ok(mall.length >= 1 && elsewhere.length >= 1, "есть новые и в ТЦ, и вне его");
    const targetsOf = async (inc) => (await env.ok("GET", `/operator/transfer-targets?incidentGuid=${enc(inc.guid)}`)).map((t) => t.id);
    const outside = await targetsOf(elsewhere[0]);
    assert.ok(!outside.includes("kuznetsov") && !outside.includes("grp-tc"), `вне ТЦ нет Кузнецова и «Охраны ТЦ»: ${outside}`);
    const inside = await targetsOf(mall[0]);
    assert.ok(inside.includes("kuznetsov") && inside.includes("grp-tc"), `в ТЦ они есть: ${inside}`);
    const options = actionOf(await env.card(elsewhere[0].guid), "transfer").fieldOptions.targetId.options.map((o) => o.id);
    assert.ok(!options.includes("kuznetsov") && !options.includes("grp-tc"), "и в форме передачи их нет");
    for (const target of ["kuznetsov", "grp-tc"]) {
      const res = await env.act(elsewhere[0].guid, "transfer", { targetId: target, comment: "тест" }, "queue");
      assert.status(res, 403, "TARGET_NO_ACCESS", `передача вне ТЦ: ${target}`);
      assert.eq(res.body.guard, "targetHasAccess", "какое условие не выполнено");
    }
    // Массовая передача: где у адресата нет доступа — в failed, остальное передаётся
    const bulk = await env.ok("POST", "/operator/incidents/transitions/transfer/bulk", {
      incidentGuids: [elsewhere[1] ? elsewhere[1].guid : elsewhere[0].guid, mall[0].guid],
      formValues: { targetId: "kuznetsov", comment: "тест" },
      surface: "queue",
    });
    assert.ok(bulk.succeeded.some((i) => i.guid === mall[0].guid), "инцидент ТЦ передан");
    assert.ok(bulk.failed.length === 1 && bulk.failed[0].problem.code === "TARGET_NO_ACCESS", `вне ТЦ — отказ: ${JSON.stringify(bulk.failed.map((f) => f.problem.code))}`);
  });

  test("Передача группе: достаточно доступа хотя бы у одного участника (§8.1)", async () => {
    // Своя копия набора: в «Охране ТЦ» ещё Гусев, у которого доступ ко всему
    const fixture = JSON.parse(JSON.stringify(window.IM_FIXTURE));
    fixture.people.dutyGroups.find((g) => g.id === "grp-tc").members.push("gusev");
    const api = (await standWith({ fixture })).api;
    const inc = (await api.get("/operator/incidents", { filter: "open", pageSize: 1000 })).items.find((e) => e.state === "new" && siteOf(e) !== "Торговый центр");
    const targets = (await api.get("/operator/transfer-targets", { incidentGuid: inc.guid })).map((t) => t.id);
    assert.ok(targets.includes("grp-tc") && !targets.includes("kuznetsov"), `группа есть, Кузнецова нет: ${targets}`);
    const res = await api.raw("POST", `/operator/incidents/${enc(inc.guid)}/transitions/transfer`, Object.assign({ formValues: { targetId: "grp-tc", comment: "тест" }, surface: "queue" }, IMTest.seenOf(inc)));
    assert.status(res, 200, null, "передача группе со смешанным доступом");
  });

  test("Потеря доступа (§5): у владельца или адресата нет доступа к объекту — инцидент в очереди; группе хватает одного участника", async () => {
    const env = await makeEnv();
    const open = await env.all("open");
    const hers = open.filter((e) => e.owner && e.owner.id === "petrova");
    assert.ok(hers.some((e) => siteOf(e) !== "Торговый центр"), "у Петровой есть инциденты вне ТЦ");
    // Инцидент ТЦ — Петровой: после смены роли он должен остаться у неё
    const mall = open.find((e) => e.state === "new" && siteOf(e) === "Торговый центр");
    assert.status(await env.act(mall.guid, "transfer", { targetId: "petrova", comment: "тест" }, "queue"), 200, null, "передать Петровой инцидент ТЦ");
    const res = await env.call("PUT", "/test/operators/petrova/roles", { roles: ["Оператор ТЦ"] });
    assert.status(res, 200, null, "сменить роли Петровой");
    for (const inc of hers.filter((e) => siteOf(e) !== "Торговый центр")) {
      assert.ok(res.body.fired.some((f) => f.incidentGuid === inc.guid && f.transitionId === "addressee_lost_access"), `${inc.number}: сработала потеря доступа`);
      const c = await env.card(inc.guid);
      assert.eq([c.state, c.owner, c.holdReasonId], ["new", null, null], `${inc.number}: снова новый, ничей`);
      assert.ok(c.journal.some((j) => /нет доступа к объекту/.test(jt(j))), `${inc.number}: запись в журнале`);
    }
    const kept = await env.card(mall.guid);
    assert.eq([kept.state, kept.owner && kept.owner.id], ["pending_acceptance", "petrova"], "инцидент ТЦ остался у Петровой");
    // Группе старших операторов хватает доступа у меня; без него — в очередь
    const forGroup = (await env.all("all")).find((e) => e.assignmentGroup && e.assignmentGroup.id === "grp-leads" && siteOf(e) !== "Торговый центр");
    assert.ok(!res.body.fired.some((f) => f.incidentGuid === forGroup.guid), "группе хватает доступа у одного участника");
    // Мой инцидент вне ТЦ: после смены моей роли он мне не виден — приходит только номер (BUG-24)
    const taken = (await env.all("open")).find((e) => e.state === "new" && siteOf(e) !== "Торговый центр");
    assert.status(await env.act(taken.guid, "claim", {}, "queue"), 200, null, "взять инцидент вне ТЦ");
    const notMine = (await env.all("open")).filter((e) => siteOf(e) !== "Торговый центр" && !(e.owner && e.owner.id === "me") && !(e.assignmentGroup && e.assignmentGroup.id === "grp-leads"));
    const got = [];
    const stop = env.api.subscribe((m) => got.push(m));
    // По сети поток подключается не сразу
    await new Promise((r) => setTimeout(r, 300));
    const mine = await env.call("PUT", "/test/operators/me/roles", { roles: ["Оператор ТЦ"] });
    assert.ok(mine.body.fired.some((f) => f.incidentGuid === forGroup.guid && f.transitionId === "addressee_lost_access"), "в группе доступа нет ни у кого — в очередь");
    for (let i = 0; i < 30 && got.filter((m) => m.type === "incident.access_lost").length < 2; i++) await new Promise((r) => setTimeout(r, 100));
    await new Promise((r) => setTimeout(r, 300));
    stop();
    for (const inc of [taken, forGroup]) {
      const about = got.filter((m) => m.incidentGuid === inc.guid);
      assert.eq(about.map((m) => m.type), ["incident.access_lost"], `${inc.number}: о нём — одно событие`);
      assert.eq([about[0].incident, about[0].payload], [null, { number: inc.number }], `${inc.number}: только номер`);
    }
    assert.ok(notMine.length && !got.some((m) => notMine.some((e) => e.guid === m.incidentGuid)), "о чужих и ничьих, ставших недоступными, — ничего");
  });

  test("Дежурная группа — по ролям и отдельным людям (§8.1); человек в нескольких группах — при выходе первая по порядку", async () => {
    const env = await makeEnv();
    assert.eq((await env.session()).operator.dutyGroupGuids, ["grp-leads"], "я в группе старших операторов — как отдельный участник");
    const elsewhere = (await env.all("open")).find((e) => e.state === "new" && siteOf(e) !== "Торговый центр");
    const target = async (id) => (await env.ok("GET", `/operator/transfer-targets?incidentGuid=${enc(elsewhere.guid)}`)).find((t) => t.id === id);
    assert.ok(!(await target("grp-tc")), "вне ТЦ «Охраны ТЦ» нет: у её участников нет доступа");
    // Группа на месте, если на месте хотя бы один участник: в «Охране ТЦ» пока только Кузнецов, он «Вышел»
    const mall = (await env.all("open")).find((e) => e.state === "new" && siteOf(e) === "Торговый центр");
    const tcBefore = (await env.ok("GET", `/operator/transfer-targets?incidentGuid=${enc(mall.guid)}`)).find((t) => t.id === "grp-tc");
    assert.eq([tcBefore.name, tcBefore.available], ["Охрана ТЦ", false], "у группы название; на месте никого");
    // Гусеву — роль «Оператор ТЦ»: он входит в «Охрану ТЦ» по роли, и у группы появляется доступ
    assert.status(await env.call("PUT", "/test/operators/gusev/roles", { roles: ["Оператор", "Оператор ТЦ"] }), 200, null, "роли Гусева");
    const tc = await target("grp-tc");
    assert.ok(tc && tc.memberIds.includes("gusev") && tc.memberIds.includes("kuznetsov"), `состав по роли: ${tc && tc.memberIds}`);
    assert.eq(tc.available, true, "Гусев на месте — и группа на месте");
    // Мне — тоже «Оператор ТЦ»: я в двух группах, первая по порядку — группа старших операторов
    assert.status(await env.call("PUT", "/test/operators/me/roles", { roles: ["Оператор", "Оператор ТЦ"] }), 200, null, "мои роли");
    assert.eq((await env.session()).operator.dutyGroupGuids, ["grp-leads", "grp-tc"], "я в двух группах, по порядку");
    const personal = await env.guidOf("INC-1843");
    assert.status(await env.call("PUT", "/operator/session/agent-state", { agentState: "offline" }), 200, null, "выйти");
    const after = await env.card(personal);
    assert.eq(after.assignmentGroup && after.assignmentGroup.id, "grp-leads", "INC-1843 ушёл в первую по порядку группу");
  });

  test("Адресат не на месте — почему: «перерыв: Обед», вне МИ — «оффлайн», у группы — «никого нет на месте» (§8.1)", async () => {
    const env = await makeEnv();
    const open = await env.all("open");
    const labels = async (inc) =>
      Object.fromEntries((await env.ok("GET", `/operator/transfer-targets?incidentGuid=${enc(inc.guid)}`)).map((t) => [t.id, [t.available, t.availabilityLabel]]));
    const office = await labels(open.find((e) => e.state === "new" && siteOf(e) !== "Торговый центр"));
    assert.eq(office.orlova, [false, "перерыв: Обед"], "Орлова на обеде");
    assert.eq(office.sidorov, [true, null], "Сидоров на месте — без подписи");
    const mall = await labels(open.find((e) => e.state === "new" && siteOf(e) === "Торговый центр"));
    assert.eq(mall.kuznetsov, [false, "оффлайн"], "Кузнецов вне МИ");
    assert.eq(mall["grp-tc"], [false, "никого нет на месте"], "в «Охране ТЦ» никого");
  });

  test("Порядок дежурных групп задаёт администратор: при обратном порядке — в «Охрану ТЦ» (§8.1)", async () => {
    const fixture = JSON.parse(JSON.stringify(window.IM_FIXTURE));
    fixture.people.dutyGroups.reverse();
    fixture.people.operators.find((o) => o.id === ME).roles.push("Оператор ТЦ");
    const api = (await standWith({ fixture })).api;
    const guid = fixture.incidents.find((i) => i.number === "INC-1843").guid;
    await api.raw("PUT", "/operator/session/agent-state", { agentState: "offline" });
    const card = await api.get(`/operator/incidents/${enc(guid)}`);
    assert.eq(card.assignmentGroup && card.assignmentGroup.id, "grp-tc", "первая по порядку — теперь «Охрана ТЦ»");
  });

  /* ===== Эмуляция коллег во встроенном сервере (§17) ===== */

  test("Коллеги действуют через переходы машины: взять, передать мне, потеря связи и возврат в очередь (§12.3)", async () => {
    if (IMTest.external) return "пропущено: эмуляция коллег есть только во встроенном сервере";
    // Лимит активных 1: проверяем, что у каждого коллеги он свой
    const server = IMServer.create({
      workflow: Object.assign({}, W, { limits: Object.assign({}, W.limits, { maxActive: 1 }) }),
      fixture: window.IM_FIXTURE,
      colleagues: window.IM_COLLEAGUES,
      autoTick: false,
      testSupport: true,
    });
    const api = IMApi.create({ server });
    await api.raw("POST", "/test/reset", { fixture: "demo" });
    const sim = window.IM_COLLEAGUES.SIM;
    const before = new Map((await api.get("/operator/incidents", { filter: "all", pageSize: 1000 })).items.map((e) => [e.guid, e]));
    for (let i = 0; i <= sim.dropSec; i++) server.simulateSecond();
    const cards = await Promise.all([...before.keys()].map((id) => api.get(`/operator/incidents/${enc(id)}`)));
    const colleagues = new Set(sim.colleagues);
    const entry = (c, template) => c.journal.find((j) => j.templateKey === template);

    // Взятые коллегами: были новыми, теперь в работе у коллеги, в журнале — переход «Взять» от его имени
    const taken = cards.filter((c) => before.get(c.guid).state === "new" && entry(c, "workflow.journal.claim"));
    assert.ok(taken.length > 0, "коллеги ничего не взяли");
    taken.forEach((c) => assert.ok(colleagues.has(entry(c, "workflow.journal.claim").actor.id), `${c.guid}: взял не коллега`));
    // Лимит активных — у каждого коллеги свой (§10.2)
    const active = {};
    cards.filter((c) => c.state === "in_progress" && c.owner && colleagues.has(c.owner.id)).forEach((c) => {
      active[c.owner.id] = (active[c.owner.id] || 0) + 1;
    });
    Object.entries(active).forEach(([who, n]) => assert.ok(n <= 1, `у ${who} в работе ${n} > 1`));

    // Передача мне: переход «Передать» от имени коллеги — ожидает моего принятия
    const handed = cards.filter((c) => c.state === "pending_acceptance" && c.ownership === "target" && before.get(c.guid).state === "in_progress");
    assert.eq(handed.length, 1, "передано мне коллегой");
    const transfer = handed[0].journal[handed[0].journal.length - 1];
    assert.ok(transfer.templateKey === "workflow.journal.transfer" && colleagues.has(transfer.actor.id), `запись о передаче: ${transfer.templateKey}`);

    // Потеря связи: системный переход машины откладывает инциденты именно этого коллеги
    const dropped = cards.filter((c) => c.state === "on_hold" && c.holdReasonId === "no_link");
    assert.ok(dropped.length > 0, "никто не отложен из-за потери связи");
    // Чей был инцидент: владелец до эмуляции, а взятый за время эмуляции — тот, кто взял
    const ownerOf = (c) => (before.get(c.guid).owner && before.get(c.guid).owner.id) || (entry(c, "workflow.journal.claim") || { actor: {} }).actor.id;
    const lost = new Set(dropped.map(ownerOf).filter(Boolean));
    assert.eq(lost.size, 1, "связь потерял один коллега");
    cards
      .filter((c) => c.state === "in_progress" && c.owner && !lost.has(c.owner.id))
      .forEach((c) => assert.ok(c.holdReasonId !== "no_link", "у остальных инциденты в работе"));

    // Через idle_release молчания — снова в очереди, ничьи (system_release_idle)
    await api.raw("POST", "/test/clock", { advanceSec: W.session.idleReleaseSec });
    server.simulateSecond();
    for (const c of dropped) {
      const now = await api.get(`/operator/incidents/${enc(c.guid)}`);
      assert.eq([now.state, now.owner], ["new", null], `${c.guid} после долгого молчания`);
    }
    return `взято ${taken.length}, передано мне 1, отложено без связи ${dropped.length}`;
  });

  /* ===== Ошибки и поток событий ===== */

  test("Неизвестный инцидент и маршрут — 404 с кодом NOT_FOUND", async () => {
    const env = await makeEnv();
    assert.status(await env.call("GET", `/operator/incidents/${UNKNOWN}`), 404, "NOT_FOUND");
    assert.status(await env.act(UNKNOWN, "claim"), 404, "NOT_FOUND");
    assert.status(await env.call("GET", "/operator/nothing"), 404, "NOT_FOUND");
  });

  test("Поток событий: workflow.schema_published — стенд сменил схему, клиент её перечитывает (§14.10, BUG-34)", async () => {
    const env = await makeEnv();
    const got = [];
    const stop = env.api.subscribe((m) => got.push(m));
    // По сети поток подключается не сразу
    await new Promise((r) => setTimeout(r, 300));
    const published = async () => {
      await new Promise((r) => setTimeout(r, 300));
      return got.splice(0).filter((m) => m.type === "workflow.schema_published");
    };
    await makeEnv({ workflowPatch: { queueSort: { operatorMayChange: false } } });
    const first = await published();
    assert.eq(first.length, 1, "схему подменили — одно событие");
    assert.eq([first[0].incidentGuid, first[0].payload.schemaVersion], [null, W.schema.version], "не об инциденте, версия схемы");
    assert.eq((await env.api.get("/operator/workflow/active")).queueSort.operatorMayChange, false, "схема — уже новая");
    await makeEnv();
    assert.eq((await published()).length, 1, "вернули исходную — снова событие");
    await makeEnv();
    assert.eq((await published()).length, 0, "схема та же — события нет");
    stop();
  });

  test("Форма действия на выборке — варианты, которые подходят каждому отмеченному (§11, ARCH-08 в14)", async () => {
    const env = await makeEnv();
    const foreign = await env.guidOf("INC-1846");
    const fresh = (await env.all("open")).find((e) => e.state === "new");
    const alone = actionOf(await env.card(fresh.guid), "transfer").fieldOptions.targetId.options.map((o) => o.id);
    assert.ok(alone.includes("petrova"), "новому можно передать Петровой");
    const sel = await env.ok("POST", "/operator/incidents/selection", { mode: "explicit", incidentGuids: [fresh.guid, foreign] });
    const transfer = sel.actions.find((a) => a.id === "transfer");
    assert.ok(transfer && transfer.enabled, "«Передать» на выборке доступна");
    const ids = transfer.fieldOptions.targetId.options.map((o) => o.id);
    assert.ok(ids.length && !ids.includes("petrova"), `INC-1846 у Петровой — её нет среди адресатов выборки: ${ids.join(", ")}`);
    assert.ok(transfer.fieldRules && transfer.fieldRules.targetId, "правила полей — тоже");
  });

  test("Версия схемы в инциденте и в сессии — из машины (schema.version, §14.6)", async () => {
    const env = await makeEnv();
    const active = await env.ok("GET", "/operator/workflow/active");
    const inc = (await env.all("open"))[0];
    assert.eq([inc.schemaVersion, (await env.session()).workflowSchemaVersion], [active.schema.version, active.schema.version], "версия");
  });

  test("Адресат — от сервера: в строке и карточке addressee, в событии о переходе — addressedToMe (§8.1, ARCH-08.1)", async () => {
    const env = await makeEnv();
    const got = [];
    const stop = env.api.subscribe((m) => got.push(m));
    const inc = await newFire(env);
    assert.eq(inc.addressee, null, "новый — адресата нет");
    await env.act(inc.guid, "claim", {}, "queue");
    assert.eq((await env.card(inc.guid)).addressee.id, ME, "взял — адресат я");
    await env.act(inc.guid, "transfer", { targetId: "petrova", comment: "тест" }, "card");
    assert.eq((await env.card(inc.guid)).addressee.id, "petrova", "передал — адресат Петрова");
    await new Promise((r) => setTimeout(r, 300));
    stop();
    const ev = (id) => got.find((m) => m.type === "incident.transitioned" && m.incidentGuid === inc.guid && m.payload.transitionId === id);
    assert.eq([ev("claim").payload.addressedToMe, ev("transfer").payload.addressedToMe], [true, false], "«адресовано мне»: после «Взять» — да, после «Передать» Петровой — нет");
  });

  test("Поток событий: автоэскалация — incident.transitioned по таймеру, было → стало и адресат; id: сообщения — его id (§9, RULE-60)", async () => {
    const env = await makeEnv();
    const got = [];
    const stop = env.api.subscribe((m, meta) => got.push({ m, meta }));
    const inc = await newFire(env);
    await env.advance(W.timers.find((x) => x.id === "reaction").overrides.find((o) => o.priority === TOP).sec + GRACE + 1);
    await new Promise((r) => setTimeout(r, 300));
    stop();
    const found = got.find(({ m }) => m.type === "incident.transitioned" && m.incidentGuid === inc.guid && m.payload.transitionId === "auto_escalate");
    assert.ok(found, `событие пришло: ${got.map(({ m }) => m.type).join(", ")}`);
    const p = found.m.payload;
    assert.eq([p.trigger, p.state.from, p.state.to], ["timer", "new", "pending_acceptance"], "по таймеру: новое → ожидает принятия");
    assert.eq(p.addressee.id, W.escalation.levels[0].target, "адресат в событии");
    const me = (await env.session()).operator;
    assert.eq(p.addressedToMe, p.addressee.id === me.guid || me.dutyGroupGuids.includes(p.addressee.id), "«адресовано мне» — мне или моей дежурной группе");
    // Сообщение SSE: id: совпадает с id в data — по нему переподключение с Last-Event-ID
    got.forEach(({ m, meta }) => assert.eq(meta && meta.lastEventId, m.id, `id: сообщения ${m.type}`));
    assert.eq(new Set(got.map(({ m }) => m.id)).size, got.length, "id сообщений не повторяются");
  });

  test("Поток событий: обрыв и переподключение по Last-Event-ID — пропущенное досылается; такого id нет — первым stream.reset (BUG-102)", async () => {
    if (!IMTest.baseUrl) return "только по сети — петля или бэкенд: встроенный поток не рвётся";
    // Подключиться к потоку (с Last-Event-ID или без), выполнить действие и прочитать n сообщений; потом — обрыв
    async function read(lastId, n, action) {
      const stop = new AbortController();
      const res = await fetch(`${IMTest.baseUrl}/operator/stream`, { headers: lastId ? { "Last-Event-ID": lastId } : {}, credentials: "include", signal: stop.signal });
      const reader = res.body.getReader();
      const text = new TextDecoder();
      const got = [];
      let buf = "";
      if (action) await action();
      const deadline = Date.now() + 5000;
      while (got.length < n && Date.now() < deadline) {
        const r = await Promise.race([reader.read(), new Promise((ok) => setTimeout(() => ok({ late: true }), deadline - Date.now()))]);
        if (r.late || r.done) break;
        buf += text.decode(r.value, { stream: true });
        for (let i; (i = buf.indexOf("\n\n")) >= 0; buf = buf.slice(i + 2)) {
          const data = buf.slice(0, i).split("\n").find((l) => l.startsWith("data: "));
          if (data) got.push(JSON.parse(data.slice(6)));
        }
      }
      stop.abort();
      return got;
    }
    const env = await makeEnv();
    const inc = await newFire(env);
    const [claimed] = await read(null, 1, async () => assert.status(await env.act(inc.guid, "claim", {}, "queue"), 200, null, "взять"));
    assert.ok(claimed && claimed.payload.transitionId === "claim", `в потоке — «Взять»: ${JSON.stringify(claimed && claimed.type)}`);
    // Поток оборван — тем временем «Отложить»; переподключение с id последнего полученного досылает его
    assert.status(await env.act(inc.guid, "hold", { reasonId: "third_party", comment: "тест" }), 200, null, "отложить без потока");
    const [missed] = await read(claimed.id, 1);
    assert.eq([missed && missed.type, missed && missed.payload.transitionId], ["incident.transitioned", "hold"], "дослано пропущенное «Отложить»");
    // Такого id в истории нет — история потеряна: первым stream.reset
    const [reset] = await read("0", 1);
    assert.eq(reset && reset.type, "stream.reset", "id нет в истории — stream.reset");
  });

  /* ===== Этап 5б: объединение, сбой вычисления, не-guid, отсоединение (решения 49, 95, 104) ===== */

  test("объединение через маршрут одного инцидента — 404 unknown_action", async () => {
    const env = await makeEnv();
    const [one, two] = (await env.all("open")).filter((e) => e.state === "new" && e.eventType.id === "fire").map((e) => e.guid);
    const before = await env.card(one);
    const merge = W.transitions.find((t) => t.bulk && t.bulk.mode === "merge").id;
    const res = await env.act(one, merge, { primaryId: two }, "queue");
    assert.status(res, 404, "NOT_FOUND", "переход объединения на маршруте одного инцидента");
    assert.eq(res.body.messageKey, "workflow.error.unknown_action", "для этого маршрута такого действия нет");
    const after = await env.card(one);
    assert.eq([after.state, after.linkedTo, after.version], [before.state, before.linkedTo, before.version], "ничего не изменилось");
  });

  // Падает при вычислении: первый элемент пустого списка
  const FAILS = "incidentById(incident.id + '-нет')[0].number != ''";
  const internalError = (res, where) => {
    assert.status(res, 500, "INTERNAL_ERROR", where);
    // Текст ошибки в тело не попадает: контракт, Problem.code
    assert.eq([res.body.messageKey, res.body.messageVars], ["workflow.error.transition_failed", { error: "internal error" }], `${where}: тело`);
  };
  // Машина, где условие перехода падает при вычислении, когда верно when; без when — всегда
  const withFailingGuard = (transitionId, when) => {
    const workflow = JSON.parse(JSON.stringify(W));
    const guards = workflow.registries.guards;
    const expr = when ? `!(${when}) || ${FAILS}` : FAILS;
    guards.push(Object.assign({}, guards.find((g) => g.fn === "primaryEditable"), { fn: "failsToCompute", expr }));
    workflow.transitions.find((t) => t.id === transitionId).guards.unshift({ fn: "failsToCompute" });
    return workflow;
  };
  const failedLine = (body, guid) => (body.failed || []).find((f) => f.incidentGuid === guid);
  const inJournal = async (env, guid, key) => (await env.ok("GET", `/operator/incidents/${enc(guid)}/journal`)).items.filter((j) => j.templateKey === key).length;

  test("сбой вычисления условия — 500 INTERNAL_ERROR", async () => {
    const news = (await (await makeEnv()).all("open")).filter((e) => e.state === "new").slice(0, 3);
    assert.eq(news.length, 3, "три новых");
    const [one, broken, two] = news;
    const form = { targetId: "sidorov", comment: "тест" };
    const env = await standWith({ workflow: withFailingGuard("transfer", `incident.number == '${broken.number}'`) });

    // Один инцидент: ошибка сервера, а не «условие не выполнено» и не обрыв запроса (CEL.md, PROC-44 в3)
    internalError(await env.act(broken.guid, "transfer", form, "queue", undefined, { state: broken.state, addressee: (broken.addressee && broken.addressee.id) || "", journalSeen: broken.journalSeq }), "маршрут перехода");
    internalError(await env.call("GET", `/operator/incidents/${enc(broken.guid)}/actions`), "/actions");

    // Выборка: строка в failed, остальные выполняются, ответ целый — как runSelection сервера
    const bulk = await env.call("POST", "/operator/incidents/transitions/transfer/bulk", { incidentGuids: [one, broken, two].map((e) => e.guid), formValues: form });
    assert.status(bulk, 200, null, "массовый маршрут");
    assert.eq(bulk.body.succeeded.map((e) => e.guid), [one.guid, two.guid], "другие выполнены");
    assert.eq(bulk.body.failed.length, 1, "в failed одна строка");
    const line = failedLine(bulk.body, broken.guid);
    assert.eq([line.problem.code, line.problem.messageKey, line.problem.messageVars], ["INTERNAL_ERROR", "workflow.error.transition_failed", { error: "internal error" }], "строка failed");
    assert.eq(await inJournal(env, broken.guid, "workflow.journal.transfer"), 0, "упавший не передан");
    for (const e of [one, two]) assert.eq((await env.card(e.guid)).transferCount, 1, `${e.number} передан`);

    // «Отсоединить все»: всё или ничего
    const links = await standWith({ workflow: withFailingGuard("detach") });
    const fires = (await links.all("open")).filter((e) => e.state === "new" && e.eventType.id === "fire").slice(0, 2).map((e) => e.guid);
    const lead = (await links.ok("POST", "/operator/incidents/merge", { incidentGuids: fires })).incident.guid;
    internalError(await links.call("DELETE", `/operator/incidents/${enc(lead)}/linked`), "«Отсоединить все»");
    assert.eq((await links.card(lead)).linkedCount, 1, "связь на месте");
  });

  test("сбой вычисления условия после фиксации — выполненный в failed, ответ целый", async () => {
    const [first, second] = (await (await makeEnv()).all("open")).filter((e) => e.state === "new" && siteOf(e) === "Главный офис");
    // Условие действия, которое появляется после передачи. У первого оно падает, только когда передан и второй: оба
    // перехода выполнены и поток прошёл, падает сборка строки ответа
    const after = W.transitions.find((t) => t.trigger === "manual" && t.from.includes("pending_acceptance") && !t.from.includes("new") && t.ui.surface.includes("queue"));
    const when = `incident.number == '${first.number}' && incidentById('${second.guid}')[0].state == 'pending_acceptance'`;
    const env = await standWith({ workflow: withFailingGuard(after.id, when) });
    const res = await env.call("POST", "/operator/incidents/transitions/transfer/bulk", { incidentGuids: [first.guid, second.guid], formValues: { targetId: "sidorov", comment: "тест" } });
    assert.status(res, 200, null, "ответ не потерян");
    assert.eq(res.body.succeeded.map((e) => e.guid), [second.guid], "в succeeded — тот, чья строка собрана");
    assert.eq(failedLine(res.body, first.guid).problem.code, "INTERNAL_ERROR", "строка в failed");
    assert.eq(await inJournal(env, first.guid, "workflow.journal.transfer"), 1, "переход выполнен");
  });

  test("повтор после 500 с тем же ключом выполняется заново", async () => {
    const workflow = JSON.parse(JSON.stringify(W));
    workflow.registries.effects.push({ fn: "failsOnWord", kind: "transactional", args: [], argTypes: {}, do: [{ if: `form.comment == 'сбой' && ${FAILS}`, then: [] }] });
    workflow.transitions.find((t) => t.id === "hold").effects.unshift({ kind: "transactional", fn: "failsOnWord" });
    const env = await standWith({ workflow });
    const inc = await newFire(env);
    assert.status(await env.act(inc.guid, "claim", {}, "queue"), 200, null, "взять");
    const send = async (comment) =>
      env.call("POST", `/operator/incidents/${enc(inc.guid)}/transitions/hold`, Object.assign({ formValues: { reasonId: "third_party", comment }, surface: "card", idempotencyKey: "after-500" }, IMTest.seenOf(await env.card(inc.guid))));
    internalError(await send("сбой"), "первый раз");
    assert.eq((await env.card(inc.guid)).state, "in_progress", "не выполнено");
    const retry = await send("тест");
    assert.status(retry, 200, null, "тот же ключ — запрос выполнен, а не прежний 500");
    assert.eq(retry.body.incident.state, "on_hold", "отложен");
    // Ответ 200 ключ тратит: третий раз — прежний ответ, второй записи нет
    assert.eq((await send("тест")).body, retry.body, "повтор — тот же ответ");
    assert.eq(await inJournal(env, inc.guid, "workflow.journal.hold"), 1, "одна запись");
  });

  test("сбой вычисления эффекта — 500 INTERNAL_ERROR", async () => {
    // Условие эффекта «снять связь» падает при вычислении: первый элемент пустого списка
    const workflow = JSON.parse(JSON.stringify(W));
    workflow.registries.effects.find((e) => e.fn === "clearLink").do[0].if = FAILS;
    const env = await standWith({ workflow });
    const fires = (await env.all("open")).filter((e) => e.state === "new" && e.eventType.id === "fire").slice(0, 2).map((e) => e.guid);
    const lead = (await env.ok("POST", "/operator/incidents/merge", { incidentGuids: fires })).incident.guid;
    const other = fires.find((g) => g !== lead);
    const before = await env.card(other);
    assert.eq(before.state, "linked", "привязан");
    internalError(await env.act(other, "detach", {}, "card"), "маршрут перехода");
    internalError(await env.call("DELETE", `/operator/incidents/${enc(lead)}/linked`), "«Отсоединить все»");
    const after = await env.card(other);
    assert.eq([after.state, after.linkedTo, after.version], [before.state, before.linkedTo, before.version], "ничего не изменилось");

    // Объединение: эффект, который переносит привязанных, падает — ни одной правки, 500, а не отказ выборки
    const broken = JSON.parse(JSON.stringify(W));
    broken.registries.effects.find((e) => e.fn === "relinkToPrimary").do.find((d) => d.if).if = FAILS;
    const merging = await standWith({ workflow: broken });
    const pair = (await merging.all("open")).filter((e) => e.state === "new" && e.eventType.id === "fire").slice(0, 2).map((e) => e.guid);
    internalError(await merging.call("POST", "/operator/incidents/merge", { incidentGuids: pair }), "объединение");
    for (const g of pair) assert.eq((await merging.card(g)).state, "new", "ничего не изменилось");
  });

  test("массовый маршрут: не-guid — 400 до расхода ключа", async () => {
    const env = await makeEnv();
    const two = (await env.all("open")).filter((e) => e.state === "new" && siteOf(e) === "Главный офис").slice(0, 2).map((e) => e.guid);
    assert.eq(two.length, 2, "два новых в офисе");
    const url = "/operator/incidents/transitions/transfer/bulk";
    const body = (incidentGuids) => ({ incidentGuids, formValues: { targetId: "sidorov", comment: "тест" }, idempotencyKey: "not-a-guid-once" });
    const bad = await env.call("POST", url, body([two[0], "not-a-guid"]));
    assert.status(bad, 400, "BAD_REQUEST", "строка не-guid");
    assert.eq(bad.body.messageKey, "workflow.error.bad_request", "текст");
    assert.eq((await env.card(two[0])).transferCount, 0, "запрос не выполнен, даже для верного guid");
    // Ключ не потрачен: тот же ключ с верным списком выполняется, а не получает прежний 400
    const good = await env.call("POST", url, body(two));
    assert.eq([good.status, good.body.succeeded && good.body.succeeded.length], [200, 2], "тот же ключ — обе переданы");
  });

  test("DELETE linked при невидимом основном — 200, карточка отсоединённого", async () => {
    const mergedInOffice = async () => {
      const env = await makeEnv();
      const [mall, office] = await Promise.all(["INC-1847", "INC-1838"].map((n) => env.guidOf(n)));
      assert.status(await env.act(office, "claim", {}, "queue"), 200, null, "основной — в офисе");
      assert.status(await env.call("POST", "/operator/incidents/merge", { incidentGuids: [office, mall] }), 200, null, "привязанный — в ТЦ");
      return { env, mall, office };
    };
    const onlyMall = async ({ env, mall, office }) => {
      assert.status(await env.call("PUT", `/test/operators/${ME}/roles`, { roles: ["Оператор ТЦ"] }), 200, null, "роль только на ТЦ");
      assert.status(await env.call("GET", `/operator/incidents/${enc(office)}`), 404, "NOT_FOUND", "основной не виден");
      assert.eq((await env.card(mall)).state, "linked", "привязанный виден и привязан");
    };

    // Основной ничей: отсоединить может любой, и тот, кто основного не видит
    const free = await mergedInOffice();
    assert.status(await free.env.act(free.office, "release", { comment: "тест" }, "card"), 200, null, "основной — в очередь");
    await onlyMall(free);
    const res = await free.env.call("DELETE", `/operator/incidents/${enc(free.office)}/linked/${enc(free.mall)}`);
    assert.status(res, 200, null, "отсоединить");
    assert.eq([res.body.guid, res.body.state, res.body.linkedTo], [free.mall, "new", null], "в ответе — карточка отсоединённого");

    // Основной ведёт другой: отказ primaryEditable, в теле нет ничего об основном
    const taken = await mergedInOffice();
    const number = (await taken.env.card(taken.office)).number;
    assert.status(await taken.env.act(taken.office, "transfer", { targetId: "sidorov", comment: "тест" }, "card"), 200, null, "основной передан");
    await onlyMall(taken);
    const refused = await taken.env.call("DELETE", `/operator/incidents/${enc(taken.office)}/linked/${enc(taken.mall)}`);
    assert.status(refused, 403, null, "основной ведёт другой");
    assert.eq(refused.body.guard, "primaryEditable", "отказ — условие машины");
    const text = JSON.stringify(refused.body);
    assert.ok(!text.includes(taken.office) && !text.includes(number), `в отказе нет основного: ${text}`);
    assert.eq((await taken.env.card(taken.mall)).state, "linked", "не отсоединён");
    // Не привязан к этому основному — 404, как и прежде
    assert.status(await taken.env.call("DELETE", `/operator/incidents/${enc(UNKNOWN)}/linked/${enc(taken.mall)}`), 404, "NOT_FOUND", "другой основной");
  });

  /* ===== Этап 6: ключ повтора, ответ после системных переходов, сбой планировщика, порядок такта (решение 212) ===== */

  test("ключ повтора помнит 4xx: второй запрос — тот же 409, переход не выполнен", async () => {
    const env = await makeEnv();
    // INC-1846 в работе у Петровой: «Взять» из этого состояния нельзя
    const foreign = await env.guidOf("INC-1846");
    const journal = async () => (await env.ok("GET", `/operator/incidents/${enc(foreign)}/journal`)).items.length;
    const before = await journal();
    const send = async () =>
      env.call("POST", `/operator/incidents/${enc(foreign)}/transitions/claim`, Object.assign({ formValues: {}, surface: "queue", idempotencyKey: "claim-foreign-once" }, IMTest.seenOf(await env.card(foreign))));
    const first = await send();
    assert.status(first, 409, null, "первый раз");
    const again = await send();
    assert.status(again, 409, null, "второй раз с тем же ключом");
    assert.eq(again.body, first.body, "повтор — тот же ответ");
    assert.eq(await journal(), before, "журнал не вырос");
    assert.eq((await env.card(foreign)).owner.id, "petrova", "инцидент у Петровой");
  });

  test("ответ после системного перехода — инцидент уже после него (ARCH-10)", async () => {
    const env = await makeEnv();
    const mall = (await env.all("open")).find((e) => e.state === "new" && siteOf(e) === "Торговый центр");
    // Кузнецов в наборе вышел: после передачи ему срабатывает addressee_signed_out_* — в том же запросе
    const res = await env.act(mall.guid, "transfer", { targetId: "kuznetsov", comment: "тест" }, "queue");
    assert.status(res, 200, null, "передать вышедшему");
    const r = res.body.incident;
    assert.eq(r.owner, null, "в ответе адресата-человека уже нет");
    const c = await env.card(mall.guid);
    assert.ok(c.journal.some((j) => /^workflow\.journal\.addressee_signed_out_/.test(j.templateKey)), "сработал addressee_signed_out_*");
    assert.eq([r.state, r.owner, r.assignmentGroup && r.assignmentGroup.id], [c.state, c.owner, c.assignmentGroup && c.assignmentGroup.id], "ответ — как карточка после системного перехода");
  });

  test("объединение уже связанных — 422", async () => {
    const env = await makeEnv();
    const fires = (await env.all("open")).filter((e) => e.state === "new" && e.eventType.id === "fire").slice(0, 2).map((e) => e.guid);
    assert.status(await env.call("POST", "/operator/incidents/merge", { incidentGuids: fires }), 200, null, "первое объединение");
    const res = await env.call("POST", "/operator/incidents/merge", { incidentGuids: fires });
    assert.status(res, 422, null, "второй раз — те же инциденты, без expected");
    const b = res.body || {};
    assert.ok(typeof b.code === "string" && typeof b.message === "string" && typeof b.messageKey === "string", `тело — Problem: ${JSON.stringify(b)}`);
  });

  // Встроенный сервер, у которого такт планировщика оператора стенда (engine.tick) подменён: бросает сбой вычисления,
  // пока fails(события сервера) истинно. Подмена ставится на исполнитель, созданный при сбросе стенда
  async function standWithBrokenTick(fails) {
    const create = IMEngine.create;
    IMEngine.create = (ctx) => {
      const engine = create(ctx);
      if (ctx.me === ME) {
        const tick = engine.tick;
        engine.tick = (o) => {
          if (fails(ctx.events())) throw Object.assign(new Error("сбой такта (подмена в тесте)"), { name: "EvaluationError" });
          return tick(o);
        };
      }
      return engine;
    };
    try {
      const server = IMServer.create({ workflow: W, fixture: window.IM_FIXTURE, strings: window.IM_STRINGS, colleagues: false, autoTick: false, testSupport: true });
      const api = IMApi.create({ server });
      assert.status(await api.raw("POST", "/test/reset", { fixture: "demo" }), 200, null, "сброс стенда");
      return api;
    } finally {
      IMEngine.create = create;
    }
  }
  const actWithKey = async (api, guid, transition, formValues, key) => {
    const seen = IMTest.seenOf((await api.raw("GET", `/operator/incidents/${enc(guid)}`)).body);
    return api.raw("POST", `/operator/incidents/${enc(guid)}/transitions/${enc(transition)}`, Object.assign({ formValues, surface: "card", idempotencyKey: key }, seen));
  };
  const freshFire = async (api) => (await api.get("/operator/incidents", { filter: "open", pageSize: 1000 })).items.find((e) => e.state === "new" && e.eventType.id === "fire");

  test("сбой планировщика после фиксации — ответ остаётся 200 и запоминается", async () => {
    if (IMTest.external) return "пропущено: подмена такта есть только во встроенном сервере";
    let guid = null;
    // Бросает, только когда инцидент уже отложен — то есть после маршрута «Отложить»
    const api = await standWithBrokenTick((events) => events.some((e) => e.id === guid && e.state === "on_hold"));
    guid = (await freshFire(api)).guid;
    assert.status(await actWithKey(api, guid, "claim", {}, "claim-before-broken"), 200, null, "взять");
    const form = { reasonId: "third_party", comment: "тест" };
    const first = await actWithKey(api, guid, "hold", form, "hold-broken-after");
    assert.status(first, 200, null, "действие зафиксировано — ответ не 500");
    assert.eq(first.body.incident.state, "on_hold", "в ответе — отложен");
    const version = (await api.get(`/operator/incidents/${enc(guid)}`)).version;
    const again = await actWithKey(api, guid, "hold", form, "hold-broken-after");
    assert.status(again, 200, null, "повтор с тем же ключом");
    assert.eq(again.body, first.body, "повтор — прежний ответ");
    const card = await api.get(`/operator/incidents/${enc(guid)}`);
    assert.eq(card.version, version, "второй раз не выполнено");
    assert.eq(card.journal.filter((j) => j.templateKey === "workflow.journal.hold").length, 1, "одна запись «Отложить»");
  });

  test("сбой догона до маршрута — 500, ключ не потрачен", async () => {
    if (IMTest.external) return "пропущено: подмена такта есть только во встроенном сервере";
    let broken = true;
    const api = await standWithBrokenTick(() => broken);
    const guid = (await freshFire(api)).guid;
    internalError(await actWithKey(api, guid, "claim", {}, "claim-catchup-broken"), "догон до маршрута");
    assert.eq((await api.get(`/operator/incidents/${enc(guid)}`)).state, "new", "ничего не сделано");
    broken = false;
    const retry = await actWithKey(api, guid, "claim", {}, "claim-catchup-broken");
    assert.status(retry, 200, null, "подмена снята — тот же ключ выполняет действие");
    assert.eq(retry.body.incident.state, "in_progress", "взят");
  });

  // Номер инцидента — число из INC-N
  const numberOf = (card) => Number(String(card.number).replace(/\D/g, ""));
  const dueOf = (card) => Date.parse(card.timer.dueAt);

  test("равные дедлайны — первым меньший номер", async () => {
    const env = await makeEnv();
    // Два новых подряд: часы стоят — дедлайн реакции один; новый инцидент встаёт в начало списка
    const a = (await env.ok("POST", "/test/incidents", fireAt(S5))).guid;
    const b = (await env.ok("POST", "/test/incidents", fireAt(S5))).guid;
    const [ca, cb] = [await env.card(a), await env.card(b)];
    assert.eq(dueOf(ca), dueOf(cb), "один дедлайн реакции");
    assert.ok(numberOf(ca) < numberOf(cb), `номера по порядку создания: ${ca.number}, ${cb.number}`);
    const fired = (await env.advance(Math.ceil((dueOf(ca) - env.now) / 1000) + GRACE + 1)).filter((f) => f.incidentGuid === a || f.incidentGuid === b);
    assert.eq(fired.map((f) => [f.incidentGuid === a ? ca.number : cb.number, f.transitionId]), [[ca.number, "auto_escalate"], [cb.number, "auto_escalate"]], "по номеру по возрастанию");
  });

  test("такт в общем порядке по людям", async () => {
    // Петрова — первый уровень эскалации — вышла: эскалированный ей инцидент сразу уходит дальше её системным
    // переходом (addressee_signed_out_*, scope: incidents_owned_by_agent). Её переход у A наступает в момент
    // эскалации A — раньше эскалации B, которую выполняет такт оператора стенда
    const people = JSON.parse(JSON.stringify(window.IM_FIXTURE.people));
    people.operators.find((o) => o.id === "petrova").agentState = "offline";
    const env = await makeEnv({ fixturePatch: { people } });
    assert.eq([W.escalation.levels[0].targetKind, W.escalation.levels[0].target], ["user", "petrova"], "первый уровень — Петрова");
    const a = (await env.ok("POST", "/test/incidents", fireAt(S5))).guid;
    await env.advance(10);
    const b = (await env.ok("POST", "/test/incidents", fireAt(S5))).guid;
    const [ca, cb] = [await env.card(a), await env.card(b)];
    assert.ok(dueOf(ca) < dueOf(cb), "дедлайн A раньше");
    // До дедлайна A — шагами, затем один такт через оба дедлайна (до второго уровня эскалации A не доходит)
    await env.advance(Math.floor((dueOf(ca) - env.now) / 1000) - 1);
    const jump = Math.ceil((dueOf(cb) - env.now) / 1000) + GRACE + 1;
    assert.ok(jump < W.escalation.levels[0].reactionSec, "второй уровень эскалации A не наступает");
    await env.heartbeat();
    const res = await env.call("POST", "/test/clock", { advanceSec: jump });
    assert.status(res, 200, null, "один такт");
    const name = (f) => [f.incidentGuid === a ? "A" : "B", f.transitionId.replace(/^addressee_signed_out_.*/, "addressee_signed_out")];
    const fired = res.body.fired.filter((f) => f.incidentGuid === a || f.incidentGuid === b).map(name);
    assert.eq(
      fired,
      [["A", "auto_escalate"], ["A", "addressee_signed_out"], ["B", "auto_escalate"], ["B", "addressee_signed_out"]],
      "по моменту: переход Петровой у A — до эскалации B"
    );
  });

  test("равный момент у одного инцидента — по порядку в машине, а не по тому, чей исполнитель (§14.3)", async () => {
    // INC-1843 адресован Кузнецову, он вышел и без ролей: в один момент готовы его addressee_signed_out_to_queue
    // (системный адресата, scope: incidents_owned_by_agent) и addressee_lost_access (общий). Первым — тот, что раньше в машине
    const at = (id) => W.transitions.findIndex((t) => t.id === id);
    assert.ok(at("addressee_signed_out_to_queue") < at("addressee_lost_access"), "в машине «адресат вышел» раньше «потерял доступ»");
    const people = JSON.parse(JSON.stringify(window.IM_FIXTURE.people));
    Object.assign(people.operators.find((o) => o.id === "kuznetsov"), { agentState: "offline", roles: [] });
    const incidents = JSON.parse(JSON.stringify(window.IM_FIXTURE.incidents));
    const inc = incidents.find((e) => e.number === "INC-1843");
    assert.eq(inc.state, "pending_acceptance", "INC-1843 ожидает принятия");
    inc.owner = "kuznetsov";
    const env = await makeEnv({ fixturePatch: { people, incidents } });
    const res = await env.call("POST", "/test/clock", { advanceSec: 0 });
    assert.status(res, 200, null, "такт");
    const fired = res.body.fired.filter((f) => f.incidentGuid === inc.guid).map((f) => f.transitionId);
    assert.eq(fired[0], "addressee_signed_out_to_queue", `первым — по порядку в машине: ${fired.join(", ")}`);
    const journal = (await env.ok("GET", `/operator/incidents/${enc(inc.guid)}/journal`)).items.map((j) => j.templateKey);
    assert.ok(journal.includes("workflow.journal.addressee_signed_out_to_queue") && !journal.includes("workflow.journal.addressee_lost_access"), `журнал: ${journal.join(", ")}`);
  });

  /* ===== Смена и статистика: блок «За период» и выгрузка в CSV (§23.3, §23.4, план 90, часть Б) ===== */

  const STATS = "/operator/supervisor/stats";
  const stats = (env, q) => env.ok("GET", `${STATS}${q ? `?${q}` : ""}`);
  const statsCsv = (env, q) => env.call("GET", `${STATS}.csv${q ? `?${q}` : ""}`);
  const isoParam = (ms) => enc(new Date(ms).toISOString());
  const span = (from, to) => `from=${isoParam(from)}&to=${isoParam(to)}`;
  // Полночь по Москве (пояс смены по умолчанию, без перевода часов) back дней назад от at
  const mskMidnight = (at, back) => {
    const d = new Date(at + MSK);
    return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - (back || 0)) - MSK;
  };
  // Время в CSV — ISO 8601 до секунды с поясом смены (§23.4): Москва, +03:00
  const mskIso = (ms) => new Date(Math.floor(ms / 1000) * 1000 + MSK).toISOString().slice(0, 19) + "+03:00";
  // Медиана и 90 % — как percentile_cont в PostgreSQL (§23.3)
  const pct = (xs, p) => {
    if (!xs.length) return null;
    const s = xs.slice().sort((x, y) => x - y);
    const k = (s.length - 1) * p;
    const lo = Math.floor(k);
    return s[lo] + (s[Math.ceil(k)] - s[lo]) * (k - lo);
  };
  const mean = (xs) => (xs.length ? xs.reduce((x, y) => x + y, 0) / xs.length : null);
  const RU = window.IM_STRINGS.ru;
  const CSV_COLS = ["number", "created", "accepted", "closed", "device", "device_groups", "event_type", "duty_group", "operator", "result", "cause", "reaction_sec", "resolution_sec", "breaches", "maintenance"];
  const csvKey = (k) => `workflow.supervisor.csv.${k}`;
  // Группы устройств, в которые устройство входит напрямую, по названию (§23.3)
  const directGroups = (device) => {
    const out = [];
    const walk = (gs) => gs.forEach((g) => ((g.devices || []).includes(device) && out.push(g), walk(g.groups || [])));
    walk(window.IM_FIXTURE.sourceGroups);
    return out.sort((x, y) => x.name.localeCompare(y.name, "ru"));
  };
  const nameOf = (id) => window.IM_FIXTURE.people.operators.find((o) => o.id === id).name;
  const BREACH_ORDER = ["reaction", "resolution", "hold"];
  // Строки CSV без BOM и последнего CRLF — ячейками
  const csvRows = (res) => {
    const text = res.body;
    assert.ok(typeof text === "string" && text.startsWith("﻿"), "UTF-8 с BOM");
    const lines = text.slice(1).split("\r\n");
    assert.same(lines.pop(), "", "конец строки — CRLF, и после последней тоже");
    return lines;
  };

  // Стенд «За период»: с начала теста закрыты A–E и G на датчиках дыма 1 и 2 (режим окон работ — «пометить»):
  // A — реакция 40 с, ложная «Животные»; B — реакция 10 с, возврат в очередь, новое взятие, закрытие, переоткрытие и новое
  // закрытие; C — реакция 20 с, передана Петровой, она приняла и закрыла ложной «Погода»; D — «Массовым сбоем» из очереди,
  // без взятия; E и F — взяты как одно через 30 с, F привязан и закрыт вместе с E; G — в окне работ на датчике дыма 2
  async function periodStand(fixturePatch) {
    const env = await makeEnv({ workflowPatch: { maintenance: { mode: "mark" } }, fixturePatch });
    const start = env.now;
    const as = (who, guid, tr, formValues, surface) => env.call("POST", `/test/operators/${who}/incidents/${enc(guid)}/transitions/${tr}`, { formValues, surface: surface || "card" });
    const done = async (req, what) => assert.status(await req, 200, null, what);
    const fresh = async (device) => {
      const res = await env.call("POST", "/test/events", fireAt(device || S1));
      assert.status(res, 201, null, "новое событие");
      return res.body.incidents[0].guid;
    };
    const falseAlarm = (causeId) => ({ resultId: "false_alarm", causeId, comment: "тест" });
    const a = await fresh();
    await env.advance(40);
    await done(env.act(a, "claim", {}, "queue"), "A: взять через 40 с");
    await env.advance(60);
    await done(env.act(a, "close", falseAlarm("animal")), "A: закрыть ложной");
    const b = await fresh();
    await env.advance(10);
    await done(env.act(b, "claim", {}, "queue"), "B: взять через 10 с");
    await env.advance(30);
    await done(env.act(b, "release", { comment: "не моё" }), "B: вернуть в очередь");
    await env.advance(30);
    await done(env.act(b, "claim", {}, "queue"), "B: взять снова");
    await done(env.act(b, "close", { resultId: "drill", comment: "учения" }), "B: закрыть");
    await env.advance(20);
    await done(env.act(b, "reopen", { comment: "вернули" }), "B: переоткрыть");
    await env.advance(20);
    await done(env.act(b, "close", { resultId: "drill", comment: "учения" }), "B: закрыть снова");
    const c = await fresh();
    await env.advance(20);
    await done(env.act(c, "claim", {}, "queue"), "C: взять через 20 с");
    await done(env.act(c, "transfer", { targetId: "petrova", comment: "тест" }), "C: передать Петровой");
    await env.advance(15);
    await done(as("petrova", c, "accept", {}, "queue"), "C: Петрова приняла");
    await done(as("petrova", c, "close", falseAlarm("weather")), "C: Петрова закрыла ложной");
    const d = await fresh();
    await env.advance(25);
    await done(env.act(d, "close", { resultId: "mass", causeId: W.reasonCatalogs.mass_fault.items[0].id, comment: "свет" }, "queue"), "D: «Массовым сбоем» из очереди");
    const e1 = await fresh();
    const f1 = await fresh();
    await env.advance(30);
    const merged = await env.call("POST", "/operator/incidents/merge", { incidentGuids: [e1, f1] });
    assert.status(merged, 200, null, "E и F: взять как одно");
    const e = merged.body.incident.guid;
    const f = e === e1 ? f1 : e1;
    await env.advance(50);
    await done(env.act(e, "close", { resultId: "impossible", comment: "тест" }), "E: закрыть вместе с привязанным F");
    const w = await mwMake(env, { deviceGuid: S2, startsAt: mwIso(env.now), endsAt: mwIso(env.now + MW_H) });
    assert.status(w, 201, null, "окно работ на датчике дыма 2");
    const g = await fresh(S2);
    await env.advance(5);
    await done(env.act(g, "claim", {}, "queue"), "G: взять");
    await done(env.act(g, "close", falseAlarm("animal")), "G: закрыть ложной");
    // Конец периода не входит в него: закрытые «сейчас» — через секунду уже в периоде
    await env.advance(1);
    const cards = {};
    for (const [k, id] of Object.entries({ a, b, c, d, e, f, g })) cards[k] = await env.card(id);
    return { env, start, cards };
  }

  test("«За период»: закрытые в периоде, без привязанного и окна работ; реакция — до первого принятия: возврат, передача и переоткрытие её не меняют, закрытый без взятия в неё не входит; медиана, среднее, 90 % как percentile_cont; плитки, график, результаты, причины, устройства, группы, нарушения, операторы (§23.3, решение 4 плана 90)", async () => {
    const { env, start, cards } = await periodStand();
    const s = await stats(env, span(start, env.now + 864e5));
    assert.same([Date.parse(s.from), Date.parse(s.to), s.fromClipped, Date.parse(s.computedAt)], [start, env.now, false, env.now], "период — с начала теста до «сейчас»: конец после «сейчас» обрезан");
    assert.same([cards.f.state, cards.f.linkedTo], ["closed", cards.e.guid], "F привязан к E и закрыт вместе с ним");
    assert.ok(cards.g.maintenanceWindowId, "G создан в окне работ");
    const counted = ["a", "b", "c", "d", "e"].map((k) => cards[k]);
    assert.same(s.current.incidents, 5, "посчитаны A–E: привязанный F — один раз, по основному; G в окне работ — по умолчанию нет");
    const reaction = (c) => (Date.parse(c.acceptedAt) - Date.parse(c.createdAt)) / 1000;
    assert.same(["a", "b", "c", "e"].map((k) => reaction(cards[k])), [40, 10, 20, 30], "реакция — до первого принятия: возврат в очередь, переоткрытие и передача её не меняют");
    assert.same([cards.d.acceptedAt, cards.b.acceptedBy.id, cards.c.acceptedBy.id], [null, ME, ME], "D закрыт без взятия; B и C первым принял я");
    assert.same(s.current.reaction, { median: 25, mean: 25, p90: 37 }, "реакция 10, 20, 30, 40 с: медиана 25, среднее 25, 90 % — 37");
    const resolutions = counted.map((c) => (Date.parse(c.closedAt) - Date.parse(c.createdAt)) / 1000);
    assert.same(s.current.resolution, { median: pct(resolutions, 0.5), mean: mean(resolutions), p90: pct(resolutions, 0.9) }, `закрытие — от появления до последнего закрытия: ${resolutions.join(", ")} с`);
    const breached = (c) => c.slaBreached || c.breaches.length > 0;
    assert.same([s.current.falseAlarms, s.current.breached], [2, counted.filter(breached).length], "ложные — A и C; с нарушениями — по карточкам");
    assert.same([Date.parse(s.previous.from), Date.parse(s.previous.to), s.previous.incidents], [2 * start - env.now, start, 0], "прошлый период — того же размера сразу перед текущим");

    const ru = (key) => RU[key];
    assert.same(
      s.results.map((r) => [r.resultId, r.label, r.count]),
      [["false_alarm", 2], ["mass", 1], ["drill", 1], ["impossible", 1]].map(([id, n]) => [id, ru(`workflow.catalog.close_result.${id}`), n]),
      "результаты — по убыванию числа, при равенстве — по названию"
    );
    assert.same(
      s.falseAlarmCauses.map((r) => [r.causeId, r.label, r.count]),
      [["animal", ru("workflow.catalog.false_alarm_cause.animal"), 1], ["weather", ru("workflow.catalog.false_alarm_cause.weather"), 1]],
      "причины ложных — по убыванию, при равенстве — по названию"
    );
    assert.same(
      s.dutyGroups,
      [{ groupId: "grp-leads", name: "Старшие операторы", incidents: 5, falseAlarms: 2, breached: counted.filter(breached).length, medianReactionSec: 25, medianResolutionSec: pct(resolutions, 0.5) }],
      "дежурная группа до принятия — моя первая: я принял A, B, C, E и закрыл D"
    );
    assert.same(
      s.devices,
      [{ source: { id: S1, name: cards.a.source.name }, groups: directGroups(S1).map((g) => ({ id: g.id, name: g.name })), incidents: 5, falseAlarms: 2, breached: counted.filter(breached).length, medianReactionSec: 25 }],
      "устройства — датчик дыма 1 с группами, в которые он входит напрямую, по названию"
    );
    assert.same(s.breachesByKind, BREACH_ORDER.map((kind) => ({ kind, incidents: counted.filter((c) => c.breaches.some((x) => x.kind === kind)).length })), "нарушения по видам — три строки");
    assert.same(s.operators.map((o) => o.id), [ME, "petrova"], "операторы фильтра — кто закрыл, по имени");
    const buckets = s.series.buckets;
    assert.same(s.series.granularity, "hour", "период короче двух суток — по часам");
    assert.ok(buckets.length > 0 && Date.parse(buckets[0].from) === start && Date.parse(buckets[buckets.length - 1].to) === env.now, "столбики — от начала до конца периода");
    assert.ok(buckets.every((x, i) => i === 0 || x.from === buckets[i - 1].to), "столбики идут подряд");
    const sum = (k) => buckets.reduce((n, x) => n + x[k], 0);
    assert.same([sum("notFalse"), sum("falseAlarms"), sum("breached")], [3, 2, counted.filter(breached).length], "в столбиках — все посчитанные");
    const open = (await env.all("all")).filter((x) => ["new", "pending_acceptance", "in_progress", "on_hold"].includes(x.state));
    assert.same([s.open.open, s.open.overdue], [open.length, (await supervisorNow(env)).summary.overdue], "«Открыто сейчас» — открытые видимые, просрочено — как в «Сейчас»");

    // Фильтры — все сразу; на «Открыто сейчас» и список операторов не действуют; несуществующее значение — пусто, без ошибки
    const n = async (q) => (await stats(env, `${span(start, env.now + 864e5)}&${q}`)).current.incidents;
    const withG = await stats(env, `${span(start, env.now + 864e5)}&maintenance=include`);
    assert.same([withG.current.incidents, withG.devices.map((x) => x.source.id)], [6, [S1, S2]], "«Окна работ: считать» — с G");
    const narrow = await stats(env, `${span(start, env.now + 864e5)}&operator=petrova`);
    assert.same([narrow.current.incidents, narrow.operators.map((o) => o.id), narrow.open], [1, [ME, "petrova"], s.open], "оператор — кто закрыл; список операторов и «Открыто сейчас» фильтр не меняет");
    const office = directGroups(S1)[0];
    const top = window.IM_FIXTURE.sourceGroups.find((x) => JSON.stringify(x).includes(office.id));
    for (const [q, want] of [
      ["result=false_alarm", 2],
      ["result=false_alarm&operator=me", 1],
      ["dutyGroup=grp-leads", 5],
      ["dutyGroup=none", 0],
      ["dutyGroup=nobody", 0],
      ["eventType=fire", 5],
      ["eventType=intrusion", 0],
      [`source=${S1}`, 5],
      [`source=${S2}`, 0],
      [`source=${S2}&maintenance=include`, 1],
      [`sourceGroup=${office.id}`, 5],
      [`sourceGroup=${top.id}`, 5],
      ["sourceGroup=nowhere", 0],
      ["maintenance=exclude", 5],
    ])
      assert.same(await n(q), want, `фильтр ${q}`);

    // Только видимые старшему (решение 3): мне — только «Торговый центр»; тот же запрос того же человека в течение
    // минуты сервер не считает заново — после минуты
    assert.status(await env.call("PUT", "/test/operators/me/roles", { roles: ["Оператор ТЦ"] }), 200, null, "мне — только «Торговый центр»");
    await env.advance(61);
    const blind = await stats(env, span(start, env.now + 864e5));
    assert.same([blind.current.incidents, blind.operators, blind.devices], [0, [], []], "датчики главного офиса старшему не видны — их инцидентов нет");
  });

  test("«За период»: старшему видна часть инцидентов — считаются только они: устройства, операторы, ряды (§23.3, решение 3 плана 90)", async () => {
    const env = await makeEnv();
    const start = env.now;
    const MALL = "20000000-0002-4000-8000-000000000005"; // датчик «Торгового центра»
    for (const device of [S1, S2, MALL]) {
      const res = await env.call("POST", "/test/events", fireAt(device));
      assert.status(res, 201, null, "новое событие");
      const guid = res.body.incidents[0].guid;
      await env.advance(10);
      assert.status(await env.act(guid, "claim", {}, "queue"), 200, null, "взять");
      assert.status(await env.act(guid, "close", { resultId: "drill", comment: "учения" }), 200, null, "закрыть");
    }
    await env.advance(1); // конец периода — «сейчас», не включая: закрытый в эту секунду ещё не в нём
    const q = span(start, env.now + 864e5);
    const all = await stats(env, q);
    assert.same(all.current.incidents, 3, "всем видно три");
    assert.status(await env.call("PUT", "/test/operators/me/roles", { roles: ["Оператор ТЦ"] }), 200, null, "мне — только «Торговый центр»");
    await env.advance(61);
    const part = await stats(env, q);
    assert.same(
      [part.current.incidents, part.devices.map((d) => [d.source.id, d.incidents]), part.operators.map((o) => o.id), part.series.buckets.reduce((n, b) => n + b.notFalse, 0)],
      [1, [[MALL, 1]], [ME], 1],
      "виден один инцидент «Торгового центра» — только он в числах, устройствах и ряде"
    );
    assert.same(csvRows(await statsCsv(env, q)).length - 1, 1, "CSV — тоже только видимые");
  });

  test("«За период»: пояс смены не московский, с переводом часов — границы периода, сутки по 23 и 25 ч, 47 и 49 часовых столбиков, время и имя файла CSV — в нём (§23.3, §23.4, §14.9)", async () => {
    const NY = "America/New_York";
    // Срок хранения — с запасом: оба перевода часов (весенний и осенний) за последний год — в пределах хранения
    const env = await makeEnv({ workflowPatch: { shift: { timeZone: NY }, retention: { closedIncidentsDays: 800 } } });
    const H = 3600e3;
    const offsetOf = (ms) => {
      const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: NY, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" }).formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
      return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - Math.floor(ms / 1000) * 1000;
    };
    const dayOf = (ms) => new Date(ms).toLocaleDateString("en-CA", { timeZone: NY });
    const midnight = (date) => {
      const local = Date.parse(`${date}T00:00:00Z`);
      return local - offsetOf(local - offsetOf(local));
    };
    const shiftDate = (date, n) => new Date(Date.parse(`${date}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
    const zIso = (ms) => {
      const off = offsetOf(ms) / 60000;
      const hhmm = `${String(Math.floor(Math.abs(off) / 60)).padStart(2, "0")}:${String(Math.abs(off) % 60).padStart(2, "0")}`;
      return new Date(Math.floor(ms / 1000) * 1000 + offsetOf(ms)).toISOString().slice(0, 19) + (off < 0 ? "-" : "+") + hhmm;
    };
    const at = env.now;
    const today = dayOf(at);

    const s = await stats(env, "");
    assert.same([s.timeZone, Date.parse(s.from)], [NY, midnight(shiftDate(today, -6))], "7 дней — от полуночи по Нью-Йорку, не по Москве");
    assert.same(s.series.buckets.slice(1).map((b) => Date.parse(b.from)), [-5, -4, -3, -2, -1, 0].map((n) => midnight(shiftDate(today, n))), "сутки — по полуночам пояса смены");
    assert.same(Date.parse((await stats(env, "period=today")).from), midnight(today), "«Сегодня» — с полуночи по Нью-Йорку");

    // Дни перевода часов за последний год: сутки не по 24 ч
    const turns = [];
    // С третьего дня назад: неделя до date + 3 должна кончаться не позже сегодняшней полуночи — иначе её обрежет «сейчас»
    for (let date = shiftDate(today, -3); turns.length < 2 && date > shiftDate(today, -370); date = shiftDate(date, -1)) {
      const len = midnight(shiftDate(date, 1)) - midnight(date);
      if (len !== 24 * H && !turns.some((x) => x.len === len)) turns.push({ date, len });
    }
    assert.same(turns.map((x) => x.len).sort(), [23 * H, 25 * H], "за год — весенний (23 ч) и осенний (25 ч) переводы");
    for (const { date, len } of turns) {
      const from = midnight(shiftDate(date, -1));
      const two = await stats(env, span(from, midnight(shiftDate(date, 1))));
      const hours = len / H + 24;
      assert.same([two.series.granularity, two.series.buckets.length], ["hour", hours], `двое суток с переводом ${date} — ${hours} столбиков по часам`);
      const week = await stats(env, span(midnight(shiftDate(date, -2)), midnight(shiftDate(date, 3))));
      assert.same(
        week.series.buckets.map((b) => (Date.parse(b.to) - Date.parse(b.from)) / H),
        [24, 24, len / H, 24, 24],
        `сутки ${date} — ${len / H} ч`
      );
    }

    // CSV: время со смещением пояса смены, имя файла — по его датам
    const t0 = env.now;
    const res = await env.call("POST", "/test/events", fireAt(S1));
    assert.status(res, 201, null, "новое событие");
    const guid = res.body.incidents[0].guid;
    await env.advance(5);
    assert.status(await env.act(guid, "claim", {}, "queue"), 200, null, "взять");
    assert.status(await env.act(guid, "close", { resultId: "drill", comment: "учения" }), 200, null, "закрыть");
    const closedAt = Date.parse((await env.card(guid)).closedAt);
    await env.advance(1);
    const csv = await statsCsv(env, span(t0, env.now + 1000));
    const rows = csvRows(csv);
    assert.same(rows.length, 2, "одна строка");
    assert.same(rows[1].split(";")[CSV_COLS.indexOf("closed")], zIso(closedAt), "время закрытия — со смещением Нью-Йорка");
    assert.same(csv.headers["content-disposition"], `attachment; filename=supervisor-stats-${dayOf(t0)}_${dayOf(env.now - 1)}.csv`, "имя файла — даты по Нью-Йорку");
  });

  test("«За период»: период — 7 дней по умолчанию, «Сегодня», «Смена», «30 дней», «Свой…» в поясе смены; обрезка по сроку хранения и «сейчас»; пустой период; по часам или по дням; прошлый период; подсчёт за минуту не повторяется; 400 и 403 (§23.3, решения 5 и 8 плана 90)", async () => {
    const env = await makeEnv();
    const at = env.now;
    const keep = W.retention.closedIncidentsDays;
    const s = await stats(env);
    const range = (x) => [Date.parse(x.from), Date.parse(x.to)];
    assert.same([s.retentionDays, s.timeZone, s.fromClipped, Date.parse(s.computedAt)], [keep, "Europe/Moscow", false, at], "срок хранения, пояс смены, время подсчёта");
    assert.same(range(s), [mskMidnight(at, 6), at], "по умолчанию — 7 дней: сегодня и шесть дней перед ним, от полуночи по поясу смены");
    assert.same(range(s.previous), [2 * mskMidnight(at, 6) - at, mskMidnight(at, 6)], "прошлый период — того же размера сразу перед текущим");
    assert.same([s.series.granularity, s.series.buckets.length, Date.parse(s.series.buckets[1].from)], ["day", 7, mskMidnight(at, 5)], "7 дней — по суткам пояса смены");
    assert.same(range(await stats(env, "period=7d")), range(s), "period=7d — то же");
    const today = await stats(env, "period=today");
    assert.same([range(today), today.series.granularity, today.series.buckets.length], [[mskMidnight(at), at], "hour", Math.ceil((at - mskMidnight(at)) / 36e5)], "«Сегодня» — от полуночи, по часам");
    const shift = await stats(env, "period=shift");
    assert.same(range(shift), [Date.parse((await supervisorNow(env)).shift.from), at], "«Смена» — от начала текущей смены");
    assert.same(range(await stats(env, "period=30d")), [mskMidnight(at, 29), at], "30 дней — сегодня и 29 дней перед ним");

    // Свой период: обрезка по «сейчас» и по сроку хранения; начало раньше хранения — сравнения нет
    const clipped = await stats(env, span(at - 400 * 864e5, at + 864e5));
    assert.same([range(clipped), clipped.fromClipped, clipped.previous], [[at - keep * 864e5, at], true, null], "начало раньше хранения — с начала хранения, конец позже «сейчас» — «сейчас»; прошлого периода нет");
    const empty = await stats(env, span(at - 3600e3, at - 3600e3));
    assert.same([empty.current.incidents, empty.current.reaction, empty.series.buckets, empty.results], [0, { median: null, mean: null, p90: null }, [], []], "from = to — пустой период");
    const old = await stats(env, span(at - 300 * 864e5, at - 200 * 864e5));
    assert.same([old.current.incidents, old.fromClipped, old.series.buckets], [0, true, []], "весь период раньше хранения — пусто, без ошибки");
    // По часам — пока конец не позже того же местного времени через два дня после начала
    const x = mskMidnight(at, 5);
    const twoDays = await stats(env, span(x, x + 48 * 3600e3));
    assert.same([twoDays.series.granularity, twoDays.series.buckets.length], ["hour", 48], "двое суток — по часам, 48 столбиков");
    const longer = await stats(env, span(x, x + 48 * 3600e3 + 1000));
    assert.same([longer.series.granularity, longer.series.buckets.length], ["day", 3], "на секунду длиннее — по дням, последний неполный");
    const half = await stats(env, span(x + 30 * 60e3, x + 3 * 3600e3));
    assert.same(half.series.buckets.map((b) => (Date.parse(b.to) - Date.parse(b.from)) / 60e3), [30, 60, 60], "первый столбик — до ближайшего целого часа");

    // Тот же запрос в течение минуты — прежний подсчёт с прежним computedAt
    await env.advance(30);
    assert.same((await stats(env, "period=today")).computedAt, today.computedAt, "через 30 с — прежний подсчёт");
    await env.advance(31);
    assert.same(Date.parse((await stats(env, "period=today")).computedAt), env.now, "через минуту — новый");

    for (const [q, why] of [
      ["period=year", "неизвестный period"],
      ["maintenance=all", "неизвестный maintenance"],
      [`from=${enc("вчера")}&to=${isoParam(at)}`, "время не по ISO 8601"],
      [`from=${isoParam(at - 3600e3)}`, "from без to"],
      [`to=${isoParam(at)}`, "to без from"],
      [`period=today&${span(at - 3600e3, at)}`, "period вместе с from и to"],
      [span(at, at - 3600e3), "from позже to"],
    ]) {
      assert.status(await env.call("GET", `${STATS}?${q}`), 400, "BAD_REQUEST", why);
      assert.status(await statsCsv(env, q), 400, "BAD_REQUEST", `${why} — выгрузка`);
    }
    const bare = await makeEnv({ permissions: W.permissions.map((p) => p.key).filter((k) => k !== "supervisor:view") });
    assert.status(await bare.call("GET", STATS), 403, "PERMISSION_DENIED", "без supervisor:view — 403");
    assert.status(await statsCsv(bare), 403, "PERMISSION_DENIED", "выгрузка без supervisor:view — 403");
    const exports = (await bare.ok("GET", "/operator/admin/audit/actions?kind=audit_export")).items;
    assert.same(exports.length, 0, "отклонённая выгрузка в журнал действий не пишется");
  });

  test("«Выгрузить CSV»: инциденты построчно по времени закрытия, столбцы и порядок решения 10, «;», BOM, CRLF, время в поясе смены, защита формул и кавычки; язык выгружающего; запись в журнал действий, кроме отклонённой (§23.4, §12.4, решение 10 плана 90)", async () => {
    const people = JSON.parse(JSON.stringify(window.IM_FIXTURE.people));
    people.dutyGroups.find((x) => x.id === "grp-leads").name = "=Старшие; смена";
    const { env, start, cards } = await periodStand({ people });
    const q = `${span(start, env.now + 864e5)}&maintenance=include`;
    const res = await statsCsv(env, q);
    assert.status(res, 200, null, "выгрузка");
    // Имя файла — даты начала и последнего дня периода в поясе смены (конец периода не входит)
    const mskDate = (ms) => new Date(ms + MSK).toISOString().slice(0, 10);
    assert.ok(/^text\/csv/.test(res.headers["content-type"] || ""), `тип — text/csv: ${res.headers["content-type"]}`);
    assert.same(res.headers["content-disposition"], `attachment; filename=supervisor-stats-${mskDate(start)}_${mskDate(env.now - 1)}.csv`, "имя файла в Content-Disposition");
    const lines = csvRows(res);
    assert.same(lines[0], CSV_COLS.map((k) => RU[csvKey(`column.${k}`)]).join(";"), "названия столбцов — по-русски, в порядке решения 10");
    const order = ["a", "b", "c", "d", "e", "g"];
    const t = (v) => (v ? mskIso(Date.parse(v)) : "");
    const sec = (from, to) => (to ? String(Math.floor((Date.parse(to) - Date.parse(from)) / 1000)) : "");
    const causeKey = { a: "workflow.catalog.false_alarm_cause.animal", c: "workflow.catalog.false_alarm_cause.weather", g: "workflow.catalog.false_alarm_cause.animal", d: W.reasonCatalogs.mass_fault.items[0].labelKey };
    const want = order.map((k) => {
      const c = cards[k];
      const device = c.source.guid;
      const kinds = BREACH_ORDER.filter((kind) => c.breaches.some((x) => x.kind === kind)).map((kind) => RU[csvKey(`breach.${kind}`)]);
      return [
        c.number,
        t(c.createdAt),
        t(c.acceptedAt),
        t(c.closedAt),
        c.source.name,
        directGroups(device).map((g) => g.name).join(", "),
        c.eventType.name,
        '"\'=Старшие; смена"',
        nameOf(k === "c" ? "petrova" : ME),
        RU[`workflow.catalog.close_result.${c.closeResultId}`],
        causeKey[k] ? RU[causeKey[k]] : "",
        c.acceptedAt ? sec(c.createdAt, c.acceptedAt) : "",
        sec(c.createdAt, c.closedAt),
        kinds.length > 1 ? `"${kinds.join(", ")}"` : kinds.join(", "),
        RU[csvKey(k === "g" ? "yes" : "no")],
      ].join(";");
    });
    assert.same(lines.slice(1), want, "строки — A, B, C, D, E, G по времени закрытия; привязанного F нет");
    // Реакция — четвёртая ячейка с конца: после неё закрытие, нарушения и окно работ (в них «;» нет)
    const reactionCell = (l) => l.split(";").slice(-4)[0];
    assert.same([reactionCell(lines[1]), lines[4].split(";")[2], reactionCell(lines[4])], ["40", "", ""], "реакция A — 40 с; у D, закрытого без взятия, «Принят» и реакция пусты");

    const log = (await env.ok("GET", "/operator/admin/audit/actions?kind=audit_export")).items;
    assert.same(log.length, 1, "выгрузка — одна запись в журнале действий");
    assert.same([log[0].personId, log[0].details], [ME, { journal: "supervisor_stats", filters: { maintenance: "include" }, from: new Date(start).toISOString(), to: new Date(env.now).toISOString(), rows: 6 }], "кто, период после обрезки, фильтры и сколько строк");
    const one = csvRows(await statsCsv(env, `${span(start, env.now + 864e5)}&operator=petrova`));
    assert.same([one.length, one[1].split(";")[0]], [2, cards.c.number], "фильтр оператора — только C");
    assert.status(await statsCsv(env, "period=year"), 400, "BAD_REQUEST", "неверный запрос");
    assert.same((await env.ok("GET", "/operator/admin/audit/actions?kind=audit_export")).items.length, 2, "отклонённая выгрузка записи не делает");

    // Язык — выгружающего (§14.9)
    const ruStats = await stats(env, q);
    assert.status(await env.call("PATCH", "/operator/session/preferences", { locale: "en" }), 200, null, "язык — английский");
    // Сменил язык в ту же минуту — подсчёт заново: названия результатов на новом языке, а не из прежнего ответа
    const enStats = await stats(env, q);
    assert.ok(ruStats.results.length && enStats.results[0].label !== ruStats.results[0].label, `названия результатов после смены языка: ${enStats.results.map((r) => r.label)}`);
    const en = csvRows(await statsCsv(env, q));
    const EN = window.IM_STRINGS.en;
    assert.same(en[0], CSV_COLS.map((k) => EN[csvKey(`column.${k}`)]).join(";"), "названия столбцов — по-английски");
    assert.same(en.slice(1).map((l) => l.split(";").pop()), order.map((k) => EN[csvKey(k === "g" ? "yes" : "no")]), "да и нет — по-английски");
  });

  test("«За период»: дежурные группы — по группе до принятия, при равенстве по названию; удалённая — своя строка без названия, «Без группы» — последней, dutyGroup=none; в CSV — «Удалённая группа»; acceptedGroup — в карточке (§23.3, §23.4, решение 16 плана 90)", async () => {
    const incidents = JSON.parse(JSON.stringify(window.IM_FIXTURE.incidents));
    const set = { "INC-1837": "grp-leads", "INC-1831": "grp-response", "INC-1829": null, "INC-1826": "grp-gone" };
    incidents.forEach((x) => x.number in set && (x.acceptedGroup = set[x.number]));
    const env = await makeEnv({ fixturePatch: { incidents } });
    const s = await stats(env, "period=7d");
    assert.same(
      s.dutyGroups.map((g) => [g.groupId, g.name, g.incidents]),
      [["grp-response", "Группа реагирования", 1], ["grp-leads", "Старшие операторы", 1], ["grp-gone", null, 1], [null, null, 1]],
      "при равенстве — по названию, удалённая — без названия, «Без группы» — последней"
    );
    assert.same(s.falseAlarmCauses, [{ causeId: null, label: null, count: 1 }], "ложная INC-1826 без причины — «Без причины»");
    const none = await stats(env, "period=7d&dutyGroup=none");
    assert.same([none.current.incidents, none.dutyGroups.map((g) => g.groupId)], [1, [null]], "dutyGroup=none — без группы");
    assert.same((await stats(env, "period=7d&dutyGroup=grp-gone")).current.incidents, 1, "фильтр по удалённой группе");
    const lines = csvRows(await statsCsv(env, "period=7d"));
    const byNumber = Object.fromEntries(lines.slice(1).map((l) => [l.split(";")[0], l.split(";")[7]]));
    assert.same(byNumber, { "INC-1829": "", "INC-1831": "Группа реагирования", "INC-1837": "Старшие операторы", "INC-1826": RU[csvKey("deleted_group")] }, "дежурная группа в CSV");
    assert.same(lines.slice(1).map((l) => l.split(";")[0]), ["INC-1829", "INC-1831", "INC-1837", "INC-1826"], "строки — по времени закрытия");
    // Список фильтра «Дежурная группа» — все нынешние группы поста по порядку, и моя («Старшие операторы») тоже, хотя
    // адресатом передачи она мне не бывает (§23.3)
    const mine = window.IM_FIXTURE.people.dutyGroups;
    assert.same(s.postDutyGroups, mine.map((g) => ({ id: g.id, name: g.name })), "postDutyGroups — нынешние группы поста по порядку");
    assert.ok(mine.some((g) => g.id === "grp-leads" && (g.members || []).includes(ME)), "я — в «Старших операторах»");
    assert.ok(!(await env.ok("GET", "/operator/transfer-targets")).some((x) => x.id === "grp-leads"), "в адресатах передачи моей группы нет — список не из них");
    const card = await env.card(await env.guidOf("INC-1837"));
    assert.same([card.acceptedGroup && card.acceptedGroup.id, card.acceptedGroup && card.acceptedGroup.kind], ["grp-leads", "duty_group"], "acceptedGroup — в карточке");
    assert.same((await env.card(await env.guidOf("INC-1829"))).acceptedGroup, null, "без группы — null");
    const gone = (await env.card(await env.guidOf("INC-1826"))).acceptedGroup;
    assert.same([gone && gone.id, gone && gone.kind], ["grp-gone", "duty_group"], "удалённая группа в карточке — всё равно группа");
    // Две удалённые с равным числом — по groupId, в каком бы порядке они ни встретились: обе раскладки
    for (const [x, y] of [["grp-zz-gone", "grp-aa-gone"], ["grp-aa-gone", "grp-zz-gone"]]) {
      const twoGone = JSON.parse(JSON.stringify(window.IM_FIXTURE.incidents));
      const set2 = { "INC-1829": null, "INC-1831": x, "INC-1837": y, "INC-1826": null };
      twoGone.forEach((i) => i.number in set2 && (i.acceptedGroup = set2[i.number]));
      const env2 = await makeEnv({ fixturePatch: { incidents: twoGone } });
      assert.same(
        (await stats(env2, "period=7d")).dutyGroups.map((g) => g.groupId),
        ["grp-aa-gone", "grp-zz-gone", null],
        `удалённые с равным числом — по groupId, «Без группы» — последней (INC-1831 — ${x})`
      );
    }
  });

  test("Дежурная группа до принятия: адресовали «Группе реагирования» — принявший из другой группы, отклонившая, закрытый без взятия получают её; не адресовали — первая группа принявшего или закрывшего; ставится один раз; привязанный — по закрывшему основной (§2.2, решение 16 плана 90)", async () => {
    const group = (card) => card.acceptedGroup && card.acceptedGroup.id;
    const as = (env, who, guid, tr, formValues, surface) => env.call("POST", `/test/operators/${who}/incidents/${enc(guid)}/transitions/${tr}`, { formValues, surface: surface || "card" });
    const mass = { resultId: "mass", causeId: W.reasonCatalogs.mass_fault.items[0].id, comment: "свет" };
    // Правило пожара адресует «Группе реагирования» (Сидоров, Гусев); я — в «Старших операторах»
    const toGroup = await makeEnv({ fixturePatch: { rules: rulesWith({ [RULE(1)]: { dutyGroupId: "grp-response" } }) } });
    const fresh = async (env) => {
      const res = await env.call("POST", "/test/events", fireAt(S1));
      assert.status(res, 201, null, "событие");
      return res.body.incidents[0];
    };
    const a = await fresh(toGroup);
    assert.same([a.state, a.assignmentGroup && a.assignmentGroup.id, a.acceptedGroup], ["pending_acceptance", "grp-response", null], "ждёт «Группу реагирования», группы до принятия ещё нет");
    const taken = (await toGroup.act(a.guid, "takeover", { comment: "срочно" })).body.incident;
    assert.same([taken.acceptedBy.id, group(taken)], [ME, "grp-response"], "перехватил я — группа-адресат, а не моя");
    const b = await fresh(toGroup);
    assert.status(await toGroup.act(b.guid, "close", mass, "queue"), 200, null, "закрыть ждущий группу «Массовым сбоем»");
    assert.same(group(await toGroup.card(b.guid)), "grp-response", "закрытый без взятия — группа-адресат");
    const c = await fresh(toGroup);
    assert.status(await as(toGroup, "sidorov", c.guid, "reject", { comment: "не наш" }), 200, null, "Сидоров отклонил за группу");
    const rejected = await toGroup.card(c.guid);
    assert.same(rejected.assignmentGroup, null, "отклонили — адрес очищен");
    const own = (await toGroup.act(c.guid, "claim", {}, "queue")).body.incident;
    assert.same(group(own), "grp-response", "взял после отклонения — отклонившая группа: очистка адреса её не стирает");

    // Не адресовали группе: первая дежурная группа принявшего или закрывшего (я — «Старшие операторы»)
    const env = await makeEnv();
    const d = await fresh(env);
    assert.same(group((await env.act(d.guid, "claim", {}, "queue")).body.incident), "grp-leads", "взял я — моя первая группа");
    const e = await fresh(env);
    assert.status(await env.act(e.guid, "close", mass, "queue"), 200, null, "E: «Массовым сбоем» из очереди");
    assert.same(group(await env.card(e.guid)), "grp-leads", "закрыл без взятия я — моя группа");
    // Ставится один раз: переоткрыли, адресовали «Группе реагирования», снова закрыли без взятия — группа прежняя
    assert.status(await env.act(e.guid, "reopen", { comment: "вернули" }), 200, null, "E: переоткрыть");
    assert.status(await env.act(e.guid, "transfer", { targetId: "grp-response", comment: "вам" }), 200, null, "E: передать «Группе реагирования»");
    assert.status(await env.act(e.guid, "close", mass, "queue"), 200, null, "E: снова «Массовым сбоем»");
    const again = await env.card(e.guid);
    assert.same([again.state, again.acceptedAt, group(again)], ["closed", null, "grp-leads"], "повторное закрытие без взятия группу не меняет");
    // Привязанный, закрытый вместе с основным: группа закрывшего основной, а не системы
    const f = await fresh(env);
    const g = await fresh(env);
    const merged = await env.call("POST", "/operator/incidents/merge", { incidentGuids: [f.guid, g.guid] });
    assert.status(merged, 200, null, "взять как одно");
    const primary = merged.body.incident.guid;
    const linked = primary === f.guid ? g.guid : f.guid;
    assert.status(await env.act(primary, "close", { resultId: "impossible", comment: "тест" }), 200, null, "закрыть основной");
    const l = await env.card(linked);
    assert.same([l.state, l.acceptedAt, group(l)], ["closed", null, "grp-leads"], "привязанный — без первого принятия, группа закрывшего основной");
  });

  // Файл загрузился целиком — харнесс сверяет это со списком файлов страницы (PROC-53)
  IMTest.loaded("api-scenarios.js");
})();
