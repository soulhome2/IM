#!/usr/bin/env python3
"""Проверка машины состояний: workflow_schema.v1.json и openapi.json сходятся сами с собой и между собой.

Запуск из корня репозитория: python3 tools/check_machine.py
Проверяет, что всё из реестров условий и эффектов реализовано в prototype/engine.js;
что переходы ссылаются на существующие состояния, формы, условия, эффекты,
права и таймеры; что справочники и фильтры очереди ссылаются на то,
что есть в модели; что состояния, справочники и бейджи в API совпадают с моделью
и все $ref в API разрешаются; что интерфейс прототипа (app.js) говорит только с API
и не трогает исполнитель и демо-данные напрямую; что эталонный набор fixtures/demo.json ссылается
на то, что есть, а время в нём — UTC и не позже снимка. Смысл правил не проверяет — только целостность.
Код выхода 1, если есть ошибки.

python3 tools/check_machine.py --mutations — самопроверка (PROC-77): каждая порча из MUTATIONS (машина или текст правил,
что найти и на что заменить) должна дать новую ошибку. Файлы на диске не меняются — порча подменяет текст при чтении.
"""
import io
import json
import os
import re
import sys
from collections import Counter

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import fixture  # noqa: E402
import transitions_doc  # noqa: E402

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DIR = os.path.join(ROOT, "Specification", "Workflow_machine")


def no_duplicate_keys(pairs):
    """Повтор ключа в объекте JSON — ошибка чтения: из двух значений тихо осталось бы последнее, а строгий
    разборщик бэкенда такой файл не примет (BUG-120)."""
    keys = [k for k, _ in pairs]
    dup = sorted({k for k in keys if keys.count(k) > 1})
    if dup:
        raise json.JSONDecodeError(f"ключ повторяется в объекте: {', '.join(dup)}", "", 0)
    return dict(pairs)


def load(name):
    with open(os.path.join(DIR, name), encoding="utf-8") as f:
        return json.load(f, object_pairs_hook=no_duplicate_keys)


def duplicates(items):
    return [k for k, n in Counter(items).items() if n > 1]


def check_workflow(w, err):
    states = {s["id"] for s in w["states"]}
    cats = {c["id"] for c in w["stateCategories"]}
    forms = {f["id"] for f in w["forms"]}
    guards = {g["fn"] for g in w["registries"]["guards"]}
    effects = {e["fn"] for e in w["registries"]["effects"]}
    perms = {p["key"] for p in w["permissions"]}
    timers = {t["id"] for t in w["timers"]}
    catalogs = set(w["reasonCatalogs"])
    step_sets = {k for k in w["stepSets"] if not k.startswith("$")}
    ru_keys = set(load(os.path.join("strings", "ru.json")))
    transitions = {t["id"] for t in w["transitions"]}

    for name, ids in [
        ("состояния", [s["id"] for s in w["states"]]),
        ("переходы", [t["id"] for t in w["transitions"]]),
        ("формы", [f["id"] for f in w["forms"]]),
        ("права", [p["key"] for p in w["permissions"]]),
    ]:
        for d in duplicates(ids):
            err.append(f"дубль: {name} — {d}")

    for s in w["states"]:
        if s["category"] not in cats:
            err.append(f"состояние {s['id']}: нет категории {s['category']}")
    for t in w["timers"]:
        for key in ("startsOnEnter", "stopsOnEnter", "pausedInStates"):
            for x in t.get(key, []):
                if x not in states:
                    err.append(f"таймер {t['id']}.{key}: нет состояния {x}")
        # «Продолжить, если уже шёл» исполнитель не знает (RULE-97): привязанный — на паузе, срок у группы
        if "resumesOnEnter" in t:
            err.append(f"таймер {t['id']}: resumesOnEnter не поддерживается")

    for t in w["transitions"]:
        tid = t["id"]
        for x in t["from"]:
            if x not in states:
                err.append(f"переход {tid}: нет исходного состояния {x}")
        if t["to"] is not None and t["to"] not in states:
            err.append(f"переход {tid}: нет целевого состояния {t['to']}")
        if t.get("form") and t["form"] not in forms:
            err.append(f"переход {tid}: нет формы {t['form']}")
        for g in t.get("guards", []):
            if g["fn"] not in guards:
                err.append(f"переход {tid}: условие {g['fn']} не в реестре")
            if g["fn"] == "hasPermission" and g["args"][0] not in perms:
                err.append(f"переход {tid}: нет права {g['args'][0]}")
            if g["fn"] == "hasScopedPermission":
                for key in g["args"]:
                    if key not in perms:
                        err.append(f"переход {tid}: нет права {key}")
        for e in t.get("effects", []):
            if e["fn"] not in effects:
                err.append(f"переход {tid}: эффект {e['fn']} не в реестре")
            if e["fn"].endswith("Timer") and e["args"][0] not in timers:
                err.append(f"переход {tid}: нет таймера {e['args'][0]}")

    # Коды ошибок условий — из перечня Problem.code контракта (ARCH-08 в9)
    known = set(load("openapi.json")["components"]["schemas"]["Problem"]["properties"]["code"]["enum"])
    for g in w["registries"]["guards"]:
        for c in [g.get("errorCode")] + list((g.get("errorCodes") or {}).values()):
            if c and c not in known:
                err.append(f"условие {g['fn']}: кода ошибки {c} нет в Problem.code контракта")
    # Порядок очереди — ключами машины: у каждого порядка из options — свои ключи (ARCH-08 в3)
    for o in w["queueSort"]["options"]:
        if not (w["queueSort"].get("keys") or {}).get(o):
            err.append(f"порядок очереди {o}: нет ключей queueSort.keys")
    # Массовое действие — от bulk.minItems отмеченных: одно — всегда как одиночное (§11, BUG-79)
    for t in w["transitions"]:
        b = t.get("bulk") or {}
        if b.get("allowed") and not (isinstance(b.get("minItems"), int) and b["minItems"] >= 2):
            err.append(f"переход {t['id']}: bulk.minItems — целое от 2")
        # Кого касается действие на выборке (§11.1, ARCH-15): только сценарий основного и только у «каждому отмеченному» —
        # у объединения свой основной и своё условие одного сценария
        if "scope" in b and not (b["scope"] == "primaryScenario" and b.get("mode") == "each_allowed"):
            err.append(f"переход {t['id']}: bulk.scope — только primaryScenario и только при mode: each_allowed")
        # Пояснение формы и уведомление о пропущенных написаны про «Закрыть без обработки» (§11.1, ARCH-15, В8)
        if "scope" in b and t["id"] != "close":
            err.append(f"переход {t['id']}: bulk.scope — только у close: пояснение формы и уведомление о пропущенных — про закрытие")
        # Тексты области — ключами машины, а не строками в коде сервера и клиента (как ui.bulkDoneKey)
        for k in ("scopeNoteKey", "skippedReasonKey"):
            if "scope" in b and not (isinstance(b.get(k), str) and b[k] in ru_keys):
                err.append(f"переход {t['id']}: bulk.{k} — нужен ключ каталога строк при bulk.scope (§11.1, §14.9), а не {b.get(k)!r}")
            if k in b and "scope" not in b:
                err.append(f"переход {t['id']}: bulk.{k} без bulk.scope")
    for f in w["forms"]:
        for field in f["fields"]:
            src = field.get("source", "")
            if src.startswith("reasonCatalog:") and src.split(":", 1)[1] not in catalogs:
                err.append(f"форма {f['id']}: нет справочника {src}")
        # Хотя бы одно из полей (requireAnyOf, ТЗ-18): имя не из полей формы — требование тихо невыполнимо
        any_of = f.get("requireAnyOf")
        if any_of is not None:
            names = {x["name"] for x in f["fields"]}
            for n in any_of.get("fields") or []:
                if n not in names:
                    err.append(f"форма {f['id']}: requireAnyOf ссылается на поле {n}, которого в форме нет")
            if not any_of.get("fields") or not any_of.get("errorCode"):
                err.append(f"форма {f['id']}: у requireAnyOf нужны fields и errorCode")
            if any_of.get("messageKey") and any_of["messageKey"] not in ru_keys:
                err.append(f"форма {f['id']}: requireAnyOf.messageKey {any_of['messageKey']} нет в каталоге строк")

    # Срок из порогов молчания (deadlineFromIdle) — вместо срока справочника: оба сразу — значение справочника
    # молча не учитывалось бы (BUG-119)
    # Причины поста (settings эталонного набора) — тоже: срок у причины оператора обязателен (решение 2026-11-15)
    for item in with_post_settings(w)["reasonCatalogs"].get("hold", {}).get("items", []):
        if item.get("deadlineFromIdle") and item.get("maxMinutes") is not None:
            err.append(f"причина удержания {item['id']}: срок из порогов молчания (deadlineFromIdle) — maxMinutes должен быть null")
        # Срок у причины обязателен — и у причин оператора, и у системных: без него инцидент лежал бы отложенным
        # бесконечно (§4, правило 7; RULE-135)
        mm = item.get("maxMinutes")
        if not item.get("deadlineFromIdle") and not (isinstance(mm, int) and not isinstance(mm, bool) and mm >= 1):
            err.append(f"причина удержания {item['id']}: нет срока — maxMinutes целое от 1 (§4, правило 7; RULE-135)")

    # Результат «Итога» (finish) — один и только с обязательными шагами: им закрывают пройденный сценарий (ARCH-08 в7)
    finishing = [i for i in w["reasonCatalogs"].get("close_result", {}).get("items", []) if i.get("finish")]
    if len(finishing) != 1 or finishing[0].get("requiredStepSet") in (None, "none"):
        err.append("результаты закрытия: finish — ровно у одного, и у него есть набор обязательных шагов")
    for item in w["reasonCatalogs"].get("close_result", {}).get("items", []):
        rid = item["id"]
        if item["permission"] not in perms:
            err.append(f"результат {rid}: нет права {item['permission']}")
        for x in item["fromStates"] + item["ownerOnlyInStates"]:
            if x not in states:
                err.append(f"результат {rid}: нет состояния {x}")
        if item["requiredStepSet"] not in step_sets:
            err.append(f"результат {rid}: нет набора шагов {item['requiredStepSet']}")
        if item.get("causeCatalog") and item["causeCatalog"] not in catalogs:
            err.append(f"результат {rid}: нет справочника {item['causeCatalog']}")

    exit_rule = w["validation"]["claimWithoutExitPermission"]
    for x in exit_rule["requiresAnyOf"] + exit_rule.get("appliesTo", []) + exit_rule.get("disables", []) + exit_rule.get("requiresAnyOfWithHoldLimit", []):
        if x not in perms:
            err.append(f"проверка §10.3: нет права {x}")
    # При лимите отложенных выходы — часть обычных, без «Отложить»: его закрывает лимит (RULE-136)
    limited = set(exit_rule.get("requiresAnyOfWithHoldLimit", []))
    if not limited or not limited < set(exit_rule["requiresAnyOf"]) or "incident:hold" in limited:
        err.append("проверка §10.3: requiresAnyOfWithHoldLimit — непустая часть requiresAnyOf без incident:hold (RULE-136)")
    # Без выхода из карточки не действует ни одно право входа в работу — и взять, и принять (RULE-102)
    for x in sorted(set(exit_rule.get("appliesTo", [])) - set(exit_rule.get("disables", []))):
        err.append(f"проверка §10.3: без выхода из карточки право {x} должно гаснуть (disables)")
    for s in w["validation"].get("typicalPermissionSets", {}).get("items", []):
        for x in s["permissions"]:
            if x not in perms:
                err.append(f"типовой набор {s['id']}: нет права {x}")
    # Состояния и категории в выражениях бейджей, фильтров и форм — словами машины (CEL.md, «Правила интерфейса»)
    ui = [(f"фильтр {q['id']}", q.get("expr", "")) for q in w["queueFilters"]]
    ui += [(f"бейдж {i + 1}", b.get("expr", "")) for i, b in enumerate(w["badges"]["rules"])]
    ui += [(f"форма {f['id']}", json.dumps(f, ensure_ascii=False)) for f in w["forms"]]
    for where, text in ui:
        for x in re.findall(r"\.state (?:==|!=) '(\w+)'", text) + [y for l in re.findall(r"\.state in \[([^\]]*)\]", text) for y in re.findall(r"'(\w+)'", l)]:
            if x not in states:
                err.append(f"{where}: нет состояния {x}")
        for l in re.findall(r"inCategory\([^,]+, \[([^\]]*)\]\)", text):
            for x in re.findall(r"'(\w+)'", l):
                if x not in cats:
                    err.append(f"{where}: нет категории {x}")
    guarded = w["navActions"]["items"] + [
        dict(w["scenarioEdit"], id="scenarioEdit"),
        {"id": "grouping.excludeGuards", "guards": w["grouping"].get("excludeGuards", [])},
    ]
    for item in guarded:
        for g in item.get("guards", []):
            if g["fn"] not in guards:
                err.append(f"{item['id']}: условие {g['fn']} не в реестре")
    for s in w["session"]["states"]:
        if s.get("permission") and s["permission"] not in perms:
            err.append(f"состояние оператора {s['id']}: нет права {s['permission']}")
    for i, b in enumerate(w["badges"]["rules"]):
        # Подпись бейджа — только ключом каталога (§14.9): текст без ключа исполнитель не покажет (BUG-51, PROC-25)
        if not b.get("labelKey") or "label" in b:
            err.append(f"бейдж {i + 1} ({b.get('expr')}): подпись — не ключом каталога labelKey (BUG-51)")

    # Сроки хранения (§14.11): закрытые — целое от 1; аудит — 0 (бессрочно) или от 365 до 36500 дней, по умолчанию 1095
    retention = w.get("retention", {})
    closed = retention.get("closedIncidentsDays")
    if not isinstance(closed, int) or isinstance(closed, bool) or closed < 1:
        err.append(f"retention.closedIncidentsDays = {closed!r}: нужно целое от 1 (§14.11)")
    audit = retention.get("auditDays")
    if not isinstance(audit, int) or isinstance(audit, bool) or not (audit == 0 or 365 <= audit <= 36500):
        err.append(f"retention.auditDays = {audit!r}: нужно 0 (бессрочно) или целое от 365 до 36500 (§14.11)")


def check_engine(w, err):
    """Смысл каждого слова реестров — в машине (CEL.md, ARCH-07): у условия expr, у эффекта do. Исполнитель
    прототипа своих правил не держит — разбор и типы выражений проверяет node tools/check_cel.mjs."""
    for kind, key in (("guards", "expr"), ("effects", "do")):
        for item in w["registries"][kind]:
            if key not in item:
                err.append(f"{'условие' if kind == 'guards' else 'эффект'} {item['fn']}: нет {key} — смысла слова в машине нет (ARCH-07)")
    path = os.path.join(ROOT, "prototype", "engine.js")
    with open(path, encoding="utf-8") as f:
        src = f.read()
    for block in ("GUARDS", "EFFECTS"):
        if f"const {block} = {{" in src:
            err.append(f"prototype/engine.js: снова таблица {block} — смысл условий и эффектов только в машине (ARCH-07)")

def check_api(w, o, err):
    schemas = o["components"]["schemas"]
    states = {s["id"] for s in w["states"]}
    api_states = set(schemas["StateId"]["enum"])
    if api_states != states:
        err.append(f"API StateId {sorted(api_states)} не совпадает с моделью {sorted(states)}")

    styles = {b["style"] for b in w["badges"]["rules"]}
    api_styles = set(schemas["Badge"]["properties"]["style"]["enum"])
    for x in styles - api_styles:
        err.append(f"API Badge.style: нет стиля {x}")

    catalogs = set(w["reasonCatalogs"])
    reasons = o["paths"].get("/operator/reference/reasons/{catalogId}", {})
    for p in reasons.get("parameters", []):
        enum = p.get("schema", {}).get("enum")
        if p.get("name") == "catalogId" and enum and set(enum) != catalogs:
            err.append(f"API catalogId {sorted(enum)} не совпадает со справочниками {sorted(catalogs)}")

    for name in set(re.findall(r'"\$ref": "#/components/schemas/([^"]+)"', json.dumps(o))):
        if name not in schemas:
            err.append(f"API: $ref на несуществующую схему {name}")

    # Ответы самого сервера до операции — с кодами контракта (решение 2026-10-29): 401 и 400 называют код из Problem.code;
    # код, названный в описании любого общего ответа, — из Problem.code
    codes = set(schemas["Problem"]["properties"]["code"]["enum"])
    responses = o["components"].get("responses", {})
    for name, code in (("Unauthorized", "UNAUTHENTICATED"), ("BadRequest", "BAD_REQUEST")):
        if code not in codes or f"`{code}`" not in responses.get(name, {}).get("description", ""):
            err.append(f"API: ответ {name} — код {code} должен быть в Problem.code и в описании ответа (решение 2026-10-29)")
    for name, resp in responses.items():
        for code in re.findall(r"Код `([A-Z_]+)`", resp.get("description", "")):
            if code not in codes:
                err.append(f"API: ответ {name} называет код {code}, а в Problem.code его нет")


def check_fixture(w, err):
    """Эталонный набор fixtures/demo.json с файлами сценариев (tools/fixture.py): время — UTC и не позже снимка,
    ссылки на людей, устройства, состояния, справочники и сценарии существуют, таймеры соответствуют состоянию.
    Набор — через fixture_with_rows: так до этих проверок доходят и порчи MUTATIONS"""
    fx = fixture_with_rows()
    utc = re.compile(r"^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$")
    captured = fx.get("capturedAt")
    if not captured or not utc.match(captured):
        err.append("эталон: capturedAt — время снимка в UTC, вида 2026-10-03T12:00:00Z")
        return

    def when(value, where):
        if value is None:
            return
        if not isinstance(value, str) or not utc.match(value):
            err.append(f"эталон: {where} — время в UTC вида 2026-10-03T12:00:00Z, а не «{value}»")
        elif value > captured:
            err.append(f"эталон: {where} позже снимка capturedAt")

    people = fx["people"]
    humans = {o["id"] for o in people["operators"]}
    groups = {g["id"] for g in people["dutyGroups"]}
    # Строка уточнения норматива со сценарием — сценарий из набора (ARCH-15.3)
    known_scenarios = {r.get("guid") for r in fx["scenarios"]["rows"]}
    for t in w["timers"]:
        for i, row in enumerate(t.get("overrides", [])):
            if "scenario" in row and row["scenario"] not in known_scenarios:
                err.append(f"таймер {t['id']}, overrides[{i}]: сценария {row['scenario']} нет в наборе")
    # Дежурные группы (§8.1): участники — люди с одной из ролей группы плюс названные отдельно
    for g in people["dutyGroups"]:
        if not g.get("roles") and not g.get("members"):
            err.append(f"эталон: дежурная группа {g['id']} — ни ролей, ни участников")
        for m in g.get("members", []):
            if m not in humans:
                err.append(f"эталон: дежурная группа {g['id']} — нет человека {m}")
    system = {a["id"] for a in people["system"]}
    devices = {d["id"] for d in fx["devices"]}
    fx_devices = {d["id"]: d for d in fx["devices"]}
    # Сущности МИ и Axxon — UUID, как в контракте; люди и группы людей — строки внешней системы (§5)
    uuid = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$")

    def node_ids(gs):
        for g in gs:
            yield g["id"]
            yield from node_ids(g.get("groups", []))

    entities = [("инцидент", i["guid"]) for i in fx["incidents"]]
    entities += [("тип события", i["eventType"].get("guid")) for i in fx["incidents"]]
    entities += [("устройство", d["id"]) for d in fx["devices"]]
    entities += [("группа устройств", g) for g in node_ids(fx["sourceGroups"])]
    entities += [("план", p["id"]) for p in fx.get("plans", [])]
    entities += [("сценарий", r.get("guid")) for r in fx["scenarios"]["rows"]]
    entities += [("группа доступа", a.get("id")) for a in fx.get("accessGroups", [])]
    entities += [("связь камер", l.get("id")) for l in fx.get("cameraLinks", [])]
    # Группы доступа (§5): роли, группы устройств и устройства существуют
    group_ids = set(node_ids(fx["sourceGroups"]))
    for a in fx.get("accessGroups", []):
        if not a.get("roles"):
            err.append(f"эталон: группа доступа «{a.get('name')}» — не назначена ни одной роли")
        for g in a.get("sourceGroups", []):
            if g not in group_ids:
                err.append(f"эталон: группа доступа «{a.get('name')}» — нет группы устройств {g}")
        for d in a.get("devices", []):
            if d not in devices:
                err.append(f"эталон: группа доступа «{a.get('name')}» — нет устройства {d}")
    # Связи камер (§19.1, RULE-49, RULE-70, решение 2026-12-10): у связи название, хотя бы одно устройство
    # и одна камера, устройства существуют, в cameras — только камеры набора, без повторов внутри связи;
    # устройство — не больше чем в одной связи, камера — в любом числе; у инцидента своих камер нет —
    # они из связи его источника
    link_of = {}
    for link in fx.get("cameraLinks", []):
        for dev in link.get("devices", []):
            if dev in link_of:
                err.append(f"эталон: устройство {dev} — в связях «{link_of[dev]}» и «{link.get('name') or link.get('id')}», а может быть только в одной (§19.1)")
            link_of.setdefault(dev, link.get("name") or link.get("id"))
    for link in fx.get("cameraLinks", []):
        name = link.get("name") or link.get("id")
        if not link.get("name"):
            err.append(f"эталон: связь камер {link.get('id')} — без названия")
        if not link.get("devices") or not link.get("cameras"):
            err.append(f"эталон: связь камер «{name}» — пустая: нужны хотя бы одно устройство и одна камера")
        for dev in link.get("devices", []):
            if dev not in devices:
                err.append(f"эталон: связь камер «{name}» — нет устройства {dev}")
        for cam in link.get("cameras", []):
            if cam not in devices or fx_devices[cam].get("type") != "camera":
                err.append(f"эталон: связь камер «{name}» — {cam} не камера набора")
        for key in ("devices", "cameras"):
            if len(set(link.get(key, []))) != len(link.get(key, [])):
                err.append(f"эталон: связь камер «{name}» — повтор в {key}")
    for inc in fx["incidents"]:
        if "cameras" in inc:
            err.append(f"эталон: {inc['number']} — камеры инцидента берутся из связей источника (cameraLinks), а не задаются у инцидента")
    # Каталог ролей (§5, §8.1): права — из каталога машины; роли людей, групп доступа и дежурных групп — из каталога
    perms = {p["key"] for p in w["permissions"]}
    roles = {r["name"] for r in fx.get("roles", [])}
    for r in fx.get("roles", []):
        for p in r.get("permissions", []):
            if p not in perms:
                err.append(f"эталон: у роли «{r['name']}» право {p} — нет в каталоге прав машины")
    used = [(f"человек {o['id']}", r) for o in people["operators"] for r in o.get("roles", [])]
    used += [(f"группа доступа «{a.get('name')}»", r) for a in fx.get("accessGroups", []) for r in a.get("roles", [])]
    used += [(f"дежурная группа {g['id']}", r) for g in people["dutyGroups"] for r in g.get("roles", [])]
    for where, r in used:
        if r not in roles:
            err.append(f"эталон: {where} — роли «{r}» нет в каталоге ролей (roles)")
    # Хранимое состояние: производное (RULE-99) не хранится
    agent_states = {st["id"] for st in w["session"]["states"] if not st.get("derived")}
    for o in people["operators"]:
        if o.get("agentState") not in agent_states:
            err.append(f"эталон: у человека {o['id']} состояние agentState «{o.get('agentState')}» — нет среди хранимых в session.states машины (§12.1, RULE-99)")
        # Причина нужна, если у состояния есть requiresReasonExpr и у поста есть причины перерыва (решение 2026-11-15)
        needs_reason = bool(w["session"]["breakReasons"]) and any(st["id"] == o.get("agentState") and st.get("requiresReasonExpr") for st in w["session"]["states"])
        if needs_reason and o.get("reasonId") not in {r["id"] for r in w["session"]["breakReasons"]}:
            err.append(f"эталон: у человека {o['id']} на перерыве причина reasonId «{o.get('reasonId')}» — нет в session.breakReasons (§12.1)")
        if not needs_reason and o.get("reasonId") is not None:
            err.append(f"эталон: у человека {o['id']} причина reasonId без перерыва (§12.1)")
        # С какого времени состояние (§23.2, план 90): момент снимка или раньше; у не входившего — нет
        when(o.get("stateSince"), f"people.operators[{o['id']}].stateSince")
        # Последний признак активности коллеги (§12.3, §23.2): с него молчит сессия; у не вошедшего сессии нет
        when(o.get("lastSeenAt"), f"people.operators[{o['id']}].lastSeenAt")
        if o.get("lastSeenAt") and o.get("agentState") == "offline":
            err.append(f"эталон: у вышедшего {o['id']} признак активности lastSeenAt — сессии нет (§12.3)")
        if not isinstance(o.get("roles"), list) or not o["roles"]:
            err.append(f"эталон: у оператора {o['id']} нет ролей (roles) — ему ничего не видно (§5)")
    for kind, value in entities:
        if not isinstance(value, str) or not uuid.match(value):
            err.append(f"эталон: {kind} «{value}» — идентификатор не UUID")
    # Идентификатор связи камер — свой: не повторяется и не совпадает с другой сущностью набора
    link_ids = [l.get("id") for l in fx.get("cameraLinks", [])]
    others = {v for k, v in entities if k != "связь камер"}
    for lid in set(link_ids):
        if link_ids.count(lid) > 1 or lid in others:
            err.append(f"эталон: связь камер {lid} — идентификатор не уникален")
    plans = {p["id"] for p in fx.get("plans", [])}
    # Подпись плана (site) — площадка, то есть верхняя группа устройств (§1, план 87а)
    sites = {g["name"] for g in fx["sourceGroups"]}
    for p in fx.get("plans", []):
        if p.get("site") and p["site"] not in sites:
            err.append(f"эталон: план {p['id']} — площадки «{p['site']}» нет среди верхних групп устройств")
    for d in fx["devices"]:
        for key in ("address", "addressIm"):
            value = d.get(key)
            if value is not None and (not isinstance(value, str) or value != value.strip() or not value or len(value) > 500):
                err.append(f"эталон: устройство {d['id']} — {key} не строка 1–500 символов без пробелов по краям (§1)")
        if "deleted" in d and not isinstance(d["deleted"], bool):
            err.append(f"эталон: устройство {d['id']} — deleted не true/false")
    for inc in fx["incidents"]:
        for key in ("site", "siteType", "location"):
            if key in inc:
                err.append(f"эталон: {inc['number']} — поле {key}: площадки и места у инцидента нет, адрес — у устройства (§1)")
    groups_all = set()

    def collect(groups):
        for g in groups:
            groups_all.add(g["id"])
            collect(g.get("groups", []))

    collect(fx["sourceGroups"])
    for link in fx.get("helpLinks", []):
        scope, group, legacy = link.get("scope"), link.get("groupGuid"), link.get("legacySite")
        if "site" in link or scope not in ("shared", "group", "unassigned"):
            err.append(f"эталон: ссылка {link.get('id')} — область scope не shared, group или unassigned (§7)")
        elif (scope == "group") != (group is not None) or (group is not None and group not in groups_all):
            err.append(f"эталон: ссылка {link.get('id')} — groupGuid есть только у group и это группа набора (§7)")
        elif legacy is not None and scope != "unassigned":
            err.append(f"эталон: ссылка {link.get('id')} — legacySite только у «не назначена» (§7)")
    for d in fx["devices"]:
        pos = d.get("position")
        if pos and (pos.get("plan") not in plans or not all(isinstance(pos.get(k), (int, float)) for k in ("x", "y"))):
            err.append(f"эталон: устройство {d['id']} — положение на несуществующем плане или без x, y")
        if d.get("thumbnailUrl") and d.get("type") != "camera":
            err.append(f"эталон: устройство {d['id']} — картинка есть только у камеры")
    types = {t["id"] for t in fx["deviceTypes"]}
    states = {st["id"] for st in w["states"]}
    catalog = lambda name: {i["id"] for i in w["reasonCatalogs"][name]["items"]}
    if fx.get("operator") not in humans:
        err.append("эталон: operator — не оператор из people.operators")
    for d in fx["devices"]:
        if d["type"] not in types:
            err.append(f"эталон: у устройства {d['id']} неизвестный тип {d['type']}")

    def walk(nodes):
        for g in nodes:
            for dev in g.get("devices", []):
                if dev not in devices:
                    err.append(f"эталон: в группе {g['id']} неизвестное устройство {dev}")
            walk(g.get("groups", []))

    walk(fx["sourceGroups"])
    seen = set()
    for inc in fx["incidents"]:
        gid = inc["guid"]
        where = f"эталон: {gid}"
        if gid in seen:
            err.append(f"{where} встречается дважды")
        seen.add(gid)
        st = inc["state"]
        if st not in states:
            err.append(f"{where}: нет состояния {st}")
        # Сценарий и прохождение инцидента проверяет tools/check_scenarios.py (машина сценариев)
        for dev in inc["devices"]:
            if dev not in devices:
                err.append(f"{where}: неизвестное устройство {dev}")
        if inc["owner"] is not None and inc["owner"] not in humans:
            err.append(f"{where}: владелец {inc['owner']} — не оператор (owner — только человек, §8.1)")
        if inc["assignmentGroup"] is not None and inc["assignmentGroup"] not in groups:
            err.append(f"{where}: неизвестная дежурная группа {inc['assignmentGroup']}")
        # Последняя группа-адресат (§2.2, решение 16 плана 90): дежурная группа набора; адресован группе — она же
        if inc.get("lastAssignedGroup") is not None and inc["lastAssignedGroup"] not in groups:
            err.append(f"{where}: lastAssignedGroup {inc['lastAssignedGroup']} — не дежурная группа (§2.2)")
        if inc["assignmentGroup"] is not None and inc.get("lastAssignedGroup") != inc["assignmentGroup"]:
            err.append(f"{where}: адресован группе {inc['assignmentGroup']}, а lastAssignedGroup — {inc.get('lastAssignedGroup')} (§2.2)")
        if inc["closedBy"] is not None and inc["closedBy"] not in humans:
            err.append(f"{where}: закрыл неизвестный {inc['closedBy']}")
        if inc["holdReason"] is not None and inc["holdReason"] not in catalog("hold"):
            err.append(f"{where}: нет причины удержания {inc['holdReason']}")
        if inc["closeResult"] is not None and inc["closeResult"] not in catalog("close_result"):
            err.append(f"{where}: нет результата закрытия {inc['closeResult']}")
        cause_cat = next((r.get("causeCatalog") for r in w["reasonCatalogs"]["close_result"]["items"] if r["id"] == inc["closeResult"]), None)
        if inc["closeCause"] is not None and (not cause_cat or inc["closeCause"] not in catalog(cause_cat)):
            err.append(f"{where}: нет причины {inc['closeCause']} в справочнике результата {inc['closeResult']}")
        when(inc["occurredAt"], f"{gid}.occurredAt")
        when(inc["closedAt"], f"{gid}.closedAt")
        # Первое принятие (§2.2, план 90): кто и когда первым взял — человек; без взятия — оба пусты
        when(inc.get("acceptedAt"), f"{gid}.acceptedAt")
        if (inc.get("acceptedAt") is None) != (inc.get("acceptedBy") is None):
            err.append(f"{where}: acceptedAt и acceptedBy — только вместе (§2.2)")
        if inc.get("acceptedBy") is not None and inc["acceptedBy"] not in humans:
            err.append(f"{where}: первым принял {inc['acceptedBy']} — не оператор (§2.2)")
        if inc.get("acceptedAt") is not None and inc.get("noReaction"):
            err.append(f"{where}: принятый не бывает без реакции — acceptedAt и noReaction вместе (§2.2)")
        # Дежурная группа до принятия (§2.2, решение 16 плана 90) — как у машины: последняя группа-адресат по журналу
        # до первого принятия (закрытия без взятия), иначе первая дежурная группа принявшего (закрывшего); не ставилась — null
        # Закрытый без взятия — по первому закрытию в журнале: переоткрытие и новое закрытие группу не меняют
        first_close = next((j["at"] for j in inc["journal"] if j["template"].rsplit(".", 1)[-1] in ("close", "close_linked")), inc.get("closedAt"))
        moment = inc.get("acceptedAt") or (first_close if inc.get("noReaction") else None)
        if moment is None:
            if inc.get("acceptedGroup") is not None:
                err.append(f"{where}: acceptedGroup {inc['acceptedGroup']} у не принятого (§2.2)")
        else:
            by_name = {g["name"]: g["id"] for g in people["dutyGroups"]}
            last = None
            for j in inc["journal"]:
                if j["at"] < moment and j["template"].rsplit(".", 1)[-1] in ("create_to_group", "transfer", "auto_escalate", "resolution_escalate", "addressee_signed_out_to_group"):
                    last = by_name.get((j.get("vars") or {}).get("targetName")) or last
            who = inc.get("acceptedBy") or inc.get("closedBy")
            # Состав дежурной группы (§8.1) — как membersOf прототипа: люди с одной из её ролей и вписанные в members
            person_roles = set(next((o.get("roles", []) for o in people["operators"] if o["id"] == who), []))
            expected = last or next((g["id"] for g in people["dutyGroups"] if who in g.get("members", []) or person_roles & set(g.get("roles", []))), None)
            if inc.get("acceptedGroup") != expected:
                err.append(f"{where}: acceptedGroup — {inc.get('acceptedGroup')}, а по журналу и группам — {expected} (§2.2)")
        for b in inc.get("breaches", []):
            when(b.get("at"), f"{gid}.breaches[].at")
        times = []
        for j in inc["journal"]:
            when(j["at"], f"{gid}.journal[].at")
            times.append(j["at"])
            if j["actor"] is not None and j["actor"] not in humans | groups | system:
                err.append(f"{where}: в журнале неизвестный участник {j['actor']}")
        if times != sorted(times):
            err.append(f"{where}: журнал не по времени")
        t = inc["timers"]
        for name, timer in t.items():
            if timer and "startedAt" in timer:
                when(timer["startedAt"], f"{gid}.timers.{name}.startedAt")
        # Какие таймеры идут — по состоянию (§4); длительность в наборе не задаётся
        expect = {
            "new": ("reaction",),
            "pending_acceptance": ("reaction",),
            "in_progress": ("resolution",),
            "on_hold": ("resolution", "hold"),
            "closed": (),
        }.get(st, ())
        # Норматив закрытия, однажды запущенный, у нового и ожидающего принятия стоит с остатком (§4, правило 6):
        # инцидент брали в работу и вернули или передали — он не идёт, а leftSec
        paused = st in ("new", "pending_acceptance") and "leftSec" in (t.get("resolution") or {})
        running = tuple(n for n in ("reaction", "resolution", "hold") if t.get(n) and not (n == "resolution" and paused))
        if running != expect:
            err.append(f"{where}: в состоянии {st} должны идти таймеры: {', '.join(expect) or 'никакие'}, а заданы: {', '.join(running) or 'никакие'}")
        if st == "on_hold" and "leftSec" not in (t.get("resolution") or {}):
            err.append(f"{where}: у отложенного норматив закрытия стоит — leftSec, а не startedAt")
    # Лимиты (§10.2) — у каждого оператора, не только у оператора стенда
    for state, limit, name in (("in_progress", w["limits"]["maxActive"], "в работе"), ("on_hold", w["limits"]["maxOnHold"], "отложено")):
        per = {}
        for inc in fx["incidents"]:
            if inc["state"] == state and inc["owner"]:
                per[inc["owner"]] = per.get(inc["owner"], 0) + 1
        for who, n in per.items():
            if limit is not None and n > limit:
                err.append(f"эталон: у {who} {name} {n}, лимит — {limit} (§10.2)")


def fixture_with_rows():
    """Эталонный набор с строками сценариев, как tools/fixture.load(), но demo.json — открытием этого модуля: так порчи
    MUTATIONS доходят и до него."""
    with open(os.path.join(DIR, "fixtures", "demo.json"), encoding="utf-8") as f:
        fx = json.load(f)
    fx["scenarios"]["rows"] = [fixture.row(script) for _, script in fixture.scenario_files()]
    return fx


CONDITION_FIELDS = ("eventTypeId", "deviceGuid", "deviceTypeId", "sourceGroupGuid")


def check_rules(fx, err):
    """Правила-фильтры эталонного набора и события инцидентов (§14.5, ARCH-15). Правило — как incident_rules сервера
    МИ: guid и createdAt уникальны, createdAt не позже снимка; приоритет — число справочника (§2.5); сценарии есть
    в scenarios.rows; условие — хоть одно поле, поля ссылаются на то, что есть в наборе; тип события — только вместе
    с устройством или типом устройства (§14.5: сервер иное не сохраняет). У каждого типа события инцидентов — ровно
    одно базовое правило (условия — только тип события и тип устройства) и оно покрывает тип устройства-источника
    каждого инцидента этого типа события. У инцидента — событие, номер тревоги
    и правило; у инцидентов одного события — один номер тревоги, одно устройство-источник, один тип и разные
    сценарии; номер тревоги — номер инцидента этого события, у которого номер тревоги свой; у разных событий —
    разные номера; сценарий инцидента — в сценариях его правила. Порядок создания и победителя §14.5 на снимке не сверяются:
    инциденты набора собраны руками, известные расхождения — в $commentRules набора."""
    rules = fx.get("rules")
    if not isinstance(rules, list):
        err.append("эталон: нет раздела rules — правила-фильтры (§14.5, ARCH-15)")
        return
    captured = fx.get("capturedAt") or ""
    scenarios = {r["guid"] for r in fx["scenarios"]["rows"]}
    levels = {p.get("value") for p in fx.get("priorities") or []}
    event_types = {i["eventType"]["id"] for i in fx["incidents"]}
    devices = {d["id"] for d in fx["devices"]}
    device_types = {t["id"] for t in fx["deviceTypes"]}

    def node_ids(gs):
        for g in gs:
            yield g["id"]
            yield from node_ids(g.get("groups", []))

    groups = set(node_ids(fx["sourceGroups"]))
    known = {"eventTypeId": event_types, "deviceGuid": devices, "deviceTypeId": device_types, "sourceGroupGuid": groups}
    for key in ("guid", "createdAt"):
        for d in duplicates([r.get(key) for r in rules]):
            err.append(f"эталон: правила — {key} {d} повторяется (§14.5)")
    by_guid = {r.get("guid"): r for r in rules}
    for r in rules:
        name = f"эталон: правило «{r.get('name') or r.get('guid')}»"
        if not isinstance(r.get("createdAt"), str) or r["createdAt"] > captured:
            err.append(f"{name} — createdAt позже снимка capturedAt или не задан")
        if r.get("priority") not in levels:
            err.append(f"{name} — приоритет «{r.get('priority')}», которого нет в справочнике (§2.5)")
        for s in r.get("scenarios", []):
            if s not in scenarios:
                err.append(f"{name} — нет сценария {s} в scenarios.rows")
        for c in r.get("conditions", []):
            if not any(c.get(k) for k in CONDITION_FIELDS):
                err.append(f"{name} — условие без единого поля (§14.5)")
            if c.get("eventTypeId") and not c.get("deviceGuid") and not c.get("deviceTypeId"):
                err.append(f"{name} — условие с типом события «{c['eventTypeId']}» без устройства и типа устройства (§14.5)")
            for k, v in c.items():
                if k not in known:
                    err.append(f"{name} — у условия неизвестное поле {k}")
                elif v not in known[k]:
                    err.append(f"{name} — условие {k} «{v}»: такого в наборе нет")
        if not r.get("conditions"):
            err.append(f"{name} — без условий")
    dev_type = {d["id"]: d.get("type") for d in fx["devices"]}

    def is_base(r, t):
        conds = r.get("conditions", [])
        return bool(r.get("scenarios")) and bool(conds) and all(c.get("eventTypeId") == t and set(c) <= {"eventTypeId", "deviceTypeId"} for c in conds)

    for t in sorted(event_types):
        base = [r for r in rules if is_base(r, t)]
        if len(base) != 1:
            err.append(f"эталон: у типа события {t} базовых правил {len(base)}, а нужно одно — условия только тип события и тип устройства (§14.5)")
            continue
        covered = {c.get("deviceTypeId") for c in base[0]["conditions"]}
        sources = {dev_type.get(i["devices"][0]) for i in fx["incidents"] if i["eventType"]["id"] == t and i.get("devices")}
        for d in sorted(sources - covered, key=str):
            err.append(f"эталон: базовое правило «{base[0].get('name')}» не покрывает тип устройства {d} инцидентов типа события {t} (§14.5)")
    events = {}
    for inc in fx["incidents"]:
        where = f"эталон: {inc['number']}"
        if not inc.get("eventGuid") or not inc.get("alarmNumber") or not inc.get("ruleGuid"):
            err.append(f"{where} — нет eventGuid, alarmNumber или ruleGuid (§14.5)")
            continue
        events.setdefault(inc["eventGuid"], []).append(inc)
        rule = by_guid.get(inc["ruleGuid"])
        if rule is None:
            err.append(f"{where} — нет правила {inc['ruleGuid']}")
        elif inc.get("scenarioGuid") not in rule.get("scenarios", []):
            err.append(f"{where} — сценарий не из сценариев его правила «{rule.get('name')}» (§14.5)")
    alarms = {}
    for guid, group in events.items():
        where = f"эталон: событие {guid}"
        numbers = sorted(i["number"] for i in group)
        if len({i["alarmNumber"] for i in group}) != 1:
            err.append(f"{where} — у инцидентов {', '.join(numbers)} разные номера тревоги (§14.5)")
        if len({i["devices"][0] for i in group}) != 1 or len({i["eventType"]["id"] for i in group}) != 1:
            err.append(f"{where} — у инцидентов {', '.join(numbers)} разные устройства-источники или типы")
        scen = [i.get("scenarioGuid") for i in group]
        if len(set(scen)) != len(scen):
            err.append(f"{where} — два инцидента одного сценария: {', '.join(numbers)} (§14.5, ключ «событие + сценарий»)")
        alarm = group[0]["alarmNumber"]
        if not any(i["number"] == alarm and i["alarmNumber"] == i["number"] for i in group):
            err.append(f"{where} — номер тревоги {alarm} — не номер инцидента этого события с собственным номером тревоги (§14.5)")
        if alarm in alarms:
            err.append(f"{where} — номер тревоги {alarm} уже у события {alarms[alarm]}")
        alarms[alarm] = guid


def check_intake(w, err):
    """Раздел intake машины (§14.5, ARCH-15): как событие становится инцидентами — ключ уникальности из полей Incident,
    определения выбора правила и переход появления с trigger: event."""
    intake = w.get("intake")
    if not isinstance(intake, dict):
        err.append("машина: нет раздела intake — как событие становится инцидентами (§14.5, ARCH-15)")
        return
    defs = w.get("cel", {}).get("definitions", {})
    fields = w.get("cel", {}).get("types", {}).get("Incident", {})
    for key in ("match", "winner"):
        if intake.get(key) not in defs:
            err.append(f"машина: intake.{key} — нет определения {intake.get(key)} в cel.definitions")
    if defs.get(intake.get("match"), {}).get("returns") != "bool":
        err.append("машина: intake.match — определение должно давать bool")
    if defs.get(intake.get("winner"), {}).get("returns") != "list<Rule>":
        err.append("машина: intake.winner — определение должно давать list<Rule>")
    # Появление — один из переходов intake.create по адресации правила-победителя (§8.1, М1): каждый — trigger: event
    # без исходного состояния, других переходов появления нет; у каждого ровно одно условие ruleAddressingIs, и
    # значения none, group, queue покрыты по одному разу — из трёх выполняется ровно один
    create = intake.get("create")
    by_id = {t["id"]: t for t in w["transitions"]}
    if not isinstance(create, list) or not create:
        err.append(f"машина: intake.create {create!r} — нужен список переходов появления (§14.5, §8.1)")
    else:
        for i in create:
            t = by_id.get(i)
            if t is None or t.get("trigger") != "event" or t.get("from") != []:
                err.append(f"машина: intake.create — нет перехода {i} с trigger: event и from: [] (§14.5)")
        for t in w["transitions"]:
            if t.get("trigger") == "event" and t["id"] not in create:
                err.append(f"машина: переход {t['id']} с trigger: event не в intake.create (§14.5)")
        seen = []
        addressing = {}
        for i in create:
            g = [x for x in by_id.get(i, {}).get("guards", []) if x.get("fn") == "ruleAddressingIs"]
            if len(g) != 1:
                err.append(f"машина: intake.create — у {i} условий ruleAddressingIs {len(g)}, нужно ровно одно (§8.1)")
                continue
            seen.append(str(g[0].get("args", [""])[0]).strip("'\""))
            addressing[seen[-1]] = by_id.get(i, {})
        if sorted(seen) != ["group", "none", "queue"]:
            err.append(f"машина: intake.create — адресация {sorted(seen)}, нужно по одному разу none, group, queue (§8.1)")
        check_intake_addressing(w, create, addressing, err)
    key = intake.get("uniqueKey")
    if not isinstance(key, list) or not key or any(k not in fields for k in key):
        err.append(f"машина: intake.uniqueKey {key} — нужны поля Incident (§14.5)")
    # Ключ считают до создания инцидента — исполнитель (intake в engine.js) и модель (createOk): только поля, известные
    # к этому моменту (PROC-93)
    elif any(k not in ("eventGuid", "eventType", "scenario") for k in key):
        err.append(f"машина: intake.uniqueKey {key} — до создания инцидента известны только eventGuid, eventType, scenario (PROC-93)")
    # Полное равенство в ruleBeats решает порядок списка правил: он задан машиной, а не порядком строк в базе
    rule = w.get("cel", {}).get("types", {}).get("Rule", {})
    if rule.get(intake.get("ruleOrder")) != "string":
        err.append(f"машина: intake.ruleOrder {intake.get('ruleOrder')!r} — нужно строковое поле Rule, по которому упорядочен список правил (§14.5)")


def split_ternary(expr):
    """Тернарное выражение CEL верхнего уровня «c ? a : b» → (c, a, b) без крайних пробелов; не тернарное — None.
    Скобки и строки в кавычках пропускаются; вложенный тернарный оператор — в b (правоассоциативно)"""
    depth, quote, q = 0, None, None
    for k, ch in enumerate(expr):
        if quote:
            quote = None if ch == quote else quote
        elif ch in "'\"":
            quote = ch
        elif ch in "([{":
            depth += 1
        elif ch in ")]}":
            depth -= 1
        elif depth == 0 and ch == "?" and q is None:
            q = k
        elif depth == 0 and ch == ":" and q is not None:
            return expr[:q].strip(), expr[q + 1:k].strip(), expr[k + 1:].strip()
    return None


def check_intake_addressing(w, create, addressing, err):
    """Адресация появления по дежурной группе правила (§8.1, М1): смысл трёх итогов ruleAddressing, условие
    ruleAddressingIs и что делает переход каждого итога. Порядок intake.create — первым переход без группы (create)."""
    d = w.get("cel", {}).get("definitions", {}).get("ruleAddressing", {})
    expr = " ".join(str(d.get("expr", "")).split())
    outer = split_ternary(expr)
    inner = split_ternary(outer[2]) if outer else None
    # x.ruleDutyGroup == '' ? 'none' : <группа есть и кто-то может принять сейчас> ? 'group' : 'queue'
    if d.get("returns") != "string" or list(d.get("params", {}).values()) != ["Incident"]:
        err.append("машина: определение ruleAddressing — нужно (x: Incident) → string (§8.1, М1)")
    elif not outer or not inner or outer[0] != "x.ruleDutyGroup == ''" or (outer[1], inner[1], inner[2]) != ("'none'", "'group'", "'queue'"):
        err.append(f"машина: ruleAddressing «{expr}» — нужно x.ruleDutyGroup == '' ? 'none' : … ? 'group' : 'queue' (§8.1, М1)")
    elif "isGroup(x.ruleDutyGroup)" not in inner[0] or "canAcceptNow(x.ruleDutyGroup, x, '')" not in inner[0]:
        err.append(f"машина: ruleAddressing — условие group «{inner[0]}» без isGroup(x.ruleDutyGroup) и canAcceptNow(x.ruleDutyGroup, x, '') (§8.1, §12.1, М1)")
    guard = next((g for g in w.get("registries", {}).get("guards", []) if g.get("fn") == "ruleAddressingIs"), {})
    if " ".join(str(guard.get("expr", "")).split()) != "ruleAddressing(incident) == expected" or guard.get("args") != ["expected"]:
        err.append(f"машина: условие ruleAddressingIs «{guard.get('expr')}» — нужно ruleAddressing(incident) == expected (§8.1, М1)")
    initial = next((s["id"] for s in w["states"] if s.get("initial")), None)
    effects = lambda t: [(e.get("fn"), e.get("args", [None])[0]) for e in t.get("effects", [])]  # noqa: E731
    want = {
        "none": (initial, ("setAssignmentGroup", "''"), None),
        "group": ("pending_acceptance", ("setAssignmentGroup", "incident.ruleDutyGroup"), None),
        "queue": (initial, ("setAssignmentGroup", "''"), ("notify", "alerts.target")),
    }
    for a, (to, group, notify) in want.items():
        t = addressing.get(a)
        if t is None:
            continue
        if t.get("to") != to or group not in effects(t) or (notify and notify not in effects(t)):
            err.append(f"машина: переход {t['id']} (адресация {a}) — нужно в {to}, {group[0]}({group[1]})"
                       f"{', notify(' + notify[1] + ')' if notify else ''} (§8.1, М1)")
    if addressing.get("none") and create and create[0] != addressing["none"]["id"]:
        err.append(f"машина: intake.create {create} — первым переход без группы правила {addressing['none']['id']} (§14.5, §8.1)")


def check_open_questions(err):
    """§15 правил: вопросы, оставленные открытыми этапом 1б (ARCH-15) — их не должно потеряться. Каждый назван
    характерными словами и стоит в таблице открытых вопросов, до строки «Решённые вопросы»."""
    path = os.path.join(ROOT, "Specification", "State_rules", "States rules IM.md")
    with open(path, encoding="utf-8") as f:
        text = f.read()
    start = text.index("\n## 15. Открытые вопросы")
    end = text.index("Решённые вопросы", start)
    section = text[start:end]
    for words in ("цепочка эскалации по службе",):
        if words not in section:
            err.append(f"правила, §15: нет вопроса «{words}» (ARCH-15)")
    # Решённые вопросы этапа 1б тоже не теряются: стоят в таблице «Решённые вопросы» с местом решения
    resolved = text[end:text.index("\n## ", end)]
    for words in ("дежурной группе правила",):
        if words not in resolved:
            err.append(f"правила, §15: вопрос «{words}» решён (М1, план 88), но его нет в «Решённых вопросах» (ARCH-15)")


def check_layers(err):
    """Интерфейс прототипа говорит только с API: не трогает исполнитель, демо-данные и сервер
    напрямую. Единственное место, где он их называет, — создание встроенного сервера."""
    path = os.path.join(ROOT, "prototype", "app.js")
    with open(path, encoding="utf-8") as f:
        lines = f.read().split("\n")
    forbidden = re.compile(r"\bIMEngine\b|\bengine\.|\bIM_FIXTURE\b|\bIM_COLLEAGUES\b|\bembedded\.(?!recorded)|\bserver\.handle\b")
    for n, line in enumerate(lines, 1):
        if "IMServer.create(" in line:
            continue
        if forbidden.search(line):
            err.append(f"app.js:{n}: интерфейс обращается к данным или исполнителю в обход API: {line.strip()[:80]}")


def check_literals(w, o, err):
    """Значения справочников машины (причины, результаты закрытия, причины перерыва) — данные:
    код прототипа их по имени не знает, иначе правило продублировано в коде и разойдётся с
    машиной при переименовании (BUG-22). Нужное свойство берётся из машины."""
    ids = set()
    for catalog in w["reasonCatalogs"].values():
        ids.update(item["id"] for item in catalog.get("items", []))
    ids.update(r["id"] for r in w["session"].get("breakReasons", []))
    # Вид записи аудита (AuditAction.kind контракта, §12.4) — не значение справочника, хоть и совпадает по имени
    # («break» — и причина перерыва, и вид записи); исключение — только в строке записи аудита audit(…)
    audit_kinds = set(o["components"]["schemas"]["AuditAction"]["properties"]["kind"]["enum"])
    # Состояние строки блока «Сейчас» (SupervisorNowRow.state контракта, §23.2) — тоже не значение справочника
    # («no_link» — и причина удержания, и состояние строки); исключение — только в строке с пометкой SupervisorNowRow.state
    row_states = set(o["components"]["schemas"]["SupervisorNowRow"]["properties"]["state"]["enum"])
    for name in ("app.js", "server.js", "engine.js"):
        with open(os.path.join(ROOT, "prototype", name), encoding="utf-8") as f:
            for n, line in enumerate(f, 1):
                for found in sorted(
                    i
                    for i in ids
                    if f'"{i}"' in line
                    and not (i in audit_kinds and re.search(r"\baudit\(", line))
                    and not (i in row_states and "SupervisorNowRow.state" in line)
                ):
                    err.append(f"{name}:{n}: значение справочника машины «{found}» в коде — нужное свойство берётся из машины")


def check_rules_tables(w, err):
    """Таблицы §6.1–§6.3 правил ссылаются на машину колонкой «В машине» (PROC-08): каждый
    переход и действие машины есть в правилах, лишних нет, «Откуда» и «Куда» совпадают."""
    path = os.path.join(ROOT, "Specification", "State_rules", "States rules IM.md")
    with open(path, encoding="utf-8") as f:
        lines = f.read().split("\n")
    transitions = {t["id"]: t for t in w["transitions"]}
    nav = {n["id"] for n in w["navActions"]["items"]}
    states = {s["id"] for s in w["states"]}
    extra = {"grouping", "bulk.createsGroup"}

    def rows(title):
        i = lines.index(title)
        table = []
        for line in lines[i + 1 :]:
            if line.startswith("#"):
                break
            if line.startswith("|"):
                table.append([c.strip() for c in line.strip("|").split("|")])
        head = table[0]
        if "В машине" not in head:
            err.append(f"правила, {title[4:]}: нет колонки «В машине»")
            return []
        return [dict(zip(head, r)) for r in table[2:]]

    found = {"transition": set(), "nav": set()}
    for title, kind in (("### 6.1. Ручные переходы", "transition"), ("### 6.2. Автоматические переходы", "transition"), ("### 6.3. Действия без смены состояния", "nav")):
        for row in rows(title):
            name = re.sub(r"\*", "", next(iter(row.values())))
            ids = re.findall(r"`([^`]+)`", row["В машине"])
            # §6.3: и ручной переход без смены состояния (комментарий, ТЗ-18, 19) — у него форма и эффекты, поэтому он переход
            known = transitions if kind == "transition" else nav | {i for i, t in transitions.items() if t["trigger"] == "manual" and not t.get("to")}
            for i in ids:
                if i in known:
                    found["transition" if i in transitions else kind].add(i)
                elif i not in extra:
                    err.append(f"правила, «{name}»: в колонке «В машине» `{i}` — такого в машине нет")
            mine = [i for i in ids if i in transitions]
            if kind != "transition" or len(mine) != 1:
                continue
            t = transitions[mine[0]]
            got_from = set(re.findall(r"`(\w+)`", row.get("Откуда", ""))) & states
            if got_from != set(t["from"]):
                err.append(f"правила, «{name}»: откуда {sorted(got_from)}, в машине `{t['id']}` — {sorted(t['from'])}")
            got_to = set(re.findall(r"`(\w+)`", row.get("Куда", ""))) & states
            if got_to != ({t["to"]} if t.get("to") else set()):
                err.append(f"правила, «{name}»: куда {sorted(got_to) or 'не меняется'}, в машине `{t['id']}` — {t.get('to') or 'не меняется'}")
    for i in sorted(set(transitions) - found["transition"]):
        err.append(f"переход машины `{i}` не упомянут в правилах (§6.1, §6.2, колонка «В машине»)")
    for i in sorted(nav - found["nav"]):
        err.append(f"действие машины `{i}` не упомянуто в правилах (§6.3, колонка «В машине»)")


def check_rules_diagram(w, err):
    """Диаграмма §3 правил показывает каждую смену состояния машины (RULE-35): для перехода с
    `to` — стрелка «откуда → куда». Переходы без смены состояния (нарушения, потолок) не рисуются."""
    path = os.path.join(ROOT, "Specification", "State_rules", "States rules IM.md")
    with open(path, encoding="utf-8") as f:
        text = f.read()
    block = text.split("```mermaid", 1)[1].split("```", 1)[0]
    drawn = set(re.findall(r"^\s*(\w+) --> (\w+)", block, re.M))
    initial = [s["id"] for s in w["states"] if s.get("initial")]
    starts = re.findall(r"^\s*\[\*\] --> (\w+)", block, re.M)
    # Первая стрелка из [*] — в начальное состояние; остальные — куда ведут другие переходы появления (from: [],
    # §8.1, М1): create_to_group — сразу в pending_acceptance
    appear = {t["to"] for t in w["transitions"] if t.get("from") == [] and t.get("to")}
    if initial and (starts[:1] != initial[:1] or set(starts) != appear | set(initial[:1]) or len(set(starts)) != len(starts)):
        err.append(f"диаграмма §3 правил: начало [*] ведёт в {starts}, а нужно в начальное состояние машины {initial[0]} "
                   f"и туда, куда ведут переходы появления: {sorted(appear)} (RULE-46)")
    for t in w["transitions"]:
        if not t.get("to"):
            continue
        for src in t["from"]:
            if (src, t["to"]) not in drawn:
                err.append(f"диаграмма §3 правил: нет стрелки {src} → {t['to']} (переход `{t['id']}`)")


def check_rules_example(w, err):
    """Пример строки схемы в §14.8 правил — точная копия перехода машины с тем же id (DOC-35):
    разработчик берёт его за образец. Сравниваются данные, а не текст."""
    path = os.path.join(ROOT, "Specification", "State_rules", "States rules IM.md")
    with open(path, encoding="utf-8") as f:
        text = f.read()
    section = text.split("### 14.8.", 1)[1].split("\n### ", 1)[0]
    found = re.search(r"```json\n(.*?)\n```", section, re.S)
    if not found:
        err.append("§14.8 правил: нет примера строки схемы в блоке ```json")
        return
    try:
        example = json.loads(found.group(1))
    except json.JSONDecodeError as e:
        err.append(f"§14.8 правил: пример — не JSON ({e})")
        return
    machine = next((t for t in w["transitions"] if t["id"] == example.get("id")), None)
    if machine is None:
        err.append(f"§14.8 правил: в машине нет перехода `{example.get('id')}` из примера")
    elif example != machine:
        diff = sorted(k for k in set(example) | set(machine) if example.get(k) != machine.get(k))
        err.append(f"§14.8 правил: пример `{example['id']}` расходится с машиной — {', '.join(diff)}")


def check_fixture_journal(w, err):
    """Записи журнала эталонного набора — те, что пишут машина и сервер (DATA-04, DATA-05): ключ
    записи журнала из машины (appendLog, messages, alerts.noRecipientLog) и ровно его подстановки
    по русской строке каталога (§14.9). История в наборе выглядит так, как её записала бы система."""
    with open(os.path.join(ROOT, "Specification", "Workflow_machine", "fixtures", "demo.json"), encoding="utf-8") as f:
        fx = json.load(f)
    with open(os.path.join(DIR, "strings", "ru.json"), encoding="utf-8") as f:
        ru = json.load(f)
    known = {e["args"][0] for t in w["transitions"] for e in t.get("effects", []) if e["fn"] == "appendLog"}
    known |= {k for k in w.get("messages", {}) if k.startswith("workflow.journal.")} | {w["alerts"]["noRecipientLog"]}
    for inc in fx["incidents"]:
        for entry in inc.get("journal", []):
            key = entry.get("template") or ""
            if key not in known:
                err.append(f"эталон: {inc['number']} — запись журнала «{key}», которой машина и сервер не пишут (DATA-05)")
                continue
            need = set(re.findall(r"\{\s*(\w+)\s*[,}]", ru.get(key, "")))
            if set(entry.get("vars") or {}) != need:
                err.append(f"эталон: {inc['number']} — у записи {key} подстановки {sorted(entry.get('vars') or {})}, а нужны {sorted(need)}")


def check_fixture_history(w, err):
    """Журнал каждого инцидента эталонного набора — цепочка переходов машины (DATA-06): первая
    запись — появление (`create` или текст источника), каждая запись перехода — из того состояния,
    где инцидент был, последняя приводит в его состояние; записи идут по времени, а у закрытого
    время закрытия — время записи «Закрыто». Число передач — transferCount, уровень эскалации без
    автоэскалации в журнале — 0 (RULE-76). Записи, которые не переходы (макрос, шаг сценария), не
    меняют состояние."""
    with open(os.path.join(ROOT, "Specification", "Workflow_machine", "fixtures", "demo.json"), encoding="utf-8") as f:
        fx = json.load(f)
    by_key = {}
    for t in w["transitions"]:
        for e in t.get("effects", []):
            if e["fn"] == "appendLog":
                by_key.setdefault(e["args"][0], []).append(t)
    appear = {"workflow.journal.create", "workflow.journal.source"}
    # «Закрыть» из состояния — по строке результата закрытия (fromStates), а не по from перехода
    close_from = {r["id"]: r["fromStates"] for r in w["reasonCatalogs"]["close_result"]["items"]}
    prefix = "workflow.catalog.close_result."
    for inc in fx["incidents"]:
        n, journal = inc["number"], inc.get("journal", [])
        if not journal or journal[0].get("template") not in appear:
            err.append(f"эталон: {n} — журнал начинается не с появления инцидента (DATA-06)")
            continue
        state, last, close_at = "new", journal[0]["at"], None
        for entry in journal[1:]:
            key = entry.get("template")
            if entry["at"] < last:
                err.append(f"эталон: {n} — запись {key} раньше предыдущей ({entry['at']} < {last})")
            last = entry["at"]
            if key in appear:
                err.append(f"эталон: {n} — второе появление в журнале ({key})")
                continue
            if key not in by_key:
                continue
            tr = next((t for t in by_key[key] if state in t["from"]), None)
            if not tr:
                err.append(f"эталон: {n} — запись {key}: переход {', '.join(t['id'] for t in by_key[key])} не идёт из «{state}» (DATA-06)")
                break
            if tr["id"] == "close":
                label = ((entry.get("vars") or {}).get("closeResultLabel") or [""])[0]
                result = label[len(prefix):] if label.startswith(prefix) else inc.get("closeResult")
                if state not in close_from.get(result, []):
                    err.append(f"эталон: {n} — закрыт «{result}» из «{state}», а этот результат — только из {close_from.get(result)} (DATA-06)")
                    break
            state = tr["to"] or state
            if state == "closed":
                close_at = entry["at"]
        else:
            if state != inc["state"]:
                err.append(f"эталон: {n} — журнал приводит в «{state}», а у инцидента «{inc['state']}» (DATA-06)")
            # Передачи считает transferCount; уровень меняет только автоэскалация (RULE-76)
            keys = [e.get("template") for e in journal]
            transfers = keys.count("workflow.journal.transfer")
            escalated = any(k in ("workflow.journal.auto_escalate", "workflow.journal.resolution_escalate") for k in keys)
            if (inc.get("transferCount") or 0) != transfers:
                err.append(f"эталон: {n} — transferCount {inc.get('transferCount') or 0}, а передач в журнале {transfers} (RULE-76)")
            if not escalated and inc.get("escalationLevel"):
                err.append(f"эталон: {n} — уровень эскалации {inc['escalationLevel']}, а автоэскалации в журнале нет: передача уровень не меняет (RULE-76)")
            elif state == "closed" and inc.get("closedAt") != close_at:
                err.append(f"эталон: {n} — время закрытия {inc.get('closedAt')}, а запись «Закрыто» — {close_at}")


def check_fixture_media(err):
    """Панели инцидента эталонного набора (`media`, в API `mediaKinds`, §19.1) сходятся с камерами
    и планом (DATA-07): камеры есть — видео не скрыто; карта — только если есть план. Камеры — из
    связей источника, план — тот, где стоит источник, устройство или камера события; ни у кого
    положения нет — плана нет (как planOf сервера)."""
    with open(os.path.join(ROOT, "Specification", "Workflow_machine", "fixtures", "demo.json"), encoding="utf-8") as f:
        fx = json.load(f)
    devices = {d["id"]: d for d in fx["devices"]}
    for inc in fx["incidents"]:
        src = inc["devices"][0]
        cameras = [c for link in fx["cameraLinks"] if src in link["devices"] for c in link["cameras"]]
        placed = next((devices[i]["position"] for i in [*inc["devices"], *cameras] if (devices.get(i) or {}).get("position")), None)
        plan = next((p for p in fx["plans"] if placed and p["id"] == placed["plan"]), None)
        media = inc.get("media")
        if media not in ("video", "map", "both"):
            err.append(f"эталон: {inc['number']} — media «{media}», а нужно video, map или both (§19.1)")
        elif cameras and media == "map":
            err.append(f"эталон: {inc['number']} — видео скрыто (media «map»), а камер по связям источника {len(cameras)} (DATA-07)")
        elif not cameras and media != "map":
            err.append(f"эталон: {inc['number']} — media «{media}», а камер по связям источника нет")
        elif not plan and media != "video":
            err.append(f"эталон: {inc['number']} — media «{media}», а плана нет")


def check_fixture_places(err):
    """Адрес устройства и план сходятся с деревом групп устройств (DATA-12): у плана есть
    площадка; план «Площадка · часть» — только для устройств, у которых эта часть (этаж, корпус) на
    пути группы; адрес из источника «Площадка, часть, …», где часть — название группы площадки, — это
    группа на пути устройства. Иначе фильтр по группе, план и адрес показывают оператору разное."""
    with open(os.path.join(ROOT, "Specification", "Workflow_machine", "fixtures", "demo.json"), encoding="utf-8") as f:
        fx = json.load(f)
    paths, names = {}, {}

    def walk(groups, path):
        for g in groups:
            here = path + [g["name"]]
            names.setdefault(here[0], set()).add(g["name"])
            for d in g.get("devices", []):
                paths.setdefault(d, []).append(here)
            walk(g.get("groups", []), here)

    walk(fx["sourceGroups"], [])
    plans = {p["id"]: p for p in fx["plans"]}
    for p in fx["plans"]:
        if not p.get("site"):
            err.append(f"эталон: у плана «{p['name']}» нет площадки (DATA-12)")
    for d in fx["devices"]:
        plan = plans.get((d.get("position") or {}).get("plan"))
        if not plan or not plan.get("site"):
            continue
        part = plan["name"].split(" · ", 1)[1] if " · " in plan["name"] else None
        mine = [x for x in paths.get(d["id"], []) if x[0] == plan["site"]]
        if not mine or (part and not any(part in x for x in mine)):
            where = "; ".join(" / ".join(x) for x in paths.get(d["id"], [])) or "ни в одной группе"
            err.append(f"эталон: устройство «{d['name']}» — на плане «{plan['name']}», а в группах: {where} (DATA-12)")
    # Адрес источника — «почтовый адрес объекта, часть, …» ($commentAddresses набора)
    site_of = {g["address"]: g["name"] for g in fx["sourceGroups"] if isinstance(g.get("address"), str)}
    for d in fx["devices"]:
        address = d.get("address") or ""
        postal = next((a for a in site_of if address.startswith(a + ", ")), None)
        if postal is None:
            continue
        site, head = site_of[postal], address[len(postal) + 2:].split(",")[0].strip()
        if head not in names.get(site, set()):
            continue
        src = paths.get(d["id"], [])
        if not any(head in x for x in src if x[0] == site):
            where = "; ".join(" / ".join(x) for x in src) or "ни в одной группе"
            err.append(f"эталон: устройство «{d['name']}» — адрес «{d['address']}», а в группах: {where} — фильтр по «{head}» его не покажет (DATA-12)")
    # Адрес по объекту ($commentAddresses набора, §1, §19.1): у объекта (верхней группы с адресом) — почтовый адрес,
    # у каждого адреса его устройств (источника и МИ) почтовая часть — та же; устройство одного объекта — не в другом.
    # Функциональные группы (в них устройства разных объектов) и вложенные группы — без адреса.
    def group_devices(g):
        return set(g.get("devices", [])).union(*(group_devices(s) for s in g.get("groups", [])))

    def nested_with_address(groups):
        return [g["id"] for g in groups if "address" in g] + [x for g in groups for x in nested_with_address(g.get("groups", []))]

    device_by_id = {d["id"]: d for d in fx["devices"]}
    device_object = {}
    for top in fx["sourceGroups"]:
        for gid in nested_with_address(top.get("groups", [])):
            err.append(f"эталон: у вложенной группы {gid} адрес — адрес только у объекта, верхней группы (§19.1)")
        postal = top.get("address")
        if postal is None:
            continue
        if not isinstance(postal, str) or postal != postal.strip() or not postal or len(postal) > 500:
            err.append(f"эталон: у группы {top['id']} адрес не строка 1–500 символов без пробелов по краям (§1)")
            continue
        for dev in sorted(group_devices(top)):
            if dev in device_object:
                err.append(f"эталон: устройство {dev} в двух объектах — «{device_object[dev]}» и «{top['name']}»: чей адрес, неясно")
                continue
            device_object[dev] = top["name"]
            for key in ("address", "addressIm"):
                value = device_by_id.get(dev, {}).get(key)
                if isinstance(value, str) and value != postal and not value.startswith(postal + ", "):
                    err.append(f"эталон: устройство {dev}, {key} «{value}» — почтовая часть не адрес объекта «{top['name']}» «{postal}»")
    for d in fx["devices"]:
        if d["id"] not in device_object and (d.get("address") or d.get("addressIm")):
            err.append(f"эталон: у устройства {d['id']} адрес, а объекта с адресом у него нет — у объекта (верхней группы) адрес нужен")


def check_doc_numbers(w, o, err):
    """Числа и версия правил в документах совпадают с машиной и контрактом (PROC-09). Фраза
    ищется по образцу; не нашлась — тоже ошибка, иначе проверка молча перестала бы работать."""
    words = {"одна": 1, "две": 2, "три": 3, "четыре": 4, "пять": 5, "шесть": 6, "семь": 7, "восемь": 8}
    ops = [op for item in o["paths"].values() for m, op in item.items() if m in ("get", "post", "put", "patch", "delete")]
    test_ops = sum(1 for op in ops if "test-support" in (op.get("tags") or []))
    manual = sum(1 for t in w["transitions"] if t["trigger"] == "manual")
    with open(os.path.join(ROOT, "Specification", "State_rules", "States rules IM.md"), encoding="utf-8") as f:
        version = int(re.search(r"Версия: \*\*v(\d+)\*\*", f.read()).group(1))
    # Операции, которые тесты API не проверяют, — по выражению NOT_COVERED из tests/harness.js (DOC-38)
    with open(os.path.join(ROOT, "tests", "harness.js"), encoding="utf-8") as f:
        not_covered = re.compile(re.search(r"const NOT_COVERED = /(.+)/;", f.read()).group(1).replace("\\/", "/"))
    skipped = [f"{m.upper()} {path}" for path, item in o["paths"].items() for m in item if m in ("get", "post", "put", "patch", "delete")]
    skipped = [op for op in skipped if not_covered.search(op)]
    skipped_schemas = sum(1 for op in skipped if "/workflow/schemas" in op)
    skipped_priorities = sum(1 for op in skipped if "/admin/priorities" in op)
    skipped_help_links = sum(1 for op in skipped if "/admin/help-links" in op)
    skipped_duty_groups = sum(1 for op in skipped if "/admin/duty-groups" in op)
    skipped_camera_links = sum(1 for op in skipped if "/admin/camera-links" in op)

    def text(*parts):
        with open(os.path.join(ROOT, *parts), encoding="utf-8") as f:
            return f.read()

    docs = {
        "README машины": text("Specification", "Workflow_machine", "README.md"),
        "BACKEND.md": text("Specification", "Workflow_machine", "BACKEND.md"),
        "корневой README": text("README.md"),
        "машина ($comment)": w.get("$comment", ""),
        "контракт (info.description)": o["info"].get("description", ""),
    }
    num = lambda v: words.get(v, int(v) if v.isdigit() else -1)
    checks = [
        ("README машины", r"\*\*OpenAPI 3\.1\*\* — (\d+) адрес\w*, (\d+) операц\w*, (\d+) схем", [("адресов", len(o["paths"])), ("операций", len(ops)), ("схем", len(o["components"]["schemas"]))]),
        ("README машины", r"(\d+) переход\w* \((\d+) ручн\w* \+ (\d+) автоматическ\w* \+ (\d+) переход\w* появления\), (\d+) форм", [("переходов", len(w["transitions"])), ("ручных", manual), ("автоматических", len(automatic(w))), ("появления", sum(1 for t in w["transitions"] if t["trigger"] == "event")), ("форм", len(w["forms"]))]),
        ("README машины", r"описывает (\w+) служебн\w+ операц", [("служебных операций", test_ops)]),
        ("README машины", r"Нужны (\w+) операц\w* выше", [("служебных операций", test_ops)]),
        ("README машины", r"приведена к v(\d+)", [("версия правил", version)]),
        ("BACKEND.md", r"(\d+) операц\w*, плюс (\d+) служебн", [("операций", len(ops) - test_ops), ("служебных", test_ops)]),
        ("BACKEND.md", r"(\d+) состояни\w*, (\d+) переход\w*, (\d+) услови\w*, (\d+) эффект", [("состояний", len(w["states"])), ("переходов", len(w["transitions"])), ("условий", len(w["registries"]["guards"])), ("эффектов", len(w["registries"]["effects"]))]),
        ("BACKEND.md", r"нужны (\w+) служебн\w+ операц", [("служебных операций", test_ops)]),
        ("BACKEND.md", r"Тесты не проверяют (\d+) операц\w*: редактор схемы \(`[^`]+`, (\d+)\), правку справочника приоритетов \(`[^`]+`, (\d+)\), правку справочных ссылок \(`[^`]+`, (\d+)\), правку дежурных групп \(`[^`]+`, (\d+)\) и правку связей камер \(`[^`]+`, (\d+)\)", [("непроверяемых операций", len(skipped)), ("редактора схемы", skipped_schemas), ("правки приоритетов", skipped_priorities), ("правки справочных ссылок", skipped_help_links), ("правки дежурных групп", skipped_duty_groups), ("правки связей камер", skipped_camera_links)]),
        ("корневой README", r"сейчас версия (\d+)", [("версия правил", version)]),
        ("корневой README", r"Приведена к правилам v(\d+)", [("версия правил", version)]),
        ("машина ($comment)", r"версия v(\d+)", [("версия правил", version)]),
        ("контракт (info.description)", r"\(v(\d+) и изменения после неё", [("версия правил", version)]),
    ]
    for doc, pattern, expected in checks:
        found = re.findall(pattern, docs[doc])
        if len(found) != 1:
            err.append(f"{doc}: фраза с числами не найдена или повторяется ({pattern}) — обновите текст или проверку в check_doc_numbers")
            continue
        values = found[0] if isinstance(found[0], tuple) else (found[0],)
        for (name, real), got in zip(expected, values):
            if num(got) != real:
                err.append(f"{doc}: {name} — {got}, а на самом деле {real}")


_MISSING = object()


def setting_at(w, path):
    """Значение по пути настройки: ключи через точку, у списка — элемент по id."""
    cur = w
    for seg in path.split("."):
        if isinstance(cur, list):
            cur = next((x for x in cur if isinstance(x, dict) and x.get("id") == seg), _MISSING)
        elif isinstance(cur, dict):
            cur = cur.get(seg, _MISSING)
        else:
            return _MISSING
        if cur is _MISSING:
            return _MISSING
    return cur


MANUAL_ONLY = ("form", "bulk", "requiredStepSet", "hintKey", "concurrency", "bypassesPermissions")


def check_automatic_fields(w, err):
    """У автоматических переходов нет полей ручных (DOC-19): кнопок и форм у них нет, а «ручное
    выигрывает у таймера» и «права не участвуют» — общие правила (invariants, §6.2)."""
    for t in w["transitions"]:
        if t["trigger"] != "manual":
            for key in MANUAL_ONLY:
                if key in t:
                    err.append(f"переход {t['id']}: поле {key} у автоматического перехода не нужно — кнопок и форм у него нет, права не участвуют (DOC-19)")


FOREIGN_READS = ("incidents", "countMine", "mineOf", "mineIn")
FAMILY_GUARDS = ("primaryClosed", "primaryAddresseeHasAccess")


def check_system_guards_local(machine):
    """План 79, ADR 78 §3: условия переходов по таймеру и системных читают только свой инцидент и его семью.
    Планировщик пересчитывает после перехода лишь семью; условие, которое (выражением или аргументами) через
    определения доходит до incidents, countMine, mineOf или mineIn, сделало бы такой пересчёт неверным.
    Условия семьи из реестра — primaryClosed и primaryAddresseeHasAccess — пропускаются целиком, не разбираясь: они
    читают основного по incident.linkedTo. Их опоры (incidentById, hasAccess…) в любом другом условии
    проверяются как обычно.

    Ещё два основания пересчёта по семье (решение пользователя 2026-11-12):
    - эффекты таких переходов — только transactional и external и не меняют мир агента (сессию, состояние, молчание,
      доступ): операции мира — только из INCIDENT_WORLD_OPS, set — только в incident и в переменные forEach
      (инциденты), но не их связь: запись <переменная>.linkedTo/linkedAt (как в relinkToPrimary) — ошибка.
      log/notify и запись в другие инциденты верны, только пока сервер считает эти строки записанными
      (r.Incidents → Around) и пересчитывает их семьи. recordBreach пишет в groupMembersAt(incident, deadline) — это группа основного: привязанные по
      linkedTo и вышедшие из неё по leftGroup.primaryId (§11.4); запись в их строки планировщик видит сам;
    - переход, который отвязывает инцидент (set incident.linkedTo), обязан писать и в бывший основной — тогда
      основной среди записанных строк и бывшая семья пересчитывается. Статически это видно у clearLink с непустым
      primaryLogKey (второй аргумент): её do пишет журнал каждого основного из incidentById(incident.linkedTo).
    Возвращает список ошибок."""
    cel = machine["cel"]
    defs = {n: v for sec in ("world", "definitions") for n, v in cel[sec].items() if isinstance(v, dict)}
    registry = {g["fn"]: g for g in machine["registries"]["guards"]}
    effects = {e["fn"]: e for e in machine["registries"]["effects"]}

    def names(text):
        return set(re.findall(r"\b[A-Za-z_]\w*\b", text if isinstance(text, str) else ""))

    def body(name):
        d = defs.get(name, {})
        return (d.get("ref") or "") + " " + (d.get("expr") or "")

    memo = {}

    def foreign(name, stack=()):
        """Ведёт ли имя к чтению чужих инцидентов"""
        if name in FOREIGN_READS:
            return True
        if name not in defs or name in stack:
            return False
        if name not in memo:
            memo[name] = any(foreign(n, stack + (name,)) for n in names(body(name)))
        return memo[name]

    errors = []
    for t in machine["transitions"]:
        if t.get("trigger") not in ("timer", "system"):
            continue
        for g in t.get("guards", []):
            if g["fn"] in FAMILY_GUARDS:
                continue
            used = names(registry.get(g["fn"], {}).get("expr")).union(*(names(a) for a in g.get("args", [])))
            for via in sorted(n for n in used if foreign(n)):
                errors.append(f"переход {t['id']}: условие {g['fn']} читает чужие инциденты через {via} — "
                              f"пересчёт планировщика по семье (план 79) станет неверным")
        for e in t.get("effects", []):
            bad, unlinks = effect_scan(effects.get(e["fn"], {}).get("do", []), effects)
            if e.get("kind") not in ("transactional", "external"):
                bad.add(f"вид {e.get('kind')}")
            for b in sorted(x for x in bad if x.startswith("link ")):
                errors.append(f"переход {t['id']}: эффект {e['fn']} меняет связь другого инцидента ({b[5:]}) — "
                              f"системный переход не перепривязывает чужие инциденты, пересчёт планировщика "
                              f"по семье (план 79) станет неверным")
            for b in sorted(x for x in bad if not x.startswith("link ")):
                errors.append(f"переход {t['id']}: эффект {e['fn']} меняет мир агента ({b}) — "
                              f"пересчёт планировщика по семье (план 79) станет неверным")
            writes_primary = e["fn"] == "clearLink" and len(e.get("args", [])) > 1 and e["args"][1] != ""
            if unlinks and not writes_primary:
                errors.append(f"переход {t['id']}: отвязывает инцидент и не пишет в бывший основной — "
                              f"пересчёт планировщика по семье (план 79) потеряет бывшую семью")
    return errors


INCIDENT_WORLD_OPS = ("log", "notify", "command", "touch", "evict")


def effect_scan(do, effects, roots=("incident",), seen=()):
    """Обход do эффекта с вызовами (call): (что пишет мимо инцидентов или в связь другого — «link …», отвязывает ли — set incident.linkedTo)"""
    bad, unlinks = set(), False
    for st in do if isinstance(do, list) else [do]:
        if not isinstance(st, dict):
            continue
        if "world" in st and st["world"] not in INCIDENT_WORLD_OPS:
            bad.add(f"world {st['world']}")
        if "set" in st or "append" in st:
            target = st.get("set") or st.get("append")
            root = re.split(r"[.\[]", target)[0]
            if root not in roots:
                bad.add(f"set {target}")
            unlinks |= target == "incident.linkedTo"
            if root != "incident" and re.search(r"\.linked(To|At)\b", target):
                bad.add(f"link {target}")
        if st.get("call") and st["call"] not in seen:
            b, u = effect_scan(effects.get(st["call"], {}).get("do", []), effects, ("incident",), seen + (st["call"],))
            bad |= b
            unlinks |= u
        inner = roots + ((st["forEach"],) if "forEach" in st else ())
        for k in ("then", "else", "do"):
            if isinstance(st.get(k), list):
                b, u = effect_scan(st[k], effects, inner, seen)
                bad |= b
                unlinks |= u
    return bad, unlinks


def check_registry_used(w, err):
    """Каждая запись реестра где-то используется (DOC-17): иначе бэкенд реализует мёртвый код.
    Ищем по всей машине, кроме самого реестра; requiredStepsFilled вызывает поле requiredStepSet."""
    used = set()

    def walk(node):
        if isinstance(node, dict):
            if isinstance(node.get("fn"), str):
                used.add(node["fn"])
            if node.get("requiredStepSet") or node.get("requiredStepsFilled"):
                used.add("requiredStepsFilled")
            for v in node.values():
                walk(v)
        elif isinstance(node, list):
            for v in node:
                walk(v)

    walk({k: v for k, v in w.items() if k != "registries"})
    for kind in ("guards", "effects"):
        for entry in w["registries"][kind]:
            if entry["fn"] not in used:
                err.append(f"реестр: {entry['fn']} нигде в машине не используется — убрать или использовать (DOC-17)")


def check_registry_comments(w, err):
    """Функции сверх базового реестра §14.8 реализует бэкенд: у каждой — описание в $comment (DOC-26)."""
    for kind in ("guards", "effects"):
        for entry in w["registries"][kind]:
            if entry.get("extendsBaseRegistry") and not str(entry.get("$comment", "")).strip():
                err.append(f"реестр: {entry['fn']} сверх базового реестра без $comment — бэкенду нечего реализовать (DOC-26)")


def check_registry_base(w, err):
    """Базовый реестр — списки §14.8 правил («Реестр условий», «Реестр эффектов»). Функция не из них — сверх базового
    реестра: помечена extendsBaseRegistry, иначе бэкенд не узнает, что её надо реализовать (RULE-139); помеченная
    функция из базового списка — тоже ошибка."""
    with open(os.path.join(ROOT, "Specification", "State_rules", "States rules IM.md"), encoding="utf-8") as f:
        rules = f.read()
    for kind, title in (("guards", "Реестр условий"), ("effects", "Реестр эффектов")):
        m = re.search(rf"^{title}: (.+)$", rules, re.M)
        if not m:
            err.append(f"§14.8: строка «{title}: …» не найдена — базовый реестр не с чем сверить (RULE-139)")
            continue
        base = {re.sub(r"\(.*\)", "", name) for name in re.findall(r"`([^`]+)`", m.group(1))}
        for entry in w["registries"][kind]:
            marked = bool(entry.get("extendsBaseRegistry"))
            if entry["fn"] not in base and not marked:
                err.append(f"реестр: {entry['fn']} нет в базовом реестре §14.8, а extendsBaseRegistry не стоит — бэкенд не узнает, что её надо реализовать (RULE-139)")
            if entry["fn"] in base and marked:
                err.append(f"реестр: {entry['fn']} есть в базовом реестре §14.8, а помечена extendsBaseRegistry (RULE-139)")


# Действия мира, которые уходят наружу, — уведомления и внешние команды: их эффект — external, после транзакции перехода
# (README машины, «Эффекты»). Остальное — запись в журнал, новая версия, курсор, перенос ответов, вытеснение
# карточки — часть транзакции
OUTBOUND_WORLD = {"notify", "command"}


def check_effect_kinds(w, err):
    """Класс эффекта (RULE-139): эффект, который шлёт уведомление или внешнюю команду, — external, а external ничего
    в транзакции не меняет (set, append, действия мира, кроме уведомления и команды); у перехода — тот же класс, что
    в реестре. Иначе бэкенд по kind отправит уведомление внутри транзакции, и сбой доставки откатит переход."""
    effects = {e["fn"]: e for e in w["registries"]["effects"]}

    def ops(node, seen):
        out = set()
        if isinstance(node, dict):
            if "world" in node:
                out.add(node["world"])
            if "set" in node or "append" in node:
                out.add("set")
            if node.get("call") in effects and node["call"] not in seen:
                out |= ops(effects[node["call"]].get("do"), seen | {node["call"]})
            for v in node.values():
                out |= ops(v, seen)
        elif isinstance(node, list):
            for v in node:
                out |= ops(v, seen)
        return out

    for fn, entry in effects.items():
        found = ops(entry.get("do"), {fn})
        if found & OUTBOUND_WORLD and entry.get("kind") != "external":
            err.append(f"реестр: {fn} шлёт уведомление или команду ({', '.join(sorted(found & OUTBOUND_WORLD))}), а kind — {entry.get('kind')}, не external (RULE-139)")
        if entry.get("kind") == "external" and found - OUTBOUND_WORLD:
            err.append(f"реестр: {fn} — external, а меняет транзакцию ({', '.join(sorted(found - OUTBOUND_WORLD))}): разделите на два эффекта (RULE-139)")
    for t in w["transitions"]:
        for e in t.get("effects", []):
            reg = effects.get(e["fn"])
            if reg and e.get("kind") != reg.get("kind"):
                err.append(f"переход {t['id']}: у {e['fn']} kind {e.get('kind')}, а в реестре {reg.get('kind')} (RULE-139)")


STATE_OWNERS = ("none", "transfer_target", "operator", "closed_by")


def check_timer_declarations(w, err):
    """Описание таймеров против эффектов переходов, в обе стороны (RULE-51, DOC-25). Если таймер идёт
    в исходном состоянии, а по описанию в новом он запускается, останавливается или встаёт на паузу —
    эффекты перехода должны это делать; исключение — переходы из continuesOn: таймер продолжается
    (§8.1). И наоборот: эффект, который при смене
    состояния запускает, останавливает или ставит на паузу таймер, должен быть в описании. Переходы
    без смены состояния — нарушения — не в счёт."""
    timers = {t["id"]: t for t in w["timers"]}
    transitions = {t["id"] for t in w["transitions"]}
    start, stop, pause = {"startTimer", "restartTimer", "resumeTimer"}, {"stopTimer", "pauseTimer"}, {"pauseTimer"}

    def running(timer, state):
        return state in (timer.get("startsOnEnter") or []) and state not in (timer.get("pausedInStates") or [])

    for timer in timers.values():
        for tid in timer.get("continuesOn", []):
            if tid not in transitions:
                err.append(f"таймер {timer['id']}: в continuesOn нет перехода {tid}")
    for tr in w["transitions"]:
        if not tr.get("to"):
            continue
        done = {}
        for e in tr["effects"]:
            if e["fn"] == "resumeTimer" and len(e.get("args") or []) > 1:
                err.append(f"переход {tr['id']}: у resumeTimer один аргумент — таймер, {e['args'][1:]} исполнитель не знает")
            if e["fn"] in start | stop and e.get("args"):
                done.setdefault(e["args"][0], set()).add(e["fn"])
        for src in tr["from"]:
            for tid, timer in timers.items():
                if not running(timer, src):
                    continue
                got = done.get(tid, set())
                if tr["to"] in (timer.get("startsOnEnter") or []) and not got & start and tr["id"] not in timer.get("continuesOn", []):
                    err.append(f"таймер {tid}: по описанию запускается при входе в {tr['to']}, а {tr['id']} из {src} его не запускает и не указан в continuesOn (RULE-51)")
                if tr["to"] in (timer.get("stopsOnEnter") or []) and not got & stop:
                    err.append(f"таймер {tid}: по описанию останавливается при входе в {tr['to']}, а {tr['id']} из {src} его не останавливает (RULE-51)")
                if tr["to"] in (timer.get("pausedInStates") or []) and not got & pause:
                    err.append(f"таймер {tid}: по описанию на паузе в {tr['to']}, а {tr['id']} из {src} его не ставит на паузу (RULE-51)")
                if got & stop and tr["to"] not in (timer.get("stopsOnEnter") or []) + (timer.get("pausedInStates") or []):
                    err.append(f"таймер {tid}: {tr['id']} из {src} останавливает его при входе в {tr['to']}, а в описании этого нет (DOC-25)")
        # Запуск — в описании: вход в состояние из startsOnEnter
        for tid in done:
            if done[tid] & start and tid in timers and tr["to"] not in (timers[tid].get("startsOnEnter") or []):
                err.append(f"таймер {tid}: {tr['id']} запускает его при входе в {tr['to']}, а в описании этого нет (DOC-25)")


# Условия автоматических переходов как «переменная = значение» — для перебора настроек и карты
# пересечений (im-fsm). Новое условие у автоматического перехода нужно описать здесь. Это карта для чтения по
# именам: смысл условия — его expr в машине (ARCH-07), и «ровно один переход по истёкшему таймеру» на настоящих
# выражениях проверяет модель Quint — timerTransitionsExclusive и dueDeadlineHandled на всех сочетаниях
# настроек BRANCH_SETTINGS (PROC-43)
HOLD_REASON = "причина удержания"


def holds(want, value):
    """Значение переменной подходит условию: «входит / не входит в список» — для причины удержания, иначе равенство."""
    if isinstance(want, tuple) and want[:1] in (("in",), ("not in",)):
        return (value in want[1]) == (want[0] == "in")
    return want == value


def guard_terms(g):
    fn, a = g["fn"], g.get("args", [])
    return {
        "timerExpired": lambda: ("timer", a[0]),
        "settingEnabled": lambda: (a[0], True),
        "settingIs": lambda: (a[0], a[1]),
        "escalationTargetAvailable": lambda: ("адресат уровня есть", a[0]),
        "agentStateIs": lambda: ("состояние оператора", a[0]),
        "agentIdleFor": lambda: ("молчание " + a[0], True),
        "ownerHasDutyGroup": lambda: ("у владельца есть дежурная группа", a[0]),
        "addresseeHasAccess": lambda: ("у адресата есть доступ", a[0]),
        "addresseeCanAccept": lambda: ("адресат может принять", a[0]),
        # Причина удержания — одна переменная: условие — входит ли она в список (RULE-118)
        "holdReasonIn": lambda: (HOLD_REASON, ("in", tuple(a[0]))),
        "holdReasonNotIn": lambda: (HOLD_REASON, ("not in", tuple(a[0]))),
        "primaryClosed": lambda: ("основной закрыт", True),
        "primaryAddresseeHasAccess": lambda: ("у адресата основного есть доступ", a[0]),
    }.get(fn, lambda: None)()


def automatic(w):
    """Переходы планировщика (timer, system); появление (trigger: event) выполняет не он (RULE-61)."""
    return [t for t in w["transitions"] if t["trigger"] in ("timer", "system")]


def fsm_terms(w, err):
    """Переменные условий каждого автоматического перехода; неизвестное условие — ошибка."""
    out = {}
    for t in automatic(w):
        terms = []
        for g in t["guards"]:
            term = guard_terms(g)
            if term is None:
                err.append(f"переход {t['id']}: условие {g['fn']} не описано для перебора — добавьте его в guard_terms (im-fsm)")
            else:
                terms.append(term)
        out[t["id"]] = terms
    return out


def compatible(a, b):
    """Могут ли условия двух переходов выполняться одновременно: нет переменной с разными значениями.
    Доступа нет — значит и принять нельзя; доступ адресата основного — только у открытого основного."""
    va, vb = dict(a), dict(b)
    for k in set(va) & set(vb):
        if k == HOLD_REASON:
            # Есть причина, подходящая обоим: «не в списке» и «не в списке» — всегда, справочник шире
            ins = [set(v[1]) for v in (va[k], vb[k]) if v[0] == "in"]
            outs = set().union(*[set(v[1]) for v in (va[k], vb[k]) if v[0] == "not in"])
            if ins and not (set.intersection(*ins) - outs):
                return False
        elif k != "timer" and va[k] != vb[k]:
            return False
    merged = {**va, **vb}
    if merged.get("у адресата есть доступ") is False and merged.get("адресат может принять") is True:
        return False
    # Доступ адресата основного проверяется только у открытого основного (primaryAddresseeHasAccess, PROC-38)
    if "у адресата основного есть доступ" in merged and merged.get("основной закрыт") is True:
        return False
    return True


def setting_domain(path, values, o):
    """Значения настройки: перечень из контракта, логическое — да и нет, иначе встреченные в машине."""
    prop = path.split(".")[-1]
    enum = next((s["properties"][prop].get("enum") for s in o["components"]["schemas"].values() if prop in s.get("properties", {}) and s["properties"][prop].get("enum")), None)
    if enum:
        return enum
    if all(isinstance(v, bool) for v in values):
        return [True, False]
    return sorted(set(values), key=str)


def check_settings_matrix(w, o, err, show=False):
    """Перебор настроек (im-fsm, RULE-40, RULE-45): для каждого состояния и таймера — при любом
    сочетании настроек и «адресат уровня есть / нет» срабатывает ровно один переход."""
    import itertools
    terms = fsm_terms(w, [])
    rows = []
    for state in [s["id"] for s in w["states"]]:
        groups = {}
        for t in automatic(w):
            if state in t["from"]:
                timer = dict(terms[t["id"]]).get("timer")
                if timer:
                    groups.setdefault(timer, []).append(t)
        for timer, group in groups.items():
            values = {}
            for t in group:
                for k, v in terms[t["id"]]:
                    if k != "timer":
                        values.setdefault(k, []).append(v)
            names = sorted(values)
            reasons = [r["id"] for r in w["reasonCatalogs"]["hold"]["items"]]
            domains = [reasons if k == HOLD_REASON else setting_domain(k, values[k], o) if "." in k else [True, False] for k in names]
            for combo in itertools.product(*domains):
                env = dict(zip(names, combo))
                fired = [t["id"] for t in group if all(k == "timer" or holds(v, env.get(k)) for k, v in terms[t["id"]])]
                rows.append((state, timer, env, fired))
                if len(fired) != 1:
                    err.append(f"перебор настроек: {state}, истёк {timer}, {env} — срабатывает {fired or 'ничего'}, нужен ровно один (im-fsm)")
    if show:
        print("\nПеребор настроек: состояние | таймер | сочетание | сработает")
        for state, timer, env, fired in rows:
            print(f"  {state} | {timer} | {env} | {', '.join(fired) or '—'}")


def show_overlaps(w):
    """Карта пересечений (im-fsm): пары автоматических переходов одного состояния, которые могут быть
    готовы одновременно. Первым по §14.3 выполняется тот, чьё условие наступило раньше; при равенстве —
    порядок в машине. Пары с разным итогом, где оба события наступают по времени, проверяют тесты «im-fsm:» (tests/api-fsm.js)."""
    terms = fsm_terms(w, [])
    order = {t["id"]: i for i, t in enumerate(w["transitions"])}
    kind = lambda t: "таймер" if dict(terms[t["id"]]).get("timer") else "молчание" if any(k.startswith("молчание") for k, _ in terms[t["id"]]) else "сразу"
    print("\nКарта пересечений: состояние | переход A (момент) | переход B (момент) | итог A / B | при равенстве первым")
    print("  момент таймера — дедлайн; окно после него ждёт только действия человека (§10.1, правило 5; RULE-67)")
    for state in [s["id"] for s in w["states"]]:
        auto = [t for t in automatic(w) if state in t["from"]]
        for a, b in itertools_pairs(auto):
            same_timer = dict(terms[a["id"]]).get("timer") and dict(terms[a["id"]]).get("timer") == dict(terms[b["id"]]).get("timer")
            if same_timer or not compatible(terms[a["id"]], terms[b["id"]]):
                continue
            first = a if order[a["id"]] < order[b["id"]] else b
            diff = "разный" if (a["to"] or state) != (b["to"] or state) else "одинаковый"
            print(f"  {state} | {a['id']} ({kind(a)}) | {b['id']} ({kind(b)}) | {a['to'] or '—'} / {b['to'] or '—'} ({diff}) | {first['id']}")


def continuing_in_window(w):
    """Ручные переходы, после которых таймер продолжается (continuesOn), из состояний, где по этому таймеру
    есть переход: в окне после дедлайна они срабатывание не отменяют (§10.1, правило 5; RULE-83). Список —
    (таймер, переход, из, в, переходы по таймеру до, после); сценарии — набор CONTINUING в tests/api-fsm.js."""
    by_timer = {}
    for t in w["transitions"]:
        g = next((g for g in t["guards"] if g["fn"] == "timerExpired"), None)
        if t["trigger"] == "timer" and g:
            by_timer.setdefault(g["args"][0], []).append(t)
    rows = []
    for timer in w["timers"]:
        for tid in timer.get("continuesOn", []):
            t = next((x for x in w["transitions"] if x["id"] == tid), None)
            if not t or t["trigger"] != "manual":
                continue
            for src in t["from"]:
                before = [x["id"] for x in by_timer.get(timer["id"], []) if src in x["from"]]
                if before:
                    dst = t["to"] or src
                    after = [x["id"] for x in by_timer.get(timer["id"], []) if dst in x["from"]]
                    rows.append((timer["id"], tid, src, dst, before, after))
    return rows


def show_continuing(w):
    print("\nРучные переходы в окне, после которых таймер продолжается (RULE-83): таймер | переход | из → в | по таймеру до / после")
    print("  срабатывание не отменяется — выполняется по окончании окна, из нового состояния; сценарии — CONTINUING в tests/api-fsm.js")
    for timer, tid, src, dst, before, after in continuing_in_window(w):
        print(f"  {timer} | {tid} | {src} → {dst} | {', '.join(before)} / {', '.join(after) or '—'}")


def itertools_pairs(items):
    import itertools
    return itertools.combinations(items, 2)


def check_declared_fields(w, o, err):
    """Поля машины, которые исполнитель не читает, сверяются с тем, что исполняется (ARCH-11): иначе разработчик
    не отличит закон от пояснения.
    - requiredOnTransition справочника — ровно те переходы, у формы которых обязательное поле из него;
    - concurrency.expects: ручной переход сверяет состояние и адресата (state, addressee), смена приоритета — состояние
      и уровень (state, priority, RULE-143), запись только в журнал и
      «Отсоединить» — ничего, news — только у ручного перехода в closed; в контракте у перехода — поля expectedState,
      expectedAddressee, journalSeen (§14.1, RULE-142); onTimerConflict — окно после дедлайна машины (invariants.manualWinsOverTimer);
    - requiredStepSet перехода — то, что проверяют его условия: byCloseResult — closeResultAllowed, набор —
      requiredStepsFilled с ним, none — ни того ни другого."""
    forms = {f["id"]: f for f in w["forms"]}
    trs = w["transitions"]
    # Строка уточнения норматива — только признаки из overridesBy таймера и sec: признак, которого исполнитель не
    # знает, он отбросил бы молча, и строка действовала бы на всех (ARCH-11, RULE-114)
    for t in w["timers"]:
        allowed = set(t.get("overridesBy", [])) | {"sec"}
        for i, row in enumerate(t.get("overrides", [])):
            extra = sorted(k for k in row if not k.startswith("$") and k not in allowed)
            if extra:
                err.append(f"таймер {t['id']}, overrides[{i}]: признаки {extra} не из overridesBy (ARCH-11, RULE-114)")
    cause_cats = {r["causeCatalog"] for r in w["reasonCatalogs"]["close_result"]["items"] if r.get("causeCatalog")}
    for cid, cat in w["reasonCatalogs"].items():
        if cid.startswith("$"):
            continue
        need = sorted(
            t["id"] for t in trs if t.get("form") and any(
                (fl.get("source") == f"reasonCatalog:{cid}" or (str(fl.get("source", "")).startswith("causeCatalog:") and cid in cause_cats))
                and fl.get("requiredExpr", "false") != "false" for fl in forms[t["form"]]["fields"]))
        got = sorted(cat.get("requiredOnTransition", []))
        if need != got:
            err.append(f"справочник {cid}: requiredOnTransition {got}, а обязательное поле из него — в форме {need} (ARCH-11)")
    req = o["components"]["schemas"]["TransitionRequest"].get("properties", {})
    window = bool((w.get("invariants", {}).get("manualWinsOverTimer") or {}).get("graceSec") is not None)
    # «Отсоединить» — своим маршрутом DELETE …/linked/… без тела: сверять нечего, так и записано у него в concurrency
    news = set((((w.get("invariants") or {}).get("optimisticLocking") or {}).get("journalNews") or {}).get("kinds") or [])
    for t in trs:
        c = t.get("concurrency")
        if c is None:
            continue
        manual = t["trigger"] == "manual"
        # Запись только в журнал (bumpsVersion: false, ТЗ-18): версия не растёт — и сверять нечего; так можно
        # только переходу без смены состояния
        journal_only = c.get("bumpsVersion") is False
        if journal_only and t.get("to"):
            err.append(f"переход {t['id']}: concurrency.bumpsVersion false у перехода со сменой состояния — версия записи обязана расти (ТЗ-18)")
        if "expectedVersion" in c:
            err.append(f"переход {t['id']}: concurrency.expectedVersion — номер версии действие оператора не сверяет, нужен concurrency.expects (§14.1, RULE-142)")
        exp = c.get("expects")
        silent = journal_only or t["id"] == "detach"
        if not isinstance(exp, list) or not set(exp) <= {"state", "addressee", "priority", "news"}:
            err.append(f"переход {t['id']}: concurrency.expects {exp} — список из state, addressee, priority, news (§14.1, RULE-142)")
            continue
        if silent and exp:
            err.append(f"переход {t['id']}: concurrency.expects {exp} у записи только в журнал или «Отсоединить» — сверять нечего, чужой комментарий не мешает владельцу (ТЗ-18, RULE-142)")
        # Сверяется то, на чём основано решение: смена приоритета (условие priorityChanged) — уровень, а не адресата
        # (RULE-143); остальные ручные — адресата
        by_level = any(g["fn"] == "priorityChanged" for g in t.get("guards", []))
        need_exp = {"state", "priority"} if by_level else {"state", "addressee"}
        if manual and not silent and set(exp) & {"state", "addressee", "priority"} != need_exp:
            err.append(f"переход {t['id']}: concurrency.expects {exp} — ручной переход сверяет {sorted(need_exp)}: то, на чём основано решение оператора (§14.1, RULE-142, RULE-143)")
        if "news" in exp and t.get("to") != "closed":
            err.append(f"переход {t['id']}: concurrency.expects news не у закрытия — новые события останавливают только закрытие (RULE-142)")
        if manual and t.get("to") == "closed" and "news" not in exp:
            err.append(f"переход {t['id']}: закрытие без concurrency.expects news — пришедшее после показа событие закрылось бы непрочитанным (RULE-142)")
        # Итог макроса и команды новым событием не считается, кто бы его ни записал (RULE-144, решение 2026-11-17)
        if "news" in exp and news & {"macro", "external"}:
            err.append(f"переход {t['id']}: journalNews.kinds {sorted(news)} — итог макроса и команды ({sorted(news & {'macro', 'external'})}) не новое событие (§14.1, RULE-144)")
        if "news" in exp and not news:
            err.append(f"переход {t['id']}: concurrency.expects news без invariants.optimisticLocking.journalNews.kinds (RULE-142)")
        if manual and exp and t["id"] != "merge":
            need = {"state": "expectedState", "addressee": "expectedAddressee", "priority": "expectedPriority", "news": "journalSeen"}
            missing = [need[k] for k in exp if need[k] not in req]
            if missing:
                err.append(f"переход {t['id']}: сверяет {exp}, а в контракте TransitionRequest нет {missing} (§14.1, RULE-142)")
        if c.get("onTimerConflict") == "manual_wins" and not window:
            err.append(f"переход {t['id']}: onTimerConflict manual_wins без invariants.manualWinsOverTimer (ARCH-11)")
    for t in trs:
        rs = t.get("requiredStepSet")
        if rs is None:
            continue
        gs = t.get("guards", [])
        by_result = any(g["fn"] == "closeResultAllowed" for g in gs)
        sets = [(g.get("args") or [None])[0] for g in gs if g["fn"] == "requiredStepsFilled"]
        ok = by_result and not sets if rs == "byCloseResult" else (not by_result and not sets) if rs == "none" else (sets == [rs] and not by_result)
        if not ok:
            err.append(f"переход {t['id']}: requiredStepSet «{rs}», а условия проверяют {'closeResultAllowed' if by_result else ''}{' '.join(sets) or ('' if by_result else 'ничего')} (ARCH-11)")


def check_select_placeholders(w, err):
    """Список в форме перехода — с заглушкой (placeholderKey): без неё интерфейс подставляет первый вариант, и
    случайное подтверждение запишет причину или результат, которых оператор не выбирал (§2.2, RULE-23, RULE-110)."""
    for f in w["forms"]:
        for fld in f.get("fields", []):
            if fld.get("kind") == "select" and not fld.get("placeholderKey"):
                err.append(f"форма {f['id']}: у списка {fld['name']} нет заглушки placeholderKey — интерфейс выберет первый вариант за оператора (RULE-110)")


def check_incidents_via_facts(w, err):
    """Множество инцидентов выражения читают только через факты мира со смыслом ref (ARCH-12): incidents — только
    в ref, иначе бэкенд загружал бы все инциденты в каждое вычисление."""
    def walk(o, path):
        if isinstance(o, dict):
            for k, v in o.items():
                if not k.startswith("$") and not (k == "ref" and path[:2] == ["cel", "world"]):
                    walk(v, path + [k])
        elif isinstance(o, list):
            for i, v in enumerate(o):
                walk(v, path + [str(i)])
        elif isinstance(o, str) and re.search(r"\bincidents\b(?!_)", o) and path[-1] != "scope" and not (path[0] == "permissions" and path[-1] == "cloud"):
            err.append(f"{'.'.join(path)}: выражение читает incidents — только через факты мира (ARCH-12)")
    walk(w, [])


def check_rights_column(w, err):
    """Колонка «Право» таблиц §6.1 и §6.3 — права в условиях машины (PROC-77): hasPermission, hasScopedPermission,
    у закрытия — права результатов (closeResultAllowed). «`:any`» в правилах — продолжение предыдущего права."""
    with open(os.path.join(ROOT, "Specification", "State_rules", "States rules IM.md"), encoding="utf-8") as f:
        lines = f.read().split("\n")
    results = {i.get("permission") for i in w["reasonCatalogs"].get("close_result", {}).get("items", [])} - {None}
    acts = {t["id"]: t["guards"] for t in w["transitions"]}
    acts.update({n["id"]: n.get("guards", []) for n in w["navActions"]["items"]})

    def machine(guards):
        out = set()
        for g in guards:
            if g["fn"] == "hasPermission":
                out.add(g["args"][0])
            elif g["fn"] == "hasScopedPermission":
                out |= set(g["args"])
            elif g["fn"] == "closeResultAllowed":
                out |= results
        return out

    def rules(text):
        out, last = set(), ""
        for x in re.findall(r"`((?:incident|agent)?:[a-z_:]+)`", text):
            full = last.rsplit(":", 1)[0] + x if x.startswith(":") else x
            out.add(full)
            last = full
        return out

    for title in ("### 6.1. Ручные переходы", "### 6.3. Действия без смены состояния"):
        table = []
        for line in lines[lines.index(title) + 1 :]:
            if line.startswith("#"):
                break
            if line.startswith("|"):
                table.append([c.strip() for c in line.strip("|").split("|")])
        for r in table[2:]:
            row = dict(zip(table[0], r))
            ids = [i for i in re.findall(r"`([^`]+)`", row.get("В машине", "")) if i in acts]
            if len(ids) != 1 or "Право" not in row:
                continue
            got, want = rules(row["Право"]), machine(acts[ids[0]])
            if got != want:
                name = re.sub(r"\*", "", r[0])
                err.append(f"правила, «{name}»: право {sorted(got) or '—'}, в машине `{ids[0]}` — {sorted(want) or '—'}")


def check_states_timers_tables(w, err):
    """Таблица состояний §2.1 — states машины: код, категория, владелец, терминальное; таблица таймеров §4 —
    startsOnEnter, stopsOnEnter, pausedInStates (PROC-77). Ячейка таймера: «вход в `a`, `b`» — эти состояния,
    «выход из `a`» — все, кроме них, без состояний («не останавливается», «—») — ни одного; смотрится первая часть
    ячейки — до «;» или «(», дальше пояснения."""
    with open(os.path.join(ROOT, "Specification", "State_rules", "States rules IM.md"), encoding="utf-8") as f:
        lines = f.read().split("\n")
    states = {s["id"]: s for s in w["states"]}

    def table(head):
        i = next(k for k, line in enumerate(lines) if line.startswith(head))
        out = []
        for line in lines[i:]:
            if not line.startswith("|"):
                break
            out.append([c.strip() for c in line.strip("|").split("|")])
        return [dict(zip(out[0], r)) for r in out[2:]]

    owners = {"нет": "none", "адресат передачи": "transfer_target", "оператор": "operator", "кто закрыл": "closed_by"}
    seen = set()
    for row in table("| Состояние | Код | Категория | Владелец | Терминальное |"):
        sid = row["Код"].strip("`")
        seen.add(sid)
        s = states.get(sid)
        if not s:
            err.append(f"правила, §2.1: состояния `{sid}` в машине нет")
            continue
        got = (row["Категория"], owners.get(row["Владелец"], row["Владелец"]), row["Терминальное"] == "да")
        want = (s["category"], s.get("owner"), bool(s.get("terminal")))
        if got != want:
            err.append(f"правила, §2.1, `{sid}`: категория, владелец, терминальное — {got}, в машине — {want}")
    for sid in sorted(set(states) - seen):
        err.append(f"правила, §2.1: нет состояния `{sid}` из машины")

    def cell(text):
        head = re.split(r"[;(]", text)[0]
        named = set(re.findall(r"`(\w+)`", head)) & set(states)
        return set(states) - named if "выход" in head else named if "вход" in head else set()

    timers = {t["id"]: t for t in w["timers"]}
    for row in table("| Таймер | Смысл | Запускается | Останавливается | Удержание |"):
        t = timers.get(row["Таймер"].strip("`"))
        if not t:
            err.append(f"правила, §4: таймера {row['Таймер']} в машине нет")
            continue
        for col, key in (("Запускается", "startsOnEnter"), ("Останавливается", "stopsOnEnter"), ("Удержание", "pausedInStates")):
            if cell(row[col]) != set(t.get(key) or []):
                err.append(f"правила, §4, {row['Таймер']}, «{col}»: {sorted(cell(row[col]))}, в машине {key} — {sorted(t.get(key) or [])}")


# Правило имени права облака — зеркало IsValidPermissionName (axxoncloudgo, model/permissions/methods.go): сегменты
# [a-z][a-z0-9_]*, не меньше двух; первый — известное пространство; последний — глагол из actionsMap
# (permissions.go) либо область из scopeMap, и тогда перед ней — глагол (всего не меньше трёх сегментов)
CLOUD_NAMESPACE = "incident_manager"
CLOUD_SCOPES = {"own", "any"}
CLOUD_VERBS = set("create view edit delete manage use run share export import download apply bind encrypt block take "
                  "close track assign suspend process".split())
CLOUD_SEGMENT = re.compile(r"[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*){1,}")


def cloud_name_valid(name):
    # fullmatch, а не match с $: $ в Python пропускает перевод строки в конце, $ в Go — нет
    if not CLOUD_SEGMENT.fullmatch(name):
        return False
    parts = name.split(".")
    if parts[0] != CLOUD_NAMESPACE:
        return False
    if parts[-1] in CLOUD_SCOPES:
        return len(parts) >= 3 and parts[-2] in CLOUD_VERBS
    return parts[-1] in CLOUD_VERBS


def check_cloud_permissions(w, err):
    """У каждого права машины есть имя в облаке (cloud); оно проходит правило облака и не повторяется"""
    seen = {}
    for p in w["permissions"]:
        name = p.get("cloud")
        if not name:
            err.append(f"машина, permissions: {p['key']} — нет имени облака")
        elif not cloud_name_valid(name):
            err.append(f"машина, permissions: {p['key']} — имя облака «{name}» не проходит правило облака")
        elif name in seen:
            err.append(f"машина, permissions: {p['key']} — имя облака «{name}» повторяется (есть у {seen[name]})")
        else:
            seen[name] = p["key"]


def check_rights_and_defaults(w, err):
    """Список прав §5 — permissions машины; значения по умолчанию в таблицах §9, §10.2, §12.3 — настройки машины
    (PROC-77). Строка ищется по образцу; не нашлась — тоже ошибка, иначе сверка молча перестала бы работать."""
    with open(os.path.join(ROOT, "Specification", "State_rules", "States rules IM.md"), encoding="utf-8") as f:
        text = f.read()
    i = text.index("| Право | Что разрешает |")
    block = text[i : text.index("\n\n", i)]
    rights = set(re.findall(r"^\| `([a-z_:]+)` \|", block, re.M))
    machine = {p["key"] for p in w["permissions"]}
    if rights != machine:
        err.append(f"правила, §5: права {sorted(rights ^ machine)} — только в одном из двух: в правилах или в машине")
    # Колонка «Право в облаке» — имя права в облаке (cloud у права машины)
    rows = [[c.strip() for c in line.strip().strip("|").split("|")] for line in block.split("\n")]
    if "Право в облаке" not in rows[0]:
        err.append("правила, §5: в таблице прав колонка «Право в облаке» не найдена — сверка не работает")
    else:
        col = rows[0].index("Право в облаке")
        cloud = {p["key"]: p.get("cloud") for p in w["permissions"]}
        for row in rows[2:]:
            key = re.fullmatch(r"`([a-z_:]+)`", row[0])
            if not key or key.group(1) not in cloud:
                continue
            cell = row[col] if col < len(row) else ""
            got = m.group(1) if (m := re.fullmatch(r"`([^`]+)`", cell)) else cell
            if got != cloud[key.group(1)]:
                err.append(f"правила, §5: {key.group(1)} — в облаке «{got}», в машине «{cloud[key.group(1)]}»")
    words = {"включена": True, "выключена": False, "оповещение": "alert", "эскалация": "escalate", "без ограничения": None}
    checks = [
        (r"\| `enabled` \|[^\n]*\| (включена|выключена) \| `escalation\.enabled` \|", w["escalation"]["enabled"], "§9, enabled"),
        (r"\| `max_level` \|[^|]*\| (\d+) \| `escalation\.maxLevel` \|", w["escalation"]["maxLevel"], "§9, max_level"),
        (r"\| `on_resolution_overdue` \|[^\n]*\| (оповещение|эскалация) \| `escalation\.onResolutionOverdue`", w["escalation"]["onResolutionOverdue"], "§9, on_resolution_overdue"),
        (r"\| `max_active` \| (\d+|без ограничения) \|", w["limits"]["maxActive"], "§10.2, max_active"),
        (r"\| `max_on_hold` \| (\d+|без ограничения) \|", w["limits"]["maxOnHold"], "§10.2, max_on_hold"),
        (r"\| `idle_hold` \(по умолчанию (\d+) минут\) \|", w["session"]["idleHoldSec"] / 60, "§12.3, idle_hold"),
        (r"\| `idle_release` \(по умолчанию (\d+) минут\) \|", w["session"]["idleReleaseSec"] / 60, "§12.3, idle_release"),
    ]
    for pattern, want, where in checks:
        m = re.search(pattern, text)
        if not m:
            err.append(f"правила, {where}: строка со значением по умолчанию не найдена по образцу — сверка не работает")
            continue
        got = words[m.group(1)] if m.group(1) in words else int(m.group(1))
        if got != want:
            err.append(f"правила, {where}: по умолчанию {m.group(1)}, в машине — {want}")


def check_catalog_tables(w, err):
    """Таблицы §2.2 — справочники машины (PROC-77; А5-03). Строка — по подписи из каталога строк (strings/ru.json).
    Причины удержания: «Кто ставит» — setBy. Результаты закрытия: «Право» — permission; «Сценарий»: «пройден до
    конца» — набор closing, «не нужен» — none; «Откуда» — fromStates, а состояния после «свой» — ownerOnlyInStates."""
    with open(os.path.join(ROOT, "Specification", "State_rules", "States rules IM.md"), encoding="utf-8") as f:
        lines = f.read().split("\n")
    with open(os.path.join(DIR, "strings", "ru.json"), encoding="utf-8") as f:
        ru = json.load(f)
    ru = ru.get("ru", ru)
    states = {s["id"] for s in w["states"]}

    def table(head):
        i = lines.index(head)
        out = []
        for line in lines[i:]:
            if not line.startswith("|"):
                break
            out.append([c.strip() for c in line.strip("|").split("|")])
        return {r[0]: dict(zip(out[0], r)) for r in out[2:]}

    def compare(head, catalog, where, fields):
        rows = table(head)
        items = {ru.get(i["labelKey"], i["id"]): i for i in w["reasonCatalogs"][catalog]["items"]}
        for name in sorted(set(rows) ^ set(items)):
            err.append(f"правила, §2.2, {where}: «{name}» — только в {'правилах' if name in rows else 'машине'}")
        for name in sorted(set(rows) & set(items)):
            for col, got, want in fields(rows[name], items[name]):
                if got != want:
                    err.append(f"правила, §2.2, {where}, «{name}», «{col}»: {got}, в машине — {want}")

    def hold(row, item):
        yield "Кто ставит", {"оператор": "operator", "система": "system"}.get(row["Кто ставит"], row["Кто ставит"]), item.get("setBy")

    def close(row, item):
        where = row["Откуда"]
        own = set(re.findall(r"`(\w+)`", where.split("свой", 1)[1])) & states if "свой" in where else set()
        yield "Право", "".join(re.findall(r"`([a-z_:]+)`", row["Право"])), item.get("permission")
        yield "Сценарий", "closing" if row["Сценарий"].startswith("пройден до конца") else "none" if row["Сценарий"] == "не нужен" else row["Сценарий"], item.get("requiredStepSet")
        yield "Откуда", sorted(set(re.findall(r"`(\w+)`", where)) & states), sorted(item.get("fromStates") or [])
        yield "Откуда, только свой", sorted(own), sorted(item.get("ownerOnlyInStates") or [])

    compare("| Причина | Когда выбирают | Кто ставит |", "hold", "причины удержания", hold)
    compare("| Результат | Когда выбирают | Сценарий | Право | Откуда |", "close_result", "результаты закрытия", close)


def check_transitions_doc(w, err):
    """TRANSITIONS.md собирается из этой машины: у каждого условия и эффекта есть фраза, а выражение условия — то,
    при котором фразу сверяли (отпечаток в transitions_doc.REVIEWED, PROC-83)."""
    try:
        transitions_doc.render(w)
    except KeyError as e:
        err.append(f"TRANSITIONS.md: {e.args[0]}")


def check_invariant_flags(w, err):
    """Флаги invariants — обязательства сервера на каждом переходе (§10.1); их следствия в самой машине (PROC-77):
    readOnlyByAgentState — у каждого ручного перехода agentReady; transferToSelfForbidden — у перехода с адресатом
    в форме (targetId) targetIsNotSelf; terminalOnlyViaReopen — из терминального состояния только reopen."""
    inv = w.get("invariants", {})
    forms = {f["id"]: f for f in w["forms"]}
    terminal = {s["id"] for s in w["states"] if s.get("terminal")}
    for t in w["transitions"]:
        guards = {g["fn"] for g in t["guards"]}
        if inv.get("readOnlyByAgentState") and t["trigger"] == "manual" and "agentReady" not in guards:
            err.append(f"переход {t['id']}: ручной без agentReady — на перерыве и после выхода только просмотр (readOnlyByAgentState, §10.1, правило 2)")
        target = any(x.get("name") == "targetId" for x in forms.get(t.get("form") or "", {}).get("fields", []))
        if inv.get("transferToSelfForbidden") and target and "targetIsNotSelf" not in guards:
            err.append(f"переход {t['id']}: адресат в форме без targetIsNotSelf — себе не передают (transferToSelfForbidden, §10.1)")
        if inv.get("terminalOnlyViaReopen") and set(t["from"]) & terminal and t.get("to") and t["id"] != "reopen":
            err.append(f"переход {t['id']}: из терминального {sorted(set(t['from']) & terminal)} — только reopen (terminalOnlyViaReopen, §10.1)")


def check_work_rights(w, err):
    """В «В работе» — только по праву взятия или принятия; у типового набора прав с ними — выход
    из карточки (§10.3, RULE-36, RULE-38)."""
    enter = set(w["validation"]["claimWithoutExitPermission"]["appliesTo"])
    for t in w["transitions"]:
        if t["trigger"] == "manual" and t.get("to") == "in_progress":
            rights = {g["args"][0] for g in t["guards"] if g["fn"] == "hasPermission"}
            if not rights & enter:
                err.append(f"переход {t['id']}: ведёт в «В работе» без права взятия или принятия (§10.3)")
    rule = w["validation"]["claimWithoutExitPermission"]
    # При заданном лимите отложенных «Отложить» выходом не считается (RULE-136)
    exits = set(rule["requiresAnyOfWithHoldLimit"] if w["limits"].get("maxOnHold") is not None else rule["requiresAnyOf"])
    for s in w["validation"].get("typicalPermissionSets", {}).get("items", []):
        if set(s["permissions"]) & enter and not set(s["permissions"]) & exits:
            err.append(f"типовой набор {s['id']}: может взять или принять, но выйти из карточки нечем (§10.3)")


def check_state_owners(w, err):
    """Владелец состояния — из перечня (DOC-23): ничей, адресат передачи, оператор, кто закрыл.
    Группа — только адресат передачи («Ожидает принятия»), у «Нового» её не бывает (§2.1, §8.1)."""
    timers = {t["id"] for t in w["timers"]}
    for s in w["states"]:
        if s.get("owner") not in STATE_OWNERS:
            err.append(f"состояние {s['id']}: owner «{s.get('owner')}» — одно из {', '.join(STATE_OWNERS)}")
        # Активный таймер — таймер машины или пусто (DOC-24)
        if s.get("activeTimer") is not None and s["activeTimer"] not in timers:
            err.append(f"состояние {s['id']}: activeTimer «{s['activeTimer']}» — не таймер машины ({', '.join(sorted(timers))})")


def check_priorities(w, o, err):
    """Приоритеты — справочник МИ, общий для всех схем (§2.5, RULE-68), в эталонном наборе: числа
    уникальны и в 0–100, у названия есть ru, цвет — из палитры PriorityColor контракта (BUG-39).
    Нормативы таймеров и инциденты набора ссылаются только на числа справочника; Priority в
    контракте — целое 0–100 без перечня: значения настраивает администратор."""
    with open(os.path.join(DIR, "fixtures", "demo.json"), encoding="utf-8") as f:
        fx = json.load(f)
    levels = fx.get("priorities") or []
    if not levels:
        err.append("приоритеты: в эталонном наборе нет справочника priorities (§2.5)")
        return
    values = [p.get("value") for p in levels]
    palette = o["components"]["schemas"]["PriorityColor"].get("enum", [])
    for p in levels:
        v = p.get("value")
        if not (isinstance(v, int) and not isinstance(v, bool) and 0 <= v <= 100):
            err.append(f"приоритеты: число «{v}» — не целое от 0 до 100 (§2.5)")
        if values.count(v) > 1:
            err.append(f"приоритеты: число {v} у нескольких уровней — числа уникальны (§2.5)")
        if not (p.get("name") or {}).get("ru"):
            err.append(f"приоритеты: у уровня {v} нет названия ru (§2.5)")
        if p.get("color") not in palette:
            err.append(f"приоритеты: у уровня {v} цвет «{p.get('color')}», которого нет в PriorityColor контракта (BUG-39)")
    for t in w["timers"]:
        used = [o_["priority"] for o_ in t.get("overrides") or [] if "priority" in o_] + [int(k) for k in (t.get("byPriority") or {})]
        for pr in used:
            if pr not in values:
                err.append(f"приоритеты: таймер {t['id']} — норматив для «{pr}», которого нет в справочнике (§2.5)")
    pr_schema = o["components"]["schemas"]["Priority"]
    if pr_schema.get("type") != "integer" or pr_schema.get("minimum") != 0 or pr_schema.get("maximum") != 100 or "enum" in pr_schema:
        err.append("приоритеты: Priority в контракте — целое 0–100 без перечня (§2.5)")
    for inc in fx["incidents"]:
        if inc["priority"] not in values:
            err.append(f"приоритеты: {inc['number']} — приоритет «{inc['priority']}», которого нет в справочнике (§2.5)")




LIMITS = ("maxActive", "maxOnHold", "maxBulk")


def check_limits(w, err):
    """Лимиты (§10.2, §11, RULE-69): целое от 1 или null — «без ограничения»; 0, отрицательное и дробное —
    ошибка. Поле записано явно: нет поля тоже значит «без ограничения», и опечатка в имени тихо сняла бы лимит. У их строк в настройках администратора есть nullKey: подпись пустого значения."""
    for k in LIMITS:
        if k not in w["limits"]:
            err.append(f"лимиты: limits.{k} не записан — нет поля значит «без ограничения»; записать явно числом или null (RULE-69)")
            continue
        v = w["limits"][k]
        if not (v is None or (isinstance(v, int) and not isinstance(v, bool) and v >= 1)):
            err.append(f"лимиты: limits.{k} = {v!r} — нужно целое от 1 или null, «без ограничения» (RULE-69)")
    # Лимит выборки — не меньше наибольшего minItems массовых действий: иначе групповая обработка выключена целиком,
    # а панель показывает действия доступными (RULE-117)
    least = max([(t.get("bulk") or {}).get("minItems", 1) for t in w["transitions"] if (t.get("bulk") or {}).get("allowed")] or [1])
    mb = w["limits"].get("maxBulk")
    if isinstance(mb, int) and not isinstance(mb, bool) and mb < least:
        err.append(f"лимиты: limits.maxBulk = {mb} — меньше {least}, наибольшего bulk.minItems: групповая обработка выключена целиком (RULE-117)")
    items = {i["path"]: i for t in w["adminSettings"]["tabs"] for i in t.get("items", [])}
    for k in LIMITS:
        item = items.get(f"limits.{k}")
        if item is not None and not item.get("nullKey"):
            err.append(f"лимиты: у настройки limits.{k} нет nullKey — пустое значение покажется «—», а не «без ограничения» (RULE-69)")


# Уровень приоритета по имени или сравнение приоритета с числом в коде прототипа (§2.5, RULE-68)
PRIORITY_NAMES = re.compile(r'"(?:critical|high|medium|low)"')
PRIORITY_NUMBER = re.compile(r'priority\w*\s*(?:[!=]==?|[<>]=?)\s*\d|\d\s*(?:[!=]==?|[<>]=?)\s*[\w.]*priority\b|\bpriority\s*:\s*\d')


def check_priority_literals(err):
    """Код прототипа не знает уровни приоритета (§2.5, RULE-68): ни по имени («critical»), ни по числу
    (priority === 100) — уровни, их порядок и самый срочный берутся из справочника. Иначе после правки
    справочника администратором прототип тихо разойдётся с ним."""
    for src in ("engine.js", "server.js", "app.js", "colleagues.js"):
        with open(os.path.join(ROOT, "prototype", src), encoding="utf-8") as f:
            for n, line in enumerate(f, 1):
                code = line.split("//")[0]
                if PRIORITY_NAMES.search(code) or PRIORITY_NUMBER.search(code):
                    err.append(f"приоритеты: {src}:{n} — уровень приоритета в коде, а не из справочника (§2.5): {line.strip()[:90]}")


def check_strings(w, err):
    """Каталог строк (§14.9, RULE-66): во всех языках одни ключи и одни подстановки; каждый ключ,
    который упоминают машина (поля *Key) и код сервера и исполнителя, есть в каталоге; ключей,
    которых нигде нет, в каталоге нет."""
    folder = os.path.join(DIR, "strings")
    langs = {}
    for name in sorted(os.listdir(folder)):
        if name.endswith(".json"):
            with open(os.path.join(folder, name), encoding="utf-8") as f:
                langs[name[:-5]] = {k: v for k, v in json.load(f).items() if not k.startswith("$")}
    if "ru" not in langs:
        err.append("каталог строк: нет strings/ru.json (§14.9)")
        return
    args = lambda text: sorted(set(re.findall(r"\{\s*(\w+)\s*[,}]", text)))
    for lang, cat in langs.items():
        for key in sorted(set(langs["ru"]) ^ set(cat)):
            err.append(f"каталог строк: ключ {key} есть только в одном из языков ru, {lang} (§14.9)")
        for key in sorted(set(langs["ru"]) & set(cat)):
            if args(cat[key]) != args(langs["ru"][key]):
                err.append(f"каталог строк: {lang} {key} — подстановки {args(cat[key])}, а в ru {args(langs['ru'][key])} (§14.9)")
    used = set()
    # Ключ — любая строка вида workflow.<область>.… в машине: поля …Key, значения values и valueLabels
    def walk(node):
        if isinstance(node, dict):
            for v in node.values():
                walk(v)
        elif isinstance(node, list):
            for v in node:
                walk(v)
        elif isinstance(node, str) and re.fullmatch(r"workflow\.[\w.]+", node):
            used.add(node)
    walk(w)
    # Ключи записей журнала: аргументы appendLog, alerts.noRecipientLog, раздел messages
    used |= {e["args"][0] for t in w["transitions"] for e in t["effects"] if e["fn"] == "appendLog"}
    used |= {w["alerts"]["noRecipientLog"]} | {k for k in w.get("messages", {}) if k.startswith("workflow.")}
    for key, spec in w.get("messages", {}).items():
        if key.startswith("workflow.") and key in langs["ru"] and sorted(spec.get("vars", [])) != args(langs["ru"][key]):
            err.append(f"каталог строк: {key} — подстановки в машине {sorted(spec.get('vars', []))}, а в ru {args(langs['ru'][key])} (§14.9)")
    # Типы событий потока (workflow.schema_published) — не ключи каталога
    logged = {e["args"][0] for t in w["transitions"] for e in t["effects"] if e["fn"] == "appendLog"} | {w["alerts"]["noRecipientLog"]}
    for src in ("engine.js", "server.js"):
        with open(os.path.join(ROOT, "prototype", src), encoding="utf-8") as f:
            found = set(re.findall(r'(?<!emit\()"(workflow\.[\w.]+)"', f.read()))
        used |= found
        # Тексты, которые пишет сервер вне переходов, — в реестре messages с подстановками (§14.9, RULE-66, PROC-94):
        # по нему бэкенд знает ключ и его vars; каталог строк без реестра этого не говорит
        for key in sorted(k for k in found if re.match(r"workflow\.(error|guard|journal)\.", k) and k not in w.get("messages", {}) and k not in logged):
            err.append(f"реестр текстов: {src} пишет {key}, а в реестре messages машины его нет (§14.9, PROC-94)")
    for key in sorted(used - set(langs["ru"])):
        err.append(f"каталог строк: ключа {key} нет в strings/ru.json (§14.9)")
    for key in sorted(set(langs["ru"]) - used):
        err.append(f"каталог строк: ключ {key} нигде не используется (§14.9)")


def check_fail_keys(w, err):
    """Причины недоступности (§14.9, DOC-28): у каждого условия реестра — ключи причин failKeys из
    раздела messages (или failFrom — поле машины с причиной); в коде исполнителя и сервера причины
    и ошибки — ключами, а не русскими фразами."""
    messages = w.get("messages", {})
    for g in w["registries"]["guards"]:
        keys = g.get("failKeys")
        if keys is None and not g.get("failFrom"):
            err.append(f"реестр: у условия {g['fn']} нет failKeys — какую причину оно даёт, неизвестно (DOC-28)")
        for key in keys or []:
            if key not in messages:
                err.append(f"реестр: {g['fn']} — причина {key}, которой нет в messages (DOC-28)")
    # Строки кода сервера и исполнителя — ключи каталога (§14.9): русский текст в строке допустим только
    # в данных, помеченных «// данные» (например, комментарий эмулированного коллеги)
    literal = re.compile(r"([\"'`])(?:(?!\1).)*[А-Яа-яЁё](?:(?!\1).)*\1")
    for src in ("engine.js", "server.js"):
        with open(os.path.join(ROOT, "prototype", src), encoding="utf-8") as f:
            for n, line in enumerate(f, 1):
                code = line.split("//")[0]
                if literal.search(code) and not line.rstrip().endswith("// данные"):
                    err.append(f"{src}:{n}: текст для человека русской фразой, а не ключом каталога (DOC-28, RULE-66)")
    # В машине русский текст — только в пояснениях для разработчика и в названиях уровней эскалации: это текст
    # организации, как название дежурной группы, не ключ (§8.3, §14.9)
    level_name = lambda path: len(path) == 4 and path[:2] == ("escalation", "levels") and path[3] == "name"
    doc = lambda path: path[-1] in ("why", "meaning") or any(isinstance(x, str) and x.startswith("$") for x in path) or level_name(path)
    def walk(node, path):
        if isinstance(node, dict):
            for k, v in node.items():
                walk(v, path + (k,))
        elif isinstance(node, list):
            for i, v in enumerate(node):
                walk(v, path + (i,))
        elif isinstance(node, str) and re.search("[А-Яа-яЁё]", node) and not doc(path):
            err.append(f"машина: {'.'.join(map(str, path))} — русский текст вместо ключа каталога (§14.9, RULE-66)")
    walk(w, ())


def check_observer_notice(w, err):
    """Уведомление наблюдателям о переходе (§9, RULE-60, BUG-32) — в машине: ключ workflow.notice.*,
    кому — observers или newAddressee. Клиент не знает переходы по именам."""
    for t in w["transitions"]:
        n = (t.get("ui") or {}).get("observerNotice")
        if not n:
            continue
        if n.get("audience") not in ("observers", "newAddressee"):
            err.append(f"переход {t['id']}: observerNotice.audience «{n.get('audience')}» — не observers и не newAddressee (RULE-60)")
        if not str(n.get("key", "")).startswith("workflow.notice."):
            err.append(f"переход {t['id']}: ключ уведомления «{n.get('key')}» не из области workflow.notice (RULE-60)")


# Параметры, которые встроенный сервер прототипа сознательно не учитывает, — с причиной (ARCH-04)
UNREAD_PARAMS = {
    ("/operator/admin/audit/actions/export", "format"): "PDF делает сервер МИ; прототип отдаёт только CSV (§12.4)",
    ("/operator/admin/audit/settings/export", "format"): "PDF делает сервер МИ; прототип отдаёт только CSV (§12.4)",
    ("/operator/admin/audit/actions/export", "lang"): "язык надписей PDF; прототип отдаёт только CSV, в нём надписей нет (§12.4)",
    ("/operator/admin/audit/settings/export", "lang"): "язык надписей PDF; прототип отдаёт только CSV, в нём надписей нет (§12.4)",
    ("/operator/admin/audit/actions", "sort"): "сортировку журнала по столбцам делает сервер МИ; прототип отдаёт по времени, новые сверху (§12.4)",
    ("/operator/admin/audit/actions", "order"): "сортировку журнала по столбцам делает сервер МИ; прототип отдаёт по времени, новые сверху (§12.4)",
    ("/operator/admin/audit/actions/export", "sort"): "сортировку журнала по столбцам делает сервер МИ; прототип отдаёт по времени, новые сверху (§12.4)",
    ("/operator/admin/audit/actions/export", "order"): "сортировку журнала по столбцам делает сервер МИ; прототип отдаёт по времени, новые сверху (§12.4)",
    ("/operator/admin/audit/settings", "sort"): "сортировку журнала по столбцам делает сервер МИ; прототип отдаёт по времени, новые сверху (§12.4)",
    ("/operator/admin/audit/settings", "order"): "сортировку журнала по столбцам делает сервер МИ; прототип отдаёт по времени, новые сверху (§12.4)",
    ("/operator/admin/audit/settings/export", "sort"): "сортировку журнала по столбцам делает сервер МИ; прототип отдаёт по времени, новые сверху (§12.4)",
    ("/operator/admin/audit/settings/export", "order"): "сортировку журнала по столбцам делает сервер МИ; прототип отдаёт по времени, новые сверху (§12.4)",
    ("/operator/admin/audit/incident-groups", "sort"): "сортировку журнала по столбцам делает сервер МИ; прототип отдаёт по последнему действию, новые сверху (§12.4)",
    ("/operator/admin/audit/incident-groups", "order"): "сортировку журнала по столбцам делает сервер МИ; прототип отдаёт по последнему действию, новые сверху (§12.4)",
    ("/operator/admin/audit/incident-groups/export", "sort"): "сортировку журнала по столбцам делает сервер МИ; прототип отдаёт по последнему действию, новые сверху (§12.4)",
    ("/operator/admin/audit/incident-groups/export", "order"): "сортировку журнала по столбцам делает сервер МИ; прототип отдаёт по последнему действию, новые сверху (§12.4)",
    ("/operator/workflow/active", "eventTypeGuid"): "у прототипа одна схема (§14.4)",
    ("/operator/workflow/active", "sourceGroupGuid"): "у прототипа одна схема (§14.4)",
    ("/operator/workflow/active", "priority"): "у прототипа одна схема (§14.4)",
}


def check_component_names(o, err):
    """Имена компонентов контракта не совпадают с именами схем: генератор кода сервера (oapi-codegen) делает из
    параметров, ответов и тел запросов типы с тем же именем, и совпадение — «duplicate typename» (план 90, часть Б)"""
    comps = o.get("components", {})
    schemas = set(comps.get("schemas", {}))
    for kind in ("parameters", "responses", "requestBodies", "headers"):
        for name in comps.get(kind, {}):
            if name in schemas:
                err.append(f"openapi.json: components.{kind}.{name} — то же имя, что у схемы components.schemas.{name}: генератор кода сервера даст два типа с одним именем")


def check_served(o, err):
    """Описано ли то, что делает сервер (ARCH-04). Параметры запросов: у каждого есть описание, и
    встроенный сервер читает его в своём маршруте (или в функции, куда передаёт параметры целиком);
    исключения — UNREAD_PARAMS с причиной. Поток событий: каждый тип, который шлёт сервер, есть в
    перечне контракта, и у каждого типа перечня есть строка в таблице событий."""
    with open(os.path.join(ROOT, "prototype", "server.js"), encoding="utf-8") as f:
        srv = f.read()
    start = re.compile(r'\[\s*"(GET|POST|PUT|PATCH|DELETE)",\s*"(/[^"]+)",')
    marks = [(m.start(), m.group(1), m.group(2)) for m in start.finditer(srv)]
    bodies = {(meth, path): srv[a:(marks[i + 1][0] if i + 1 < len(marks) else len(srv))] for i, (a, meth, path) in enumerate(marks)}

    def reads(text, name, seen):
        if re.search(r"\bq\.%s\b" % name, text):
            return True
        for fn in re.findall(r"\b(\w+)\(q\)", text):
            if fn in seen:
                continue
            seen.add(fn)
            m = re.search(r"function %s\(q\) \{" % fn, srv)
            if m and reads(srv[m.end():srv.find("\n    }\n", m.end())], name, seen):
                return True
        return False

    for path, item in o["paths"].items():
        for meth, op in item.items():
            if meth not in ("get", "post", "put", "patch", "delete"):
                continue
            body = bodies.get((meth.upper(), path))
            for p in item.get("parameters", []) + op.get("parameters", []):
                if "$ref" in p:
                    ref = p["$ref"]
                    p = o["components"].get("parameters", {}).get(ref.split("/")[-1])
                    if p is None:
                        err.append(f"контракт: {meth.upper()} {path} — ссылка {ref} никуда не ведёт")
                        continue
                if p.get("in") != "query":
                    continue
                if not str(p.get("description", "")).strip():
                    err.append(f"контракт: {meth.upper()} {path} — у параметра {p['name']} нет описания (ARCH-04)")
                if body is not None and (path, p["name"]) not in UNREAD_PARAMS and not reads(body, p["name"], set()):
                    err.append(f"встроенный сервер: {meth.upper()} {path} не читает параметр {p['name']} — сделать или записать в UNREAD_PARAMS с причиной (ARCH-04)")
    ev = o["components"]["schemas"]["IncidentStreamEvent"]
    enum = set(ev["properties"]["type"]["enum"])
    table = set(re.findall(r"^\| `([a-z_.]+)` \|", ev.get("description", ""), re.M))
    sent = set(re.findall(r'emit\("([a-z_.]+)"', srv)) | set(re.findall(r'send\(\{ type: "([a-z_.]+)"', srv))
    for t in sorted(sent - enum):
        err.append(f"поток событий: сервер шлёт {t}, а в перечне контракта его нет (ARCH-04)")
    for t in sorted(enum ^ table):
        err.append(f"поток событий: тип {t} — {'нет строки в таблице событий' if t in enum else 'в таблице, но не в перечне'} (ARCH-04)")


def check_graph(w, err):
    """Граф состояний (RULE-46): ровно одно начальное, оно не терминальное; каждое состояние
    достижимо из него; у каждого нетерминального есть выход в другое состояние."""
    states = {s["id"]: s for s in w["states"]}
    initial = [s for s in states if states[s].get("initial")]
    if len(initial) != 1:
        err.append(f"граф: начальных состояний {len(initial)}, нужно ровно одно (initial: true)")
        return
    if states[initial[0]].get("terminal"):
        err.append(f"граф: начальное состояние {initial[0]} — терминальное")
    edges = {}
    for t in w["transitions"]:
        for src in t["from"]:
            if t.get("to") and t["to"] != src:
                edges.setdefault(src, set()).add(t["to"])
    seen, stack = {initial[0]}, [initial[0]]
    while stack:
        for nxt in edges.get(stack.pop(), ()):
            if nxt not in seen:
                seen.add(nxt)
                stack.append(nxt)
    for s in states:
        if s not in seen:
            err.append(f"граф: состояние {s} недостижимо из начального {initial[0]}")
        if not states[s].get("terminal") and not edges.get(s):
            err.append(f"граф: из нетерминального состояния {s} нет перехода в другое состояние — тупик")


def check_session_machine(w, err):
    """Машина состояний оператора (§12, PROC-42): ссылки смен, одно начальное, производное состояние (RULE-99) —
    от хранимого и вне смен, всё достижимо из начального, из каждого хранимого есть выход; право и причина —
    только у состояния, куда есть смена."""
    states = {s["id"]: s for s in w["session"]["states"]}
    moves = w["session"]["transitions"]
    for kind, ids in (("состояний", [s["id"] for s in w["session"]["states"]]), ("смен", [t["id"] for t in moves])):
        for d in duplicates(ids):
            err.append(f"состояние оператора: повтор {kind} {d}")
    derived = {s for s in states if states[s].get("derived")}
    for s in derived:
        d = states[s]["derived"]
        if not isinstance(d, dict) or not isinstance(d.get("expr"), str):
            err.append(f"состояние оператора {s}: derived — запись с of и expr (RULE-99)")
        elif d.get("of") not in states or d["of"] in derived:
            err.append(f"состояние оператора {s}: derived.of «{d.get('of')}» — не хранимое состояние машины оператора (RULE-99)")
        for k in ("initial", "permission", "requiresReasonExpr", "readOnly"):
            if states[s].get(k):
                err.append(f"состояние оператора {s}: у производного не бывает {k} — оно не хранится и в сменах не участвует (RULE-99)")
    initial = [s for s in states if states[s].get("initial")]
    if len(initial) != 1:
        err.append(f"состояние оператора: начальных {len(initial)}, нужно ровно одно (initial: true, RULE-99)")
    edges = {}
    for t in moves:
        for src in t["from"] + [t["to"]]:
            if src not in states:
                err.append(f"смена состояния оператора {t['id']}: состояния {src} нет в session.states")
            elif src in derived:
                err.append(f"смена состояния оператора {t['id']}: {src} — производное, смены идут от хранимого (RULE-99)")
        for src in t["from"]:
            if src != t["to"]:
                edges.setdefault(src, set()).add(t["to"])
    if len(initial) == 1:
        seen, stack = {initial[0]}, [initial[0]]
        while stack:
            for nxt in edges.get(stack.pop(), ()):
                if nxt not in seen:
                    seen.add(nxt)
                    stack.append(nxt)
        for s in states:
            if s not in derived and s not in seen:
                err.append(f"состояние оператора {s}: недостижимо из начального {initial[0]}")
    targets = {t["to"] for t in moves}
    for s, st in states.items():
        if s not in derived and not edges.get(s):
            err.append(f"состояние оператора {s}: из него нет смены — оператор в нём застрянет")
        for k in ("permission", "requiresReasonExpr"):
            if st.get(k) and s not in targets:
                err.append(f"состояние оператора {s}: {k} — у состояния, куда нет смены, его никто не проверит")
    # Срок перерыва (§12.2, план 90, часть В): у причины перерыва maxMinutes — целое 1…480 или нет поля; null и 0 —
    # отказ, как при сохранении настроек поста. Причины поста — стартовый набор post-defaults.json (with_post_settings)
    for r in with_post_settings(w)["session"].get("breakReasons", []):
        if "maxMinutes" in r and not is_int(r["maxMinutes"], 1, 480):
            err.append(f"причина перерыва {r.get('id')}: maxMinutes = {r['maxMinutes']!r} — целое от 1 до 480 или нет поля (§12.2)")


def check_escalation_settings(w, o, err):
    """Настройки, от которых зависит, сработает ли хоть один переход по истёкшему нормативу (RULE-45):
    без них нарушение пропадает молча."""
    esc = w.get("escalation") or {}
    if not isinstance(esc.get("enabled"), bool):
        err.append("эскалация: escalation.enabled — true или false; иначе истёкшая реакция пропадёт молча (RULE-45)")
    allowed = o["components"]["schemas"]["EscalationPolicy"]["properties"]["onResolutionOverdue"]["enum"]
    if esc.get("onResolutionOverdue") not in allowed:
        err.append(f"эскалация: escalation.onResolutionOverdue — одно из {allowed}; иначе истёкший норматив закрытия пропадёт молча (RULE-45)")
    alerts = w.get("alerts") or {}
    if alerts.get("targetKind") not in ("user", "group") or not isinstance(alerts.get("target"), str) or not alerts["target"]:
        err.append("оповещения: alerts.targetKind — user или group, alerts.target — id; иначе оповещения некому отправить (RULE-43, RULE-45, ARCH-07 в7)")
    for lvl in esc.get("levels") or []:
        if lvl.get("targetKind") not in ("user", "group") or not lvl.get("target"):
            err.append(f"эскалация: уровень {lvl.get('level')} — targetKind user или group и target — id (§8.3, ARCH-07 в7)")
        # Название уровня (§8.3): необязательная строка до 60 символов после обрезки пробелов — то же проверяет сервер
        if "name" in lvl and (not isinstance(lvl["name"], str) or len(lvl["name"].strip()) > LEVEL_NAME_MAX):
            err.append(f"эскалация: уровень {lvl.get('level')} — name строкой не длиннее {LEVEL_NAME_MAX} символов (§8.3)")


LEVEL_NAME_MAX = 60


SOUND_KEYS = {"patterns", "byPriority", "personal", "alert", "busyHears", "muteMinutes", "volumeFloor"}
SOUND_REPEATS = ("none", "once", "until_taken")
SOUND_LEVEL = re.compile(r"(0|[1-9][0-9]?|100)")


def is_int(v, lo, hi):
    return isinstance(v, int) and not isinstance(v, bool) and lo <= v <= hi


def check_sound_cue(cue, where, ids, err, repeats=SOUND_REPEATS):
    """Звук и повтор (§21.2, §21.7): звук из каталога, повтор из перечня, шаг 5…300 с — обязателен при until_taken.
    При другом повторе шаг допускается: слияние патча поста поверх машины при until_taken → once оставляет шаг машины."""
    if not isinstance(cue, dict):
        err.append(f"звук: {where} — не объект «звук и повтор» (§21.7)")
        return
    for k in cue:
        if not k.startswith("$comment") and k not in ("pattern", "repeat", "repeatSec"):
            err.append(f"звук: {where}.{k} — лишний ключ: у звука только pattern, repeat, repeatSec (§21.7)")
    if cue.get("pattern") not in ids:
        err.append(f"звук: {where}.pattern = {cue.get('pattern')!r} — не из каталога sound.patterns {sorted(ids)} (§21)")
    if cue.get("repeat") not in repeats:
        err.append(f"звук: {where}.repeat = {cue.get('repeat')!r} — одно из {list(repeats)} (§21.2)")
    if "repeatSec" in cue and not is_int(cue["repeatSec"], 5, 300):
        err.append(f"звук: {where}.repeatSec = {cue['repeatSec']!r} — целое от 5 до 300 с (§21.7)")
    if cue.get("repeat") == "until_taken" and "repeatSec" not in cue:
        err.append(f"звук: {where} — повтор «пока не взят» без шага repeatSec (§21.7)")


def check_sound(w, err):
    """Раздел sound (§21): форма и допустимые значения — те же правила проверяет сервер при публикации схемы. Строка
    byPriority — у каждого уровня эталонного справочника приоритетов: уровень без строки взял бы строку уровня ниже, а
    ниже самой низкой — тишина, и это молча. Каталог звуков — модель (notSettings), вкладка «Звук» — после «Работы
    оператора», «Хранение» остаётся последней (§20)."""
    s = w.get("sound")
    if not isinstance(s, dict):
        err.append("звук: в машине нет раздела sound (§21.7)")
        return
    for k in s:
        if not k.startswith("$comment") and k not in SOUND_KEYS:
            err.append(f"звук: sound.{k} — лишний ключ (§21.7)")
    for k in sorted(SOUND_KEYS - set(s)):
        err.append(f"звук: нет sound.{k} (§21.7)")
    patterns = s.get("patterns")
    ids = set()
    if not isinstance(patterns, list) or not patterns:
        err.append("звук: sound.patterns — непустой список встроенных звуков (§21)")
    else:
        for p in patterns:
            if not isinstance(p, dict) or not p.get("id") or not str(p.get("labelKey", "")).startswith("workflow.sound.pattern."):
                err.append(f"звук: sound.patterns — пункт без id или labelKey workflow.sound.pattern.*: {p}")
                continue
            if set(p) - {"id", "labelKey"} - {k for k in p if k.startswith("$comment")}:
                err.append(f"звук: sound.patterns.{p['id']} — лишние ключи, у звука только id и labelKey (§21.7)")
            if p["id"] in ids:
                err.append(f"звук: sound.patterns — звук {p['id']} повторяется")
            ids.add(p["id"])
    by = s.get("byPriority")
    if not isinstance(by, dict):
        err.append("звук: sound.byPriority — объект «уровень → звук» (§21.2)")
        by = {}
    for key, cue in by.items():
        if key.startswith("$comment"):
            continue
        if not SOUND_LEVEL.fullmatch(key):
            err.append(f"звук: sound.byPriority — ключ «{key}» не целое 0…100 без ведущих нулей (§21.7)")
        check_sound_cue(cue, f"sound.byPriority.{key}", ids, err)
    with open(os.path.join(DIR, "fixtures", "demo.json"), encoding="utf-8") as f:
        levels = [p.get("value") for p in json.load(f).get("priorities") or []]
    for v in levels:
        if str(v) not in by:
            err.append(f"звук: у уровня {v} эталонного справочника нет строки sound.byPriority (§21.2)")
    if "personal" in s:
        check_sound_cue(s["personal"], "sound.personal", ids, err)
    if "alert" in s:
        # Инцидент оповещения получатель не берёт: повторять до взятия нечего (§21.2)
        check_sound_cue(s["alert"], "sound.alert", ids, err, repeats=("none", "once"))
    busy = s.get("busyHears")
    if not isinstance(busy, dict):
        err.append("звук: sound.busyHears — объект minPriority, personal, alert (§21.3)")
    else:
        for k in busy:
            if not k.startswith("$comment") and k not in ("minPriority", "personal", "alert"):
                err.append(f"звук: sound.busyHears.{k} — лишний ключ (§21.7)")
        if "minPriority" not in busy or not (busy["minPriority"] is None or is_int(busy["minPriority"], 0, 100)):
            err.append(f"звук: sound.busyHears.minPriority = {busy.get('minPriority', '—')!r} — целое 0…100 или null (§21.3)")
        for k in ("personal", "alert"):
            if not isinstance(busy.get(k), bool):
                err.append(f"звук: sound.busyHears.{k} — true или false (§21.3)")
    if "muteMinutes" in s and not is_int(s["muteMinutes"], 1, 60):
        err.append(f"звук: sound.muteMinutes = {s['muteMinutes']!r} — целое от 1 до 60 мин (§21.4)")
    if "volumeFloor" in s and not is_int(s["volumeFloor"], 0, 100):
        err.append(f"звук: sound.volumeFloor = {s['volumeFloor']!r} — целое от 0 до 100 % (§21.4)")
    a = w.get("adminSettings") or {}
    if "sound" not in a.get("sections", []):
        err.append("звук: sound нет в adminSettings.sections — патч поста раздел не меняет (§20)")
    if not any(n.get("path") == "sound.patterns" for n in a.get("notSettings", [])):
        err.append("звук: sound.patterns нет в adminSettings.notSettings — каталог звуков модель, а не настройка (§21.7)")
    tabs = [t["id"] for t in a.get("tabs", []) if "items" in t]
    if "sound" not in tabs or "operator" not in tabs or tabs.index("sound") != tabs.index("operator") + 1 or tabs[-1] != "storage":
        err.append(f"звук: вкладка «Звук» — сразу после «Работы оператора», «Хранение» последней; сейчас {tabs} (§20)")


def check_display(w, err):
    """Раскладка экрана оператора (§7, §22): блок «Мне на принятие» — фильтр из queueFilters со счётчиком (без
    counted: false), порядок — из queueSort.keys, hiddenWith — id фильтров; maxRows, freshRowSec, noticeKeepHours —
    целые от 1; у пунктов строки состояния поста postStatus — id без повторов, порядок как в правилах §22.4, право
    permission — из permissions (у break_overdue — supervisor:view)"""
    d = w.get("display") or {}
    filters = {f["id"]: f for f in w.get("queueFilters", [])}
    block = d.get("inboxBlock")
    if not isinstance(block, dict):
        err.append("раскладка: нет display.inboxBlock (§7)")
    else:
        f = block.get("filter")
        if f not in filters:
            err.append(f"раскладка: display.inboxBlock.filter = {f!r} — не из queueFilters {sorted(filters)} (§7)")
        elif filters[f].get("counted") is False:
            err.append(f"раскладка: display.inboxBlock.filter = {f!r} — фильтр без счётчика (counted: false), блок без числа (§7)")
        keys = {k for k in (w.get("queueSort", {}).get("keys") or {}) if not k.startswith("$")}
        if block.get("sort") not in keys:
            err.append(f"раскладка: display.inboxBlock.sort = {block.get('sort')!r} — не из queueSort.keys {sorted(keys)} (§7)")
        hidden = block.get("hiddenWith")
        if not isinstance(hidden, list):
            err.append("раскладка: display.inboxBlock.hiddenWith — не список id фильтров (§7)")
        else:
            for h in hidden:
                if h not in filters:
                    err.append(f"раскладка: display.inboxBlock.hiddenWith — {h!r} не из queueFilters (§7)")
        if not is_int(block.get("maxRows"), 1, 10 ** 9):
            err.append(f"раскладка: display.inboxBlock.maxRows = {block.get('maxRows')!r} — целое от 1 (§7)")
    for k, rule in (("freshRowSec", "§22.3"), ("noticeKeepHours", "§22.5")):
        if not is_int(d.get(k), 1, 10 ** 9):
            err.append(f"раскладка: display.{k} = {d.get(k)!r} — целое от 1 ({rule})")
    status = d.get("postStatus")
    if not isinstance(status, list) or not status:
        err.append("раскладка: нет display.postStatus — пунктов строки состояния поста (§22.4)")
    else:
        for dup in duplicates([s.get("id") for s in status]):
            err.append(f"раскладка: в display.postStatus пункт {dup!r} повторяется (§22.4)")
        # Видимость по праву (§22.4): permission — право из permissions, вместе с adminOnly не бывает
        perms = {p["key"] for p in w.get("permissions", [])}
        for s in status:
            if "permission" in s and s["permission"] not in perms:
                err.append(f"раскладка: у пункта строки поста {s.get('id')!r} право {s['permission']!r} — не из permissions (§22.4)")
            if "permission" in s and s.get("adminOnly"):
                err.append(f"раскладка: у пункта строки поста {s.get('id')!r} и adminOnly, и permission — видимость одна (§22.4)")
        # «Перерыв затянулся» видит только старший смены — у кого supervisor:view (§12.2, §22.4)
        brk = next((s for s in status if s.get("id") == "break_overdue"), None)
        if brk is not None and brk.get("permission") != "supervisor:view":
            err.append(f"раскладка: у пункта break_overdue permission {brk.get('permission')!r}, а видеть его должен только старший смены — supervisor:view (§22.4)")
        # Порядок пунктов — как в правилах §22.4: «Пункты — из машины, `display.postStatus`, по убыванию серьёзности: … (`id`) → …»
        with open(os.path.join(ROOT, "Specification", "State_rules", "States rules IM.md"), encoding="utf-8") as f:
            line = next((x for x in f if "Пункты — из машины, `display.postStatus`" in x), "")
        order = re.findall(r"\(`([a-z_]+)`", line)
        if not order:
            err.append("раскладка: в правилах §22.4 не найден порядок пунктов строки состояния поста")
        elif [s.get("id") for s in status] != order:
            err.append(f"раскладка: пункты display.postStatus {[s.get('id') for s in status]} — не в порядке правил §22.4 {order}")


def check_admin_groups(tab, o, err):
    """Разделы объединённой вкладки (план 77): у каждой настройки вкладки — раздел из groups, настройки раздела идут
    подряд и в порядке разделов; раздел без настроек — с запросом (source) из контракта; без groups у настроек
    вкладки нет поля group."""
    where = f"настройки, вкладка «{tab['id']}»"
    groups = tab.get("groups")
    items = tab.get("items", [])
    if groups is None:
        for item in items:
            if "group" in item:
                err.append(f"{where}: у {item['path']} раздел {item['group']}, а разделов у вкладки нет")
        return
    ids = [g.get("id") for g in groups]
    if len(set(ids)) != len(ids):
        err.append(f"{where}: разделы повторяются: {ids}")
    for g in groups:
        if not g.get("id") or not g.get("labelKey"):
            err.append(f"{where}: у раздела нет id или labelKey: {g}")
    order = []
    for item in items:
        gid = item.get("group")
        if gid not in ids:
            err.append(f"{where}: у {item['path']} раздел {gid!r} — не из groups {ids}")
            continue
        if not order or order[-1] != gid:
            order.append(gid)
    if len(set(order)) != len(order) or order != [g for g in ids if g in order]:
        err.append(f"{where}: настройки разделов не подряд или не в порядке разделов: {order}, а разделы {ids}")
    for g in groups:
        if g.get("id") in order:
            if g.get("source"):
                err.append(f"{where}, раздел «{g['id']}»: и настройки, и запрос {g['source']}")
            continue
        if not g.get("source"):
            err.append(f"{where}, раздел «{g.get('id')}»: ни настроек, ни запроса (source)")
            continue
        method, url = g["source"].split(" ", 1)
        if method.lower() not in o["paths"].get(url, {}):
            err.append(f"{where}, раздел «{g['id']}»: запроса {g['source']} нет в контракте")


def check_shift(w, err):
    """Смена поста (§20, §23.1, план 90): starts — от одного до четырёх времён «ЧЧ:ММ», по возрастанию, без повторов;
    timeZone — известный пояс IANA; refreshSec — целое от 1. То же сервер проверяет при сохранении настроек поста"""
    import re
    from zoneinfo import ZoneInfo
    sh = w.get("shift")
    if not isinstance(sh, dict):
        err.append("смена: нет раздела shift (§20)")
        return
    starts = sh.get("starts")
    ok = isinstance(starts, list) and 1 <= len(starts) <= 4 and all(isinstance(x, str) and re.fullmatch(r"([01][0-9]|2[0-3]):[0-5][0-9]", x) for x in starts)
    if not ok:
        err.append(f"смена: shift.starts = {starts!r} — от одного до четырёх времён «ЧЧ:ММ» (§20)")
    elif starts != sorted(set(starts)):
        err.append(f"смена: shift.starts = {starts!r} — не по возрастанию или с повтором (§20)")
    tz = sh.get("timeZone")
    try:
        ZoneInfo(tz)
    except Exception:
        err.append(f"смена: shift.timeZone = {tz!r} — не пояс IANA (§20)")
    r = sh.get("refreshSec")
    if not isinstance(r, int) or isinstance(r, bool) or r < 1:
        err.append(f"смена: shift.refreshSec = {r!r} — целое от 1 (§23.2)")


def check_admin_settings(w, o, err):
    """Перечень настроек администратора (RULE-44): пути существуют, запросы есть в контракте,
    каждый ключ разделов-настроек — в перечне или в notSettings с причиной."""
    a = w.get("adminSettings")
    if not a:
        err.append("настройки: нет раздела adminSettings (RULE-44)")
        return
    paths = []
    for tab in a["tabs"]:
        if "items" in tab:
            for item in tab["items"]:
                paths.append(item["path"])
                current = setting_at(w, item["path"])
                if current is _MISSING:
                    err.append(f"настройки, вкладка «{tab['id']}»: пути {item['path']} в машине нет")
                # Подписи значений перечня (BUG-26): все значения из контракта, без лишних
                if "values" in item:
                    prop = item["path"].split(".")[-1]
                    # Одноимённое поле бывает у нескольких схем (mode — у массовых действий и у окон работ, ТЗ-21):
                    # годится любая схема, чей перечень совпал с подписями
                    enums = [s["properties"][prop]["enum"] for s in o["components"]["schemas"].values() if prop in s.get("properties", {}) and s["properties"][prop].get("enum")]
                    enum = next((e for e in enums if sorted(e) == sorted(item["values"])), enums[0] if enums else None)
                    if enum is not None and sorted(item["values"]) != sorted(enum):
                        err.append(f"настройки, {item['path']}: подписи значений {sorted(item['values'])}, а в контракте {sorted(enum)}")
                    elif current not in item["values"]:
                        err.append(f"настройки, {item['path']}: у значения «{current}» нет подписи")
        elif tab.get("source"):
            method, url = tab["source"].split(" ", 1)
            if method.lower() not in o["paths"].get(url, {}):
                err.append(f"настройки, вкладка «{tab['id']}»: запроса {tab['source']} нет в контракте")
        check_admin_groups(tab, o, err)
    skipped = [n["path"] for n in a.get("notSettings", [])]
    for n in a.get("notSettings", []):
        if setting_at(w, n["path"]) is _MISSING:
            err.append(f"настройки: в notSettings пути {n['path']} в машине нет")
        if not n.get("why"):
            err.append(f"настройки: в notSettings у {n['path']} нет причины")
    for section in a["sections"]:
        value = w.get(section)
        if isinstance(value, list) and not all(isinstance(x, dict) and "id" in x for x in value):
            keys = [section]
        elif isinstance(value, list):
            keys = [f"{section}.{x['id']}" for x in value]
        else:
            keys = [f"{section}.{k}" for k in value if not k.startswith("$")]
        for key in keys:
            if not any(p == key or p.startswith(key + ".") or key.startswith(p + ".") for p in paths + skipped):
                err.append(f"настройки: {key} — ни в перечне adminSettings, ни в notSettings")


def check_post_defaults(w, err):
    """Стартовый набор настроек поста post-defaults.json (§20, решение 2026-11-15) — патч настроек поста, как его
    публикует сервер: только списки, которые администратор правит на вкладках (adminSettings.tabs), без комментариев
    «$…»; пункты — с id, без повторов и без пунктов машины; результаты закрытия — модель, их в наборе нет"""
    with open(os.path.join(DIR, "post-defaults.json"), encoding="utf-8") as f:
        d = json.load(f)
    editable = {i["path"] for tab in w["adminSettings"]["tabs"] for i in tab.get("items", [])}

    def walk(value, path):
        if isinstance(value, list):
            yield path, value
        elif isinstance(value, dict):
            for k, v in value.items():
                if k.startswith("$"):
                    err.append(f"post-defaults.json: {path + '.' if path else ''}{k} — комментарий в патче настроек: сервер публикует файл как есть")
                    continue
                yield from walk(v, f"{path}.{k}" if path else k)
        else:
            err.append(f"post-defaults.json: {path} — не список: в стартовом наборе только списки (§20)")

    for path, items in walk(d, ""):
        if path not in editable:
            err.append(f"post-defaults.json: {path} — не настройка вкладок adminSettings")
            continue
        machine_ids = {x.get("id") for x in (w["session"]["breakReasons"] if path == "session.breakReasons" else w["reasonCatalogs"][path.split(".")[1]]["items"])}
        seen = set()
        for i in items:
            if not isinstance(i, dict) or not i.get("id") or not i.get("labelKey"):
                err.append(f"post-defaults.json: {path} — пункт без id или labelKey: {i}")
                continue
            if i["id"] in seen or i["id"] in machine_ids:
                err.append(f"post-defaults.json: {path}.{i['id']} — повтор или пункт машины")
            if i.get("setBy", "operator") != "operator":
                err.append(f"post-defaults.json: {path}.{i['id']} — setBy {i['setBy']}: системные причины задаёт машина")
            seen.add(i["id"])


def with_post_settings(w):
    """Машина с настройками поста стенда — стартовым набором post-defaults.json (решение 2026-11-15, §20: пост
    стенда — новый пост): пункты справочников причин — после пунктов машины, как prototype/post-settings.js"""
    with open(os.path.join(DIR, "post-defaults.json"), encoding="utf-8") as f:
        settings = json.load(f)
    catalogs = settings.get("reasonCatalogs") or {}
    out = json.loads(json.dumps(w))
    out["session"]["breakReasons"] = out["session"].get("breakReasons", []) + list((settings.get("session") or {}).get("breakReasons") or [])
    for cid, cat in catalogs.items():
        if not cid.startswith("$"):
            out["reasonCatalogs"][cid]["items"] += [dict({"setBy": "operator"}, **i) for i in cat.get("items", [])]
    return out


def collect():
    """Все ошибки машины, правил, контракта и прототипа — списком"""
    err = []
    try:
        w = load("workflow_schema.v1.json")
        o = load("openapi.json")
    except (OSError, json.JSONDecodeError) as e:
        return [f"Не читается: {e}"]
    check_workflow(w, err)
    check_engine(w, err)
    check_layers(err)
    check_literals(w, o, err)
    check_rules_tables(w, err)
    check_rules_diagram(w, err)
    check_rules_example(w, err)
    check_doc_numbers(w, o, err)
    check_served(o, err)
    check_component_names(o, err)
    err.extend(check_system_guards_local(w))
    check_fixture_journal(w, err)
    check_fixture_history(w, err)
    check_fixture_media(err)
    check_fixture_places(err)
    check_graph(w, err)
    check_session_machine(w, err)
    check_state_owners(w, err)
    check_priorities(w, o, err)
    check_priority_literals(err)
    check_limits(w, err)
    check_post_defaults(w, err)
    check_strings(with_post_settings(w), err)
    check_fail_keys(w, err)
    check_observer_notice(w, err)
    check_timer_declarations(w, err)
    fsm_terms(w, err)
    check_settings_matrix(w, o, err, show="--fsm" in sys.argv)
    check_work_rights(w, err)
    check_invariant_flags(w, err)
    check_rights_column(w, err)
    check_states_timers_tables(w, err)
    check_rights_and_defaults(w, err)
    check_cloud_permissions(w, err)
    check_catalog_tables(w, err)
    check_transitions_doc(w, err)
    check_declared_fields(w, o, err)
    check_incidents_via_facts(w, err)
    check_select_placeholders(w, err)
    if "--fsm" in sys.argv:
        show_overlaps(w)
        show_continuing(w)
    check_registry_used(w, err)
    check_registry_comments(w, err)
    check_registry_base(w, err)
    check_effect_kinds(w, err)
    check_automatic_fields(w, err)
    check_escalation_settings(w, o, err)
    check_sound(w, err)
    check_display(w, err)
    check_shift(w, err)
    check_admin_settings(w, o, err)
    check_fixture(with_post_settings(w), err)
    check_rules(fixture_with_rows(), err)
    check_intake(w, err)
    check_open_questions(err)
    check_api(w, o, err)
    return err


# Порчи для самопроверки (PROC-77): имя, что ломает, файл от корня репозитория, что найти (ровно одно место), на что
# заменить и, если надо, часть текста ожидаемой ошибки — чтобы поймала именно своя сверка, а не соседняя. Без неё —
# любая новая ошибка
MACHINE = "Specification/Workflow_machine/workflow_schema.v1.json"
RULES = "Specification/State_rules/States rules IM.md"
FIXTURE = "Specification/Workflow_machine/fixtures/demo.json"
POST_DEFAULTS = "Specification/Workflow_machine/post-defaults.json"
OPENAPI = "Specification/Workflow_machine/openapi.json"
MUTATIONS = [
    ("messages-key-missing", "машина: ключа отказа RULE-142 нет в реестре messages — сервер его пишет, бэкенд не знает подстановок (§14.9, PROC-94)", MACHINE,
     '    "workflow.error.changed.taken": { "vars": ["who"], "$comment": "RULE-142: инцидент ведёт другой человек (адресат — владелец)" },\n', '', "пишет workflow.error.changed.taken"),
    ("priority-expects-addressee", "машина: смена приоритета сверяет адресата, а не уровень — смены наперегонки затирают друг друга (RULE-143)", MACHINE,
     '"concurrency": { "expects": ["state", "priority"],', '"concurrency": { "expects": ["state", "addressee"],', "сверяет ['priority', 'state']"),
    ("news-macro-kind", "машина: итог макроса — новое событие для закрытия, вопреки §14.1 (RULE-144)", MACHINE,
     '"journalNews": { "kinds": ["transition"],', '"journalNews": { "kinds": ["transition", "macro"],', "не новое событие"),
    ("comment-any-of-field", "машина: requireAnyOf формы комментария ссылается на несуществующее поле (ТЗ-18)", MACHINE,
     '"requireAnyOf": { "fields": ["comment", "files"]', '"requireAnyOf": { "fields": ["comment", "file"]', "requireAnyOf ссылается на поле file"),
    ("comment-bumps-version", "машина: комментарий сверяет состояние и адресата — чужой комментарий даёт владельцу конфликт (ТЗ-18, RULE-142)", MACHINE,
     '"concurrency": { "expects": [], "bumpsVersion": false,', '"concurrency": { "expects": ["state", "addressee"], "bumpsVersion": false,', "у записи только в журнал"),
    ("rule-event-type-only", "набор: у условия правила только тип события, без устройства и типа устройства (§14.5)", FIXTURE,
     '"eventTypeId": "glass",\n          "deviceTypeId": "microphone"', '"eventTypeId": "glass"', "без устройства и типа устройства"),
    ("base-rule-uncovered", "набор: базовое правило пожара не покрывает камеры — источник одного из пожаров набора (§14.5)", FIXTURE,
     '        {\n          "eventTypeId": "fire",\n          "deviceTypeId": "camera"\n        }', '        {\n          "eventTypeId": "fire",\n          "deviceTypeId": "fire-detector"\n        }', "не покрывает тип устройства camera"),
    ("fixture-last-assigned-missing", "набор: у INC-1836, адресованного группе «Старшие операторы», нет lastAssignedGroup (§2.2, решение 16 плана 90)", FIXTURE,
     '"assignmentGroup": "grp-leads",\n      "lastAssignedGroup": "grp-leads",', '"assignmentGroup": "grp-leads",', "lastAssignedGroup — None"),
    ("fixture-accepted-group-wrong", "набор: у INC-1837, которого принял me из «Старших операторов», группа до принятия — «Группа реагирования» (§2.2, решение 16 плана 90)", FIXTURE,
     '"acceptedAt": "2026-10-03T10:58:15Z",\n      "acceptedBy": "me",\n      "acceptedGroup": "grp-leads",', '"acceptedAt": "2026-10-03T10:58:15Z",\n      "acceptedBy": "me",\n      "acceptedGroup": "grp-response",', "а по журналу и группам — grp-leads"),
    ("fixture-accepted-group-by-role", "набор: у INC-1846, которого приняла Петрова — «Старшие операторы» по роли, — группы до принятия нет (§2.2, §8.1)", FIXTURE,
     '"acceptedAt": "2026-10-03T11:56:54Z",\n      "acceptedBy": "petrova",\n      "acceptedGroup": "grp-leads",', '"acceptedAt": "2026-10-03T11:56:54Z",\n      "acceptedBy": "petrova",\n      "acceptedGroup": null,', "acceptedGroup — None, а по журналу и группам — grp-leads"),
    ("sibling-scenario", "набор: у соседа INC-1853 — сценарий соседа INC-1847 (§14.5, ключ «событие + сценарий»)", FIXTURE,
     '"scenarioGuid": "60000000-0000-4000-8000-000000000009"', '"scenarioGuid": "60000000-0000-4000-8000-000000000002"', "сценари"),
    ("sibling-alarm", "набор: у соседа INC-1853 — другой номер тревоги (§14.5)", FIXTURE,
     '"number": "INC-1853",\n      "eventGuid": "70000000-0000-4000-8000-000000001847",\n      "alarmNumber": "INC-1847",',
     '"number": "INC-1853",\n      "eventGuid": "70000000-0000-4000-8000-000000001847",\n      "alarmNumber": "INC-1853",', "номер"),
    ("address-other-object", "набор: адрес МИ устройства ТЦ — с почтовым адресом главного офиса (§1, §19.1)", FIXTURE,
     '"addressIm": "г. Екатеринбург, ул. Щербакова, 23, 1-й этаж, кассы 1–6"', '"addressIm": "г. Екатеринбург, ул. Радищева, 18, 1-й этаж, кассы 1–6"',
     "почтовая часть"),
    ("address-functional-group", "набор: у функциональной группы «Все камеры» — адрес, как у объекта (§19.1)", FIXTURE,
     '"name": "Все камеры",', '"name": "Все камеры",\n      "address": "г. Екатеринбург, ул. Радищева, 18",', "в двух объектах"),
    ("address-object-missing", "набор: у объекта «Технопарк» нет адреса, а у его устройств — есть (§19.1)", FIXTURE,
     '"name": "Технопарк",\n      "address": "г. Екатеринбург, ул. Студенческая, 42",', '"name": "Технопарк",', "объекта с адресом у него нет"),
    ("address-nested-group", "набор: у вложенной группы «Корпус А» — адрес (§19.1)", FIXTURE,
     '"name": "Корпус А",', '"name": "Корпус А",\n          "address": "г. Екатеринбург, ул. Студенческая, 42",', "вложенной группы"),
    ("address-place-wrong-group", "набор: в адресе источника камеры склада — склад, в группах которого её нет (DATA-12)", FIXTURE,
     '"address": "г. Екатеринбург, ул. Монтажников, 7, Склад №1, ворота погрузки А"', '"address": "г. Екатеринбург, ул. Монтажников, 7, Склад №3, ворота погрузки А"',
     "фильтр по «Склад №3»"),
    ("rules-from-wrong", "§6.1: у «Взять» в колонке «Откуда» — не то состояние", RULES,
     "| **Взять** | `claim` | `new` | `in_progress` |", "| **Взять** | `claim` | `on_hold` | `in_progress` |"),
    ("timer-not-started", "машина: «не может принять» не запускает реакцию при входе в «Новый» (RULE-51)", MACHINE,
     '{ "kind": "transactional", "fn": "startTimer", "args": ["reaction"] },\n        { "kind": "transactional", "fn": "appendLog", "args": ["workflow.journal.addressee_cannot_accept"] }',
     '{ "kind": "transactional", "fn": "appendLog", "args": ["workflow.journal.addressee_cannot_accept"] }'),
    ("hold-reason-no-deadline", "стартовый набор: у причины оператора в настройках поста нет срока (§4, правило 7; RULE-135)", POST_DEFAULTS,
     '"workflow.catalog.hold.third_party", "maxMinutes": 30}', '"workflow.catalog.hold.third_party", "maxMinutes": null}'),
    ("exit-hold-limited", "машина: при лимите отложенных «Отложить» считается выходом (RULE-136)", MACHINE,
     '"requiresAnyOfWithHoldLimit": ["incident:release", "incident:close"]', '"requiresAnyOfWithHoldLimit": ["incident:hold", "incident:close"]'),
    ("flag-agent-ready", "машина: «Отложить» без agentReady (readOnlyByAgentState)", MACHINE,
     '{ "fn": "isOwner" },\n        { "fn": "agentReady" },\n        { "fn": "withinHoldLimit" }', '{ "fn": "isOwner" },\n        { "fn": "withinHoldLimit" }',
     "без agentReady"),
    ("flag-not-self", "машина: «Передать» без targetIsNotSelf (transferToSelfForbidden)", MACHINE,
     '{ "fn": "targetIsNotSelf" },\n', "", "без targetIsNotSelf"),
    ("flag-terminal", "машина: «Вернуть в работу» и из «Закрыт» (terminalOnlyViaReopen)", MACHINE,
     '"from": ["on_hold"],\n      "to": "in_progress",', '"from": ["on_hold", "closed"],\n      "to": "in_progress",', "только reopen"),
    ("rights-rules", "§6.1: у «Отложить» в колонке «Право» — не то право", RULES,
     "| **Отложить** | `hold` | `in_progress` | `on_hold` | `incident:hold` |", "| **Отложить** | `hold` | `in_progress` | `on_hold` | `incident:release` |", "право"),
    ("rights-machine", "машина: «Переоткрыть» без права incident:reopen", MACHINE,
     '{ "fn": "hasPermission", "args": ["incident:reopen"] }', '{ "fn": "hasPermission", "args": ["incident:claim"] }', "право"),
    ("rights-nav", "§6.3: у «Запустить макрос» — не то право", RULES,
     "| **Запустить макрос** | `run_macro` | я владелец, состояние `in_progress` | `incident:run_action` |",
     "| **Запустить макрос** | `run_macro` | я владелец, состояние `in_progress` | `incident:bulk` |", "право"),
    ("states-rules", "§2.1: у «Привязан» не та категория", RULES, "| Привязан | `linked` | linked | нет | нет |", "| Привязан | `linked` | pending | нет | нет |", "§2.1"),
    ("states-machine", "машина: «Закрыто» не терминальное", MACHINE, '"terminal": true,', '"terminal": false,', "§2.1"),
    ("timers-rules", "§4: реакция не останавливается при объединении", RULES, "| вход в `in_progress`, `closed`, `linked` |", "| вход в `in_progress`, `closed` |", "§4"),
    ("timers-machine", "машина: срок удержания не останавливается при объединении", MACHINE,
     '"stopsOnEnter": ["in_progress", "new", "pending_acceptance", "closed", "linked"],', '"stopsOnEnter": ["in_progress", "new", "pending_acceptance", "closed"],', "§4"),
    ("rights-list-rules", "§5: в списке прав нет «Обработать несколько как один»", RULES,
     "| `incident:bulk` | Обработать несколько инцидентов как один | `incident_manager.incidents.bulk.use` |\n", "", "§5"),
    ("cloud-name-rules", "§5: у «Вернуть в очередь» в колонке «Право в облаке» — имя без use", RULES,
     "| `incident:release` | Вернуть свой инцидент в очередь; отклонить адресованную передачу | `incident_manager.incidents.release.use` |",
     "| `incident:release` | Вернуть свой инцидент в очередь; отклонить адресованную передачу | `incident_manager.incidents.release` |",
     "в облаке «incident_manager.incidents.release»"),
    ("default-max-level", "машина: потолок эскалации 3, в правилах 2", MACHINE, '"maxLevel": 2', '"maxLevel": 3', "§9, max_level"),
    ("default-overdue", "машина: по нормативу закрытия — эскалация, в правилах оповещение", MACHINE,
     '"onResolutionOverdue": "alert"', '"onResolutionOverdue": "escalate"', "§9, on_resolution_overdue"),
    ("default-max-on-hold", "§10.2: лимит отложенных 3, в машине 5", RULES, "| `max_on_hold` | 5 |", "| `max_on_hold` | 3 |", "§10.2, max_on_hold"),
    ("default-idle-hold", "§12.3: порог «нет связи» 7 минут, в машине 5", RULES, "`idle_hold` (по умолчанию 5 минут)", "`idle_hold` (по умолчанию 7 минут)", "§12.3, idle_hold"),
    ("default-idle-release", "машина: порог возврата 25 минут, в правилах 20", MACHINE, '"idleReleaseSec": 1200', '"idleReleaseSec": 1500', "§12.3, idle_release"),
    ("catalog-mass-own", "машина: «Массовый сбой» из чужого «Отложен» (А5-03)", MACHINE,
     '"ownerOnlyInStates": ["in_progress", "on_hold"],', '"ownerOnlyInStates": ["in_progress"],', "§2.2"),
    ("catalog-steps", "машина: «Ложной тревоге» нужен пройденный сценарий", MACHINE,
     '"id": "false_alarm", "labelKey": "workflow.catalog.close_result.false_alarm", "permission": "incident:close", "fromStates": ["in_progress"], "ownerOnlyInStates": ["in_progress"], "requiredStepSet": "none"',
     '"id": "false_alarm", "labelKey": "workflow.catalog.close_result.false_alarm", "permission": "incident:close", "fromStates": ["in_progress"], "ownerOnlyInStates": ["in_progress"], "requiredStepSet": "closing"', "§2.2"),
    ("catalog-right", "§2.2: «Дубликат» — по праву «Массового сбоя»", RULES,
     "закрыть можно | не нужен | `incident:close` |",
     "закрыть можно | не нужен | `incident:close:unprocessed` |", "§2.2"),
    ("doc-expr-changed", "машина: выражение agentReady сменилось, а фраза в TRANSITIONS.md — та же (PROC-83)", MACHINE,
     "!session.states.exists(s, s.id == agentState(me) && s.readOnly)", "!session.states.exists(s, s.id == agentState(me))", "TRANSITIONS.md"),
    ("cloud-name-invalid", "машина: у «Вернуть в очередь» имя облака без глагола", MACHINE,
     '"cloud": "incident_manager.incidents.release.use"', '"cloud": "incident_manager.incidents.release"', "не проходит правило облака"),
    ("cloud-name-duplicate", "машина: у «Переоткрыть» то же имя облака, что у «Закрыть»", MACHINE,
     '"cloud": "incident_manager.incidents.reopen.use"', '"cloud": "incident_manager.incidents.close"', "повторяется"),
    ("cloud-name-missing", "машина: у «Обработать несколько как один» нет имени облака", MACHINE,
     ', "cloud": "incident_manager.incidents.bulk.use" }', " }", "нет имени облака"),
    ("cloud-column-missing", "§5: колонка «Право в облаке» переименована — сверка имён облака молча не работала бы", RULES,
     "| Право | Что разрешает | Право в облаке |", "| Право | Что разрешает | Имя в облаке |", "колонка «Право в облаке» не найдена"),
    ("cloud-outside-permissions", "машина: ключ cloud вне permissions читает incidents — исключение только для имён прав облака", MACHINE,
     '    "version": 4,\n', '    "version": 4,\n    "cloud": "incidents.size() > 0",\n', "читает incidents"),
    ("bulk-scope-unknown", "машина: у «Закрыть» на выборке неизвестная область bulk.scope (§11.1, ARCH-15)", MACHINE,
     '"scope": "primaryScenario"', '"scope": "allScenarios"', "bulk.scope"),
    ("bulk-scope-not-close", "машина: bulk.scope у «Перехватить» (takeover), а не у «Закрыть» (§11.1, ARCH-15)", MACHINE,
     '"bulk": { "allowed": true, "mode": "each_allowed", "minItems": 2 },\n      "ui": {\n        "bulkDoneKey": "workflow.transition.takeover.bulk.done",',
     '"bulk": { "allowed": true, "mode": "each_allowed", "minItems": 2, "scope": "primaryScenario" },\n      "ui": {\n        "bulkDoneKey": "workflow.transition.takeover.bulk.done",', "только у close"),
    ("bulk-scope-note-key", "машина: у «Закрыть» на выборке пояснение области — не ключом машины (§11.1, §14.9)", MACHINE,
     '"scopeNoteKey": "workflow.form.close.bulk.note.scenario",\n', "", "bulk.scopeNoteKey"),
    ("intake-rule-order", "машина: полное равенство правил решает не строковое поле Rule — createdAt вместо guid (§14.5)", MACHINE,
     '"ruleOrder": "guid"', '"ruleOrder": "createdAt"', "intake.ruleOrder"),
    ("intake-key-late-field", "машина: в ключе уникальности поле, которого до создания инцидента нет (PROC-93)", MACHINE,
     '"uniqueKey": ["eventGuid", "scenario"]', '"uniqueKey": ["eventGuid", "owner"]', "intake.uniqueKey"),
    ("intake-addressing-ternary", "машина: в ruleAddressing перепутаны итоги group и queue — инцидент уходит группе, где принять некому (§8.1, М1)", MACHINE,
     "canAcceptNow(x.ruleDutyGroup, x, '') ? 'group' : 'queue'", "canAcceptNow(x.ruleDutyGroup, x, '') ? 'queue' : 'group'", "ruleAddressing"),
    ("intake-addressing-guard-expr", "машина: условие ruleAddressingIs выполнено, когда адресация НЕ равна аргументу (§8.1, М1)", MACHINE,
     '"expr": "ruleAddressing(incident) == expected"', '"expr": "ruleAddressing(incident) != expected"', "нужно ruleAddressing(incident) == expected"),
    ("intake-create-order", "машина: в intake.create первым — create_to_group, а не переход без группы create (§14.5, §8.1)", MACHINE,
     '"create": ["create", "create_to_group", "rule_group_cannot_accept"]', '"create": ["create_to_group", "create", "rule_group_cannot_accept"]', "первым"),
    ("intake-group-to-new", "машина: create_to_group ведёт в «Новый», а не в «Ожидает принятия» (§8.1, М1)", MACHINE,
     '"to": "pending_acceptance",\n      "trigger": "event",', '"to": "new",\n      "trigger": "event",', "адресация group"),
    ("registry-base-unmarked", "машина: notifySiblings сверх базового реестра §14.8 без extendsBaseRegistry (RULE-139)", MACHINE,
     '"about": "incident"}}]}]}]}], "extendsBaseRegistry": true, ', '"about": "incident"}}]}]}]}], ', "extendsBaseRegistry"),
    ("registry-base-marked", "машина: appendLog из базового реестра помечен extendsBaseRegistry (RULE-139)", MACHINE,
     '{ "fn": "appendLog", "kind": "transactional",', '{ "fn": "appendLog", "extendsBaseRegistry": true, "kind": "transactional",', "extendsBaseRegistry"),
    ("effect-notify-transactional", "машина: notifySiblings шлёт уведомление, а помечен transactional (RULE-139)", MACHINE,
     '{ "fn": "notifySiblings", "kind": "external",', '{ "fn": "notifySiblings", "kind": "transactional",', "не external"),
    ("effect-external-logs", "машина: notifySiblings external, а пишет в журнал — запись и уведомление в одном эффекте (RULE-139)", MACHINE,
     '"do": [{"let": "lead",', '"do": [{"world": "touch", "args": {"incident": "s"}}, {"let": "lead",', "меняет транзакцию"),
    ("effect-kind-use", "машина: у «Закрыть» notifySiblings помечен transactional, в реестре — external (RULE-139)", MACHINE,
     '{ "kind": "transactional", "fn": "returnToQueue" },\n        { "kind": "external", "fn": "notifySiblings"',
     '{ "kind": "transactional", "fn": "returnToQueue" },\n        { "kind": "transactional", "fn": "notifySiblings"', "в реестре external"),
    ("contract-401-code", "контракт: в Problem.code нет UNAUTHENTICATED (решение 2026-10-29)", OPENAPI,
     '"PASSWORD_CHECK_UNAVAILABLE",\n              "UNAUTHENTICATED",', '"PASSWORD_CHECK_UNAVAILABLE",', "UNAUTHENTICATED"),
    ("contract-400-no-code", "контракт: ответ BadRequest не называет код (решение 2026-10-29)", OPENAPI,
     "Код `BAD_REQUEST`, ключ текста", "Ключ текста", "BAD_REQUEST"),
    ("retention-audit-short", "машина: срок хранения аудита 100 дней — меньше года (§14.11, план 71)", MACHINE,
     '"auditDays": 1095', '"auditDays": 100', "auditDays"),
    ("retention-audit-missing", "машина: срока хранения аудита нет (§14.11, план 71)", MACHINE,
     ',\n    "auditDays": 1095', "", "auditDays"),
    ("catalog-set-by", "§2.2: «Перерыв оператора» ставит оператор", RULES,
     "| Перерыв оператора | Оператор ушёл на перерыв с открытой карточкой | система |", "| Перерыв оператора | Оператор ушёл на перерыв с открытой карточкой | оператор |", "§2.2"),
]


def machine_json_mutation(name, expect):
    """Порча из общего списка tools/mutations/machine.json — тем же местом и заменой, без копии текста"""
    with open(os.path.join(ROOT, "tools", "mutations", "machine.json"), encoding="utf-8") as f:
        m = next(e for e in json.load(f) if e["name"] == name)
    return (name, "машина: " + m["what"], MACHINE, m["find"], m["replace"], expect)


MUTATIONS.append(machine_json_mutation("system-guard-reads-others", "читает чужие инциденты"))
MUTATIONS.append(machine_json_mutation("system-guard-reads-others-via-family", "читает чужие инциденты через hasAccess"))
MUTATIONS.append(machine_json_mutation("system-effect-agent-world", "меняет мир агента"))
MUTATIONS.append(machine_json_mutation("system-unlink-no-primary", "не пишет в бывший основной"))
MUTATIONS.append(machine_json_mutation("system-relink-others", "меняет связь другого инцидента"))
MUTATIONS.append(machine_json_mutation("sound-repeat-sec-zero", "repeatSec = 0"))
MUTATIONS.append(machine_json_mutation("sound-pattern-unknown", "не из каталога"))
MUTATIONS.append(machine_json_mutation("sound-level-key-decimal", "ключ «75.0»"))
MUTATIONS.append(machine_json_mutation("sound-alert-until-taken", "sound.alert.repeat"))
MUTATIONS.append(machine_json_mutation("sound-volume-floor-over", "volumeFloor = 101"))
MUTATIONS.append(machine_json_mutation("escalation-level-name-long", "name строкой не длиннее 60"))
MUTATIONS.append(machine_json_mutation("sound-key-dollar-ref", "sound.byPriority.75.$ref"))
MUTATIONS.append(machine_json_mutation("layout-inbox-filter-uncounted", "без счётчика"))
MUTATIONS.append(machine_json_mutation("shift-starts-unsorted", "не по возрастанию"))
MUTATIONS.append(machine_json_mutation("shift-time-zone-unknown", "не пояс IANA"))
MUTATIONS.append(machine_json_mutation("layout-inbox-filter-unknown", "inboxBlock.filter = 'inbox_mine'"))
MUTATIONS.append(machine_json_mutation("layout-inbox-sort-unknown", "inboxBlock.sort"))
MUTATIONS.append(machine_json_mutation("layout-inbox-hidden-unknown", "hiddenWith — 'closed'"))
MUTATIONS.append(machine_json_mutation("layout-inbox-max-rows-zero", "maxRows = 0"))
MUTATIONS.append(machine_json_mutation("layout-fresh-row-zero", "freshRowSec = 0"))
MUTATIONS.append(machine_json_mutation("layout-notice-keep-zero", "noticeKeepHours = 0"))
MUTATIONS.append(machine_json_mutation("layout-post-status-duplicate", "'connection' повторяется"))
MUTATIONS.append(machine_json_mutation("layout-post-status-break-everyone", "только старший смены"))
MUTATIONS += [
    ("param-name-as-schema", "контракт: компонент параметра «Результат» статистики назван как схема SupervisorStatsResult — сервер не соберётся (oapi-codegen, duplicate typename)", OPENAPI,
     '"SupervisorStatsResultParam": {', '"SupervisorStatsResult": {', "то же имя, что у схемы"),
    ("layout-post-status-order", "§22.4: «перерыв затянулся» в правилах — после плановых работ, а в машине — до них", RULES,
     "→ перерыв затянулся (`break_overdue`, §12.2) → идут плановые работы (`maintenance`, §14.12) →",
     "→ идут плановые работы (`maintenance`, §14.12) → перерыв затянулся (`break_overdue`, §12.2) →", "не в порядке правил §22.4"),
    ("break-reason-max-minutes-zero", "стартовый набор: у «Обхода» срок перерыва 0 мин — перерыв затянулся бы сразу (§12.2)", POST_DEFAULTS,
     '"workflow.session.break.patrol", "maxMinutes": 20}', '"workflow.session.break.patrol", "maxMinutes": 0}', "maxMinutes = 0"),
    ("break-reason-max-minutes-over", "стартовый набор: у «Обеда» срок перерыва 481 мин — больше восьми часов (§12.2)", POST_DEFAULTS,
     '"workflow.session.break.lunch", "maxMinutes": 60}', '"workflow.session.break.lunch", "maxMinutes": 481}', "maxMinutes = 481"),
]


def self_test():
    """Каждая порча даёт новую ошибку. Текст подменяется при чтении: open модуля смотрит сначала сюда"""
    global open
    real = open
    base = set(collect())
    bad = 0
    for name, what, rel, find, replace, *expect in MUTATIONS:
        path = os.path.join(ROOT, rel)
        with real(path, encoding="utf-8") as f:
            text = f.read()
        if text.count(find) != 1:
            print(f"STALE {name}: в {rel} место порчи не найдено или не одно")
            bad += 1
            continue
        spoiled = text.replace(find, replace)
        open = lambda p, *a, **k: io.StringIO(spoiled) if os.path.abspath(p) == path else real(p, *a, **k)  # noqa: E731
        try:
            new = [e for e in collect() if e not in base and (not expect or expect[0] in e)]
        finally:
            open = real
        print(f"OK  {name} — {what}: {new[0]}" if new else f"BAD {name} — {what}: ни одна проверка не поймала")
        bad += not new
    print(f"Порч check_machine.py: {len(MUTATIONS)}, не пойманных: {bad}")
    return 1 if bad else 0


def main():
    if "--mutations" in sys.argv:
        return self_test()
    err = collect()
    for e in err:
        print(e)
    print(f"Ошибок в машине состояний: {len(err)}")
    return 1 if err else 0


if __name__ == "__main__":
    sys.exit(main())
