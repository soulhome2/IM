// Собрано из Specification/Workflow_machine/workflow_schema.v1.json скриптом tools/build_workflow.py.
// Руками не править: правится исходник, затем сборка.
window.IM_WORKFLOW = {
  "$comment": "Единая JSON-модель workflow операторской части МИ. Соответствует действующим правилам Specification/State_rules/States rules IM.md, версия v10, и изменениям после неё по журналу State_rules/CHANGELOG.md (§16). Формат записи перехода — §14.8. Это конфигурация: бэкенд её хранит, валидирует и исполняет; фронтенд по ней рисует кнопки, формы и бейджи и ничего не зашивает в код. Автоматические переходы, готовые одновременно, выполняются по времени наступления условия (таймер — дедлайн, потеря связи — порог), при равенстве — по порядку в transitions (§14.3).",
  "schema": {
    "id": "im.operator.incident",
    "version": 4,
    "status": "published",
    "nameKey": "workflow.schema.name",
    "publishedAt": "2026-09-28T07:00:00Z",
    "publishedBy": null,
    "appliesTo": {
      "$comment": "§14.4. Схема привязывается к типу события, группе устройств и приоритету. Конфликты разрешаются по специфичности условия; при равной специфичности выигрывает схема с большим weight.",
      "default": true,
      "weight": 0,
      "eventTypeGuids": null,
      "sourceGroupGuids": null,
      "priorities": null
    },
    "stateMapping": {
      "$comment": "§14.6. Сопоставление состояний предыдущей версии при публикации. Пусто — состояния не переименовывались."
    }
  },
  "stateCategories": [
    {
      "id": "pending",
      "labelKey": "workflow.category.pending",
      "countsAsOpen": true
    },
    {
      "id": "active",
      "labelKey": "workflow.category.active",
      "countsAsOpen": true
    },
    {
      "id": "done",
      "labelKey": "workflow.category.done",
      "countsAsOpen": false
    },
    {
      "id": "linked",
      "labelKey": "workflow.category.linked",
      "countsAsOpen": false,
      "$comment": "§11. Привязанный инцидент объединённого инцидента: в списках не показывается, живёт в карточке основного"
    }
  ],
  "states": [
    {
      "id": "new",
      "$comment": "§2.1, §3 (RULE-46). Начальное: инцидент появляется в этом состоянии — событие от основной системы.",
      "labelKey": "workflow.state.new",
      "category": "pending",
      "initial": true,
      "terminal": false,
      "owner": "none",
      "activeTimer": "reaction"
    },
    {
      "id": "pending_acceptance",
      "labelKey": "workflow.state.pending_acceptance",
      "category": "pending",
      "terminal": false,
      "owner": "transfer_target",
      "activeTimer": "reaction"
    },
    {
      "id": "in_progress",
      "labelKey": "workflow.state.in_progress",
      "category": "active",
      "terminal": false,
      "owner": "operator",
      "activeTimer": "resolution"
    },
    {
      "id": "on_hold",
      "labelKey": "workflow.state.on_hold",
      "category": "active",
      "terminal": false,
      "owner": "operator",
      "activeTimer": "hold"
    },
    {
      "id": "closed",
      "labelKey": "workflow.state.closed",
      "category": "done",
      "terminal": true,
      "owner": "closed_by",
      "activeTimer": null
    },
    {
      "id": "linked",
      "$comment": "§11.4. Привязан к основному инциденту (linked_to): владельца нет, в списках не показывается. Свой норматив закрытия на паузе: у группы один срок — срок основного, нарушения основного записываются и привязанному (recordBreach). Выход — «Отсоединить» (в новые, с остатком срока группы) или закрытие вместе с основным",
      "labelKey": "workflow.state.linked",
      "category": "linked",
      "terminal": false,
      "owner": "none",
      "activeTimer": null
    }
  ],
  "badges": {
    "$comment": "§2.4. Бейдж не хранится — вычисляется сервером под смотрящего оператора и отдаётся в поле badge каждой записи очереди. Бейдж — первое правило, чьё выражение expr истинно (CEL.md, «Правила интерфейса»); ни одного — подпись состояния.",
    "rules": [
      {
        "expr": "incident.state == 'linked'",
        "labelKey": "workflow.badge.linked.any",
        "style": "linked"
      },
      {
        "expr": "incident.state == 'new'",
        "labelKey": "workflow.badge.new.any",
        "style": "new"
      },
      {
        "expr": "incident.state == 'pending_acceptance' && ownership(me, incident) == 'target' && isGroup(addressee(incident))",
        "labelKey": "workflow.badge.pending_acceptance.target.group",
        "style": "inbox"
      },
      {
        "expr": "incident.state == 'pending_acceptance' && ownership(me, incident) == 'target'",
        "labelKey": "workflow.badge.pending_acceptance.target",
        "style": "inbox"
      },
      {
        "expr": "incident.state == 'pending_acceptance' && ownership(me, incident) == 'other'",
        "labelKey": "workflow.badge.pending_acceptance.other",
        "style": "escalated"
      },
      {
        "expr": "incident.state == 'in_progress' && ownership(me, incident) == 'owner'",
        "labelKey": "workflow.badge.in_progress.owner",
        "style": "mine"
      },
      {
        "expr": "incident.state == 'in_progress' && ownership(me, incident) == 'other'",
        "labelKey": "workflow.badge.in_progress.other",
        "style": "foreign"
      },
      {
        "expr": "incident.state == 'on_hold' && ownership(me, incident) == 'owner'",
        "labelKey": "workflow.badge.on_hold.owner",
        "style": "paused"
      },
      {
        "expr": "incident.state == 'on_hold' && ownership(me, incident) == 'other'",
        "labelKey": "workflow.badge.on_hold.other",
        "style": "paused"
      },
      {
        "expr": "incident.state == 'closed' && incident.closeResultId == 'processed'",
        "labelKey": "workflow.badge.closed.any.processed",
        "style": "done"
      },
      {
        "expr": "incident.state == 'closed'",
        "labelKey": "workflow.badge.closed.any",
        "style": "done_unprocessed"
      }
    ]
  },
  "display": {
    "$comment": "ARCH-08 в9. Оформление, которое задаёт машина. lateSec — до нарушения норматива осталось меньше — отсчёт выделяется как «скоро нарушение». inboxBlock — блок «Мне на принятие» над очередью (§7): filter — какой фильтр queueFilters в блоке (без counted: false), maxRows — сколько строк, дальше «ещё N»; sort — ключ queueSort.keys, свой порядок блока, от queueSort.default и выбора оператора не зависит; hiddenWith — при каких выбранных фильтрах блока нет. freshRowSec — сколько секунд подсвечена новая строка с того момента, как она появилась в видимой части списка (§22.3). noticeKeepHours — сколько часов хранится журнал колокольчика (§22.5). postStatus — пункты строки состояния поста по убыванию серьёзности (§22.4); adminOnly — пункт видит только администратор, в «и ещё N» у оператора он не входит; permission — пункт видят только люди с этим правом (§5), у остальных его нет и в «и ещё N» он не входит. textKeys — тексты пункта с подстановками, когда одной подписи labelKey мало: у break_overdue (перерыв затянулся, §12.2, §22.4) one — один затянувший с причиной, oneNoReason — без причины (причины нет или её уже нет в настройках поста), many — несколько, n — сколько; item, itemNoReason — строка каждого в панели колокольчика, since — начало перерыва: часы и минуты в поясе компьютера, не сегодняшнее — с датой (§22.4); ended, endedNoReason — запись колокольчика «перерыв закончился» (§22.5), только если у клиента был пункт об этом перерыве. personName — из справочника людей (§8.1), reason — по reasonId из текущих настроек поста",
    "lateSec": 120,
    "inboxBlock": {
      "filter": "inbox",
      "maxRows": 3,
      "sort": "priority_then_deadline",
      "hiddenWith": [
        "inbox",
        "done",
        "all"
      ]
    },
    "freshRowSec": 5,
    "noticeKeepHours": 12,
    "postStatus": [
      {
        "id": "connection",
        "labelKey": "workflow.postStatus.connection"
      },
      {
        "id": "disk",
        "labelKey": "workflow.postStatus.disk",
        "adminOnly": true
      },
      {
        "id": "sound_off",
        "labelKey": "workflow.postStatus.sound_off"
      },
      {
        "id": "break_overdue",
        "labelKey": "workflow.postStatus.break_overdue",
        "permission": "supervisor:view",
        "textKeys": {
          "one": "workflow.postStatus.break_overdue.one",
          "oneNoReason": "workflow.postStatus.break_overdue.one_no_reason",
          "many": "workflow.postStatus.break_overdue.many",
          "item": "workflow.postStatus.break_overdue.item",
          "itemNoReason": "workflow.postStatus.break_overdue.item_no_reason",
          "ended": "workflow.postStatus.break_overdue.ended",
          "endedNoReason": "workflow.postStatus.break_overdue.ended_no_reason"
        },
        "$comment": "§12.2, §22.4 (план 90, часть В). Перерыв оператора затянулся — только старшему смены (supervisor:view), о своём перерыве — нет. Держится, пока затянут хоть один перерыв: приходит событием потока supervisor.break_overdue, уходит по supervisor.break_overdue_cleared; после перезагрузки и переподключения — по столбцу breakOverdue блока «Сейчас» (GET /operator/supervisor/now), кроме своей строки, без звука"
      },
      {
        "id": "maintenance",
        "labelKey": "workflow.postStatus.maintenance"
      },
      {
        "id": "only_important",
        "labelKey": "workflow.postStatus.only_important"
      }
    ]
  },
  "cardNotes": {
    "$comment": "§6.3, ARCH-08 в8. Пояснение в карточке — первое правило, чьё выражение expr истинно (CEL.md, «Правила интерфейса»); ни одного — пояснения нет. actions — доступные смотрящему действия карточки. Подстановки: who — адресат, owner — владелец, level — уровень эскалации, why — результат закрытия, holdReason — причина удержания, primaryNumber — номер основного. hiddenTextKey — текст того же правила, когда основной смотрящему не виден: номера в нём нет, он есть у каждого правила с {primaryNumber} (§5). style — вид плашки: ok, inbox или обычный. Перерыв и выход — раньше правил, которые зовут действовать: на перерыве и после выхода доступен только просмотр (§10.1, BUG-97)",
    "rules": [
      {
        "expr": "isDone(incident) && closedFinished(incident) && 'reopen' in actions",
        "textKey": "workflow.card.note.closed_reopen",
        "style": "ok"
      },
      {
        "expr": "isDone(incident) && closedFinished(incident)",
        "textKey": "workflow.card.note.closed_view",
        "style": "ok"
      },
      {
        "expr": "isDone(incident) && 'reopen' in actions",
        "textKey": "workflow.card.note.closed_why_reopen",
        "style": "ok"
      },
      {
        "expr": "isDone(incident)",
        "textKey": "workflow.card.note.closed_why_view",
        "style": "ok"
      },
      {
        "expr": "incident.state == 'linked'",
        "textKey": "workflow.card.note.linked",
        "hiddenTextKey": "workflow.card.note.linked_hidden",
        "style": ""
      },
      {
        "expr": "agentState(me) == 'not_ready'",
        "textKey": "workflow.card.note.break",
        "style": ""
      },
      {
        "expr": "agentState(me) == 'offline'",
        "textKey": "workflow.card.note.signed_out",
        "style": ""
      },
      {
        "expr": "incident.state == 'pending_acceptance' && ownership(me, incident) == 'target' && escalatedTo(incident)",
        "textKey": "workflow.card.note.inbox_escalated",
        "style": "inbox"
      },
      {
        "expr": "incident.state == 'pending_acceptance' && ownership(me, incident) == 'target'",
        "textKey": "workflow.card.note.inbox",
        "style": "inbox"
      },
      {
        "expr": "incident.state == 'new'",
        "textKey": "workflow.card.note.new",
        "style": ""
      },
      {
        "expr": "incident.state == 'pending_acceptance' && ownership(me, incident) == 'other' && 'takeover' in actions",
        "textKey": "workflow.card.note.pending_takeover",
        "style": ""
      },
      {
        "expr": "incident.state == 'pending_acceptance' && ownership(me, incident) == 'other' && 'transfer' in actions",
        "textKey": "workflow.card.note.pending_transfer",
        "style": ""
      },
      {
        "expr": "incident.state == 'pending_acceptance' && ownership(me, incident) == 'other'",
        "textKey": "workflow.card.note.pending_view",
        "style": ""
      },
      {
        "expr": "ownership(me, incident) == 'other' && 'takeover' in actions",
        "textKey": "workflow.card.note.foreign_takeover",
        "style": ""
      },
      {
        "expr": "ownership(me, incident) == 'other' && 'transfer' in actions",
        "textKey": "workflow.card.note.foreign_transfer",
        "style": ""
      },
      {
        "expr": "ownership(me, incident) == 'other'",
        "textKey": "workflow.card.note.foreign_view",
        "style": ""
      },
      {
        "expr": "incident.state == 'on_hold'",
        "textKey": "workflow.card.note.hold",
        "style": ""
      }
    ]
  },
  "permissions": [
    {
      "key": "incident:claim",
      "labelKey": "workflow.permission.incident.claim",
      "cloud": "incident_manager.incidents.take.own"
    },
    {
      "key": "incident:accept",
      "labelKey": "workflow.permission.incident.accept",
      "cloud": "incident_manager.incidents.process"
    },
    {
      "key": "incident:hold",
      "labelKey": "workflow.permission.incident.hold",
      "cloud": "incident_manager.incidents.suspend"
    },
    {
      "key": "incident:release",
      "labelKey": "workflow.permission.incident.release",
      "cloud": "incident_manager.incidents.release.use"
    },
    {
      "key": "incident:close",
      "labelKey": "workflow.permission.incident.close",
      "cloud": "incident_manager.incidents.close"
    },
    {
      "key": "incident:close:unprocessed",
      "labelKey": "workflow.permission.incident.close.unprocessed",
      "cloud": "incident_manager.incidents.unprocessed.close"
    },
    {
      "key": "incident:reopen",
      "labelKey": "workflow.permission.incident.reopen",
      "cloud": "incident_manager.incidents.reopen.use"
    },
    {
      "key": "incident:transfer:own",
      "labelKey": "workflow.permission.incident.transfer.own",
      "cloud": "incident_manager.incidents.assign.own"
    },
    {
      "key": "incident:transfer:any",
      "labelKey": "workflow.permission.incident.transfer.any",
      "cloud": "incident_manager.incidents.assign.any"
    },
    {
      "key": "incident:reassign",
      "labelKey": "workflow.permission.incident.reassign",
      "cloud": "incident_manager.incidents.take.any"
    },
    {
      "key": "incident:bulk",
      "labelKey": "workflow.permission.incident.bulk",
      "cloud": "incident_manager.incidents.bulk.use"
    },
    {
      "key": "incident:run_action",
      "labelKey": "workflow.permission.incident.run_action",
      "cloud": "incident_manager.incidents.actions.run"
    },
    {
      "key": "incident:comment",
      "labelKey": "workflow.permission.incident.comment",
      "cloud": "incident_manager.incidents.comment.use"
    },
    {
      "key": "incident:priority",
      "labelKey": "workflow.permission.incident.priority",
      "cloud": "incident_manager.incidents.priority.use"
    },
    {
      "key": "incident:schema:admin",
      "labelKey": "workflow.permission.incident.schema.admin",
      "cloud": "incident_manager.manage"
    },
    {
      "key": "maintenance:edit",
      "labelKey": "workflow.permission.maintenance.edit",
      "cloud": "incident_manager.maintenance.edit",
      "$comment": "§5, §14.12, ТЗ-21. Создавать, править, удалять и досрочно завершать окна плановых работ. У администратора и старшего смены; смотреть окна могут все, кто видит настройки или карточку. Не право перехода: его проверяют запросы /operator/maintenance-windows"
    },
    {
      "key": "supervisor:view",
      "labelKey": "workflow.permission.supervisor.view",
      "cloud": "incident_manager.supervisor.view",
      "$comment": "§5. Смотреть экран старшего смены «Смена и статистика» целиком, с выгрузкой инцидентов в CSV. Не право перехода: его проверяют запросы экрана"
    },
    {
      "key": "audit:actions:view",
      "labelKey": "workflow.permission.audit.actions.view",
      "cloud": "incident_manager.audit.view",
      "$comment": "§5, §12.4. Смотреть журнал действий: список действий, список по инцидентам, лента инцидента, люди для фильтра журнала действий. Все действия своей организации, без отбора по группам доступа. incident:schema:admin его не даёт. Не право перехода: его проверяют запросы /operator/admin/audit"
    },
    {
      "key": "audit:export",
      "labelKey": "workflow.permission.audit.export",
      "cloud": "incident_manager.audit.export",
      "$comment": "§5, §12.4. Выгружать в файл журнал аудита — вместе с правом смотреть тот журнал, который выгружается: журнал действий — с audit:actions:view, журнал настроек — с incident:schema:admin. Не право перехода: его проверяют запросы выгрузки аудита"
    },
    {
      "key": "agent:set_not_ready",
      "labelKey": "workflow.permission.agent.set_not_ready",
      "cloud": "incident_manager.agent.not_ready.use"
    }
  ],
  "timers": [
    {
      "id": "reaction",
      "labelKey": "workflow.timer.reaction",
      "$comment": "§4, правило 2. Нормативы задаются на тип события, приоритет, группу устройств и сценарий; в данных события норматива нет. Значение: самая специфичная строка overrides (больше совпавших условий), иначе byPriority, иначе defaultSec. Строка overrides: { eventType?, priority?, sourceGroup?, scenario?, sec }. Приоритет — число уровня из справочника приоритетов МИ (§2.5, RULE-68), в byPriority — тем же числом, строкой ключа; уровень без своего норматива получает defaultSec. Норматив реакции уровня автоэскалации — только в escalation.levels[].reactionSec (§8.3, RULE-114): в уточнениях его нет, иначе он задавался бы в двух местах.",
      "deadlineField": "reaction_due_at",
      "meaning": "Время от появления инцидента до взятия в работу",
      "startsOnEnter": [
        "new",
        "pending_acceptance"
      ],
      "continuesOn": [
        "addressee_signed_out_to_group",
        "addressee_signed_out_to_queue",
        "transfer",
        "reject",
        "comment",
        "change_priority"
      ],
      "stopsOnEnter": [
        "in_progress",
        "closed",
        "linked"
      ],
      "pausable": false,
      "keepsLeft": true,
      "$commentKeepsLeft": "RULE-104. При взятии в работу остаток реакции запоминается; «Вернуть в очередь» продолжает реакцию с него (startTimer continue): цикл «взял — вернул» эскалацию не откладывает",
      "defaultSec": 300,
      "overridesBy": [
        "eventType",
        "priority",
        "sourceGroup",
        "scenario"
      ],
      "overrides": [
        {
          "priority": 100,
          "sec": 240
        },
        {
          "priority": 75,
          "sec": 420
        },
        {
          "priority": 50,
          "sec": 900
        },
        {
          "priority": 25,
          "sec": 1800
        }
      ]
    },
    {
      "id": "resolution",
      "labelKey": "workflow.timer.resolution",
      "deadlineField": "resolution_due_at",
      "meaning": "Время от взятия в работу до закрытия",
      "$comment": "§4, правило 6 (RULE-07, RULE-11). Запускается при первом входе в in_progress. Передача, возврат в очередь, удержание и закрытие его только приостанавливают, взятие и принятие продолжают с остатка — так просрочку не скрыть. Переоткрытие запускает его заново (restartTimer, норматив limits.reopenResolutionSec или обычный): нарушения, записанные до закрытия, остаются в breaches. У привязанного (§11.4) на паузе: у группы один срок — срок основного, при объединении он становится самым ранним из сроков объединённых (tightenPrimaryDeadline); отсоединённый получает остаток срока группы (copyPrimaryDeadline). Объединением не выиграть время и не скрыть просрочку.",
      "startsOnEnter": [
        "in_progress"
      ],
      "continuesOn": [
        "comment",
        "change_priority"
      ],
      "startsOnce": true,
      "stopsOnEnter": [],
      "pausable": true,
      "pausedInStates": [
        "new",
        "pending_acceptance",
        "on_hold",
        "closed",
        "linked"
      ],
      "defaultSec": 900,
      "byPriority": {
        "100": 600,
        "75": 900,
        "50": 1500,
        "25": 1800
      },
      "overridesBy": [
        "eventType",
        "priority",
        "sourceGroup",
        "scenario"
      ],
      "overrides": []
    },
    {
      "id": "hold",
      "labelKey": "workflow.timer.hold",
      "deadlineField": "hold_due_at",
      "meaning": "Сколько инцидент можно держать в on_hold по выбранной причине",
      "startsOnEnter": [
        "on_hold"
      ],
      "continuesOn": [
        "comment",
        "change_priority"
      ],
      "stopsOnEnter": [
        "in_progress",
        "new",
        "pending_acceptance",
        "closed",
        "linked"
      ],
      "pausable": false,
      "secFrom": "reasonCatalogs.hold[].maxMinutes"
    }
  ],
  "labelSnapshots": {
    "$comment": "§2.2, ТЗ-4. Поля инцидента — снимки названия: эффект пишет ключ подписи (causeLabel), исполнитель (сервер) хранит текст этого ключа на языке того, кто выполняет переход, на момент записи. Переименовали или удалили позицию справочника — снимок не меняется. Пустое значение — пусто",
    "fields": [
      "closeCauseLabel"
    ]
  },
  "reasonCatalogs": {
    "hold": {
      "field": "hold_reason",
      "requiredOnTransition": [
        "hold"
      ],
      "items": [
        {
          "id": "break",
          "labelKey": "workflow.catalog.hold.break",
          "maxMinutes": 30,
          "setBy": "system",
          "$comment": "§12.2 (RULE-106). Срок удержания инцидентов на перерыве (не срок причины перерыва session.breakReasons[].maxMinutes, §12.2): истёк — инцидент в очередь (break_hold_release), нарушения удержания нет"
        },
        {
          "id": "no_link",
          "labelKey": "workflow.catalog.hold.no_link",
          "maxMinutes": null,
          "setBy": "system",
          "deadlineFromIdle": true,
          "$comment": "§4, правило 7; §12.3 (RULE-116, RULE-118, RULE-129, BUG-119). deadlineFromIdle: срок не в справочнике (maxMinutes — null), а из порогов молчания: порог возврата в очередь минус порог удержания (holdSec) — оператор молчит дальше, в очередь по молчанию (system_release_idle) в тот же момент; связь вернулась, а инцидент не возобновлён — по сроку (no_link_hold_release). Нарушения за обрыв связи нет"
        }
      ]
    },
    "close_result": {
      "$comment": "§2.2. Результат закрытия. Конечное состояние одно — closed, итог инцидента — только результат (RULE-02). Право, исходные состояния, владение, обязательные шаги и комментарий зависят от результата; проверяет их guard closeResultAllowed. Значения permission и fromStates решены (§2.2, §15). surfaces — где результат предлагается: из очереди только «Массовый сбой», остальные — из карточки (§7). finish — результат полной обработки: им закрывает «Итог» («Завершить инцидент»), в форме «Закрыть» без обработки его нет (ARCH-08 в7).",
      "field": "close_result",
      "requiredOnTransition": [
        "close"
      ],
      "items": [
        {
          "id": "processed",
          "labelKey": "workflow.catalog.close_result.processed",
          "finish": true,
          "permission": "incident:close",
          "fromStates": [
            "in_progress"
          ],
          "ownerOnlyInStates": [
            "in_progress"
          ],
          "requiredStepSet": "closing",
          "commentRequired": false,
          "surfaces": [
            "card"
          ]
        },
        {
          "id": "false_alarm",
          "labelKey": "workflow.catalog.close_result.false_alarm",
          "permission": "incident:close",
          "fromStates": [
            "in_progress"
          ],
          "ownerOnlyInStates": [
            "in_progress"
          ],
          "requiredStepSet": "none",
          "commentRequired": false,
          "surfaces": [
            "card"
          ],
          "causeCatalog": "false_alarm_cause",
          "$comment": "§2.2, ТЗ-4. Причина ложной тревоги — из справочника false_alarm_cause; комментарий нужен только у причины с commentRequired («Другое»)"
        },
        {
          "id": "duplicate",
          "labelKey": "workflow.catalog.close_result.duplicate",
          "permission": "incident:close",
          "fromStates": [
            "in_progress"
          ],
          "ownerOnlyInStates": [
            "in_progress"
          ],
          "requiredStepSet": "none",
          "commentRequired": true,
          "surfaces": [
            "card"
          ]
        },
        {
          "id": "drill",
          "labelKey": "workflow.catalog.close_result.drill",
          "permission": "incident:close",
          "fromStates": [
            "in_progress"
          ],
          "ownerOnlyInStates": [
            "in_progress"
          ],
          "requiredStepSet": "none",
          "commentRequired": true,
          "surfaces": [
            "card"
          ]
        },
        {
          "id": "impossible",
          "labelKey": "workflow.catalog.close_result.impossible",
          "permission": "incident:close",
          "fromStates": [
            "in_progress"
          ],
          "ownerOnlyInStates": [
            "in_progress"
          ],
          "requiredStepSet": "none",
          "commentRequired": true,
          "surfaces": [
            "card"
          ]
        },
        {
          "id": "mass",
          "labelKey": "workflow.catalog.close_result.mass",
          "permission": "incident:close:unprocessed",
          "fromStates": [
            "new",
            "pending_acceptance",
            "in_progress",
            "on_hold"
          ],
          "ownerOnlyInStates": [
            "in_progress",
            "on_hold"
          ],
          "requiredStepSet": "none",
          "commentRequired": true,
          "surfaces": [
            "queue",
            "card"
          ],
          "causeCatalog": "mass_fault",
          "labelByCause": true,
          "$comment": "labelByCause — подпись закрытого (бейдж, журнал, соседи) — название причины, а не результата (§2.2). У «Ложной тревоги» подпись — результат, причина — отдельно (closeCauseLabel)"
        }
      ]
    },
    "mass_fault": {
      "$comment": "§2.2. Причина массового сбоя — уточнение к результату «Массовый сбой».",
      "field": "close_cause",
      "requiredOnTransition": [
        "close"
      ],
      "items": []
    },
    "false_alarm_cause": {
      "$comment": "§2.2, ТЗ-4. Причина ложной тревоги — уточнение к результату «Ложная тревога». То же поле close_cause, что у причины сбоя: у закрытия одна причина, справочник выбирает результат (causeCatalog). commentRequired — без комментария не закрыть («Другое»)",
      "field": "close_cause",
      "requiredOnTransition": [
        "close"
      ],
      "items": []
    }
  },
  "stepSets": {
    "$comment": "§14.5. Наборы обязательных шагов привязаны к переходу, а не к инциденту. closing — то, что обязан пройти оператор перед закрытием с результатом «Обработан». Выполнен ли набор, отвечает машина сценариев (Specification/Scenario_machine/, профиль МИ): closing — прохождение сценария дошло до finish, none — всегда; других наборов в её формате нет. Здесь только ссылка на набор.",
    "closing": {
      "id": "closing",
      "labelKey": "workflow.stepset.closing",
      "rule": "scenario_finished"
    },
    "none": {
      "id": "none",
      "labelKey": "workflow.stepset.none",
      "rule": "always_true"
    }
  },
  "forms": [
    {
      "id": "transfer",
      "titleKey": "workflow.form.transfer.title",
      "bulkTitleKey": "workflow.form.transfer.bulk.title",
      "bulkNoteKey": "workflow.form.transfer.bulk.note",
      "bulkConfirmKey": "workflow.form.transfer.bulk.confirm",
      "confirmKey": "workflow.form.transfer.confirm",
      "style": "warn",
      "notes": [
        {
          "expr": "incident.state == 'new'",
          "textKey": "workflow.form.transfer.note.0"
        },
        {
          "expr": "ownership(me, incident) == 'other'",
          "textKey": "workflow.form.transfer.note.1"
        },
        {
          "expr": "true",
          "textKey": "workflow.form.transfer.note.2"
        }
      ],
      "fields": [
        {
          "name": "targetId",
          "kind": "select",
          "labelKey": "workflow.form.transfer.field.targetId",
          "requiredExpr": "true",
          "placeholderKey": "workflow.form.transfer.field.targetId.placeholder",
          "source": "transferTargets",
          "optionExpr": "offersTransferTo(me, option, incident)",
          "enabledExpr": "linkedOf(incident.id).all(e, isDone(e) || hasAccess(option, e))",
          "disabledKey": "workflow.guard.target_no_access_linked",
          "defaultExpr": "lastTransferTarget(me)",
          "$comment": "§8.1. Адресаты — без себя и своих групп, без текущего адресата, только кто может принять (canAccept — с правом «Принимать» и доступом к объекту); без доступа к объектам привязанных — в списке, но недоступен с причиной, как условие targetHasAccessToLinked (§11, BUG-88); по умолчанию — последний адресат оператора"
        },
        {
          "name": "comment",
          "kind": "text",
          "labelKey": "workflow.form.transfer.field.comment",
          "requiredExpr": "true",
          "placeholderKey": "workflow.form.transfer.field.comment.placeholder"
        }
      ]
    },
    {
      "id": "hold",
      "titleKey": "workflow.form.hold.title",
      "bulkTitleKey": "workflow.form.hold.bulk.title",
      "bulkNoteKey": "workflow.form.hold.bulk.note",
      "bulkConfirmKey": "workflow.form.hold.bulk.confirm",
      "confirmKey": "workflow.form.hold.confirm",
      "style": "primary",
      "notes": [
        {
          "expr": "true",
          "textKey": "workflow.form.hold.note.0"
        }
      ],
      "fields": [
        {
          "name": "reasonId",
          "kind": "select",
          "labelKey": "workflow.form.hold.field.reasonId",
          "requiredExpr": "true",
          "source": "reasonCatalog:hold",
          "optionExpr": "holdReasons.exists(r, r.id == option && r.setBy != 'system')",
          "placeholderKey": "workflow.form.hold.field.reasonId.placeholder",
          "$comment": "RULE-110: от причины зависит срок удержания — пусто, пока оператор не выберет сам, как у результата закрытия (§2.2)"
        },
        {
          "name": "comment",
          "kind": "text",
          "labelKey": "workflow.form.hold.field.comment",
          "requiredExpr": "false",
          "placeholderKey": "workflow.form.hold.field.comment.placeholder"
        }
      ]
    },
    {
      "id": "release",
      "titleKey": "workflow.form.release.title",
      "bulkTitleKey": "workflow.form.release.bulk.title",
      "bulkNoteKey": "workflow.form.release.bulk.note",
      "bulkConfirmKey": "workflow.form.release.bulk.confirm",
      "confirmKey": "workflow.form.release.confirm",
      "style": "primary",
      "notes": [
        {
          "expr": "true",
          "textKey": "workflow.form.release.note.0"
        }
      ],
      "fields": [
        {
          "name": "comment",
          "kind": "text",
          "labelKey": "workflow.form.release.field.comment",
          "requiredExpr": "true",
          "placeholderKey": "workflow.form.release.field.comment.placeholder"
        }
      ]
    },
    {
      "id": "reject",
      "titleKey": "workflow.form.reject.title",
      "bulkTitleKey": "workflow.form.reject.bulk.title",
      "bulkNoteKey": "workflow.form.reject.bulk.note",
      "bulkConfirmKey": "workflow.form.reject.bulk.confirm",
      "confirmKey": "workflow.form.reject.confirm",
      "style": "primary",
      "notes": [
        {
          "expr": "true",
          "textKey": "workflow.form.reject.note.0"
        }
      ],
      "fields": [
        {
          "name": "comment",
          "kind": "text",
          "labelKey": "workflow.form.reject.field.comment",
          "requiredExpr": "true",
          "placeholderKey": "workflow.form.reject.field.comment.placeholder"
        }
      ]
    },
    {
      "id": "close",
      "titleKey": "workflow.form.close.title",
      "bulkTitleKey": "workflow.form.close.bulk.title",
      "bulkNoteKey": "workflow.form.close.bulk.note",
      "bulkConfirmKey": "workflow.form.close.bulk.confirm",
      "confirmKey": "workflow.form.close.confirm",
      "style": "primary",
      "notes": [
        {
          "expr": "true",
          "textKey": "workflow.form.close.note.1"
        }
      ],
      "fields": [
        {
          "name": "resultId",
          "kind": "select",
          "labelKey": "workflow.form.close.field.resultId",
          "requiredExpr": "true",
          "source": "reasonCatalog:close_result",
          "optionExpr": "closeOptions(me, incident, surface).exists(i, i.id == option)",
          "enabledExpr": "closeResults.exists(i, i.id == option && stepsOk(i, incident))",
          "disabledKey": "workflow.guard.required_steps",
          "defaultExpr": "stepsFilled(incident, 'closing') ? 'processed' : ''",
          "placeholderKey": "workflow.form.close.field.resultId.placeholder",
          "warnings": [
            {
              "expr": "option == 'duplicate' && size(siblingsOf(incident).filter(s, hasAccess(me, s) && !isDone(s))) > 0",
              "textKey": "workflow.form.close.warn.duplicate_siblings",
              "vars": {
                "n": "size(siblingsOf(incident).filter(s, hasAccess(me, s) && !isDone(s)))"
              },
              "$comment": "§2.2, §7, ARCH-15 (В7). Инцидент того же события другой службы — не дубликат: у «Дубликата» предупреждение, если есть видимые открытые соседи; n — сколько их, как у «событие: ещё N» (решение 2026-10-29). Только предупреждение: закрыть можно, соседей это не закрывает"
            },
            {
              "expr": "option == 'duplicate' && size(siblingsOf(incident).filter(s, hasAccess(me, s) && isDone(s))) > 0",
              "textKey": "workflow.form.close.warn.duplicate_siblings_closed",
              "vars": {
                "n": "size(siblingsOf(incident).filter(s, hasAccess(me, s) && isDone(s)))"
              },
              "$comment": "§2.2, §7, решение 2026-10-29. Открытых видимых соседей нет (тогда сработало бы первое), а закрытые есть — свой текст: другие службы той же тревоги уже закрыты, это не дубликаты; n — сколько закрытых"
            }
          ],
          "$comment": "§2.2 (RULE-23). Список с placeholder пуст, пока оператор не выберет сам: случайное «Закрыть» не должно записать результат, которого он не выбирал. Значение ставится, только если его задаёт defaultExpr или вариант один. warnings — предупреждение варианта: первое подходящее, выбрать вариант оно не мешает"
        },
        {
          "name": "causeId",
          "kind": "select",
          "labelKey": "workflow.form.close.field.causeId",
          "requiredExpr": "true",
          "source": "causeCatalog:resultId",
          "visibleExpr": "closeResults.exists(i, i.id == form.resultId && i.causeCatalog != '' && i.causeCatalog in causeCatalogs && size(causeCatalogs[i.causeCatalog].items) > 0)",
          "placeholderKey": "workflow.form.close.field.causeId.placeholder",
          "$comment": "RULE-110, ТЗ-4: причина уходит в отчёт — пусто, пока оператор не выберет сам. Источник causeCatalog:resultId — позиции справочника causeCatalog результата, выбранного в поле resultId; у варианта — forValues: результаты, у которых эта причина в справочнике; по нему клиент оставляет причины выбранного результата. Варианты от значений формы не зависят (CEL.md): что причина из справочника выбранного результата, проверяет условие closeCauseAllowed"
        },
        {
          "name": "maintenanceWindowId",
          "kind": "select",
          "labelKey": "workflow.form.close.field.maintenanceWindowId",
          "requiredExpr": "false",
          "source": "maintenanceWindows",
          "visibleExpr": "form.resultId == 'drill' && inMaintenance(incident)",
          "placeholderKey": "workflow.form.close.field.maintenanceWindowId.placeholder",
          "$comment": "§2.2, §14.12, ТЗ-21. Окно работ, из-за которого тревога, — только у «Плановой проверки», необязательно: работы бывают и без окна. Варианты (source maintenanceWindows) — окна, пересекающиеся с инцидентом (данные МИ, как уровни справочника приоритетов): устройство-источник в окне и время события в его интервале (windowCovers). Значение не из вариантов — 422 FORM_FIELD_INVALID. Хранится в инциденте (closeMaintenanceWindowId) и в записи журнала"
        },
        {
          "name": "comment",
          "kind": "text",
          "labelKey": "workflow.form.close.field.comment",
          "requiredExpr": "closeResults.exists(i, i.id == form.resultId && i.commentRequired)",
          "placeholderKey": "workflow.form.close.field.comment.placeholder",
          "$comment": "§2.2, ТЗ-4. Комментарий обязателен, если его требует результат. Требует выбранная причина (commentRequired, у «Ложной тревоги» — «Другое») — проверяет условие closeCauseAllowed: правило поля читает не больше одного поля формы (CEL.md)"
        }
      ]
    },
    {
      "id": "reopen",
      "titleKey": "workflow.form.reopen.title",
      "confirmKey": "workflow.form.reopen.confirm",
      "style": "primary",
      "notes": [
        {
          "expr": "true",
          "textKey": "workflow.form.reopen.note.0"
        }
      ],
      "fields": [
        {
          "name": "comment",
          "kind": "text",
          "labelKey": "workflow.form.reopen.field.comment",
          "requiredExpr": "true",
          "placeholderKey": "workflow.form.reopen.field.comment.placeholder"
        }
      ]
    },
    {
      "id": "comment",
      "titleKey": "workflow.form.comment.title",
      "confirmKey": "workflow.form.comment.confirm",
      "style": "primary",
      "notes": [
        {
          "expr": "true",
          "textKey": "workflow.form.comment.note.0"
        }
      ],
      "requireAnyOf": {
        "fields": [
          "comment",
          "files"
        ],
        "errorCode": "COMMENT_EMPTY",
        "messageKey": "workflow.error.comment_empty",
        "$comment": "ТЗ-18, 19. Нужен текст или хотя бы один файл: пустой комментарий — 422 COMMENT_EMPTY. Пустое поле — как у обязательных: пробелы не в счёт"
      },
      "fields": [
        {
          "name": "comment",
          "kind": "text",
          "labelKey": "workflow.form.comment.field.comment",
          "requiredExpr": "false",
          "placeholderKey": "workflow.form.comment.field.comment.placeholder"
        },
        {
          "name": "files",
          "kind": "files",
          "labelKey": "workflow.form.comment.field.files",
          "requiredExpr": "false",
          "$comment": "§14.11. Файлы — как вложение шага «Вложение»: id, fileName, mime, size и содержимое (dataBase64) или место хранения (storage). Пределы — limits.commentMaxFiles, attachmentMaxBytes, attachmentTypes (только для комментария)"
        }
      ]
    },
    {
      "id": "change_priority",
      "titleKey": "workflow.form.change_priority.title",
      "confirmKey": "workflow.form.change_priority.confirm",
      "style": "primary",
      "notes": [
        {
          "expr": "true",
          "textKey": "workflow.form.change_priority.note.0"
        }
      ],
      "fields": [
        {
          "name": "priority",
          "kind": "select",
          "labelKey": "workflow.form.change_priority.field.priority",
          "requiredExpr": "true",
          "source": "priorities",
          "$comment": "§2.5, ТЗ-13. Уровень из справочника приоритетов (GET /operator/reference/priorities): значение — число уровня строкой, число — факт мира priorityOf. Не из справочника — 422 FORM_FIELD_INVALID. Текущий уровень недоступен (enabledExpr): выбрать его — отказ PRIORITY_UNCHANGED",
          "enabledExpr": "priorityOf(option) != incident.priority",
          "disabledKey": "workflow.guard.priority_unchanged",
          "placeholderKey": "workflow.form.change_priority.field.priority.placeholder"
        },
        {
          "name": "comment",
          "kind": "text",
          "labelKey": "workflow.form.change_priority.field.comment",
          "requiredExpr": "true",
          "placeholderKey": "workflow.form.change_priority.field.comment.placeholder"
        }
      ]
    },
    {
      "id": "takeover",
      "titleKey": "workflow.form.takeover.title",
      "bulkTitleKey": "workflow.form.takeover.bulk.title",
      "bulkNoteKey": "workflow.form.takeover.bulk.note",
      "bulkConfirmKey": "workflow.form.takeover.bulk.confirm",
      "confirmKey": "workflow.form.takeover.confirm",
      "style": "danger",
      "notes": [
        {
          "expr": "true",
          "textKey": "workflow.form.takeover.note.0"
        }
      ],
      "fields": []
    }
  ],
  "transitions": [
    {
      "id": "create",
      "labelKey": "workflow.transition.create",
      "$comment": "§2.1, §3, RULE-61. Источник прислал событие — в МИ появляется инцидент; у правила-победителя нет дежурной группы (§8.1). Переход без исходного состояния и с trigger: event: его выполняет появление, а не кнопка или планировщик; из трёх переходов появления (intake.create) выполняется ровно один — по ruleAddressing. Норматив реакции — от появления в МИ (createdAt); время события у источника (occurredAt) хранится отдельно. По правилу (intake, §14.5): приоритет — правила; все инциденты события — одной транзакцией с отметкой события (§14.5).",
      "from": [],
      "to": "new",
      "trigger": "event",
      "actor": "dispatcher",
      "guards": [
        {
          "fn": "ruleAddressingIs",
          "args": [
            "none"
          ]
        }
      ],
      "effects": [
        {
          "kind": "transactional",
          "fn": "setOwner",
          "args": [
            "''"
          ]
        },
        {
          "kind": "transactional",
          "fn": "setAssignmentGroup",
          "args": [
            "''"
          ]
        },
        {
          "kind": "transactional",
          "fn": "setFlag",
          "args": [
            "escalationLevel",
            "0"
          ]
        },
        {
          "kind": "transactional",
          "fn": "startTimer",
          "args": [
            "reaction"
          ]
        },
        {
          "kind": "transactional",
          "fn": "appendLog",
          "args": [
            "workflow.journal.create"
          ]
        }
      ],
      "ui": {
        "surface": []
      }
    },
    {
      "id": "create_to_group",
      "labelKey": "workflow.transition.create_to_group",
      "$comment": "§8.1, §6.2 (М1, план 88). Источник прислал событие, у правила-победителя есть дежурная группа (incident.ruleDutyGroup), и в ней кто-то может принять сейчас (ruleAddressing = group): инцидент появляется сразу «Ожидает принятия» у группы — владельца нет, уровень эскалации 0, число передач 0. Норматив реакции — от появления, как у create. Уведомление группе — как при передаче (transfer). Дальше — по действующим правилам, новых переходов нет: группа, из которой все вышли, ждёт норматива реакции и автоэскалации (§9).",
      "from": [],
      "to": "pending_acceptance",
      "trigger": "event",
      "actor": "dispatcher",
      "guards": [
        {
          "fn": "ruleAddressingIs",
          "args": [
            "group"
          ]
        }
      ],
      "effects": [
        {
          "kind": "transactional",
          "fn": "setOwner",
          "args": [
            "''"
          ]
        },
        {
          "kind": "transactional",
          "fn": "setAssignmentGroup",
          "args": [
            "incident.ruleDutyGroup"
          ]
        },
        {
          "kind": "transactional",
          "fn": "setFlag",
          "args": [
            "escalationLevel",
            "0"
          ]
        },
        {
          "kind": "transactional",
          "fn": "startTimer",
          "args": [
            "reaction"
          ]
        },
        {
          "kind": "transactional",
          "fn": "appendLog",
          "args": [
            "workflow.journal.create_to_group"
          ]
        },
        {
          "kind": "external",
          "fn": "notify",
          "args": [
            "addressee(incident)"
          ]
        }
      ],
      "ui": {
        "surface": [],
        "observerNotice": {
          "key": "workflow.notice.create_to_group",
          "audience": "newAddressee"
        }
      }
    },
    {
      "id": "rule_group_cannot_accept",
      "labelKey": "workflow.transition.rule_group_cannot_accept",
      "$comment": "§8.1, §6.2 (М1, план 88). Источник прислал событие, у правила-победителя есть дежурная группа, но принять в ней сейчас некому — или группы уже нет (ruleAddressing = queue): инцидент появляется «Новым» в общей очереди, как у create, а получателю оповещений — оповещение с номером инцидента и названием группы ({ruleGroupName}): в пустой группе инцидент не ждёт.",
      "from": [],
      "to": "new",
      "trigger": "event",
      "actor": "dispatcher",
      "guards": [
        {
          "fn": "ruleAddressingIs",
          "args": [
            "queue"
          ]
        }
      ],
      "effects": [
        {
          "kind": "transactional",
          "fn": "setOwner",
          "args": [
            "''"
          ]
        },
        {
          "kind": "transactional",
          "fn": "setAssignmentGroup",
          "args": [
            "''"
          ]
        },
        {
          "kind": "transactional",
          "fn": "setFlag",
          "args": [
            "escalationLevel",
            "0"
          ]
        },
        {
          "kind": "transactional",
          "fn": "startTimer",
          "args": [
            "reaction"
          ]
        },
        {
          "kind": "transactional",
          "fn": "appendLog",
          "args": [
            "workflow.journal.rule_group_cannot_accept"
          ]
        },
        {
          "kind": "external",
          "fn": "notify",
          "args": [
            "alerts.target",
            true
          ]
        }
      ],
      "ui": {
        "surface": []
      }
    },
    {
      "id": "claim",
      "labelKey": "workflow.transition.claim",
      "hintKey": "workflow.transition.claim.hint",
      "from": [
        "new"
      ],
      "to": "in_progress",
      "trigger": "manual",
      "concurrency": {
        "expects": [
          "state",
          "addressee"
        ],
        "onTimerConflict": "manual_wins"
      },
      "form": null,
      "requiredStepSet": "none",
      "guards": [
        {
          "fn": "hasPermission",
          "args": [
            "incident:claim"
          ]
        },
        {
          "fn": "agentReady"
        },
        {
          "fn": "withinActiveLimit"
        }
      ],
      "effects": [
        {
          "kind": "transactional",
          "fn": "setOwner",
          "args": [
            "actor"
          ]
        },
        {
          "kind": "transactional",
          "fn": "stopTimer",
          "args": [
            "reaction"
          ]
        },
        {
          "kind": "transactional",
          "fn": "resumeTimer",
          "args": [
            "resolution"
          ]
        },
        {
          "kind": "transactional",
          "fn": "setCursor",
          "args": [
            "firstOpenStep"
          ]
        },
        {
          "kind": "transactional",
          "fn": "markAccepted"
        },
        {
          "kind": "transactional",
          "fn": "appendLog",
          "args": [
            "workflow.journal.claim"
          ]
        }
      ],
      "bulk": {
        "allowed": false
      },
      "ui": {
        "surface": [
          "queue",
          "card"
        ],
        "placement": "primary",
        "style": "primary",
        "navigate": "card",
        "observerNotice": {
          "key": "workflow.notice.claim",
          "audience": "observers"
        }
      }
    },
    {
      "id": "accept",
      "labelKey": "workflow.transition.accept",
      "hintKey": "workflow.transition.accept.hint",
      "from": [
        "pending_acceptance"
      ],
      "to": "in_progress",
      "trigger": "manual",
      "concurrency": {
        "expects": [
          "state",
          "addressee"
        ],
        "onTimerConflict": "manual_wins"
      },
      "form": null,
      "requiredStepSet": "none",
      "guards": [
        {
          "fn": "hasPermission",
          "args": [
            "incident:accept"
          ]
        },
        {
          "fn": "isTarget"
        },
        {
          "fn": "agentReady"
        },
        {
          "fn": "withinActiveLimit"
        }
      ],
      "effects": [
        {
          "kind": "transactional",
          "fn": "setOwner",
          "args": [
            "actor"
          ]
        },
        {
          "kind": "transactional",
          "fn": "setAssignmentGroup",
          "args": [
            "''"
          ]
        },
        {
          "kind": "transactional",
          "fn": "stopTimer",
          "args": [
            "reaction"
          ]
        },
        {
          "kind": "transactional",
          "fn": "resumeTimer",
          "args": [
            "resolution"
          ]
        },
        {
          "kind": "transactional",
          "fn": "setCursor",
          "args": [
            "firstOpenStep"
          ]
        },
        {
          "kind": "transactional",
          "fn": "markAccepted"
        },
        {
          "kind": "transactional",
          "fn": "appendLog",
          "args": [
            "workflow.journal.accept"
          ]
        }
      ],
      "bulk": {
        "allowed": true,
        "mode": "each_allowed",
        "minItems": 2
      },
      "ui": {
        "bulkDoneKey": "workflow.transition.accept.bulk.done",
        "surface": [
          "queue",
          "card"
        ],
        "placement": "primary",
        "style": "primary",
        "navigate": "card"
      }
    },
    {
      "id": "reject",
      "labelKey": "workflow.transition.reject",
      "hintKey": "workflow.transition.reject.hint",
      "from": [
        "pending_acceptance"
      ],
      "to": "new",
      "trigger": "manual",
      "concurrency": {
        "expects": [
          "state",
          "addressee"
        ],
        "onTimerConflict": "manual_wins"
      },
      "form": "reject",
      "requiredStepSet": "none",
      "guards": [
        {
          "fn": "hasPermission",
          "args": [
            "incident:release"
          ]
        },
        {
          "fn": "isTarget"
        },
        {
          "fn": "agentReady"
        }
      ],
      "effects": [
        {
          "kind": "transactional",
          "fn": "setOwner",
          "args": [
            "''"
          ]
        },
        {
          "kind": "transactional",
          "fn": "setAssignmentGroup",
          "args": [
            "''"
          ]
        },
        {
          "kind": "transactional",
          "fn": "appendLog",
          "args": [
            "workflow.journal.reject"
          ]
        }
      ],
      "bulk": {
        "allowed": true,
        "mode": "each_allowed",
        "minItems": 2
      },
      "ui": {
        "bulkDoneKey": "workflow.transition.reject.bulk.done",
        "surface": [
          "queue",
          "card"
        ],
        "placement": "menu",
        "style": "outline",
        "navigate": "queue"
      }
    },
    {
      "id": "hold",
      "labelKey": "workflow.transition.hold",
      "hintKey": "workflow.transition.hold.hint",
      "from": [
        "in_progress"
      ],
      "to": "on_hold",
      "trigger": "manual",
      "concurrency": {
        "expects": [
          "state",
          "addressee"
        ],
        "onTimerConflict": "manual_wins"
      },
      "form": "hold",
      "requiredStepSet": "none",
      "guards": [
        {
          "fn": "hasPermission",
          "args": [
            "incident:hold"
          ]
        },
        {
          "fn": "isOwner"
        },
        {
          "fn": "agentReady"
        },
        {
          "fn": "withinHoldLimit"
        },
        {
          "fn": "hasHoldReasons"
        }
      ],
      "effects": [
        {
          "kind": "transactional",
          "fn": "setHoldReason",
          "args": [
            "form.reasonId"
          ]
        },
        {
          "kind": "transactional",
          "fn": "pauseTimer",
          "args": [
            "resolution"
          ]
        },
        {
          "kind": "transactional",
          "fn": "startTimer",
          "args": [
            "hold"
          ]
        },
        {
          "kind": "transactional",
          "fn": "appendLog",
          "args": [
            "workflow.journal.hold"
          ]
        },
        {
          "kind": "transactional",
          "fn": "returnToQueue"
        }
      ],
      "bulk": {
        "allowed": true,
        "mode": "each_allowed",
        "minItems": 2
      },
      "ui": {
        "bulkDoneKey": "workflow.transition.hold.bulk.done",
        "surface": [
          "card"
        ],
        "placement": "menu",
        "style": "outline",
        "navigate": "queue"
      }
    },
    {
      "id": "resume",
      "labelKey": "workflow.transition.resume",
      "hintKey": "workflow.transition.resume.hint",
      "from": [
        "on_hold"
      ],
      "to": "in_progress",
      "trigger": "manual",
      "concurrency": {
        "expects": [
          "state",
          "addressee"
        ],
        "onTimerConflict": "manual_wins"
      },
      "form": null,
      "requiredStepSet": "none",
      "guards": [
        {
          "fn": "hasPermission",
          "args": [
            "incident:claim"
          ]
        },
        {
          "fn": "isOwner"
        },
        {
          "fn": "agentReady"
        },
        {
          "fn": "withinActiveLimit"
        }
      ],
      "effects": [
        {
          "kind": "transactional",
          "fn": "clearHoldReason"
        },
        {
          "kind": "transactional",
          "fn": "stopTimer",
          "args": [
            "hold"
          ]
        },
        {
          "kind": "transactional",
          "fn": "resumeTimer",
          "args": [
            "resolution"
          ]
        },
        {
          "kind": "transactional",
          "fn": "setCursor",
          "args": [
            "firstOpenStep"
          ]
        },
        {
          "kind": "transactional",
          "fn": "markAccepted"
        },
        {
          "kind": "transactional",
          "fn": "appendLog",
          "args": [
            "workflow.journal.resume"
          ]
        }
      ],
      "bulk": {
        "allowed": false
      },
      "ui": {
        "surface": [
          "queue",
          "card"
        ],
        "placement": "primary",
        "style": "primary",
        "navigate": "card"
      }
    },
    {
      "id": "release",
      "labelKey": "workflow.transition.release",
      "hintKey": "workflow.transition.release.hint",
      "from": [
        "in_progress",
        "on_hold"
      ],
      "to": "new",
      "trigger": "manual",
      "concurrency": {
        "expects": [
          "state",
          "addressee"
        ],
        "onTimerConflict": "manual_wins"
      },
      "form": "release",
      "requiredStepSet": "none",
      "guards": [
        {
          "fn": "hasPermission",
          "args": [
            "incident:release"
          ]
        },
        {
          "fn": "isOwner"
        },
        {
          "fn": "agentReady"
        }
      ],
      "effects": [
        {
          "kind": "transactional",
          "fn": "setOwner",
          "args": [
            "''"
          ]
        },
        {
          "kind": "transactional",
          "fn": "clearHoldReason"
        },
        {
          "kind": "transactional",
          "fn": "pauseTimer",
          "args": [
            "resolution"
          ]
        },
        {
          "kind": "transactional",
          "fn": "stopTimer",
          "args": [
            "hold"
          ]
        },
        {
          "kind": "transactional",
          "fn": "startTimer",
          "args": [
            "reaction",
            "continue"
          ]
        },
        {
          "kind": "transactional",
          "fn": "appendLog",
          "args": [
            "workflow.journal.release"
          ]
        },
        {
          "kind": "transactional",
          "fn": "returnToQueue"
        }
      ],
      "bulk": {
        "allowed": true,
        "mode": "each_allowed",
        "minItems": 2
      },
      "ui": {
        "bulkDoneKey": "workflow.transition.release.bulk.done",
        "surface": [
          "card"
        ],
        "placement": "menu",
        "style": "outline",
        "navigate": "queue"
      }
    },
    {
      "id": "transfer",
      "labelKey": "workflow.transition.transfer",
      "hintKey": "workflow.transition.transfer.hint",
      "from": [
        "new",
        "pending_acceptance",
        "in_progress",
        "on_hold"
      ],
      "to": "pending_acceptance",
      "trigger": "manual",
      "concurrency": {
        "expects": [
          "state",
          "addressee"
        ],
        "onTimerConflict": "manual_wins"
      },
      "form": "transfer",
      "requiredStepSet": "none",
      "guards": [
        {
          "fn": "hasScopedPermission",
          "args": [
            "incident:transfer:own",
            "incident:transfer:any"
          ],
          "scopeRule": {
            "own": {
              "anyOf": [
                {
                  "state": "new"
                },
                {
                  "ownership": "owner"
                },
                {
                  "ownership": "target"
                }
              ]
            },
            "any": "otherwise"
          }
        },
        {
          "fn": "agentReady"
        },
        {
          "fn": "hasTransferTarget"
        },
        {
          "fn": "targetIsNotSelf"
        },
        {
          "fn": "targetHasAccess"
        },
        {
          "fn": "targetHasAccessToLinked"
        },
        {
          "fn": "targetCanAccept"
        }
      ],
      "effects": [
        {
          "kind": "transactional",
          "fn": "setOwner",
          "args": [
            "personOf(form.targetId)"
          ]
        },
        {
          "kind": "transactional",
          "fn": "setAssignmentGroup",
          "args": [
            "groupOf(form.targetId)"
          ]
        },
        {
          "kind": "transactional",
          "fn": "increment",
          "args": [
            "transferCount"
          ]
        },
        {
          "kind": "transactional",
          "fn": "clearHoldReason"
        },
        {
          "kind": "transactional",
          "fn": "pauseTimer",
          "args": [
            "resolution"
          ]
        },
        {
          "kind": "transactional",
          "fn": "stopTimer",
          "args": [
            "hold"
          ]
        },
        {
          "kind": "transactional",
          "fn": "startTimer",
          "args": [
            "reaction",
            "byEscalationLevel",
            true
          ]
        },
        {
          "kind": "transactional",
          "fn": "appendLog",
          "args": [
            "workflow.journal.transfer"
          ]
        },
        {
          "kind": "transactional",
          "fn": "evictOpenCard",
          "args": [
            "previousOwner"
          ]
        },
        {
          "kind": "external",
          "fn": "notify",
          "args": [
            "before.owner"
          ]
        },
        {
          "kind": "external",
          "fn": "notify",
          "args": [
            "addressee(incident)"
          ]
        }
      ],
      "bulk": {
        "allowed": true,
        "mode": "each_allowed",
        "minItems": 2,
        "sharedForm": true
      },
      "ui": {
        "bulkDoneKey": "workflow.transition.transfer.bulk.done",
        "surface": [
          "queue",
          "card"
        ],
        "placement": "primary",
        "style": "warn",
        "navigate": "queue",
        "observerNotice": {
          "key": "workflow.notice.transfer",
          "audience": "newAddressee"
        }
      }
    },
    {
      "id": "takeover",
      "labelKey": "workflow.transition.takeover",
      "hintKey": "workflow.transition.takeover.hint",
      "from": [
        "pending_acceptance",
        "in_progress",
        "on_hold"
      ],
      "to": "in_progress",
      "trigger": "manual",
      "concurrency": {
        "expects": [
          "state",
          "addressee"
        ],
        "onTimerConflict": "manual_wins"
      },
      "form": "takeover",
      "requiredStepSet": "none",
      "guards": [
        {
          "fn": "hasPermission",
          "args": [
            "incident:reassign"
          ]
        },
        {
          "fn": "hasPermission",
          "args": [
            "incident:claim"
          ]
        },
        {
          "fn": "isNotOwner"
        },
        {
          "fn": "isNotTarget"
        },
        {
          "fn": "agentReady"
        },
        {
          "fn": "withinActiveLimit"
        }
      ],
      "effects": [
        {
          "kind": "transactional",
          "fn": "setOwner",
          "args": [
            "actor"
          ]
        },
        {
          "kind": "transactional",
          "fn": "setAssignmentGroup",
          "args": [
            "''"
          ]
        },
        {
          "kind": "transactional",
          "fn": "clearHoldReason"
        },
        {
          "kind": "transactional",
          "fn": "stopTimer",
          "args": [
            "reaction"
          ]
        },
        {
          "kind": "transactional",
          "fn": "stopTimer",
          "args": [
            "hold"
          ]
        },
        {
          "kind": "transactional",
          "fn": "resumeTimer",
          "args": [
            "resolution"
          ]
        },
        {
          "kind": "transactional",
          "fn": "setCursor",
          "args": [
            "firstOpenStep"
          ]
        },
        {
          "kind": "transactional",
          "fn": "markAccepted"
        },
        {
          "kind": "transactional",
          "fn": "appendLog",
          "args": [
            "workflow.journal.takeover"
          ]
        },
        {
          "kind": "transactional",
          "fn": "evictOpenCard",
          "args": [
            "previousOwner"
          ]
        },
        {
          "kind": "external",
          "fn": "notify",
          "args": [
            "before.owner"
          ]
        }
      ],
      "bulk": {
        "allowed": true,
        "mode": "each_allowed",
        "minItems": 2
      },
      "ui": {
        "bulkDoneKey": "workflow.transition.takeover.bulk.done",
        "surface": [
          "card"
        ],
        "placement": "primary",
        "style": "danger",
        "navigate": "card",
        "$comment": "§7. В строке очереди нет: оператор должен сначала увидеть, что уже сделано. Несколько отмеченных — панелью выборки (§11.1, bulk)."
      }
    },
    {
      "id": "close",
      "labelKey": "workflow.transition.close",
      "hintKey": "workflow.transition.close.hint",
      "$comment": "§2.2, §6.1. Один переход для всех результатов (RULE-02). Откуда, по какому праву и с какими шагами — по строке справочника close_result, проверяет closeResultAllowed. /actions отдаёт в fieldOptions.resultId только доступные результаты. Закрыт «Ложной тревогой» — открытым соседям запись в журнал (logSiblings, в транзакции) и уведомление тому, кто их ведёт, — адресату соседа, у привязанного — адресату его основного, — кроме самого закрывшего (notifySiblings, после транзакции); соседи не закрываются (ARCH-15, RULE-138).",
      "from": [
        "new",
        "pending_acceptance",
        "in_progress",
        "on_hold"
      ],
      "to": "closed",
      "trigger": "manual",
      "concurrency": {
        "expects": [
          "state",
          "addressee",
          "news"
        ],
        "$comment": "RULE-142. Закрытие сверяет ещё и новые события: запись журнала после journalSeen (invariants.optimisticLocking.journalNews) — чужой комментарий, сосед закрыт, итог макроса, смена приоритета — останавливает его: «Пришло новое событие — проверьте»",
        "onTimerConflict": "manual_wins"
      },
      "form": "close",
      "requiredStepSet": "byCloseResult",
      "guards": [
        {
          "fn": "agentReady"
        },
        {
          "fn": "closeResultAllowed"
        },
        {
          "fn": "closeCauseAllowed"
        }
      ],
      "effects": [
        {
          "kind": "transactional",
          "fn": "setOwner",
          "args": [
            "actor"
          ]
        },
        {
          "kind": "transactional",
          "fn": "setAssignmentGroup",
          "args": [
            "''"
          ]
        },
        {
          "kind": "transactional",
          "fn": "setFlag",
          "args": [
            "closedBy",
            "actor"
          ]
        },
        {
          "kind": "transactional",
          "fn": "setFlag",
          "args": [
            "closedAt",
            "now"
          ]
        },
        {
          "kind": "transactional",
          "fn": "setFlag",
          "args": [
            "closeResultId",
            "form.resultId"
          ]
        },
        {
          "kind": "transactional",
          "fn": "setFlag",
          "args": [
            "closeCauseId",
            "causeOk(form.resultId, form.causeId) ? form.causeId : ''"
          ]
        },
        {
          "kind": "transactional",
          "fn": "setFlag",
          "args": [
            "closeCauseLabel",
            "causeLabel(form.resultId, form.causeId)"
          ]
        },
        {
          "kind": "transactional",
          "fn": "setFlag",
          "args": [
            "closeMaintenanceWindowId",
            "form.resultId == 'drill' ? form.maintenanceWindowId : ''"
          ]
        },
        {
          "kind": "transactional",
          "fn": "setFlag",
          "args": [
            "result",
            "form.comment"
          ]
        },
        {
          "kind": "transactional",
          "fn": "clearHoldReason"
        },
        {
          "kind": "transactional",
          "fn": "stopTimer",
          "args": [
            "reaction",
            true
          ]
        },
        {
          "kind": "transactional",
          "fn": "pauseTimer",
          "args": [
            "resolution"
          ]
        },
        {
          "kind": "transactional",
          "fn": "stopTimer",
          "args": [
            "hold"
          ]
        },
        {
          "kind": "transactional",
          "fn": "markNoReaction"
        },
        {
          "kind": "transactional",
          "fn": "appendLog",
          "args": [
            "workflow.journal.close"
          ]
        },
        {
          "kind": "transactional",
          "fn": "logSiblings",
          "args": [
            [
              "false_alarm"
            ],
            "workflow.journal.sibling_closed"
          ]
        },
        {
          "kind": "transactional",
          "fn": "returnToQueue"
        },
        {
          "kind": "external",
          "fn": "notifySiblings",
          "args": [
            [
              "false_alarm"
            ]
          ]
        },
        {
          "kind": "external",
          "fn": "externalCommand",
          "args": [
            "axxondata.export_incident"
          ]
        }
      ],
      "bulk": {
        "allowed": true,
        "mode": "each_allowed",
        "$comment": "§11. Выборка закрывается одним результатом — если он доступен каждому отмеченному. scope: primaryScenario (§11.1, ARCH-15, В8) — закрываются только отмеченные сценария основного выборки (определение bulkPrimary): массовый сбой одной службы не закрывает инциденты другой. Доступность и общая форма — по ним же; остальные не меняются, сервер возвращает их в skipped с причиной skippedReasonKey, а пояснение формы называет, сколько их (scopeNoteKey: подстановки scenario — название сценария основного, n — сколько закроется, total — сколько отмечено, skipped — сколько останется открытыми).",
        "minItems": 2,
        "sharedForm": true,
        "scope": "primaryScenario",
        "scopeNoteKey": "workflow.form.close.bulk.note.scenario",
        "skippedReasonKey": "workflow.error.selection.other_scenario"
      },
      "ui": {
        "bulkDoneKey": "workflow.transition.close.bulk.done",
        "surface": [
          "queue",
          "card"
        ],
        "placement": "menu",
        "danger": true,
        "style": "outline",
        "navigate": "queue"
      }
    },
    {
      "id": "reopen",
      "labelKey": "workflow.transition.reopen",
      "hintKey": "workflow.transition.reopen.hint",
      "from": [
        "closed"
      ],
      "to": "in_progress",
      "trigger": "manual",
      "concurrency": {
        "expects": [
          "state",
          "addressee"
        ],
        "onTimerConflict": "manual_wins"
      },
      "form": "reopen",
      "requiredStepSet": "none",
      "guards": [
        {
          "fn": "hasPermission",
          "args": [
            "incident:reopen"
          ]
        },
        {
          "fn": "hasPermission",
          "args": [
            "incident:claim"
          ]
        },
        {
          "fn": "agentReady"
        },
        {
          "fn": "withinReopenWindow"
        },
        {
          "fn": "withinActiveLimit"
        }
      ],
      "effects": [
        {
          "kind": "transactional",
          "fn": "setOwner",
          "args": [
            "actor"
          ]
        },
        {
          "kind": "transactional",
          "fn": "appendLog",
          "args": [
            "workflow.journal.reopen"
          ]
        },
        {
          "kind": "transactional",
          "fn": "clearLink",
          "args": [
            "workflow.journal.reopen_unlinked",
            "workflow.journal.linked_reopened"
          ]
        },
        {
          "kind": "transactional",
          "fn": "setFlag",
          "args": [
            "closeResultId",
            "''"
          ]
        },
        {
          "kind": "transactional",
          "fn": "setFlag",
          "args": [
            "closeCauseId",
            "''"
          ]
        },
        {
          "kind": "transactional",
          "fn": "setFlag",
          "args": [
            "closeMaintenanceWindowId",
            "''"
          ]
        },
        {
          "kind": "transactional",
          "fn": "setFlag",
          "args": [
            "closeCauseLabel",
            "''"
          ]
        },
        {
          "kind": "transactional",
          "fn": "setFlag",
          "args": [
            "result",
            "''"
          ]
        },
        {
          "kind": "transactional",
          "fn": "setFlag",
          "args": [
            "closedAt",
            "0"
          ]
        },
        {
          "kind": "transactional",
          "fn": "setFlag",
          "args": [
            "closedBy",
            "''"
          ]
        },
        {
          "kind": "transactional",
          "fn": "restartTimer",
          "args": [
            "resolution",
            "limits.reopenResolutionSec"
          ]
        },
        {
          "kind": "transactional",
          "fn": "stopTimer",
          "args": [
            "reaction",
            true
          ]
        },
        {
          "kind": "transactional",
          "fn": "setCursor",
          "args": [
            "firstOpenStep"
          ]
        }
      ],
      "bulk": {
        "allowed": false
      },
      "ui": {
        "surface": [
          "queue",
          "card"
        ],
        "placement": "primary",
        "style": "outline",
        "navigate": "card"
      }
    },
    {
      "id": "comment",
      "labelKey": "workflow.transition.comment",
      "hintKey": "workflow.transition.comment.hint",
      "$comment": "§6.3, ТЗ-18, 19. Комментарий с файлами — запись в журнале инцидента. Ручной переход без смены состояния (to: null): нужны форма, условия и эффекты. Любой видимый инцидент в любом состоянии, в том числе закрытый; владельцем быть не нужно. Ничего, кроме журнала, не меняет: ни владельца, ни результата, ни нормативов, ни момента закрытия, от которого считается срок переоткрытия. Правки и удаления нет — ошибку поправляют новым комментарием.",
      "from": [
        "new",
        "pending_acceptance",
        "in_progress",
        "on_hold",
        "closed",
        "linked"
      ],
      "to": null,
      "trigger": "manual",
      "concurrency": {
        "expects": [],
        "bumpsVersion": false,
        "$comment": "ТЗ-18, решение 2026-11-14. Запись только в журнал: версия инцидента и момент последнего перехода (changedAt) не меняются, сверять нечего (expects пуст, RULE-142): комментарий ничего не решает за владельца. Окно после дедлайна не отменяет: comment — в continuesOn таймеров reaction, resolution, hold"
      },
      "form": "comment",
      "requiredStepSet": "none",
      "guards": [
        {
          "fn": "hasPermission",
          "args": [
            "incident:comment"
          ]
        },
        {
          "fn": "agentReady"
        },
        {
          "fn": "commentWithinLength"
        },
        {
          "fn": "commentFilesWithinLimit"
        },
        {
          "fn": "commentFilesWithinSize"
        },
        {
          "fn": "commentFilesAllowedType"
        }
      ],
      "effects": [
        {
          "kind": "transactional",
          "fn": "appendComment",
          "args": [
            "workflow.journal.comment"
          ]
        }
      ],
      "bulk": {
        "allowed": false
      },
      "ui": {
        "surface": [
          "card"
        ],
        "placement": "header",
        "style": "outline"
      }
    },
    {
      "id": "change_priority",
      "labelKey": "workflow.transition.change_priority",
      "hintKey": "workflow.transition.change_priority.hint",
      "$comment": "§2.5, §4 (правило 8), §6.3, ТЗ-13. Ручная смена приоритета — переход без смены состояния (to: null). Любой видимый незакрытый инцидент, кроме привязанного: у группы один срок и приоритет её ведёт основной (§11.4, решение координатора 2026-11-14); владельцем быть не нужно. Меняет поле priority, которое у сервера ставится при создании и иначе не меняется, — этот переход его меняет явно, и ставит «замок» priorityManual: автоматика приоритет больше не трогает, переоткрытие (reopen) приоритет не меняет и ручной сохраняет. Ненаступившие сроки реакции и закрытия сдвигаются на разницу нормативов уровней (renormTimer); у основного с привязанными срок группы не продлевается. Версия растёт; сверяет состояние и уровень, который видел оператор (concurrency.expects, RULE-142, RULE-143), а не адресата. Действию владельца смена приоритета не мешает, а закрытие остановит как новое событие (journalNews). В окне после дедлайна срабатывание не отменяет: change_priority — в continuesOn таймеров.",
      "from": [
        "new",
        "pending_acceptance",
        "in_progress",
        "on_hold"
      ],
      "to": null,
      "trigger": "manual",
      "concurrency": {
        "expects": [
          "state",
          "priority"
        ],
        "$comment": "RULE-143. Решение основано на уровне, который видел оператор (priorityChanged, enabledExpr формы), а не на том, кто ведёт инцидент: владельцем быть не нужно. Две смены наперегонки — вторая получает 412 «Приоритет уже изменён», а не затирает первую молча; взятие коллегой смене не мешает"
      },
      "form": "change_priority",
      "requiredStepSet": "none",
      "guards": [
        {
          "fn": "hasPermission",
          "args": [
            "incident:priority"
          ]
        },
        {
          "fn": "agentReady"
        },
        {
          "fn": "priorityChanged"
        }
      ],
      "effects": [
        {
          "kind": "transactional",
          "fn": "setFlag",
          "args": [
            "priority",
            "priorityOf(form.priority)"
          ]
        },
        {
          "kind": "transactional",
          "fn": "setFlag",
          "args": [
            "priorityManual",
            "true"
          ]
        },
        {
          "kind": "transactional",
          "fn": "renormTimer",
          "args": [
            "reaction",
            "byEscalationLevel"
          ]
        },
        {
          "kind": "transactional",
          "fn": "renormTimer",
          "args": [
            "resolution",
            ""
          ]
        },
        {
          "kind": "transactional",
          "fn": "appendPriorityLog",
          "args": [
            "workflow.journal.priority_changed"
          ]
        }
      ],
      "bulk": {
        "allowed": false
      },
      "ui": {
        "surface": [
          "card"
        ],
        "placement": "menu",
        "style": "outline"
      }
    },
    {
      "id": "auto_escalate",
      "labelKey": "workflow.transition.auto_escalate",
      "from": [
        "new",
        "pending_acceptance"
      ],
      "to": "pending_acceptance",
      "trigger": "timer",
      "actor": "dispatcher",
      "guards": [
        {
          "fn": "settingEnabled",
          "args": [
            "escalation.enabled"
          ]
        },
        {
          "fn": "timerExpired",
          "args": [
            "reaction"
          ]
        },
        {
          "fn": "escalationTargetAvailable",
          "args": [
            true
          ]
        }
      ],
      "effects": [
        {
          "kind": "transactional",
          "fn": "setOwner",
          "args": [
            "personOf(levelUpTarget(before))"
          ]
        },
        {
          "kind": "transactional",
          "fn": "setAssignmentGroup",
          "args": [
            "groupOf(levelUpTarget(before))"
          ]
        },
        {
          "kind": "transactional",
          "fn": "setFlag",
          "args": [
            "escalationLevel",
            "levelUpNumber(before)"
          ]
        },
        {
          "kind": "transactional",
          "fn": "clearHoldReason"
        },
        {
          "kind": "transactional",
          "fn": "pauseTimer",
          "args": [
            "resolution"
          ]
        },
        {
          "kind": "transactional",
          "fn": "startTimer",
          "args": [
            "reaction",
            "byEscalationLevel"
          ]
        },
        {
          "kind": "transactional",
          "fn": "appendLog",
          "args": [
            "workflow.journal.auto_escalate"
          ]
        },
        {
          "kind": "transactional",
          "fn": "evictOpenCard",
          "args": [
            "previousOwner"
          ]
        },
        {
          "kind": "external",
          "fn": "notify",
          "args": [
            "addressee(incident)"
          ]
        }
      ],
      "ui": {
        "surface": [],
        "style": null,
        "navigate": null,
        "observerNotice": {
          "key": "workflow.notice.auto_escalate",
          "audience": "observers"
        }
      }
    },
    {
      "id": "escalation_ceiling",
      "labelKey": "workflow.transition.escalation_ceiling",
      "from": [
        "new",
        "pending_acceptance"
      ],
      "to": null,
      "trigger": "timer",
      "actor": "dispatcher",
      "guards": [
        {
          "fn": "settingEnabled",
          "args": [
            "escalation.enabled"
          ]
        },
        {
          "fn": "timerExpired",
          "args": [
            "reaction"
          ]
        },
        {
          "fn": "escalationTargetAvailable",
          "args": [
            false
          ]
        }
      ],
      "effects": [
        {
          "kind": "transactional",
          "fn": "recordBreach",
          "args": [
            "reaction",
            "workflow.journal.group_breach"
          ]
        },
        {
          "kind": "transactional",
          "fn": "stopTimer",
          "args": [
            "reaction"
          ]
        },
        {
          "kind": "transactional",
          "fn": "appendLog",
          "args": [
            "workflow.journal.escalation_ceiling"
          ]
        },
        {
          "kind": "external",
          "fn": "notify",
          "args": [
            "alerts.target",
            true
          ]
        }
      ],
      "ui": {
        "surface": []
      }
    },
    {
      "id": "reaction_overdue",
      "labelKey": "workflow.transition.reaction_overdue",
      "$comment": "§4, §9 (RULE-40). Автоэскалация выключена: истёкшая реакция — нарушение и оповещение получателю оповещений, без передачи. Иначе просрочка реакции не оставила бы следа ни в журнале, ни в отчётах.",
      "from": [
        "new",
        "pending_acceptance"
      ],
      "to": null,
      "trigger": "timer",
      "actor": "dispatcher",
      "guards": [
        {
          "fn": "settingIs",
          "args": [
            "escalation.enabled",
            false
          ]
        },
        {
          "fn": "timerExpired",
          "args": [
            "reaction"
          ]
        }
      ],
      "effects": [
        {
          "kind": "transactional",
          "fn": "recordBreach",
          "args": [
            "reaction",
            "workflow.journal.group_breach"
          ]
        },
        {
          "kind": "transactional",
          "fn": "stopTimer",
          "args": [
            "reaction"
          ]
        },
        {
          "kind": "transactional",
          "fn": "appendLog",
          "args": [
            "workflow.journal.reaction_overdue"
          ]
        },
        {
          "kind": "external",
          "fn": "notify",
          "args": [
            "alerts.target",
            true
          ]
        }
      ],
      "ui": {
        "surface": []
      }
    },
    {
      "id": "resolution_overdue",
      "labelKey": "workflow.transition.resolution_overdue",
      "from": [
        "in_progress"
      ],
      "to": null,
      "trigger": "timer",
      "actor": "dispatcher",
      "guards": [
        {
          "fn": "timerExpired",
          "args": [
            "resolution"
          ]
        },
        {
          "fn": "settingIs",
          "args": [
            "escalation.onResolutionOverdue",
            "alert"
          ]
        }
      ],
      "effects": [
        {
          "kind": "transactional",
          "fn": "recordBreach",
          "args": [
            "resolution",
            "workflow.journal.group_breach"
          ]
        },
        {
          "kind": "transactional",
          "fn": "appendLog",
          "args": [
            "workflow.journal.resolution_overdue"
          ]
        },
        {
          "kind": "external",
          "fn": "notify",
          "args": [
            "alerts.target",
            true
          ]
        }
      ],
      "ui": {
        "surface": []
      }
    },
    {
      "id": "resolution_escalate",
      "labelKey": "workflow.transition.resolution_escalate",
      "$comment": "§4, правило 4; §9 (RULE-27). Включается настройкой escalation.onResolutionOverdue = escalate: истёк норматив закрытия — нарушение и передача адресату следующего уровня, как автоэскалация по реакции. Три перехода по этому таймеру — оповещение, эскалация, потолок — взаимоисключающие по условиям.",
      "from": [
        "in_progress"
      ],
      "to": "pending_acceptance",
      "trigger": "timer",
      "actor": "dispatcher",
      "guards": [
        {
          "fn": "settingIs",
          "args": [
            "escalation.onResolutionOverdue",
            "escalate"
          ]
        },
        {
          "fn": "timerExpired",
          "args": [
            "resolution"
          ]
        },
        {
          "fn": "escalationTargetAvailable",
          "args": [
            true
          ]
        }
      ],
      "effects": [
        {
          "kind": "transactional",
          "fn": "recordBreach",
          "args": [
            "resolution",
            "workflow.journal.group_breach"
          ]
        },
        {
          "kind": "transactional",
          "fn": "setOwner",
          "args": [
            "personOf(levelUpTarget(before))"
          ]
        },
        {
          "kind": "transactional",
          "fn": "setAssignmentGroup",
          "args": [
            "groupOf(levelUpTarget(before))"
          ]
        },
        {
          "kind": "transactional",
          "fn": "setFlag",
          "args": [
            "escalationLevel",
            "levelUpNumber(before)"
          ]
        },
        {
          "kind": "transactional",
          "fn": "pauseTimer",
          "args": [
            "resolution"
          ]
        },
        {
          "kind": "transactional",
          "fn": "startTimer",
          "args": [
            "reaction",
            "byEscalationLevel"
          ]
        },
        {
          "kind": "transactional",
          "fn": "appendLog",
          "args": [
            "workflow.journal.resolution_escalate"
          ]
        },
        {
          "kind": "transactional",
          "fn": "evictOpenCard",
          "args": [
            "previousOwner"
          ]
        },
        {
          "kind": "external",
          "fn": "notify",
          "args": [
            "before.owner"
          ]
        },
        {
          "kind": "external",
          "fn": "notify",
          "args": [
            "addressee(incident)"
          ]
        }
      ],
      "ui": {
        "surface": []
      }
    },
    {
      "id": "resolution_ceiling",
      "labelKey": "workflow.transition.resolution_ceiling",
      "$comment": "§9 (RULE-27). Эскалация по нормативу закрытия включена, но уровень уже на потолке: нарушение и оповещение получателю оповещений, состояние не меняется.",
      "from": [
        "in_progress"
      ],
      "to": null,
      "trigger": "timer",
      "actor": "dispatcher",
      "guards": [
        {
          "fn": "settingIs",
          "args": [
            "escalation.onResolutionOverdue",
            "escalate"
          ]
        },
        {
          "fn": "timerExpired",
          "args": [
            "resolution"
          ]
        },
        {
          "fn": "escalationTargetAvailable",
          "args": [
            false
          ]
        }
      ],
      "effects": [
        {
          "kind": "transactional",
          "fn": "recordBreach",
          "args": [
            "resolution",
            "workflow.journal.group_breach"
          ]
        },
        {
          "kind": "transactional",
          "fn": "appendLog",
          "args": [
            "workflow.journal.resolution_ceiling"
          ]
        },
        {
          "kind": "external",
          "fn": "notify",
          "args": [
            "alerts.target",
            true
          ]
        }
      ],
      "ui": {
        "surface": []
      }
    },
    {
      "id": "hold_overdue",
      "labelKey": "workflow.transition.hold_overdue",
      "from": [
        "on_hold"
      ],
      "to": null,
      "trigger": "timer",
      "actor": "dispatcher",
      "guards": [
        {
          "fn": "timerExpired",
          "args": [
            "hold"
          ]
        },
        {
          "fn": "holdReasonNotIn",
          "args": [
            [
              "break",
              "no_link"
            ]
          ]
        }
      ],
      "effects": [
        {
          "kind": "transactional",
          "fn": "recordBreach",
          "args": [
            "hold",
            "workflow.journal.group_breach"
          ]
        },
        {
          "kind": "transactional",
          "fn": "appendLog",
          "args": [
            "workflow.journal.hold_overdue"
          ]
        },
        {
          "kind": "external",
          "fn": "notify",
          "args": [
            "alerts.target",
            true
          ]
        }
      ],
      "ui": {
        "surface": []
      }
    },
    {
      "id": "break_hold_release",
      "$comment": "§4, правило 7; §12.2 (RULE-106). Срок удержания инцидентов на перерыве истёк, а оператор не вернулся: отложенный «Перерыв оператора» уходит в очередь, как при долгом молчании, а не записывается нарушение удержания — перерыв по правилам, а инцидент не должен висеть у человека на обеде. Срок — maxMinutes причины удержания break, а не срок причины перерыва (session.breakReasons[].maxMinutes, §12.2)",
      "labelKey": "workflow.transition.break_hold_release",
      "from": [
        "on_hold"
      ],
      "to": "new",
      "trigger": "timer",
      "actor": "system",
      "guards": [
        {
          "fn": "timerExpired",
          "args": [
            "hold"
          ]
        },
        {
          "fn": "holdReasonIn",
          "args": [
            [
              "break"
            ]
          ]
        }
      ],
      "effects": [
        {
          "kind": "transactional",
          "fn": "setOwner",
          "args": [
            "''"
          ]
        },
        {
          "kind": "transactional",
          "fn": "clearHoldReason"
        },
        {
          "kind": "transactional",
          "fn": "stopTimer",
          "args": [
            "hold"
          ]
        },
        {
          "kind": "transactional",
          "fn": "pauseTimer",
          "args": [
            "resolution"
          ]
        },
        {
          "kind": "transactional",
          "fn": "startTimer",
          "args": [
            "reaction"
          ]
        },
        {
          "kind": "transactional",
          "fn": "appendLog",
          "args": [
            "workflow.journal.break_hold_release"
          ]
        },
        {
          "kind": "transactional",
          "fn": "evictOpenCard",
          "args": [
            "previousOwner"
          ]
        }
      ],
      "ui": {
        "surface": []
      }
    },
    {
      "id": "system_hold_break",
      "$comment": "§12.2. Карточку уводит сам оператор своим перерывом: evictOpenCard нет — уведомления «только для просмотра» нет (BUG-105, BUG-117)",
      "labelKey": "workflow.transition.system_hold_break",
      "from": [
        "in_progress"
      ],
      "to": "on_hold",
      "trigger": "system",
      "actor": "system",
      "scope": "incidents_owned_by_agent",
      "guards": [
        {
          "fn": "agentStateIs",
          "args": [
            "not_ready"
          ]
        }
      ],
      "effects": [
        {
          "kind": "transactional",
          "fn": "setHoldReason",
          "args": [
            "'break'"
          ]
        },
        {
          "kind": "transactional",
          "fn": "pauseTimer",
          "args": [
            "resolution"
          ]
        },
        {
          "kind": "transactional",
          "fn": "startTimer",
          "args": [
            "hold"
          ]
        },
        {
          "kind": "transactional",
          "fn": "appendLog",
          "args": [
            "workflow.journal.system_hold_break"
          ]
        }
      ],
      "ui": {
        "surface": []
      }
    },
    {
      "id": "system_hold_idle",
      "labelKey": "workflow.transition.system_hold_idle",
      "from": [
        "in_progress"
      ],
      "to": "on_hold",
      "trigger": "system",
      "scope": "incidents_owned_by_agent",
      "actor": "system",
      "guards": [
        {
          "fn": "agentIdleFor",
          "args": [
            "session.idleHoldSec"
          ]
        }
      ],
      "effects": [
        {
          "kind": "transactional",
          "fn": "setHoldReason",
          "args": [
            "'no_link'"
          ]
        },
        {
          "kind": "transactional",
          "fn": "pauseTimer",
          "args": [
            "resolution"
          ]
        },
        {
          "kind": "transactional",
          "fn": "startTimer",
          "args": [
            "hold"
          ]
        },
        {
          "kind": "transactional",
          "fn": "appendLog",
          "args": [
            "workflow.journal.system_hold_idle"
          ]
        },
        {
          "kind": "external",
          "fn": "notify",
          "args": [
            "alerts.target",
            true
          ]
        }
      ],
      "ui": {
        "surface": [],
        "observerNotice": {
          "key": "workflow.notice.system_hold_idle",
          "audience": "observers"
        }
      }
    },
    {
      "id": "system_release_idle",
      "labelKey": "workflow.transition.system_release_idle",
      "from": [
        "on_hold"
      ],
      "to": "new",
      "trigger": "system",
      "scope": "incidents_owned_by_agent",
      "actor": "system",
      "guards": [
        {
          "fn": "agentIdleFor",
          "args": [
            "session.idleReleaseSec"
          ]
        },
        {
          "fn": "holdReasonIn",
          "args": [
            [
              "break",
              "no_link"
            ]
          ]
        }
      ],
      "effects": [
        {
          "kind": "transactional",
          "fn": "setOwner",
          "args": [
            "''"
          ]
        },
        {
          "kind": "transactional",
          "fn": "clearHoldReason"
        },
        {
          "kind": "transactional",
          "fn": "stopTimer",
          "args": [
            "hold"
          ]
        },
        {
          "kind": "transactional",
          "fn": "pauseTimer",
          "args": [
            "resolution"
          ]
        },
        {
          "kind": "transactional",
          "fn": "startTimer",
          "args": [
            "reaction"
          ]
        },
        {
          "kind": "transactional",
          "fn": "appendLog",
          "args": [
            "workflow.journal.system_release_idle"
          ]
        }
      ],
      "ui": {
        "surface": []
      }
    },
    {
      "id": "no_link_hold_release",
      "$comment": "§4, правило 7; §12.3 (RULE-118). Связь вернулась раньше порога возврата, а отложенный «Нет связи» не возобновлён: по сроку причины — в очередь без нарушения, как перерыв дольше срока (RULE-106). Иначе он лежал бы у оператора без срока. Стоит после system_release_idle: оператор молчит дальше — в один момент срабатывает возврат по молчанию",
      "labelKey": "workflow.transition.no_link_hold_release",
      "from": [
        "on_hold"
      ],
      "to": "new",
      "trigger": "timer",
      "actor": "system",
      "guards": [
        {
          "fn": "timerExpired",
          "args": [
            "hold"
          ]
        },
        {
          "fn": "holdReasonIn",
          "args": [
            [
              "no_link"
            ]
          ]
        }
      ],
      "effects": [
        {
          "kind": "transactional",
          "fn": "setOwner",
          "args": [
            "''"
          ]
        },
        {
          "kind": "transactional",
          "fn": "clearHoldReason"
        },
        {
          "kind": "transactional",
          "fn": "stopTimer",
          "args": [
            "hold"
          ]
        },
        {
          "kind": "transactional",
          "fn": "pauseTimer",
          "args": [
            "resolution"
          ]
        },
        {
          "kind": "transactional",
          "fn": "startTimer",
          "args": [
            "reaction"
          ]
        },
        {
          "kind": "transactional",
          "fn": "appendLog",
          "args": [
            "workflow.journal.no_link_hold_release"
          ]
        },
        {
          "kind": "transactional",
          "fn": "evictOpenCard",
          "args": [
            "previousOwner"
          ]
        }
      ],
      "ui": {
        "surface": []
      }
    },
    {
      "id": "addressee_signed_out_to_group",
      "labelKey": "workflow.transition.addressee_signed_out_to_group",
      "$comment": "§8.1 (RULE-28, RULE-37). Адресованный лично и не принятый инцидент уходит дежурной группе адресата, когда тот выходит из МИ. Норматив реакции продолжается: уход адресата не даёт лишнего времени. Уровень эскалации не меняется.",
      "from": [
        "pending_acceptance"
      ],
      "to": "pending_acceptance",
      "trigger": "system",
      "scope": "incidents_owned_by_agent",
      "actor": "system",
      "guards": [
        {
          "fn": "agentStateIs",
          "args": [
            "offline"
          ]
        },
        {
          "fn": "ownerHasDutyGroup",
          "args": [
            true
          ]
        }
      ],
      "effects": [
        {
          "kind": "transactional",
          "fn": "setAssignmentGroup",
          "args": [
            "dutyGroupOf(incident.owner)"
          ]
        },
        {
          "kind": "transactional",
          "fn": "setOwner",
          "args": [
            "''"
          ]
        },
        {
          "kind": "transactional",
          "fn": "appendLog",
          "args": [
            "workflow.journal.addressee_signed_out_to_group"
          ]
        },
        {
          "kind": "external",
          "fn": "notify",
          "args": [
            "addressee(incident)"
          ]
        }
      ],
      "ui": {
        "surface": []
      }
    },
    {
      "id": "addressee_signed_out_to_queue",
      "labelKey": "workflow.transition.addressee_signed_out_to_queue",
      "$comment": "§8.1 (RULE-28, RULE-37). У адресата нет дежурной группы — инцидент возвращается в общую очередь ничейным. Норматив реакции продолжается.",
      "from": [
        "pending_acceptance"
      ],
      "to": "new",
      "trigger": "system",
      "scope": "incidents_owned_by_agent",
      "actor": "system",
      "guards": [
        {
          "fn": "agentStateIs",
          "args": [
            "offline"
          ]
        },
        {
          "fn": "ownerHasDutyGroup",
          "args": [
            false
          ]
        }
      ],
      "effects": [
        {
          "kind": "transactional",
          "fn": "setOwner",
          "args": [
            "''"
          ]
        },
        {
          "kind": "transactional",
          "fn": "appendLog",
          "args": [
            "workflow.journal.addressee_signed_out_to_queue"
          ]
        }
      ],
      "ui": {
        "surface": []
      }
    },
    {
      "id": "owner_signed_out",
      "labelKey": "workflow.transition.owner_signed_out",
      "$comment": "§12.1 (RULE-37). Оператор вышел из МИ — его инциденты в работе и отложенные, с любой причиной, сразу возвращаются в общую очередь, как по «Вернуть в очередь»: ждать срабатывания потери связи (§12.3) незачем, он ушёл сам. Уровень эскалации не меняется, прогресс сценария сохраняется. Карточку уводит сам оператор: evictOpenCard нет — уведомления «только для просмотра» нет (BUG-105, BUG-117).",
      "from": [
        "in_progress",
        "on_hold"
      ],
      "to": "new",
      "trigger": "system",
      "scope": "incidents_owned_by_agent",
      "actor": "system",
      "guards": [
        {
          "fn": "agentStateIs",
          "args": [
            "offline"
          ]
        }
      ],
      "effects": [
        {
          "kind": "transactional",
          "fn": "setOwner",
          "args": [
            "''"
          ]
        },
        {
          "kind": "transactional",
          "fn": "clearHoldReason"
        },
        {
          "kind": "transactional",
          "fn": "stopTimer",
          "args": [
            "hold"
          ]
        },
        {
          "kind": "transactional",
          "fn": "pauseTimer",
          "args": [
            "resolution"
          ]
        },
        {
          "kind": "transactional",
          "fn": "startTimer",
          "args": [
            "reaction",
            "continue"
          ]
        },
        {
          "kind": "transactional",
          "fn": "appendLog",
          "args": [
            "workflow.journal.owner_signed_out"
          ]
        }
      ],
      "ui": {
        "surface": []
      }
    },
    {
      "id": "addressee_lost_access",
      "labelKey": "workflow.transition.addressee_lost_access",
      "$comment": "§5, §6.2 (RULE-33). Группы доступа или роли изменились, и у владельца или адресата больше нет доступа к объекту инцидента — инцидент ему не виден, поэтому возвращается в очередь. Группе-адресату хватает доступа у одного участника. Уровень эскалации не меняется, прогресс сценария сохраняется.",
      "from": [
        "pending_acceptance",
        "in_progress",
        "on_hold"
      ],
      "to": "new",
      "trigger": "system",
      "actor": "system",
      "guards": [
        {
          "fn": "addresseeHasAccess",
          "args": [
            false
          ]
        }
      ],
      "effects": [
        {
          "kind": "transactional",
          "fn": "setOwner",
          "args": [
            "''"
          ]
        },
        {
          "kind": "transactional",
          "fn": "setAssignmentGroup",
          "args": [
            "''"
          ]
        },
        {
          "kind": "transactional",
          "fn": "clearHoldReason"
        },
        {
          "kind": "transactional",
          "fn": "stopTimer",
          "args": [
            "hold"
          ]
        },
        {
          "kind": "transactional",
          "fn": "pauseTimer",
          "args": [
            "resolution"
          ]
        },
        {
          "kind": "transactional",
          "fn": "startTimer",
          "args": [
            "reaction"
          ]
        },
        {
          "kind": "transactional",
          "fn": "appendLog",
          "args": [
            "workflow.journal.addressee_lost_access"
          ]
        },
        {
          "kind": "transactional",
          "fn": "evictOpenCard",
          "args": [
            "previousOwner"
          ]
        },
        {
          "kind": "external",
          "fn": "notify",
          "args": [
            "alerts.target",
            true
          ]
        }
      ],
      "ui": {
        "surface": []
      }
    },
    {
      "id": "addressee_cannot_accept",
      "labelKey": "workflow.transition.addressee_cannot_accept",
      "$comment": "§5, §8.1 (RULE-39). Права адресата изменились: доступ к объекту есть, а права «Принимать» больше нет — у группы-адресата ни у одного участника нет того и другого. Инцидент ждал бы до истечения норматива реакции, поэтому возвращается в очередь, как при потере доступа. Касается только «Ожидает принятия»: в работе право принять уже не нужно. Без доступа срабатывает addressee_lost_access.",
      "from": [
        "pending_acceptance"
      ],
      "to": "new",
      "trigger": "system",
      "actor": "system",
      "guards": [
        {
          "fn": "addresseeHasAccess",
          "args": [
            true
          ]
        },
        {
          "fn": "addresseeCanAccept",
          "args": [
            false
          ]
        }
      ],
      "effects": [
        {
          "kind": "transactional",
          "fn": "setOwner",
          "args": [
            "''"
          ]
        },
        {
          "kind": "transactional",
          "fn": "setAssignmentGroup",
          "args": [
            "''"
          ]
        },
        {
          "kind": "transactional",
          "fn": "startTimer",
          "args": [
            "reaction"
          ]
        },
        {
          "kind": "transactional",
          "fn": "appendLog",
          "args": [
            "workflow.journal.addressee_cannot_accept"
          ]
        },
        {
          "kind": "transactional",
          "fn": "evictOpenCard",
          "args": [
            "previousOwner"
          ]
        },
        {
          "kind": "external",
          "fn": "notify",
          "args": [
            "alerts.target",
            true
          ]
        }
      ],
      "ui": {
        "surface": []
      }
    },
    {
      "id": "merge",
      "$comment": "§11. «Взять в работу» на выборке — как одно: отмеченные становятся привязанными основного (form.primaryId), сценарий у всех один; основной новый — следом grouping.takeWith. Срок у группы один: срок закрытия основного становится самым ранним из сроков объединённых, свой норматив привязанного — на паузе; приоритет основного не меняется. Объединение засчитывается привязанному как реакция. Выполняет POST /operator/incidents/merge — всё или ничего",
      "labelKey": "workflow.transition.merge",
      "hintKey": "workflow.transition.merge.hint",
      "from": [
        "new",
        "in_progress",
        "on_hold"
      ],
      "to": "linked",
      "trigger": "manual",
      "concurrency": {
        "expects": [
          "state",
          "addressee"
        ],
        "$comment": "RULE-142. Своим маршрутом POST …/merge: снимок отмеченных — expected (guid → state, addressee, journalSeq) из ответа выборки; изменился у одного — весь запрос 412",
        "onTimerConflict": "manual_wins"
      },
      "form": null,
      "requiredStepSet": "none",
      "guards": [
        {
          "fn": "hasPermission",
          "args": [
            "incident:bulk"
          ]
        },
        {
          "fn": "agentReady"
        },
        {
          "fn": "isOwnerOrUnowned"
        },
        {
          "fn": "mergePrimaryValid"
        },
        {
          "fn": "sameScenarioAsPrimary"
        }
      ],
      "effects": [
        {
          "kind": "transactional",
          "fn": "copyAnswersToPrimary",
          "args": [
            "workflow.journal.answers_moved"
          ]
        },
        {
          "kind": "transactional",
          "fn": "relinkToPrimary",
          "args": [
            "workflow.journal.merge"
          ]
        },
        {
          "kind": "transactional",
          "fn": "setLinkedTo",
          "args": [
            "form.primaryId"
          ]
        },
        {
          "kind": "transactional",
          "fn": "setOwner",
          "args": [
            "''"
          ]
        },
        {
          "kind": "transactional",
          "fn": "setAssignmentGroup",
          "args": [
            "''"
          ]
        },
        {
          "kind": "transactional",
          "fn": "clearHoldReason"
        },
        {
          "kind": "transactional",
          "fn": "stopTimer",
          "args": [
            "reaction"
          ]
        },
        {
          "kind": "transactional",
          "fn": "pauseTimer",
          "args": [
            "resolution"
          ]
        },
        {
          "kind": "transactional",
          "fn": "tightenPrimaryDeadline",
          "args": [
            "resolution",
            "workflow.journal.group_deadline"
          ]
        },
        {
          "kind": "transactional",
          "fn": "stopTimer",
          "args": [
            "hold"
          ]
        },
        {
          "kind": "transactional",
          "fn": "appendLog",
          "args": [
            "workflow.journal.merge"
          ]
        }
      ],
      "bulk": {
        "allowed": true,
        "mode": "merge",
        "minItems": 2
      },
      "ui": {
        "surface": [],
        "style": "outline",
        "navigate": "card",
        "$comment": "§11. Кнопки нет: «Взять в работу» на панели выборки. После — карточка основного на его текущем шаге сценария (основной новый берётся переходом takeWith — с первого незаполненного шага)."
      }
    },
    {
      "id": "detach",
      "$comment": "§11. «Отсоединить» из карточки основного: привязанный инцидент возвращается в очередь новым, норматив реакции — заново, норматив закрытия — на паузе с остатком срока группы",
      "labelKey": "workflow.transition.detach",
      "hintKey": "workflow.transition.detach.hint",
      "from": [
        "linked"
      ],
      "to": "new",
      "trigger": "manual",
      "concurrency": {
        "expects": [],
        "$comment": "RULE-142. Своим маршрутом DELETE …/linked/…, без тела: отсоединение ничего не решает за оператора — сверять нечего",
        "onTimerConflict": "manual_wins"
      },
      "form": null,
      "requiredStepSet": "none",
      "guards": [
        {
          "fn": "agentReady"
        },
        {
          "fn": "primaryEditable"
        }
      ],
      "effects": [
        {
          "kind": "transactional",
          "fn": "appendLog",
          "args": [
            "workflow.journal.detach"
          ]
        },
        {
          "kind": "transactional",
          "fn": "copyPrimaryDeadline",
          "args": [
            "resolution"
          ]
        },
        {
          "kind": "transactional",
          "fn": "clearLink"
        },
        {
          "kind": "transactional",
          "fn": "startTimer",
          "args": [
            "reaction",
            "continue"
          ]
        },
        {
          "kind": "transactional",
          "fn": "returnToQueue"
        }
      ],
      "bulk": {
        "allowed": false
      },
      "ui": {
        "surface": [
          "card"
        ],
        "placement": "menu",
        "style": "outline",
        "navigate": null
      }
    },
    {
      "id": "close_linked",
      "$comment": "§11. Основной закрыт — привязанные закрываются с его результатом, причиной, комментарием и закрывшим, он же владелец (§2.1, BUG-89); связь остаётся историей. Результат — «Ложная тревога»: открытым соседям привязанного запись и уведомление, как при «Закрыть» (logSiblings и notifySiblings, §6.1, решение 2026-10-29)",
      "labelKey": "workflow.transition.close_linked",
      "from": [
        "linked"
      ],
      "to": "closed",
      "trigger": "system",
      "actor": "system",
      "guards": [
        {
          "fn": "primaryClosed"
        }
      ],
      "effects": [
        {
          "kind": "transactional",
          "fn": "copyCloseFromPrimary"
        },
        {
          "kind": "transactional",
          "fn": "pauseTimer",
          "args": [
            "resolution"
          ]
        },
        {
          "kind": "transactional",
          "fn": "setFlag",
          "args": [
            "closedAt",
            "now"
          ]
        },
        {
          "kind": "transactional",
          "fn": "markNoReaction"
        },
        {
          "kind": "transactional",
          "fn": "appendLog",
          "args": [
            "workflow.journal.close_linked"
          ]
        },
        {
          "kind": "transactional",
          "fn": "logSiblings",
          "args": [
            [
              "false_alarm"
            ],
            "workflow.journal.sibling_closed"
          ]
        },
        {
          "kind": "external",
          "fn": "notifySiblings",
          "args": [
            [
              "false_alarm"
            ]
          ]
        },
        {
          "kind": "external",
          "fn": "externalCommand",
          "args": [
            "axxondata.export_incident"
          ]
        }
      ],
      "ui": {
        "surface": []
      }
    },
    {
      "id": "linked_lost_access",
      "$comment": "§11.4, §5 (RULE-71). У адресата открытого основного нет доступа к объекту привязанного — после эскалации, ухода адресата в группу, смены ролей или групп доступа. Привязанный отсоединяется и возвращается в очередь новым, как при потере доступа (addressee_lost_access): ни один инцидент не остаётся у человека без доступа. Группе-адресату хватает доступа у одного участника",
      "labelKey": "workflow.transition.linked_lost_access",
      "from": [
        "linked"
      ],
      "to": "new",
      "trigger": "system",
      "actor": "system",
      "guards": [
        {
          "fn": "primaryAddresseeHasAccess",
          "args": [
            false
          ]
        }
      ],
      "effects": [
        {
          "kind": "transactional",
          "fn": "copyPrimaryDeadline",
          "args": [
            "resolution"
          ]
        },
        {
          "kind": "transactional",
          "fn": "clearLink",
          "args": [
            "workflow.journal.linked_lost_access",
            "workflow.journal.linked_lost_access_primary"
          ]
        },
        {
          "kind": "transactional",
          "fn": "startTimer",
          "args": [
            "reaction"
          ]
        },
        {
          "kind": "transactional",
          "fn": "returnToQueue"
        },
        {
          "kind": "external",
          "fn": "notify",
          "args": [
            "alerts.target",
            true
          ]
        }
      ],
      "ui": {
        "surface": []
      }
    }
  ],
  "navActions": {
    "$comment": "§6.3. Не переходы: состояние и владелец не меняются. Кнопки очереди/карточки всё равно приходят с сервера вместе с переходами.",
    "items": [
      {
        "id": "open_card",
        "labelKey": "workflow.nav.open_card",
        "hintKey": "workflow.nav.open_card.hint",
        "style": "primary",
        "guards": [
          {
            "fn": "stateIs",
            "args": [
              [
                "in_progress"
              ]
            ]
          },
          {
            "fn": "isOwner"
          }
        ],
        "surface": [
          "queue"
        ],
        "$comment": "§7. Только у своего «В работе»: у отложенного — «Возобновить», это переход."
      },
      {
        "id": "view",
        "labelKey": "workflow.nav.view",
        "hintKey": "workflow.nav.view.hint",
        "style": "icon",
        "icon": "visibility",
        "guards": [
          {
            "fn": "stateIs",
            "args": [
              [
                "new",
                "pending_acceptance",
                "in_progress",
                "on_hold",
                "closed"
              ]
            ]
          }
        ],
        "surface": [
          "queue"
        ],
        "$comment": "§6.3, §7, RULE-80, RULE-81. «Посмотреть» — значок у каждого инцидента очереди: открывает карточку, ничего не меняя. Свой в работе — для работы, как «Продолжить», остальное — на просмотр (scenarioEdit). Отдельного права нет: кто видит инцидент в очереди, тот видит и карточку (§5). Что можно сделать — кнопки карточки (§7)."
      },
      {
        "id": "back_to_queue",
        "labelKey": "workflow.nav.back_to_queue",
        "style": "ghost",
        "guards": [],
        "surface": [
          "card"
        ]
      },
      {
        "id": "run_macro",
        "labelKey": "workflow.nav.run_macro",
        "style": "outline",
        "guards": [
          {
            "fn": "hasPermission",
            "args": [
              "incident:run_action"
            ]
          },
          {
            "fn": "isOwner"
          },
          {
            "fn": "agentReady"
          },
          {
            "fn": "stateIs",
            "args": [
              [
                "in_progress"
              ]
            ]
          }
        ],
        "surface": [
          "card"
        ]
      }
    ]
  },
  "escalation": {
    "$comment": "§9. Настройки под правом incident:schema:admin. Адресат уровня — пользователь или дежурная группа (§8.3). Значения ниже — пример. Адресат-группа удобнее: её состав задают роли, и при смене людей схему менять не нужно. name — название уровня для оператора (§8.3, решение 2026-11-16): необязательная строка до 60 символов после обрезки пробелов, текст организации, не ключ и не переводится; пусто — «Уровень N» (ключ workflow.escalation.level.unnamed). Номер уровня — порядок шагов; клиент берёт название отсюда по escalationLevel инцидента.",
    "enabled": true,
    "levels": [
      {
        "level": 1,
        "name": "Старшие операторы",
        "targetKind": "user",
        "target": "petrova",
        "reactionSec": 120
      },
      {
        "level": 2,
        "name": "Дежурный ЦОД",
        "targetKind": "user",
        "target": "noc",
        "reactionSec": 90
      }
    ],
    "maxLevel": 2,
    "onResolutionOverdue": "alert",
    "reasonKey": "workflow.escalation.reason"
  },
  "alerts": {
    "$comment": "§9 (RULE-43). Получатель оповещений — нарушения нормативов, потолок эскалации, потеря связи, потеря доступа: пользователь (targetKind user) или дежурная группа (group), target — id (ARCH-07 в7); группе — всем участникам на месте. Оповещение получают только те, у кого есть доступ к объекту инцидента (§5); если таких нет, нарушение и запись перехода остаются, а в журнал пишется noRecipientLog. Оповещение не передаёт инцидент и не меняет владельца. Настройка под правом incident:schema:admin.",
    "targetKind": "group",
    "target": "grp-leads",
    "noRecipientLog": "workflow.journal.alert_no_recipient"
  },
  "sound": {
    "$comment": "§21 «Звук» оператора. Звучать или нет, решает клиент по событиям потока (§14.10), этому разделу, состоянию оператора (§12) и «Только важному»; сервер звук не решает, он только проверяет раздел при публикации схемы (те же правила — tools/check_machine.py, check_sound). patterns — каталог встроенных звуков, модель: рецепт звука (тоны, ритм) — в коде клиента под тем же id, патч поста каталог не меняет (adminSettings.notSettings). Звук и повтор (SoundCue): pattern — id из patterns, repeat — none (без звука), once (один раз) или until_taken (пока инцидент ждёт взятия или моего ответа); repeatSec — шаг повтора, целое 5…300 с, обязателен при until_taken, при другом повторе допускается и не читается (слияние патча поста при until_taken → once оставляет шаг машины). byPriority — по числу уровня (§2.5): ключ — целое 0…100 без ведущих нулей; уровень без своей строки звучит как ближайший уровень ниже, ниже самой низкой строки — без звука. personal — «лично вам» (§21.1). alert — оповещение §9 и «перерыв затянулся» старшему смены (supervisor.break_overdue, §12.2), повтор только none или once: инцидент оповещения получатель не берёт. «Перерыв затянулся» — исключение из «кто слышит» (§21.3, решение 14 плана 90): старший слышит его в любом своём состоянии (ready, busy — что бы ни было в busyHears.alert, not_ready, offline) и при «Только важном»; о своём перерыве — ничего; supervisor.break_overdue_cleared не звучит. busyHears — что слышит «Занят» (§21.3): minPriority — порог приоритета, null — по приоритету ничего; personal, alert — да или нет («перерыв затянулся» от busyHears.alert не зависит). muteMinutes — срок «Только важного», 1…60 мин; volumeFloor — нижний порог громкости, 0…100 % (§21.4).",
    "patterns": [
      {
        "id": "siren",
        "labelKey": "workflow.sound.pattern.siren"
      },
      {
        "id": "alarm",
        "labelKey": "workflow.sound.pattern.alarm"
      },
      {
        "id": "double",
        "labelKey": "workflow.sound.pattern.double"
      },
      {
        "id": "bell",
        "labelKey": "workflow.sound.pattern.bell"
      },
      {
        "id": "soft",
        "labelKey": "workflow.sound.pattern.soft"
      }
    ],
    "byPriority": {
      "100": {
        "pattern": "siren",
        "repeat": "until_taken",
        "repeatSec": 15
      },
      "75": {
        "pattern": "double",
        "repeat": "once"
      },
      "50": {
        "pattern": "soft",
        "repeat": "none"
      },
      "25": {
        "pattern": "soft",
        "repeat": "none"
      }
    },
    "personal": {
      "pattern": "bell",
      "repeat": "until_taken",
      "repeatSec": 30
    },
    "alert": {
      "pattern": "bell",
      "repeat": "once"
    },
    "busyHears": {
      "minPriority": 100,
      "personal": true,
      "alert": false
    },
    "muteMinutes": 5,
    "volumeFloor": 30
  },
  "limits": {
    "$comment": "§10.2, §11. Привязанные инциденты объединённого инцидента в лимит активных не входят — у них нет владельца. maxOnHold проверяет только ручное «Отложить» (withinHoldLimit у hold); системные удержания system_hold_* откладывают всегда. null у maxActive, maxOnHold, maxBulk — без ограничения (§10.2, §11, RULE-69); иначе целое от 1, у maxBulk — от 2 (RULE-117). maxBulk в поставке — 1000 (план 93): на большом посту «Все в фильтре» по десяткам тысяч строк считалось минутами; null по-прежнему допустим в настройках поста. Нет поля — тоже без ограничения (JSON Merge Patch тестового стенда удаляет поле при null), но здесь поле записывается явно — проверяет check_machine.py.",
    "maxActive": null,
    "maxOnHold": 5,
    "maxBulk": 1000,
    "reopenWindowMin": 1440,
    "reopenResolutionSec": null,
    "commentMaxLength": 2000,
    "commentMaxFiles": 5,
    "attachmentMaxBytes": 10485760,
    "attachmentTypes": [
      "image/jpeg",
      "image/png",
      "application/pdf"
    ],
    "$commentComment": "§6.3, §14.11, ТЗ-18, 19. Пределы комментария в карточке: длина текста (символов, как size() CEL, не байт UTF-8), файлов на один комментарий, размер одного файла (байт) и допустимые типы (MIME). Действуют только на файлы комментария: вложение шага «Вложение» сценария их пока не проверяет. Сверх предела — отказ с кодом, а не обрезка."
  },
  "scenarioEdit": {
    "$comment": "§10.4. Кто может править шаги сценария и отвечать на них (POST .../scenario/answer, PUT .../scenario/cursor). Не выполнено — карточка открыта на просмотр (IncidentCard.readOnly). Макросы — по своим условиям: navActions.run_macro.",
    "guards": [
      {
        "fn": "stateIs",
        "args": [
          [
            "in_progress"
          ]
        ]
      },
      {
        "fn": "isOwner"
      },
      {
        "fn": "agentReady"
      }
    ]
  },
  "grouping": {
    "$comment": "§11. Групп сценария нет. Выборка (из дерева — «Выделить по фильтру», или отметками) — разом одно действие (bulk у переходов). «Взять в работу» на выборке — как одно: переход merge (основной и привязанные инциденты), основной новый — переходом takeWith. Здесь — takeWith и помощники выборки.",
    "takeWith": "claim",
    "selectionHelpers": [
      {
        "id": "select_all",
        "labelKey": "workflow.selection.select_all",
        "scope": "current_filter",
        "limit": "maxBulk"
      },
      {
        "id": "clear_selection",
        "labelKey": "workflow.selection.clear_selection"
      }
    ]
  },
  "session": {
    "$comment": "§12. Состояние оператора — отдельная машина состояний, к инциденту не относится. readOnly — в этом состоянии доступен только просмотр: переходы отклоняет условие agentReady с текстом readOnlyReason. initial — начальное: оператор ещё не вошёл. derived — производное состояние (RULE-99): не хранится и в сменах не участвует; сервер показывает его вместо хранимого derived.of, когда выражение derived.expr истинно (me — оператор); смены идут от хранимого.",
    "states": [
      {
        "id": "ready",
        "labelKey": "workflow.session.state.ready"
      },
      {
        "id": "busy",
        "labelKey": "workflow.session.state.busy",
        "derived": {
          "of": "ready",
          "expr": "countMine(me, 'in_progress', '') > 0"
        }
      },
      {
        "id": "not_ready",
        "labelKey": "workflow.session.state.not_ready",
        "requiresReasonExpr": "size(session.breakReasons) > 0",
        "permission": "agent:set_not_ready",
        "readOnly": true,
        "readOnlyReasonKey": "workflow.session.readonly.not_ready"
      },
      {
        "id": "offline",
        "labelKey": "workflow.session.state.offline",
        "initial": true,
        "readOnly": true,
        "readOnlyReasonKey": "workflow.session.readonly.offline"
      }
    ],
    "transitions": [
      {
        "id": "break",
        "noteKey": "workflow.session.transition.break.note",
        "from": [
          "ready"
        ],
        "to": "not_ready",
        "$comment": "Перерыв — право и причина у состояния not_ready (permission; requiresReasonExpr — причина обязательна, если у поста есть причины перерыва)"
      },
      {
        "id": "back",
        "from": [
          "not_ready"
        ],
        "to": "ready"
      },
      {
        "id": "sign_out",
        "noteKey": "workflow.session.transition.sign_out.note",
        "from": [
          "ready",
          "not_ready"
        ],
        "to": "offline"
      },
      {
        "id": "sign_in",
        "from": [
          "offline"
        ],
        "to": "ready"
      }
    ],
    "breakReasons": [],
    "$commentBreakReasons": "Решение 2026-11-15: причин перерыва в машине нет — их заводит администратор поста. Список пуст — оператор уходит на перерыв без причины, поля нет; есть хоть одна — выбор обязателен (requiresReasonExpr у not_ready). Пункт — BreakReason: id, labelKey и необязательный maxMinutes — срок перерыва, целое 1…480 мин (§12.2, план 90, часть В); нет поля — срока нет, перерыв не затягивается. Срок берётся в момент начала перерыва; вышел, а оператор на перерыве, — оповещение старшему смены (supervisor.break_overdue, §14.10). Стартовый набор (post-defaults.json, §20): «Обед» 60, «Инструктаж» 30, «Обход» 20.",
    "heartbeatSec": 30,
    "idleHoldSec": 300,
    "idleReleaseSec": 1200
  },
  "shift": {
    "$comment": "§20, §23.1 (решения 8, 13, 13а плана 90). Смена — отрезок времени поста для экрана «Смена и статистика»: от последнего наступившего начала до следующего, начало входит в смену. starts — начала смен, времена суток «ЧЧ:ММ» в поясе timeZone: от одного до четырёх, по возрастанию, без повторов (одно — смена длится сутки). timeZone — пояс IANA; пост хранит свой, только если он отличается от пояса по умолчанию: пояс развёртывания (переменная сервера IM_SHIFT_TIME_ZONE), иначе этот. Перевод часов — как у окон работ (§14.12, п. 3, disambiguation compatible). На переходы, права и состояние оператора смена не влияет. refreshSec — период опроса блока «Сейчас» (GET /operator/supervisor/now), пока экран открыт: событий о смене состояния других операторов в потоке нет (§23.2)",
    "starts": [
      "08:00",
      "20:00"
    ],
    "timeZone": "Europe/Moscow",
    "refreshSec": 30
  },
  "queueFilters": [
    {
      "id": "open",
      "labelKey": "workflow.filter.open",
      "expr": "inCategory(incident, ['pending', 'active'])"
    },
    {
      "id": "inbox",
      "labelKey": "workflow.filter.inbox",
      "expr": "incident.state == 'pending_acceptance' && ownership(me, incident) == 'target'"
    },
    {
      "id": "mine",
      "labelKey": "workflow.filter.mine",
      "expr": "incident.state in ['in_progress', 'on_hold'] && ownership(me, incident) == 'owner'"
    },
    {
      "id": "foreign",
      "labelKey": "workflow.filter.foreign",
      "expr": "incident.state in ['pending_acceptance', 'in_progress', 'on_hold'] && ownership(me, incident) == 'other'"
    },
    {
      "id": "done",
      "labelKey": "workflow.filter.done",
      "expr": "inCategory(incident, ['done'])",
      "counted": false
    },
    {
      "id": "all",
      "labelKey": "workflow.filter.all",
      "expr": "inCategory(incident, ['pending', 'active', 'done'])",
      "counted": false
    }
  ],
  "queueGrouping": {
    "$comment": "§19 (RULE-03). Четыре режима группировки из Vision покрываются двумя механизмами. Регион и свой список — группы устройств: вложенные, одно устройство может входить в несколько групп; выбранная группа ограничивает очередь событиями её устройств, включая вложенные группы. Тип события и тип устройства-источника — фильтры очереди поверх выбранной группы. Дерево групп отдаёт GET /operator/reference/source-groups.",
    "groups": {
      "nested": true,
      "deviceInManyGroups": true,
      "selectionIncludesNested": true
    },
    "filters": [
      {
        "id": "eventType",
        "labelKey": "workflow.queue.filter.eventType",
        "field": "eventType"
      },
      {
        "id": "deviceType",
        "labelKey": "workflow.queue.filter.deviceType",
        "field": "source.typeId"
      }
    ]
  },
  "queueSort": {
    "$comment": "§7, RULE-62. Порядок очереди — политика поста, задаёт администратор схемы. priority_then_oldest — приоритет (по числу, большее выше, §2.5), внутри — старые выше; priority_then_newest — приоритет, внутри — новые выше; oldest_first — по времени появления, старые выше; reaction_deadline — у кого меньше осталось до нарушения норматива реакции, тот выше, кто без идущего норматива реакции — после них, по времени появления, старые выше. При равенстве — по номеру инцидента. operatorMayChange — может ли оператор выбрать другой порядок из options. priority_then_deadline — порядок блока «Мне на принятие» (display.inboxBlock.sort, §7): приоритет, внутри — как reaction_deadline; в options его нет — оператор и администратор его как порядок очереди не выбирают.",
    "default": "priority_then_oldest",
    "options": [
      "priority_then_oldest",
      "priority_then_newest",
      "oldest_first",
      "reaction_deadline"
    ],
    "keys": {
      "$comment": "ARCH-08 в3. Ключи сортировки каждого порядка — выражения CEL над incident, целые: меньше — выше; первый ключ главный, следующий — при равенстве. При равенстве всех — по номеру инцидента",
      "priority_then_oldest": [
        "-incident.priority",
        "incident.occurredAt"
      ],
      "priority_then_newest": [
        "-incident.priority",
        "-incident.occurredAt"
      ],
      "oldest_first": [
        "incident.occurredAt"
      ],
      "reaction_deadline": [
        "timerRuns(incident, 'reaction') ? 0 : 1",
        "timerRuns(incident, 'reaction') ? incident.timers['reaction'].due : incident.occurredAt"
      ],
      "priority_then_deadline": [
        "-incident.priority",
        "timerRuns(incident, 'reaction') ? 0 : 1",
        "timerRuns(incident, 'reaction') ? incident.timers['reaction'].due : incident.occurredAt"
      ]
    },
    "operatorMayChange": true
  },
  "retention": {
    "$comment": "§14.11. Срок хранения данных МИ. closedIncidentsDays — через сколько дней после закрытия сервер удаляет закрытый инцидент вместе с журналом, историей и его событием; событие без инцидента и записи потока событий — через столько же дней от своего времени; аудит (журнал действий и журнал изменений настроек) — через auditDays дней от времени записи: один срок для обоих журналов, по умолчанию 1095 (3 года), 0 — бессрочно, иначе от 365 до 36500; чистка раз в час пачками, версия настроек, на которую ссылается запись аудита, не удаляется. Открытые инциденты и всё, на что они ссылаются, не удаляются. Срок обязателен: целое от 1 и не меньше окна переоткрытия limits.reopenWindowMin; без срока хранить нельзя. Окна плановых работ (§14.12, ТЗ-21) — по auditDays от их конца: окно объясняет события и инциденты в журнале; идущие и будущие не удаляются.",
    "closedIncidentsDays": 90,
    "auditDays": 1095
  },
  "maintenance": {
    "$comment": "§14.12, ТЗ-21. Окна плановых работ: на время работ на устройстве или группе устройств события не дают поток ложных инцидентов. mode — что делает окно с событием, у которого есть правило-победитель (intake.windows, после отбора правил): suppress — инцидент не создаётся, событие записано обработанным, в объяснении отбора — вердикт maintenance со ссылкой на окно; mark — инцидент создаётся, в нём ссылка на окно (maintenanceWindowId) и приоритет — низший уровень справочника приоритетов (markPriority: lowest) вместо приоритета правила; это приоритет автоматики: priorityManual = false, старший смены может поднять (change_priority). Уже открытые инциденты окно не трогает. Сами окна — данные МИ (GET /operator/maintenance-windows), не машина.",
    "mode": "suppress",
    "modes": [
      "suppress",
      "mark"
    ],
    "markPriority": "lowest",
    "startSkewSec": 300,
    "$commentStartSkewSec": "Допуск на расхождение часов: начало окна при создании и при переносе будущего — не раньше «сейчас» минус столько секунд, иначе 422 MAINTENANCE_WINDOW_STARTS_IN_PAST: окно не объясняет задним числом прошлые события"
  },
  "messages": {
    "$comment": "§14.9 (RULE-66). Ключи текстов, которые пишет сервер вне переходов машины — записи журнала, причины недоступности (workflow.guard.*, у функций реестра — failKeys), ошибки (workflow.error.*), — и их подстановки; сами тексты — в каталоге strings/<язык>.json. Записи журнала переходов — ключами в appendLog.",
    "workflow.journal.source": {
      "vars": [
        "text"
      ],
      "$comment": "Текст от источника события — не переводится, как имена людей и названия устройств (§14.9)"
    },
    "workflow.guard.comment_too_long": {
      "vars": [
        "n"
      ]
    },
    "workflow.guard.attachment_limit": {
      "vars": [
        "n"
      ]
    },
    "workflow.guard.attachment_too_large": {
      "vars": []
    },
    "workflow.guard.attachment_type": {
      "vars": []
    },
    "workflow.journal.priority_changed": {
      "vars": [
        "from",
        "to",
        "comment"
      ],
      "$comment": "§6.3, ТЗ-13. Смена приоритета: было и стало — числа уровней, причина — текст оператора; кто — автор записи"
    },
    "workflow.guard.priority_unchanged": {
      "vars": []
    },
    "workflow.journal.comment": {
      "vars": [
        "comment",
        "files"
      ],
      "$comment": "§6.3, ТЗ-18, 19. Комментарий в карточке: текст оператора и число файлов; сами файлы — вложениями записи"
    },
    "workflow.journal.macro.launched": {
      "vars": [
        "name"
      ],
      "$comment": "§14.5. Запущен макрос сценария"
    },
    "workflow.journal.macro.unbound": {
      "vars": [
        "name"
      ],
      "$comment": "§14.5, план 82 (D8–D9). макрос не привязан к макрокоманде агента — не исполняется"
    },
    "workflow.journal.macro.not_delivered": {
      "vars": [
        "name"
      ],
      "$comment": "§14.5, план 82 (D8–D9). у агента объекта нет живой макрокоманды с этим uid или нет возможности macros — команда не поставлена, признак «команда не доставлена»"
    },
    "workflow.journal.macro.done": {
      "vars": [
        "name"
      ],
      "$comment": "§14.5, план 82 (D8–D9). итог команды: выполнено"
    },
    "workflow.journal.macro.failed": {
      "vars": [
        "name",
        "reason"
      ],
      "$comment": "§14.5, план 82 (D8–D9). итог команды: отказ агента с причиной; признак «команда не доставлена»"
    },
    "workflow.journal.macro.expired": {
      "vars": [
        "name"
      ],
      "$comment": "§14.5, план 82 (D8–D9). итог команды: агент не взял команду за 120 с; признак «команда не доставлена»"
    },
    "workflow.journal.macro.interrupted": {
      "vars": [
        "name"
      ],
      "$comment": "§14.5, план 82 (D8–D9). итог команды: агент прервал выполнение; признак «команда не доставлена»"
    },
    "workflow.journal.macro.unknown_macro": {
      "vars": [
        "name"
      ],
      "$comment": "§14.5, план 82 (D8–D9). итог команды: агент не знает такой макрокоманды; признак «команда не доставлена»"
    },
    "workflow.journal.scenario.step": {
      "vars": [
        "i",
        "n",
        "name",
        "done"
      ],
      "$comment": "Шаг сценария пройден (эмуляция коллег, §17); done — ответ"
    },
    "workflow.guard.no_permission": {
      "vars": [
        "p"
      ]
    },
    "workflow.guard.not_owner": {
      "vars": []
    },
    "workflow.guard.merge_primary": {
      "vars": []
    },
    "workflow.guard.no_transfer_target": {
      "vars": []
    },
    "workflow.guard.merge_scenario": {
      "vars": []
    },
    "workflow.guard.primary_not_editable": {
      "vars": []
    },
    "workflow.guard.primary_open": {
      "vars": []
    },
    "workflow.guard.target_no_access_linked": {
      "vars": []
    },
    "workflow.guard.primary_addressee_access": {
      "vars": []
    },
    "workflow.journal.merged_in": {
      "vars": [
        "ids"
      ],
      "$comment": "§11. Основному: к нему присоединены привязанные; ids — их номера, не больше пяти"
    },
    "workflow.journal.merged_in_more": {
      "vars": [
        "ids",
        "more"
      ],
      "$comment": "§11. То же, присоединено больше пяти: ids — первые пять номеров, more — сколько ещё"
    },
    "workflow.error.selection.item": {
      "vars": [
        "number",
        "reason"
      ],
      "$comment": "§11. Причина недоступности действия на панели выборки: номер инцидента, которому оно недоступно, и причина"
    },
    "workflow.error.selection.other_scenario": {
      "vars": [],
      "$comment": "§11.1, ARCH-15. Отмеченный пропущен: сценарий не тот, что у основного выборки (bulk.scope: primaryScenario) — BulkTransitionResult.skipped[].reasonKey"
    },
    "workflow.form.close.bulk.note.scenario": {
      "vars": [
        "scenario",
        "n",
        "total",
        "skipped"
      ],
      "$comment": "§11.1, ARCH-15. Пояснение формы «Закрыть без обработки» на выборке, где есть инциденты другого сценария: scenario — название сценария основного, n — сколько закроется, total — сколько отмечено, skipped — сколько останется открытыми"
    },
    "workflow.error.merge.too_few": {
      "vars": []
    },
    "workflow.guard.already_owner": {
      "vars": []
    },
    "workflow.guard.not_target": {
      "vars": []
    },
    "workflow.guard.is_target": {
      "vars": []
    },
    "workflow.guard.transfer_to_self": {
      "vars": []
    },
    "workflow.guard.target_cannot_accept": {
      "vars": []
    },
    "workflow.guard.target_no_access": {
      "vars": []
    },
    "workflow.guard.agent_state": {
      "vars": []
    },
    "workflow.guard.no_addressee": {
      "vars": []
    },
    "workflow.guard.addressee_access": {
      "vars": []
    },
    "workflow.guard.addressee_can_accept": {
      "vars": []
    },
    "workflow.guard.no_escalation_level": {
      "vars": []
    },
    "workflow.escalation.level.unnamed": {
      "vars": [
        "n"
      ],
      "$comment": "§8.3. Название уровня эскалации без name: «Уровень N» — подстановка {escalationLevelName} записи журнала и метка «Эскалация: …» у клиента"
    },
    "workflow.guard.owner_duty_group": {
      "vars": []
    },
    "workflow.guard.rule_addressing": {
      "vars": []
    },
    "workflow.guard.agent_online": {
      "vars": []
    },
    "workflow.guard.active_limit": {
      "vars": [
        "n",
        "id"
      ]
    },
    "workflow.guard.active_limit_no_hold": {
      "vars": [
        "n",
        "id"
      ]
    },
    "workflow.guard.hold_limit": {
      "vars": [
        "n"
      ]
    },
    "workflow.guard.reopen_window": {
      "vars": [
        "n"
      ]
    },
    "workflow.guard.required_steps": {
      "vars": []
    },
    "workflow.guard.result_unavailable": {
      "vars": []
    },
    "workflow.guard.cause_required": {
      "vars": []
    },
    "workflow.guard.cause_comment_required": {
      "vars": []
    },
    "workflow.guard.timer_not_expired": {
      "vars": []
    },
    "workflow.guard.other_hold_reason": {
      "vars": []
    },
    "workflow.guard.no_hold_reasons": {
      "vars": []
    },
    "workflow.guard.wrong_state": {
      "vars": []
    },
    "workflow.guard.setting_off": {
      "vars": []
    },
    "workflow.guard.setting_other": {
      "vars": []
    },
    "workflow.error.guard_not_implemented": {
      "vars": [
        "fn"
      ]
    },
    "workflow.error.transition_failed": {
      "vars": [
        "error"
      ]
    },
    "workflow.error.reason_required": {
      "vars": []
    },
    "workflow.error.field_required": {
      "vars": [
        "name"
      ]
    },
    "workflow.error.field_invalid": {
      "vars": [
        "name"
      ]
    },
    "workflow.error.unknown_action": {
      "vars": []
    },
    "workflow.error.version_conflict": {
      "vars": [
        "state"
      ],
      "$comment": "RULE-142: действие оператора номер версии не сверяет — VERSION_CONFLICT остался у черновика схемы и у внутренней сверки версии сервера"
    },
    "workflow.error.changed.state": {
      "vars": [
        "state"
      ],
      "$comment": "RULE-142, §14.1: 412 INCIDENT_CHANGED, changed: state — другое состояние; закрытый теперь — всегда этот текст"
    },
    "workflow.error.changed.taken": {
      "vars": [
        "who"
      ],
      "$comment": "RULE-142: инцидент ведёт другой человек (адресат — владелец)"
    },
    "workflow.error.changed.addressed": {
      "vars": [
        "who"
      ],
      "$comment": "RULE-142: передан человеку или группе, ещё не принят"
    },
    "workflow.error.changed.queue": {
      "vars": [],
      "$comment": "RULE-142: адресата нет — вернулся в общую очередь"
    },
    "workflow.error.changed.news": {
      "vars": [],
      "$comment": "RULE-142: у закрытия — после journalSeen пришла запись журнала (invariants.optimisticLocking.journalNews)"
    },
    "workflow.error.changed.priority": {
      "vars": [
        "priority"
      ],
      "$comment": "RULE-143: у смены приоритета — уровень сменился после показа; priority — название нынешнего уровня"
    },
    "workflow.error.changed.primary": {
      "vars": [],
      "$comment": "RULE-142, §11.1: у действия выборки с bulk.scope сменился сценарий основного"
    },
    "workflow.error.expected_required": {
      "vars": [],
      "$comment": "RULE-142: 428 PRECONDITION_REQUIRED — клиент не прислал, что видел оператор"
    },
    "workflow.error.changed.family": {
      "vars": [],
      "$comment": "RULE-142: семья инцидента сменилась, пока запрос ждал блокировку (объединили, отсоединили) — 412 INCIDENT_CHANGED, changed: state. Пишет только сервер стенда: в прототипе ожидания блокировки нет"
    },
    "workflow.error.selection_unavailable": {
      "vars": []
    },
    "workflow.error.break_no_permission": {
      "vars": []
    },
    "workflow.error.agent_state_not_allowed": {
      "vars": [
        "from",
        "to"
      ]
    },
    "workflow.error.selection_empty": {
      "vars": []
    },
    "workflow.error.selection_too_large": {
      "vars": [
        "n"
      ]
    },
    "workflow.error.selection_too_small": {
      "vars": [
        "n"
      ]
    },
    "workflow.error.not_found": {
      "vars": []
    },
    "workflow.error.duty_group_in_rules": {
      "vars": [
        "rules"
      ],
      "$comment": "§8.1, М1. Отказ 409 DUTY_GROUP_IN_USE при удалении дежурной группы, на которую ссылаются правила создания: rules — названия правил через запятую (details.rules)"
    },
    "workflow.error.read_only": {
      "vars": []
    },
    "workflow.error.scenario.not_on_path": {
      "vars": []
    },
    "workflow.error.scenario.step_changed": {
      "vars": [
        "step",
        "who"
      ],
      "$comment": "RULE-142: 409 STEP_CHANGED — шаг ответили после показа"
    },
    "workflow.error.scenario.step_changed_anon": {
      "vars": [
        "step"
      ],
      "$comment": "RULE-142: то же, автор ответа без имени"
    },
    "workflow.error.scenario.not_editable": {
      "vars": []
    },
    "workflow.error.scenario.invalid_answer": {
      "vars": [
        "step"
      ]
    },
    "workflow.error.no_schema_admin": {
      "vars": []
    },
    "workflow.error.no_audit_access": {
      "vars": []
    },
    "workflow.error.no_audit_export": {
      "vars": []
    },
    "workflow.error.no_supervisor_view": {
      "vars": []
    },
    "workflow.error.audit_export_too_large": {
      "vars": []
    },
    "workflow.error.supervisor_stats_timeout": {
      "vars": [],
      "$comment": "§23.3 (план 90): 503 SUPERVISOR_STATS_TIMEOUT — подсчёт блока «За период» не уложился в предел времени сервера"
    },
    "workflow.supervisor.csv.column.number": {
      "vars": [],
      "$comment": "§23.4 (решение 10 плана 90): выгрузка «За период» в CSV — названия столбцов по порядку, на языке выгружающего"
    },
    "workflow.supervisor.csv.column.created": {
      "vars": []
    },
    "workflow.supervisor.csv.column.accepted": {
      "vars": []
    },
    "workflow.supervisor.csv.column.closed": {
      "vars": []
    },
    "workflow.supervisor.csv.column.device": {
      "vars": []
    },
    "workflow.supervisor.csv.column.device_groups": {
      "vars": []
    },
    "workflow.supervisor.csv.column.event_type": {
      "vars": []
    },
    "workflow.supervisor.csv.column.duty_group": {
      "vars": []
    },
    "workflow.supervisor.csv.column.operator": {
      "vars": []
    },
    "workflow.supervisor.csv.column.result": {
      "vars": []
    },
    "workflow.supervisor.csv.column.cause": {
      "vars": []
    },
    "workflow.supervisor.csv.column.reaction_sec": {
      "vars": []
    },
    "workflow.supervisor.csv.column.resolution_sec": {
      "vars": []
    },
    "workflow.supervisor.csv.column.breaches": {
      "vars": []
    },
    "workflow.supervisor.csv.column.maintenance": {
      "vars": []
    },
    "workflow.supervisor.csv.breach.reaction": {
      "vars": [],
      "$comment": "§23.4: столбец «Нарушения» — виды через запятую в порядке реакция, закрытие, удержание"
    },
    "workflow.supervisor.csv.breach.resolution": {
      "vars": []
    },
    "workflow.supervisor.csv.breach.hold": {
      "vars": []
    },
    "workflow.supervisor.csv.yes": {
      "vars": [],
      "$comment": "§23.4: столбец «В окне работ» — да или нет"
    },
    "workflow.supervisor.csv.no": {
      "vars": []
    },
    "workflow.supervisor.csv.deleted_group": {
      "vars": [],
      "$comment": "§23.4: столбец «Дежурная группа» — дежурной группы до принятия больше нет"
    },
    "workflow.error.filter.bad": {
      "vars": [
        "name"
      ]
    },
    "workflow.error.no_maintenance_edit": {
      "vars": []
    },
    "workflow.error.maintenance_active": {
      "vars": []
    },
    "workflow.error.maintenance_ended": {
      "vars": []
    },
    "workflow.error.maintenance_invalid": {
      "vars": []
    },
    "workflow.error.maintenance_starts_in_past": {
      "vars": []
    },
    "workflow.error.catalog_not_found": {
      "vars": []
    },
    "workflow.error.schema_not_found": {
      "vars": []
    },
    "workflow.error.schema_published": {
      "vars": []
    },
    "workflow.error.schema_invalid": {
      "vars": []
    },
    "workflow.error.schema_replaced": {
      "vars": []
    },
    "workflow.error.schema_changed": {
      "vars": []
    },
    "workflow.error.camera_link_changed": {
      "vars": [],
      "$comment": "§19.1: 412 VERSION_CONFLICT — связь камер изменил другой администратор"
    },
    "workflow.error.device_in_other_link": {
      "vars": [
        "device",
        "link"
      ],
      "$comment": "§19.1: 422 — устройство уже стоит в другой связи камер; device и link — их имена"
    },
    "workflow.error.precondition_required": {
      "vars": [],
      "$comment": "§19.1: 428 PRECONDITION_REQUIRED — правка связи камер без If-Match"
    },
    "workflow.error.body_too_large": {
      "vars": []
    },
    "workflow.error.no_route": {
      "vars": [
        "method",
        "path"
      ]
    },
    "workflow.error.unauthenticated": {
      "vars": []
    },
    "workflow.error.bad_request": {
      "vars": []
    },
    "workflow.error.test.no_fixture": {
      "vars": [
        "name"
      ]
    },
    "workflow.error.test.no_operator": {
      "vars": [
        "id"
      ]
    },
    "workflow.error.test.workflow_patch": {
      "vars": []
    },
    "workflow.error.test.clock_backwards": {
      "vars": []
    },
    "workflow.error.test.clock_seconds": {
      "vars": []
    },
    "workflow.error.test.bad_incident": {
      "vars": []
    },
    "workflow.error.test.bad_event": {
      "vars": []
    },
    "workflow.error.test.event_failed": {
      "vars": [
        "rule",
        "scenario"
      ]
    },
    "workflow.journal.timer_overridden": {
      "vars": [
        "timer",
        "transition"
      ]
    },
    "workflow.label.unassigned": {
      "vars": []
    },
    "workflow.label.role.system": {
      "vars": []
    },
    "workflow.label.role.group": {
      "vars": []
    },
    "workflow.label.nobody_present": {
      "vars": []
    },
    "workflow.label.absent.break": {
      "vars": [
        "reason"
      ]
    },
    "workflow.label.absent.offline": {
      "vars": []
    },
    "workflow.error.effect_not_implemented": {
      "vars": [
        "fn"
      ]
    }
  },
  "cel": {
    "$comment": "Язык выражений машины (CEL.md, ARCH-07): смысл условий и эффектов — выражениями CEL в реестрах (expr, failKey, failVars, do) и здесь. types — типы значений, которые видят выражения; пусто — '' и 0, время — целые мс. world — факты мира: их даёт сервер, машина только читает. settings — разделы машины как константы выражений. definitions — общие понятия, вызываются как функции. Переезд по шагам: у слова без expr смысл — по README машины, «Язык значений».",
    "types": {
      "Incident": {
        "id": "string",
        "number": "string",
        "eventType": "string",
        "priority": "int",
        "occurredAt": "int",
        "state": "string",
        "owner": "string",
        "assignmentGroup": "string",
        "holdReasonId": "string",
        "escalationLevel": "int",
        "transferCount": "int",
        "closeResultId": "string",
        "closeCauseId": "string",
        "closeCauseLabel": "string",
        "result": "string",
        "closedBy": "string",
        "closedAt": "int",
        "slaBreached": "bool",
        "breaches": "list<Breach>",
        "priorityManual": "bool",
        "maintenanceWindowId": "string",
        "closeMaintenanceWindowId": "string",
        "timers": "map<string, Timer>",
        "linkedTo": "string",
        "linkedAt": "int",
        "leftGroup": "LeftGroup",
        "scenario": "string",
        "eventGuid": "string",
        "ruleDutyGroup": "string",
        "acceptedAt": "int",
        "acceptedBy": "string",
        "noReaction": "bool",
        "lastAssignedGroup": "string",
        "acceptedGroup": "string"
      },
      "Timer": {
        "due": "int",
        "paused": "bool",
        "left": "int",
        "fired": "int",
        "since": "int"
      },
      "Breach": {
        "kind": "string",
        "at": "int",
        "owner": "string"
      },
      "LeftGroup": {
        "primaryId": "string",
        "linkedAt": "int",
        "at": "int"
      },
      "Form": {
        "targetId": "string",
        "primaryId": "string",
        "resultId": "string",
        "reasonId": "string",
        "causeId": "string",
        "comment": "string",
        "files": "list<FormFile>",
        "priority": "string",
        "maintenanceWindowId": "string"
      },
      "FormFile": {
        "id": "string",
        "fileName": "string",
        "mime": "string",
        "size": "int"
      },
      "Limits": {
        "maxActive": "int",
        "maxOnHold": "int",
        "maxBulk": "int",
        "reopenWindowMin": "int",
        "reopenResolutionSec": "int",
        "commentMaxLength": "int",
        "commentMaxFiles": "int",
        "attachmentMaxBytes": "int",
        "attachmentTypes": "list<string>"
      },
      "SessionState": {
        "id": "string",
        "readOnly": "bool",
        "readOnlyReasonKey": "string"
      },
      "BreakReason": {
        "id": "string",
        "labelKey": "string",
        "maxMinutes": "opt<int>"
      },
      "Session": {
        "states": "list<SessionState>",
        "breakReasons": "list<BreakReason>",
        "heartbeatSec": "int",
        "idleHoldSec": "int",
        "idleReleaseSec": "int"
      },
      "Shift": {
        "starts": "list<string>",
        "timeZone": "string",
        "refreshSec": "int"
      },
      "Escalation": {
        "enabled": "bool",
        "levels": "list<Level>",
        "maxLevel": "int",
        "onResolutionOverdue": "string"
      },
      "Level": {
        "level": "int",
        "targetKind": "string",
        "target": "string",
        "reactionSec": "int"
      },
      "Alerts": {
        "targetKind": "string",
        "target": "string",
        "noRecipientLog": "string"
      },
      "State": {
        "id": "string",
        "category": "string"
      },
      "CloseResultItem": {
        "id": "string",
        "labelKey": "string",
        "permission": "string",
        "fromStates": "list<string>",
        "ownerOnlyInStates": "list<string>",
        "surfaces": "list<string>",
        "requiredStepSet": "string",
        "commentRequired": "bool",
        "finish": "bool",
        "causeCatalog": "string"
      },
      "CauseItem": {
        "id": "string",
        "labelKey": "string",
        "commentRequired": "bool"
      },
      "CauseCatalog": {
        "items": "list<CauseItem>"
      },
      "ScopeRule": {
        "own": "ScopeOwn"
      },
      "ScopeOwn": {
        "anyOf": "list<ScopeCond>"
      },
      "ScopeCond": {
        "state": "string",
        "ownership": "string"
      },
      "TimerDef": {
        "id": "string",
        "labelKey": "string",
        "defaultSec": "int",
        "byPriority": "map<int, int>",
        "overridesBy": "list<string>",
        "overrides": "list<Override>",
        "keepsLeft": "bool",
        "startsOnce": "bool",
        "pausable": "bool",
        "secFrom": "string"
      },
      "Override": {
        "eventType": "opt<string>",
        "priority": "opt<int>",
        "sourceGroup": "opt<string>",
        "scenario": "opt<string>",
        "sec": "int"
      },
      "HoldReason": {
        "id": "string",
        "maxMinutes": "opt<int>",
        "setBy": "string",
        "deadlineFromIdle": "bool"
      },
      "Event": {
        "guid": "string",
        "eventType": "string",
        "device": "string",
        "deviceType": "string",
        "at": "int"
      },
      "Maintenance": {
        "mode": "string",
        "modes": "list<string>",
        "markPriority": "string",
        "startSkewSec": "int"
      },
      "MaintenanceWindow": {
        "id": "string",
        "device": "opt<string>",
        "group": "opt<string>",
        "from": "int",
        "to": "int"
      },
      "Condition": {
        "eventType": "opt<string>",
        "device": "opt<string>",
        "deviceType": "opt<string>",
        "group": "opt<string>"
      },
      "Rule": {
        "guid": "string",
        "active": "bool",
        "priority": "int",
        "createdAt": "int",
        "scenarios": "list<string>",
        "conditions": "list<Condition>"
      }
    },
    "world": {
      "can": {
        "params": {
          "who": "string",
          "perm": "string"
        },
        "returns": "bool",
        "$comment": "У человека есть право — по его ролям"
      },
      "access": {
        "params": {
          "who": "string",
          "x": "Incident"
        },
        "returns": "bool",
        "$comment": "У человека есть доступ к объекту инцидента — по группам доступа его ролей (§5). Только человек"
      },
      "isOperator": {
        "params": {
          "id": "string"
        },
        "returns": "bool"
      },
      "isGroup": {
        "params": {
          "id": "string"
        },
        "returns": "bool",
        "$comment": "id — дежурная группа"
      },
      "members": {
        "params": {
          "g": "string"
        },
        "returns": "list<string>",
        "$comment": "Состав дежурной группы сейчас: люди с её ролями и записанные в неё (§8.1)"
      },
      "dutyGroups": {
        "params": {},
        "returns": "list<string>",
        "$comment": "Дежурные группы по порядку набора"
      },
      "inSourceGroup": {
        "params": {
          "x": "Incident",
          "g": "string"
        },
        "returns": "bool",
        "$comment": "Устройство-источник инцидента — в группе устройств g"
      },
      "inMaintenance": {
        "params": {
          "x": "Incident"
        },
        "returns": "bool",
        "$comment": "§14.12, ТЗ-21. С инцидентом пересекается хоть одно окно работ: устройство-источник в окне и время события в его интервале. Нет — поле «окно работ» формы закрытия скрыто"
      },
      "deviceInGroup": {
        "params": {
          "d": "string",
          "g": "string"
        },
        "returns": "bool",
        "$comment": "§14.5, ARCH-15. Устройство d — в группе устройств g или в одной из вложенных в неё: условие правила по группе"
      },
      "groupDepth": {
        "params": {
          "g": "string"
        },
        "returns": "int",
        "$comment": "§14.5, ARCH-15. Глубина группы устройств в дереве — сколько над ней групп: верхняя — 0. Ранг условия по группе: вложенная точнее родителя"
      },
      "agentState": {
        "params": {
          "who": "string"
        },
        "returns": "string",
        "$comment": "Состояние оператора — session.states[].id"
      },
      "idleSec": {
        "params": {
          "who": "string"
        },
        "returns": "int",
        "$comment": "Сколько секунд сессия оператора не присылает признак активности (§12.3)"
      },
      "stepsFilled": {
        "params": {
          "x": "Incident",
          "setId": "string"
        },
        "returns": "bool",
        "$comment": "Набор шагов сценария выполнен — отвечает машина сценариев (§14.5)"
      },
      "priorityOf": {
        "params": {
          "id": "string"
        },
        "returns": "int",
        "$comment": "§2.5, ТЗ-13. Число уровня справочника приоритетов по значению варианта формы (число строкой); нет такого уровня — -1. Справочник — данные МИ, а не машины"
      },
      "lastTransferTarget": {
        "params": {
          "who": "string"
        },
        "returns": "string",
        "$comment": "§8.2. Кому оператор передавал в последний раз — запоминает сервер; не передавал — ''"
      },
      "transferTargets": {
        "params": {},
        "returns": "list<string>",
        "$comment": "§8.1. Кому вообще можно передавать: люди и дежурные группы. Кто из них может принять этот инцидент — определения машины (canAccept, hasAccess)"
      },
      "$commentIncidents": "ARCH-12. Множество инцидентов выражения читают только через факты ниже: сервер исполняет их запросами (по индексам), а не загрузкой всех инцидентов. Смысл каждого — выражение ref над incidents (все инциденты сервера, в эффекте — с изменениями этой транзакции): так считает прототип и модель Quint, запрос бэкенда обязан давать то же",
      "incidentById": {
        "params": {
          "id": "string"
        },
        "returns": "list<Incident>",
        "ref": "byId(incidents, id)",
        "$comment": "Инцидент по id — списком из одного или пустым"
      },
      "linkedOf": {
        "params": {
          "id": "string"
        },
        "returns": "list<Incident>",
        "ref": "incidents.filter(e, e.linkedTo == id)",
        "$comment": "§11. Привязанные к основному id — и открытые, и закрытые вместе с ним"
      },
      "countMine": {
        "params": {
          "who": "string",
          "state": "string",
          "except": "string"
        },
        "returns": "int",
        "ref": "size(mineIn(incidents, who, state, except))",
        "$comment": "§10.2. Сколько инцидентов человека в состоянии, кроме одного — для лимитов"
      },
      "mineOf": {
        "params": {
          "who": "string",
          "state": "string",
          "except": "string"
        },
        "returns": "list<Incident>",
        "ref": "mineIn(incidents, who, state, except)",
        "$comment": "§10.2. Те же инциденты списком — для подсказки, кто держит лимит"
      },
      "groupMembersAt": {
        "params": {
          "p": "Incident",
          "at": "int"
        },
        "returns": "list<Incident>",
        "ref": "incidents.filter(e, e.id != p.id && inGroupAt(e, p, at))",
        "$comment": "§11.4. Кто был в группе основного p в момент at (inGroupAt)"
      },
      "siblingsOf": {
        "params": {
          "x": "Incident"
        },
        "returns": "list<Incident>",
        "ref": "incidents.filter(s, x.eventGuid != '' && s.eventGuid == x.eventGuid && s.id != x.id)",
        "$comment": "§14.5, ARCH-15. Соседи — инциденты того же события, кроме самого x: другие службы той же тревоги. Не привязка §11: у каждого свой владелец, сроки и закрытие"
      }
    },
    "settings": {
      "limits": "Limits",
      "session": "Session",
      "escalation": "Escalation",
      "alerts": "Alerts",
      "states": "list<State>",
      "closeResults": {
        "type": "list<CloseResultItem>",
        "from": "reasonCatalogs.close_result.items"
      },
      "timerDefs": {
        "type": "list<TimerDef>",
        "from": "timers"
      },
      "holdReasons": {
        "type": "list<HoldReason>",
        "from": "reasonCatalogs.hold.items"
      },
      "causeCatalogs": {
        "type": "map<string, CauseCatalog>",
        "from": "reasonCatalogs"
      },
      "maintenance": "Maintenance",
      "shift": "Shift"
    },
    "definitions": {
      "addressee": {
        "params": {
          "x": "Incident"
        },
        "returns": "string",
        "expr": "x.owner != '' ? x.owner : x.assignmentGroup",
        "$comment": "§8.1. Адресат: владелец-человек, а пока группа не приняла — сама группа"
      },
      "unowned": {
        "params": {
          "x": "Incident"
        },
        "returns": "bool",
        "expr": "x.owner == '' && x.assignmentGroup == ''"
      },
      "offersTransferTo": {
        "params": {
          "who": "string",
          "t": "string",
          "x": "Incident"
        },
        "returns": "bool",
        "expr": "!isSelf(who, t) && t != addressee(x) && canAccept(t, x, '') && !(isOperator(t) && agentState(t) == 'offline' && isSelf(who, dutyGroupOf(t)))",
        "$comment": "§8.1, §10.1 (RULE-107). Кому форма «Передать» предлагает инцидент: не себе и не своей группе, не текущему адресату, тому, кто может принять, и не вышедшему, чья дежурная группа — своя: передача ему сразу ушла бы этой группе, то есть вернулась бы себе — как запрет «на себя» у автоэскалации (RULE-93)"
      },
      "isSelf": {
        "params": {
          "who": "string",
          "id": "string"
        },
        "returns": "bool",
        "expr": "id != '' && (id == who || (isGroup(id) && who in members(id)))",
        "$comment": "§10.1. «Я» как адресат: сам оператор и дежурные группы, в которые он входит"
      },
      "isTarget": {
        "params": {
          "who": "string",
          "x": "Incident"
        },
        "returns": "bool",
        "expr": "isSelf(who, addressee(x))"
      },
      "ownership": {
        "params": {
          "who": "string",
          "x": "Incident"
        },
        "returns": "string",
        "expr": "x.state == 'pending_acceptance' && isTarget(who, x) ? 'target' : x.owner == who ? 'owner' : isTarget(who, x) ? 'target' : 'other'",
        "$comment": "§2.4. Отношение смотрящего к инциденту: ожидающий моего принятия — «мне адресован», даже если владельцем записан я (BUG-60)"
      },
      "mineIn": {
        "params": {
          "xs": "list<Incident>",
          "who": "string",
          "state": "string",
          "except": "string"
        },
        "returns": "list<Incident>",
        "expr": "xs.filter(e, e.state == state && e.owner == who && e.id != except)",
        "$comment": "§10.2. Инциденты человека в состоянии, кроме одного — для лимитов; у привязанных владельца нет, в лимит они не входят"
      },
      "matchesOwnership": {
        "params": {
          "who": "string",
          "x": "Incident",
          "role": "string"
        },
        "returns": "bool",
        "expr": "role == 'owner' ? x.owner == who : role == 'target' ? isTarget(who, x) : ownership(who, x) == role",
        "$comment": "Условие «отношение ко мне» в scopeRule: владелец — мой инцидент, адресат — адресованный мне"
      },
      "scopeOwn": {
        "params": {
          "who": "string",
          "x": "Incident",
          "r": "ScopeRule"
        },
        "returns": "bool",
        "expr": "r.own.anyOf.exists(c, c.state != '' ? x.state == c.state : c.ownership != '' && matchesOwnership(who, x, c.ownership))",
        "$comment": "§5. Область права own: выполнено хоть одно из scopeRule.own.anyOf"
      },
      "inCategory": {
        "params": {
          "x": "Incident",
          "cats": "list<string>"
        },
        "returns": "bool",
        "expr": "states.exists(s, s.id == x.state && s.category in cats)",
        "$comment": "Категория состояния инцидента — одна из cats (stateCategories)"
      },
      "mergePrimary": {
        "params": {
          "xs": "list<Incident>",
          "who": "string"
        },
        "returns": "list<Incident>",
        "expr": "cel.bind(mine, xs.filter(e, e.state == 'in_progress' && e.owner == who), cel.bind(c, size(mine) > 0 ? mine : xs.filter(e, e.state == 'new'), cel.bind(top, c.filter(e, c.all(k, k.priority <= e.priority)), cel.bind(first, top.filter(e, top.all(k, e.occurredAt <= k.occurredAt)), size(first) > 0 ? [first[0]] : []))))",
        "$comment": "§11. Основной при «Взять в работу» на выборке, если его не назвал оператор: свой в работе, иначе новый; из них — самый срочный, у равных — появившийся раньше, у совсем равных — первый по порядку выборки: сервер передаёт её по возрастанию номера, а не в порядке отметки (строки в CEL и Quint не упорядочиваются). Списком из одного или пустым"
      },
      "bulkPrimary": {
        "params": {
          "xs": "list<Incident>",
          "who": "string"
        },
        "returns": "list<Incident>",
        "expr": "cel.bind(ok, xs.filter(e, closeOptions(who, e, 'queue').exists(o, stepsOk(o, e))), cel.bind(p, mergePrimary(ok, who), size(p) > 0 ? p : cel.bind(top, ok.filter(e, ok.all(k, k.priority <= e.priority)), cel.bind(first, top.filter(e, top.all(k, e.occurredAt <= k.occurredAt)), size(first) > 0 ? [first[0]] : []))))",
        "$comment": "§11.1, ARCH-15 (В8), RULE-140. Основной выборки для действия со scope: primaryScenario («Закрыть без обработки») — чей сценарий закрывается. Только среди отмеченных, которые этот оператор может закрыть из очереди (closeOptions и stepsOk — как у closeResultAllowed без выбранного результата; решения 2026-10-29): основной по §11.3 (mergePrimary) среди них, а если такого нет (только отложенные, ожидающие принятия, чужие) — самый срочный из них, у равных — появившийся раньше, у совсем равных — первый по порядку выборки (по возрастанию номера, как у mergePrimary). Одно правило для обеих веток: основной по §11.3, которого закрыть нельзя, основным выборки не становится. Списком из одного или пустым (выборка пуста или закрыть нечего — действие недоступно)"
      },
      "onDuty": {
        "params": {
          "who": "string"
        },
        "returns": "bool",
        "expr": "!session.states.exists(s, s.id == agentState(who) && s.readOnly)",
        "$comment": "§8.1, §12. Человек на месте: его состояние — не «только просмотр» (перерыв, вышел)"
      },
      "recipients": {
        "params": {
          "whom": "string",
          "x": "Incident"
        },
        "returns": "list<string>",
        "expr": "(isGroup(whom) ? members(whom) : [whom]).filter(m, onDuty(m) && access(m, x))",
        "$comment": "§9. Кто получит уведомление: человек или участники дежурной группы — на месте и с доступом к объекту инцидента"
      },
      "timerRuns": {
        "params": {
          "x": "Incident",
          "id": "string"
        },
        "returns": "bool",
        "expr": "x.timers[id].due != 0 && x.timers[id].fired != x.timers[id].due",
        "$comment": "Таймер идёт: дедлайн есть и ещё не сработал (на потолке эскалации реакции — уже сработал)"
      },
      "closedFinished": {
        "params": {
          "x": "Incident"
        },
        "returns": "bool",
        "expr": "x.closeResultId == '' || closeResults.exists(i, i.id == x.closeResultId && i.finish)",
        "$comment": "Закрыт без результата или результатом полной обработки (finish)"
      },
      "escalatedTo": {
        "params": {
          "x": "Incident"
        },
        "returns": "bool",
        "expr": "x.escalationLevel > 0 && escalation.levels.exists(l, l.level == x.escalationLevel && l.target == addressee(x))",
        "$comment": "§8.3. Адресован автоэскалацией: адресат — адресат текущего уровня. Уровень после ручной передачи остаётся (RULE-76), но адресат уже другой"
      },
      "isDone": {
        "params": {
          "x": "Incident"
        },
        "returns": "bool",
        "expr": "states.exists(s, s.id == x.state && s.category == 'done')"
      },
      "closedFalseAlarm": {
        "params": {
          "x": "Incident"
        },
        "returns": "bool",
        "expr": "isDone(x) && x.closeResultId == 'false_alarm'",
        "$comment": "§5, §7, ARCH-15. Закрыт «Ложной тревогой». Тревога ложная, когда так закрыты сам инцидент и все его соседи, видимые смотрящему (alarm.allFalseAlarm карточки). Определение — для сервера и бэкенда, переходы его не используют"
      },
      "byId": {
        "params": {
          "xs": "list<Incident>",
          "id": "string"
        },
        "returns": "list<Incident>",
        "expr": "xs.filter(e, e.id == id)",
        "$comment": "Инцидент по id — списком из одного или пустым"
      },
      "hasAccess": {
        "params": {
          "who": "string",
          "x": "Incident"
        },
        "returns": "bool",
        "expr": "isGroup(who) ? members(who).exists(m, access(m, x)) : isOperator(who) && access(who, x)",
        "$comment": "§5, §8.1. Доступ к объекту: человеку — по его ролям, группе — хотя бы у одного участника"
      },
      "canAcceptPerson": {
        "params": {
          "m": "string",
          "x": "Incident"
        },
        "returns": "bool",
        "expr": "can(m, 'incident:accept') && access(m, x)"
      },
      "canAccept": {
        "params": {
          "who": "string",
          "x": "Incident",
          "except": "string"
        },
        "returns": "bool",
        "expr": "isGroup(who) ? members(who).exists(m, m != except && canAcceptPerson(m, x)) : canAcceptPerson(who, x)",
        "$comment": "§8.1. Может ли принять: право «Принимать» и доступ к объекту; группа — если хотя бы один участник, кроме except: у него инцидент уже есть (RULE-93)"
      },
      "dutyGroupOf": {
        "params": {
          "who": "string"
        },
        "returns": "string",
        "expr": "cel.bind(gs, dutyGroups().filter(g, who in members(g)), size(gs) > 0 ? gs[0] : '')",
        "$comment": "§8.1. Дежурная группа человека — первая, в которую он входит"
      },
      "signedIn": {
        "params": {
          "who": "string"
        },
        "returns": "bool",
        "expr": "agentState(who) != 'offline'",
        "$comment": "§12.1. Человек вошёл в МИ: на месте или на перерыве, но не вышел (RULE-100)"
      },
      "canAcceptNow": {
        "params": {
          "who": "string",
          "x": "Incident",
          "except": "string"
        },
        "returns": "bool",
        "expr": "isGroup(who) ? members(who).exists(m, m != except && signedIn(m) && canAcceptPerson(m, x)) : canAcceptPerson(who, x) && (signedIn(who) || cel.bind(g, dutyGroupOf(who), g != '' && members(g).exists(m, m != except && m != who && signedIn(m) && canAcceptPerson(m, x))))",
        "$comment": "§8.3, RULE-100. Адресат уровня эскалации может принять сейчас: как canAccept, и принимающий не вышел из МИ; вышедшему человеку инцидент уйдёт его дежурной группе (addressee_signed_out_to_group) — уровень доступен, если в ней кто-то, кроме except, не вышел и может принять. Перерыв не мешает (§12.1)"
      },
      "ruleAddressing": {
        "params": {
          "x": "Incident"
        },
        "returns": "string",
        "expr": "x.ruleDutyGroup == '' ? 'none' : isGroup(x.ruleDutyGroup) && canAcceptNow(x.ruleDutyGroup, x, '') ? 'group' : 'queue'",
        "$comment": "§8.1, М1. Адресация инцидента при появлении по дежурной группе правила-победителя (ruleDutyGroup): none — у правила нет группы (create), group — в группе кто-то вошёл в МИ, видит устройство-источник и может принять (canAcceptNow; create_to_group), queue — принять некому или группы уже нет (isGroup ложно: без этой проверки canAcceptNow принял бы id за человека; rule_group_cannot_accept). При пустой группе фактов мира не спрашивает (план 84)"
      },
      "nextLevels": {
        "params": {
          "x": "Incident"
        },
        "returns": "list<Level>",
        "expr": "escalation.levels.filter(l, l.level > x.escalationLevel && l.level <= escalation.maxLevel && l.target != addressee(x) && canAcceptNow(l.target, x, x.owner))",
        "$comment": "§8.3. Уровни автоэскалации выше текущего и не выше потолка, адресат которых может принять сейчас (canAcceptNow, RULE-100); уровень, где принять может только тот, у кого инцидент уже есть, пропускается (RULE-93)"
      },
      "closeOptions": {
        "params": {
          "who": "string",
          "x": "Incident",
          "surface": "string"
        },
        "returns": "list<CloseResultItem>",
        "expr": "closeResults.filter(i, can(who, i.permission) && x.state in i.fromStates && !(x.state in i.ownerOnlyInStates && x.owner != who) && (surface == '' || size(i.surfaces) == 0 || surface in i.surfaces))",
        "$comment": "§2.2. Результаты закрытия, которые этот оператор может выбрать для инцидента"
      },
      "causeOk": {
        "params": {
          "r": "string",
          "c": "string"
        },
        "returns": "bool",
        "expr": "closeResults.exists(i, i.id == r && i.causeCatalog != '' && i.causeCatalog in causeCatalogs && causeCatalogs[i.causeCatalog].items.exists(x, x.id == c))",
        "$comment": "§2.2, ТЗ-4. Причина c есть в справочнике причин (causeCatalog) результата r; у результата без справочника — нет"
      },
      "causeCommentRequired": {
        "params": {
          "r": "string",
          "c": "string"
        },
        "returns": "bool",
        "expr": "closeResults.exists(i, i.id == r && i.causeCatalog != '' && i.causeCatalog in causeCatalogs && causeCatalogs[i.causeCatalog].items.exists(x, x.id == c && x.commentRequired))",
        "$comment": "§2.2, ТЗ-4. Выбранная причина требует комментария («Другое» у ложной тревоги)"
      },
      "causeLabel": {
        "params": {
          "r": "string",
          "c": "string"
        },
        "returns": "string",
        "expr": "cel.bind(rs, closeResults.filter(i, i.id == r && i.causeCatalog in causeCatalogs), size(rs) > 0 ? cel.bind(xs, causeCatalogs[rs[0].causeCatalog].items.filter(x, x.id == c), size(xs) > 0 ? xs[0].labelKey : '') : '')",
        "$comment": "§2.2, ТЗ-4. Снимок названия причины на момент закрытия — ключ подписи причины (closeCauseLabel). Сервер хранит текст названия; причину потом удалят из справочника — инцидент и журнал показывают снимок"
      },
      "stepsOk": {
        "params": {
          "i": "CloseResultItem",
          "x": "Incident"
        },
        "returns": "bool",
        "expr": "i.requiredStepSet == 'none' || stepsFilled(x, i.requiredStepSet)"
      },
      "personOf": {
        "params": {
          "id": "string"
        },
        "returns": "string",
        "expr": "id != '' && !isGroup(id) ? id : ''",
        "$comment": "Адресат, если это человек, иначе пусто: так в owner попадает только человек"
      },
      "groupOf": {
        "params": {
          "id": "string"
        },
        "returns": "string",
        "expr": "id != '' && isGroup(id) ? id : ''",
        "$comment": "Адресат, если это дежурная группа, иначе пусто: так группа попадает в assignmentGroup"
      },
      "levelUp": {
        "params": {
          "x": "Incident"
        },
        "returns": "list<Level>",
        "expr": "cel.bind(ls, nextLevels(x), ls.filter(l, ls.all(k, l.level <= k.level)))",
        "$comment": "§8.3. Уровень, на который уходит инцидент: ближайший из nextLevels — списком из одного или пустым"
      },
      "levelUpTarget": {
        "params": {
          "x": "Incident"
        },
        "returns": "string",
        "expr": "size(levelUp(x)) > 0 ? levelUp(x)[0].target : ''"
      },
      "levelUpNumber": {
        "params": {
          "x": "Incident"
        },
        "returns": "int",
        "expr": "size(levelUp(x)) > 0 ? levelUp(x)[0].level : 0"
      },
      "timerDef": {
        "params": {
          "id": "string"
        },
        "returns": "TimerDef",
        "expr": "timerDefs.filter(t, t.id == id)[0]"
      },
      "overrideKeys": {
        "params": {
          "o": "Override"
        },
        "returns": "int",
        "expr": "size(o.eventType) + size(o.priority) + size(o.sourceGroup) + size(o.scenario)",
        "$comment": "Сколько условий у строки overrides: чем больше, тем строка специфичнее"
      },
      "overrideRank": {
        "params": {
          "o": "Override"
        },
        "returns": "int",
        "expr": "overrideKeys(o) * 2 + size(o.scenario)",
        "$comment": "§4, правило 2. Старшинство строки уточнения: сначала число условий, при равном числе строка со сценарием старше (решение 2026-10-28)"
      },
      "overrideMatches": {
        "params": {
          "x": "Incident",
          "o": "Override"
        },
        "returns": "bool",
        "expr": "(size(o.eventType) == 0 || o.eventType[0] == x.eventType) && (size(o.priority) == 0 || o.priority[0] == x.priority) && (size(o.sourceGroup) == 0 || inSourceGroup(x, o.sourceGroup[0])) && (size(o.scenario) == 0 || o.scenario[0] == x.scenario)"
      },
      "overrideAllowed": {
        "params": {
          "t": "TimerDef",
          "o": "Override"
        },
        "returns": "bool",
        "expr": "(size(o.eventType) == 0 || 'eventType' in t.overridesBy) && (size(o.priority) == 0 || 'priority' in t.overridesBy) && (size(o.sourceGroup) == 0 || 'sourceGroup' in t.overridesBy) && (size(o.scenario) == 0 || 'scenario' in t.overridesBy)",
        "$comment": "§4, правило 2. Строка уточнения учитывается, только если все её признаки — из overridesBy таймера (ARCH-11)"
      },
      "norm": {
        "params": {
          "x": "Incident",
          "t": "TimerDef"
        },
        "returns": "int",
        "expr": "cel.bind(ms, t.overrides.filter(o, overrideAllowed(t, o) && overrideMatches(x, o)), size(ms) > 0 ? ms.filter(o, ms.all(k, overrideRank(k) <= overrideRank(o)))[0].sec : (x.priority in t.byPriority ? t.byPriority[x.priority] : t.defaultSec))",
        "$comment": "§4, правило 2. Норматив, с: самая специфичная строка overrides (больше условий; при равном числе — со сценарием; при равных и этом — первая), иначе byPriority, иначе defaultSec"
      },
      "holdSec": {
        "params": {
          "x": "Incident"
        },
        "returns": "int",
        "expr": "cel.bind(rs, holdReasons.filter(r, r.id == x.holdReasonId), size(rs) == 0 ? -1 : rs[0].deadlineFromIdle ? (session.idleReleaseSec > session.idleHoldSec ? session.idleReleaseSec - session.idleHoldSec : 0) : size(rs[0].maxMinutes) > 0 ? rs[0].maxMinutes[0] * 60 : -1)",
        "$comment": "§4. Срок удержания, с — по причине (secFrom таймера hold). У причины с deadlineFromIdle («Нет связи») — порог возврата в очередь минус порог удержания, не меньше 0: срок причины и возврат по молчанию совпадают при любых порогах (RULE-118, RULE-129, RULE-132). Причины нет — -1, срок не ставится. Срок у причины обязателен, кроме deadlineFromIdle (§4, правило 7; RULE-135, check_machine.py): ветка «maxMinutes пуст» — подстраховка"
      },
      "levelNorm": {
        "params": {
          "x": "Incident"
        },
        "returns": "int",
        "expr": "x.escalationLevel > 0 && size(escalation.levels) > 0 ? cel.bind(ls, escalation.levels.filter(l, l.level == x.escalationLevel), size(ls) > 0 ? ls[0].reactionSec : escalation.levels[size(escalation.levels) - 1].reactionSec) : norm(x, timerDef('reaction'))",
        "$comment": "§8.3. Норматив реакции уровня автоэскалации: уровня нет — последний; уровень 0 — обычный норматив (RULE-76)"
      },
      "timerSec": {
        "params": {
          "x": "Incident",
          "id": "string",
          "mode": "string"
        },
        "returns": "int",
        "expr": "timerDef(id).secFrom != '' ? holdSec(x) : mode == 'byEscalationLevel' ? levelNorm(x) : norm(x, timerDef(id))",
        "$comment": "§4. Длительность таймера, с: из справочника (secFrom), по уровню эскалации или по нормативам"
      },
      "leftOf": {
        "params": {
          "x": "Incident",
          "id": "string",
          "now": "int"
        },
        "returns": "int",
        "expr": "cel.bind(t, x.timers[id], t.due != 0 ? (t.due - now > 0 ? t.due - now : 0) : (t.paused ? t.left : -1))",
        "$comment": "Остаток таймера, мс: идёт — до дедлайна, на паузе — остаток, не запускался — -1"
      },
      "spent": {
        "params": {
          "x": "Incident",
          "id": "string",
          "now": "int"
        },
        "returns": "bool",
        "expr": "leftOf(x, id, now) == 0 && x.timers[id].fired != 0",
        "$comment": "RULE-50. Норматив нарушен и отработан: остатка нет, дедлайн сработал"
      },
      "inGroupAt": {
        "params": {
          "e": "Incident",
          "p": "Incident",
          "at": "int"
        },
        "returns": "bool",
        "expr": "(e.linkedTo == p.id && !isDone(e) && e.linkedAt <= at) || (e.leftGroup.primaryId == p.id && e.leftGroup.linkedAt <= at && e.leftGroup.at >= at)",
        "$comment": "§11.4, BUG-73, BUG-75. Был в группе основного p в момент at: открытый привязанный, присоединённый не позже, или вышедший не раньше"
      },
      "conditionEventTypeFits": {
        "params": {
          "c": "Condition",
          "e": "Event"
        },
        "returns": "bool",
        "expr": "size(c.eventType) == 0 || c.eventType[0] == e.eventType",
        "$comment": "§14.5. Поле «тип события» условия подошло событию: не задано или совпало. Одно из четырёх полей conditionMatches; по ним же объяснение отбора называет поле, на котором условие отпало (§12.5)"
      },
      "conditionDeviceFits": {
        "params": {
          "c": "Condition",
          "e": "Event"
        },
        "returns": "bool",
        "expr": "size(c.device) == 0 || c.device[0] == e.device",
        "$comment": "§14.5. Поле «устройство» условия подошло событию: не задано или совпало"
      },
      "conditionDeviceTypeFits": {
        "params": {
          "c": "Condition",
          "e": "Event"
        },
        "returns": "bool",
        "expr": "size(c.deviceType) == 0 || c.deviceType[0] == e.deviceType",
        "$comment": "§14.5. Поле «тип устройства» условия подошло событию: не задано или совпало"
      },
      "conditionGroupFits": {
        "params": {
          "c": "Condition",
          "e": "Event"
        },
        "returns": "bool",
        "expr": "size(c.group) == 0 || deviceInGroup(e.device, c.group[0])",
        "$comment": "§14.5. Поле «группа» условия подошло событию: не задано или устройство-источник в группе или во вложенной"
      },
      "conditionMatches": {
        "params": {
          "c": "Condition",
          "e": "Event"
        },
        "returns": "bool",
        "expr": "conditionEventTypeFits(c, e) && conditionDeviceFits(c, e) && conditionDeviceTypeFits(c, e) && conditionGroupFits(c, e)",
        "$comment": "§14.5, ARCH-15. Условие правила подошло событию: каждое заданное поле совпало (поля условия соединены «и»); группа — устройство-источник в ней или во вложенной. Поля — определения conditionEventTypeFits, conditionDeviceFits, conditionDeviceTypeFits, conditionGroupFits"
      },
      "conditionRank": {
        "params": {
          "c": "Condition"
        },
        "returns": "int",
        "expr": "size(c.device) > 0 ? 3000 : size(c.deviceType) > 0 ? 2000 : size(c.group) > 0 ? 1000 + groupDepth(c.group[0]) : 0",
        "$comment": "§14.5, ARCH-15. Точность условия — по самому точному его полю: устройство 3000, тип устройства 2000, группа 1000 плюс глубина группы в дереве; только тип события — 0 (тип ранга не добавляет); такое условие — только у правил до решения 2026-11-12, новые требуют устройство или тип устройства вместе с типом события"
      },
      "ruleRank": {
        "params": {
          "r": "Rule",
          "e": "Event"
        },
        "returns": "int",
        "expr": "cel.bind(ks, r.conditions.filter(c, conditionMatches(c, e)).map(c, conditionRank(c)), size(ks) == 0 ? -1 : ks.filter(k, ks.all(j, j <= k))[0])",
        "$comment": "§14.5, ARCH-15. Точность правила для события — наибольшая из подошедших условий (условия соединены «или»); не подошло ни одно — -1"
      },
      "ruleMatches": {
        "params": {
          "r": "Rule",
          "e": "Event"
        },
        "returns": "bool",
        "expr": "r.active && size(r.scenarios) > 0 && r.conditions.exists(c, conditionMatches(c, e))",
        "$comment": "§14.5, ARCH-15, ТЗ-2а. Правило подошло событию: оно включено (active), у него есть сценарий и подошло хоть одно условие. Выключенное правило и правило без сценария в выборе не участвуют: в ранжировании их нет, перекрыть включённое они не могут; в объяснении отбора выключенное — вердикт disabled (§12.5): disabled ⇔ !r.active. Rule.active — поле правила; у правила без поля (сохранено до ТЗ-2а) адаптер подставляет true"
      },
      "ruleBeats": {
        "params": {
          "a": "Rule",
          "b": "Rule",
          "e": "Event"
        },
        "returns": "bool",
        "expr": "cel.bind(ra, ruleRank(a, e), cel.bind(rb, ruleRank(b, e), ra > rb || (ra == rb && (a.priority > b.priority || (a.priority == b.priority && a.createdAt < b.createdAt)))))",
        "$comment": "§14.5, ARCH-15 (решение пользователя 2026-10-28). Правило a старше b для события — строго: точнее условие; при равной точности — выше приоритет; при равном приоритете — раньше создано. Полное равенство — ни одно не старше: решает порядок списка правил, а он задан intake.ruleOrder (по guid), не порядком строк в базе"
      },
      "windowCovers": {
        "params": {
          "w": "MaintenanceWindow",
          "e": "Event"
        },
        "returns": "bool",
        "expr": "w.from <= e.at && e.at < w.to && (size(w.device) > 0 ? w.device[0] == e.device : size(w.group) > 0 && deviceInGroup(e.device, w.group[0]))",
        "$comment": "§14.12, ТЗ-21. Интервал окна работ накрывает событие: время события в полуинтервале [from, to) — ровно в конец уже вне окна — и устройство-источник — устройство окна или в группе окна, в том числе во вложенной. w — один интервал: повтор окна сервер разворачивает в интервалы сам (правило — §14.12), машина получает уже развёрнутые"
      },
      "windowsAfterWinners": {
        "params": {
          "winners": "int",
          "ws": "list<MaintenanceWindow>",
          "e": "Event"
        },
        "returns": "list<MaintenanceWindow>",
        "expr": "winners > 0 ? windowsFor(ws, e) : []",
        "$comment": "§14.5 п. 6, §14.12, ТЗ-21. Окна проверяются только после выбора правил: winners — сколько инцидентов дали бы правила-победители (после ключа уникальности). Нет победителя — окна нет: событие остаётся «не сработало»"
      },
      "maintenanceOutcome": {
        "params": {
          "winners": "int",
          "ws": "list<MaintenanceWindow>",
          "e": "Event"
        },
        "returns": "string",
        "expr": "size(windowsAfterWinners(winners, ws, e)) > 0 ? maintenance.mode : ''",
        "$comment": "§14.12, ТЗ-21. Итог окна для события: режим maintenance.mode (suppress — инцидентов нет, mark — с окном и низшим приоритетом) или '' — окно не действует. Окно итога — первое из windowsAfterWinners. Итог и окно сервер сохраняет с событием при приёме: объяснение отбора отдаёт их, а не пересчитывает по текущим окнам"
      },
      "windowsRunning": {
        "params": {
          "ws": "list<MaintenanceWindow>",
          "at": "int"
        },
        "returns": "list<MaintenanceWindow>",
        "expr": "ws.filter(w, w.from <= at && at < w.to)",
        "$comment": "§14.12, §19.1, ТЗ-21 (решение 2026-11-15). Интервалы окон работ, идущие в момент at: тот же полуинтервал [from, to), что у windowCovers, без устройства. По нему сервер отбирает окна для полосы «Идут плановые работы» и значка в дереве групп (GET /operator/maintenance-windows/current) — из интервалов, видимых оператору по его доступу (§5)"
      },
      "windowsFor": {
        "params": {
          "ws": "list<MaintenanceWindow>",
          "e": "Event"
        },
        "returns": "list<MaintenanceWindow>",
        "expr": "ws.filter(w, windowCovers(w, e))",
        "$comment": "§14.12, ТЗ-21. Интервалы окон работ, накрывающие событие; первое по порядку списка (по началу, при равенстве — по id окна) — окно, на которое ссылается итог. Пусто — окна нет"
      },
      "ruleFor": {
        "params": {
          "rules": "list<Rule>",
          "e": "Event",
          "s": "string"
        },
        "returns": "list<Rule>",
        "expr": "cel.bind(ms, rules.filter(r, ruleMatches(r, e) && s in r.scenarios), ms.filter(r, !ms.exists(o, ruleBeats(o, r, e))))",
        "$comment": "§14.5, ARCH-15. Правило-победитель сценария s для события: из подошедших правил с этим сценарием — те, кого не старше ни одно; сервер берёт первое по порядку списка — rules упорядочены по intake.ruleOrder. От него приоритет и ruleGuid инцидента"
      }
    }
  },
  "intake": {
    "$comment": "§14.5, ARCH-15. Как событие становится инцидентами; исполняет сервер, смысл — определения машины, имена — отсюда. 1) Событие с тем же guid уже есть — ничего не создаётся, ответ — прежние инциденты. 2) Подошедшие правила — match (правило без сценария не подходит). 3) Для каждого сценария подошедших правил — один инцидент; правило-победитель — первое из winner, от него приоритет и ruleGuid; сценарий — последняя версия. Ключ уникальности — uniqueKey, поля Incident, которые известны до создания: eventGuid, eventType, scenario; сейчас — событие + сценарий. На ключ — один инцидент: из тех, у кого ключ совпал, создаётся первый по порядку создания (п. 4), так исполняют и сервер, и модель Quint (PROC-93). 4) Все инциденты события и запись события — одной транзакцией, каждый — одним из переходов create (по ruleAddressing, $commentAddressing); порядок создания и номеров: чей победитель старше (ruleBeats) — раньше, сценарии одного правила — по порядку его списка; номер тревоги события — номер первого созданного. 5) Не подошло ни одно правило — инцидентов и номера тревоги нет, событие записано как обработанное. ruleOrder — поле Rule, по которому упорядочен список правил перед выбором (по возрастанию, guid — строкой в нижнем регистре): им решается полное равенство в ruleBeats — и победитель, и порядок создания. Порядок строк в базе не задан, поэтому список упорядочивается явно; в CEL это не выражение — строки в Quint только сравниваются на равенство.",
    "uniqueKey": [
      "eventGuid",
      "scenario"
    ],
    "ruleOrder": "guid",
    "windows": "windowsAfterWinners",
    "outcome": "maintenanceOutcome",
    "$commentWindows": "§14.5 п. 6, §14.12, ТЗ-21. Окна работ проверяются после выбора правил-победителей: событие без победителя остаётся «не сработало», окно о нём не говорит. Вход — интервалы окон организации на момент события (MaintenanceWindow): разовое окно — один интервал [начало, конец), повтор — интервалы дней повтора вокруг времени события, развёрнутые по часовому поясу окна (§14.12); досрочно завершённое — с концом в момент завершения. Event.at — время события, мс. Есть хоть один победитель и windows вернул непустой список — по maintenance.mode: suppress — инцидентов нет; mark — инциденты с maintenanceWindowId первого окна и низшим приоритетом справочника. Окно другой организации во вход не попадает. Определения: windows — windowsAfterWinners(winners, ws, e): winners — число инцидентов, которые дали бы победители; outcome — maintenanceOutcome(winners, ws, e): режим или пусто. Итог (режим и id окна) сохраняется с событием при приёме; повтор события идёт в прежние инциденты до окон (п. 1).",
    "match": "ruleMatches",
    "winner": "ruleFor",
    "create": [
      "create",
      "create_to_group",
      "rule_group_cannot_accept"
    ],
    "$commentAddressing": "§8.1, §14.5 п. 3–4, М1. Какой из переходов create выполняет инцидент, решает определение ruleAddressing: ровно у одного из них условие ruleAddressingIs выполнено. Сервер ставит инциденту ruleDutyGroup — дежурную группу его правила-победителя (поле правила, '' — нет группы); у соседей события она своя. При пустой группе — create, фактов мира не нужно (у правила без группы ни одного нового запроса, план 84). Группа задана — факты мира того же заказчика: isGroup(группа) — группа есть; members(группа) — её участники сейчас; agentState(участник) — состояние сессии (signedIn — не offline); can(участник, 'incident:accept') и access(участник, инцидент) — право и доступ к устройству-источнику по группам доступа (§5). Сессии участников сервер читает в транзакции приёма под FOR SHARE: выход участника ждёт её конца, и итог не устаревает до commit; блокировки — в порядке «сессии → счётчик номеров». Итог (group или queue) и название группы на момент приёма сохраняются с событием для «Почему?» (§12.5) и не пересчитываются; повтор события (п. 1) ничего не пересчитывает. В окне работ mark адресация действует, в suppress инцидентов нет и итога адресации нет. После появления новых переходов нет: группа, из которой все вышли, ждёт норматива реакции и автоэскалации (§9)."
  },
  "registries": {
    "$comment": "§14.8. Фиксированные реестры: продуктовая команда собирает схему из этих функций, разработчики расширяют сами реестры. Отмеченные extendsBaseRegistry добавлены при сборке по правилам v4 и позже сверх списка из §14.8 — их нужно реализовать.",
    "guards": [
      {
        "fn": "hasPermission",
        "errorCode": "PERMISSION_DENIED",
        "args": [
          "permissionKey"
        ],
        "argTypes": {
          "permissionKey": "string"
        },
        "expr": "can(me, permissionKey)",
        "failVars": {
          "p": "permissionKey"
        },
        "onFail": "hide",
        "failKeys": [
          "workflow.guard.no_permission"
        ]
      },
      {
        "fn": "hasScopedPermission",
        "errorCode": "PERMISSION_DENIED",
        "args": [
          "ownKey",
          "anyKey"
        ],
        "argTypes": {
          "ownKey": "string",
          "anyKey": "string"
        },
        "usage": {
          "scopeRule": "ScopeRule"
        },
        "expr": "can(me, scopeOwn(me, incident, scopeRule) ? ownKey : anyKey)",
        "failVars": {
          "p": "scopeOwn(me, incident, scopeRule) ? ownKey : anyKey"
        },
        "onFail": "hide",
        "failKeys": [
          "workflow.guard.no_permission"
        ],
        "extendsBaseRegistry": true,
        "$comment": "§5. Право с областью: ключ ownKey (<действие>:own), если выполнено хоть одно из scopeRule.own.anyOf (состояние или владение), иначе anyKey (<действие>:any). Сейчас — у «Передать»."
      },
      {
        "fn": "isOwner",
        "args": [],
        "argTypes": {},
        "expr": "incident.owner == me",
        "onFail": "hide",
        "failKeys": [
          "workflow.guard.not_owner"
        ]
      },
      {
        "fn": "isNotOwner",
        "args": [],
        "argTypes": {},
        "expr": "ownership(me, incident) != 'owner'",
        "onFail": "hide",
        "failKeys": [
          "workflow.guard.already_owner"
        ],
        "extendsBaseRegistry": true,
        "$comment": "§6.1. Инцидент смотрящему не «мой» (§2.4): «Перехватить» — не для своего. Ожидающий моего принятия — «мне адресован», а не «мой», даже если владельцем записан я."
      },
      {
        "fn": "isTarget",
        "args": [],
        "argTypes": {},
        "expr": "isTarget(me, incident)",
        "onFail": "hide",
        "failKeys": [
          "workflow.guard.not_target"
        ]
      },
      {
        "fn": "isNotTarget",
        "args": [],
        "argTypes": {},
        "expr": "ownership(me, incident) != 'target'",
        "onFail": "hide",
        "failKeys": [
          "workflow.guard.is_target"
        ],
        "extendsBaseRegistry": true,
        "$comment": "§6.1. Инцидент смотрящему не «мне адресован» (§2.4): переданное мне или моей группе принимают, а не перехватывают."
      },
      {
        "fn": "priorityChanged",
        "errorCode": "PRIORITY_UNCHANGED",
        "args": [],
        "argTypes": {},
        "expr": "form.priority == '' || priorityOf(form.priority) != incident.priority",
        "onFail": "disable",
        "failKeys": [
          "workflow.guard.priority_unchanged"
        ],
        "extendsBaseRegistry": true,
        "$comment": "§6.3, ТЗ-13. Новый уровень отличается от текущего: тот же — отказ без записи в журнал, а не «75 → 75». До заполнения формы условие выполнено."
      },
      {
        "fn": "commentWithinLength",
        "errorCode": "COMMENT_TOO_LONG",
        "args": [],
        "argTypes": {},
        "expr": "size(form.comment) <= limits.commentMaxLength",
        "failVars": {
          "n": "limits.commentMaxLength"
        },
        "onFail": "disable",
        "failKeys": [
          "workflow.guard.comment_too_long"
        ],
        "extendsBaseRegistry": true,
        "$comment": "§6.3, ТЗ-18, 19. Текст комментария не длиннее limits.commentMaxLength символов (size() CEL — кодовые точки, не байты). До заполнения формы условие выполнено."
      },
      {
        "fn": "commentFilesWithinLimit",
        "errorCode": "ATTACHMENT_LIMIT",
        "args": [],
        "argTypes": {},
        "expr": "size(form.files) <= limits.commentMaxFiles",
        "failVars": {
          "n": "limits.commentMaxFiles"
        },
        "onFail": "disable",
        "failKeys": [
          "workflow.guard.attachment_limit"
        ],
        "extendsBaseRegistry": true,
        "$comment": "§6.3, ТЗ-18, 19. Файлов в одном комментарии не больше limits.commentMaxFiles."
      },
      {
        "fn": "commentFilesWithinSize",
        "errorCode": "ATTACHMENT_TOO_LARGE",
        "args": [],
        "argTypes": {},
        "expr": "form.files.all(f, f.size <= limits.attachmentMaxBytes)",
        "onFail": "disable",
        "failKeys": [
          "workflow.guard.attachment_too_large"
        ],
        "extendsBaseRegistry": true,
        "$comment": "§6.3, §14.11. Каждый файл не больше limits.attachmentMaxBytes байт."
      },
      {
        "fn": "commentFilesAllowedType",
        "errorCode": "ATTACHMENT_TYPE",
        "args": [],
        "argTypes": {},
        "expr": "form.files.all(f, f.mime in limits.attachmentTypes)",
        "onFail": "disable",
        "failKeys": [
          "workflow.guard.attachment_type"
        ],
        "extendsBaseRegistry": true,
        "$comment": "§6.3, §14.11. Тип каждого файла — из limits.attachmentTypes."
      },
      {
        "fn": "targetIsNotSelf",
        "errorCode": "TRANSFER_TO_SELF_FORBIDDEN",
        "args": [],
        "argTypes": {},
        "expr": "!isSelf(me, form.targetId)",
        "onFail": "disable",
        "failKeys": [
          "workflow.guard.transfer_to_self"
        ],
        "extendsBaseRegistry": true,
        "$comment": "§10.1. Адресат из формы — не сам смотрящий и не его дежурная группа. До заполнения формы условие выполнено."
      },
      {
        "fn": "targetCanAccept",
        "errorCode": "TARGET_CANNOT_ACCEPT",
        "args": [],
        "argTypes": {},
        "expr": "form.targetId == '' || canAccept(form.targetId, incident, '')",
        "onFail": "disable",
        "failKeys": [
          "workflow.guard.target_cannot_accept"
        ],
        "extendsBaseRegistry": true,
        "$comment": "§8.1. Адресат из формы может принять: у человека — право incident:accept и доступ к объекту, у дежурной группы — хотя бы один участник с тем и другим."
      },
      {
        "fn": "targetHasAccess",
        "errorCode": "TARGET_NO_ACCESS",
        "args": [],
        "argTypes": {},
        "expr": "form.targetId == '' || hasAccess(form.targetId, incident)",
        "onFail": "disable",
        "failKeys": [
          "workflow.guard.target_no_access"
        ],
        "extendsBaseRegistry": true,
        "$comment": "§8.1. Адресату из формы доступно устройство-источник инцидента: человеку — по группам доступа его ролей, дежурной группе — хотя бы одному участнику (§5)."
      },
      {
        "fn": "agentReady",
        "errorCode": "AGENT_NOT_READY",
        "args": [],
        "argTypes": {},
        "expr": "!session.states.exists(s, s.id == agentState(me) && s.readOnly)",
        "failKey": "session.states.filter(s, s.id == agentState(me))[0].readOnlyReasonKey",
        "onFail": "disable",
        "failFrom": "session.states[].readOnlyReason"
      },
      {
        "fn": "agentStateIs",
        "args": [
          "stateId"
        ],
        "argTypes": {
          "stateId": "string"
        },
        "expr": "agentState(me) == stateId",
        "onFail": "disable",
        "failKeys": [
          "workflow.guard.agent_state"
        ],
        "extendsBaseRegistry": true,
        "$comment": "§10.4, §12.1. Состояние оператора равно аргументу. У системных переходов со scope — состояние того оператора, чьи инциденты проверяются."
      },
      {
        "fn": "agentIdleFor",
        "args": [
          "seconds"
        ],
        "argTypes": {
          "seconds": "setting"
        },
        "expr": "idleSec(me) >= seconds",
        "onFail": "disable",
        "failKeys": [
          "workflow.guard.agent_online"
        ],
        "extendsBaseRegistry": true,
        "$comment": "§12.3. Сессия оператора не присылает признак активности не меньше заданного; аргумент — путь к настройке в секундах."
      },
      {
        "fn": "addresseeHasAccess",
        "args": [
          "expected"
        ],
        "argTypes": {
          "expected": "bool"
        },
        "expr": "addressee(incident) != '' && hasAccess(addressee(incident), incident) == expected",
        "failKey": "addressee(incident) == '' ? 'workflow.guard.no_addressee' : 'workflow.guard.addressee_access'",
        "onFail": "hide",
        "failKeys": [
          "workflow.guard.no_addressee",
          "workflow.guard.addressee_access"
        ],
        "extendsBaseRegistry": true,
        "$comment": "§5. Есть ли у владельца или адресата инцидента доступ к его объекту: человеку — по ролям, группе-адресату — хотя бы у одного участника. Инцидент без адресата условию false не отвечает."
      },
      {
        "fn": "addresseeCanAccept",
        "args": [
          "expected"
        ],
        "argTypes": {
          "expected": "bool"
        },
        "expr": "addressee(incident) != '' && canAccept(addressee(incident), incident, '') == expected",
        "failKey": "addressee(incident) == '' ? 'workflow.guard.no_addressee' : 'workflow.guard.addressee_can_accept'",
        "onFail": "hide",
        "failKeys": [
          "workflow.guard.no_addressee",
          "workflow.guard.addressee_can_accept"
        ],
        "extendsBaseRegistry": true,
        "$comment": "§8.1. Может ли владелец или адресат инцидента принять: право incident:accept и доступ к объекту; группе-адресату — хотя бы у одного участника и то, и другое. Инцидент без адресата условию false не отвечает."
      },
      {
        "fn": "ruleAddressingIs",
        "args": [
          "expected"
        ],
        "argTypes": {
          "expected": "string"
        },
        "expr": "ruleAddressing(incident) == expected",
        "onFail": "hide",
        "failKeys": [
          "workflow.guard.rule_addressing"
        ],
        "extendsBaseRegistry": true,
        "$comment": "§8.1, М1. Адресация появляющегося инцидента по дежурной группе правила (ruleAddressing) равна аргументу: none, group или queue. У каждого перехода появления (intake.create) — ровно одно такое условие."
      },
      {
        "fn": "ownerHasDutyGroup",
        "args": [
          "expected"
        ],
        "argTypes": {
          "expected": "bool"
        },
        "expr": "(incident.owner != '' && dutyGroupOf(incident.owner) != '') == expected",
        "onFail": "hide",
        "failKeys": [
          "workflow.guard.owner_duty_group"
        ],
        "extendsBaseRegistry": true,
        "$comment": "§8.1. Состоит ли владелец-человек в дежурной группе: true — да, false — нет. Его группа — определение dutyGroupOf."
      },
      {
        "fn": "withinActiveLimit",
        "errorCode": "LIMIT_EXCEEDED",
        "args": [],
        "argTypes": {},
        "expr": "limits.maxActive == 0 || countMine(me, 'in_progress', incident.id) < limits.maxActive",
        "failVars": {
          "n": "limits.maxActive",
          "id": "mineOf(me, 'in_progress', incident.id)[0].number"
        },
        "failKey": "can(me, 'incident:hold') && (limits.maxOnHold == 0 || countMine(me, 'on_hold', '') < limits.maxOnHold) ? 'workflow.guard.active_limit' : 'workflow.guard.active_limit_no_hold'",
        "onFail": "disable",
        "failKeys": [
          "workflow.guard.active_limit",
          "workflow.guard.active_limit_no_hold"
        ],
        "$comment": "§10.2. Сколько инцидентов уже в работе, не считая самого инцидента; привязанные инциденты объединённого в лимит не входят — у них нет владельца. Подсказка — по тому, что сейчас возможно: «отложите» — только если «Отложить» доступна, есть право и лимит отложенных не исчерпан (BUG-104)."
      },
      {
        "fn": "hasHoldReasons",
        "args": [],
        "argTypes": {},
        "expr": "holdReasons.exists(r, r.setBy != 'system')",
        "onFail": "hide",
        "failKeys": [
          "workflow.guard.no_hold_reasons"
        ],
        "extendsBaseRegistry": true,
        "$comment": "§4, решение 2026-11-15. В справочнике причин удержания есть причина оператора: срок удержания — от причины, без причин отложить нельзя. Пунктов в машине нет — их заводит администратор поста"
      },
      {
        "fn": "withinHoldLimit",
        "errorCode": "LIMIT_EXCEEDED",
        "args": [],
        "argTypes": {},
        "expr": "limits.maxOnHold == 0 || countMine(me, 'on_hold', incident.id) < limits.maxOnHold",
        "failVars": {
          "n": "limits.maxOnHold"
        },
        "onFail": "disable",
        "failKeys": [
          "workflow.guard.hold_limit"
        ],
        "extendsBaseRegistry": true,
        "$comment": "§10.2. Отложенных у оператора меньше limits.maxOnHold. Только у ручного «Отложить»."
      },
      {
        "fn": "closeCauseAllowed",
        "errorCode": "CLOSE_CAUSE_INVALID",
        "args": [],
        "argTypes": {},
        "expr": "form.resultId == '' || form.causeId == '' || !closeResults.exists(i, i.id == form.resultId && i.causeCatalog != '') || (causeOk(form.resultId, form.causeId) && (!causeCommentRequired(form.resultId, form.causeId) || form.comment != ''))",
        "failKey": "causeOk(form.resultId, form.causeId) ? 'workflow.guard.cause_comment_required' : 'workflow.guard.cause_required'",
        "onFail": "disable",
        "failKeys": [
          "workflow.guard.cause_required",
          "workflow.guard.cause_comment_required"
        ],
        "extendsBaseRegistry": true,
        "$comment": "§2.2, ТЗ-4. У результата со справочником причин (causeCatalog) причина — из его справочника: «Ложная тревога» без причины или с причиной сбоя не закрывается. Причина требует комментария (commentRequired, «Другое») — без комментария не закрыть. Без form.resultId — не проверяется: так решается, показывать ли кнопку. Пустая причина — тоже: её не даёт обязательное поле causeId (field_required)"
      },
      {
        "fn": "withinReopenWindow",
        "errorCode": "REOPEN_WINDOW_EXPIRED",
        "args": [],
        "argTypes": {},
        "expr": "now - incident.closedAt <= limits.reopenWindowMin * 60000",
        "failVars": {
          "n": "limits.reopenWindowMin"
        },
        "onFail": "hide",
        "failKeys": [
          "workflow.guard.reopen_window"
        ],
        "extendsBaseRegistry": true,
        "$comment": "§6.1, §10.1. С закрытия прошло не больше limits.reopenWindowMin минут."
      },
      {
        "fn": "requiredStepsFilled",
        "errorCode": "REQUIRED_STEPS_NOT_FILLED",
        "args": [
          "stepSetId"
        ],
        "argTypes": {
          "stepSetId": "string"
        },
        "expr": "stepsFilled(incident, stepSetId)",
        "onFail": "disable",
        "failKeys": [
          "workflow.guard.required_steps"
        ]
      },
      {
        "fn": "closeResultAllowed",
        "errorCodes": {
          "workflow.guard.required_steps": "REQUIRED_STEPS_NOT_FILLED"
        },
        "args": [],
        "argTypes": {},
        "expr": "cel.bind(os, closeOptions(me, incident, surface), form.resultId != '' ? os.exists(o, o.id == form.resultId && stepsOk(o, incident)) : os.exists(o, stepsOk(o, incident)))",
        "failKey": "cel.bind(os, closeOptions(me, incident, surface), form.resultId != '' ? (os.exists(o, o.id == form.resultId) ? 'workflow.guard.required_steps' : 'workflow.guard.result_unavailable') : (size(os) > 0 ? 'workflow.guard.required_steps' : 'workflow.guard.no_permission'))",
        "failVars": "form.resultId == '' && size(closeOptions(me, incident, surface)) == 0 ? {'p': 'incident:close'} : {}",
        "onFail": "hide",
        "failKeys": [
          "workflow.guard.result_unavailable",
          "workflow.guard.required_steps",
          "workflow.guard.no_permission"
        ],
        "extendsBaseRegistry": true,
        "$comment": "§2.2. Есть ли у результата право, подходит ли состояние и владение, заполнены ли шаги его набора. Без form.resultId — доступен ли хоть один результат: так решается, показывать ли кнопку."
      },
      {
        "fn": "timerExpired",
        "args": [
          "timerId"
        ],
        "argTypes": {
          "timerId": "string"
        },
        "expr": "cel.bind(t, incident.timers[timerId], t.due != 0 && t.due <= now && t.fired != t.due)",
        "onFail": "hide",
        "failKeys": [
          "workflow.guard.timer_not_expired"
        ],
        "$comment": "§14.3. Дедлайн наступил и ещё не сработал: каждый дедлайн срабатывает один раз, как у планировщика на сервере. Новый дедлайн того же таймера — новое срабатывание."
      },
      {
        "fn": "escalationTargetAvailable",
        "args": [
          "expected"
        ],
        "argTypes": {
          "expected": "bool"
        },
        "expr": "(size(nextLevels(incident)) > 0) == expected",
        "onFail": "hide",
        "failKeys": [
          "workflow.guard.no_escalation_level"
        ],
        "extendsBaseRegistry": true,
        "$comment": "§8.3. Есть ли следующий уровень эскалации не выше потолка, адресат которого может принять — право incident:accept и доступ к объекту, у группы — хотя бы один такой участник (§8.1, §8.3): true — есть, false — нет: инцидент никому не передаётся, записывается нарушение и уходит оповещение ответственному (escalation_ceiling, resolution_ceiling). Остальные уровни пропускаются, как и уровень, на котором принять может только тот, у кого инцидент уже есть: адресат уровня — текущий адресат инцидента или группа, где принять может только владелец инцидента (RULE-93, «Исключение владельца» §8.1). Найденный уровень — значения escalation.level.target и escalation.level.number в эффектах."
      },
      {
        "fn": "holdReasonNotIn",
        "args": [
          "reasonIds"
        ],
        "argTypes": {
          "reasonIds": "list<string>"
        },
        "expr": "!(incident.holdReasonId in reasonIds)",
        "onFail": "hide",
        "failKeys": [
          "workflow.guard.other_hold_reason"
        ],
        "extendsBaseRegistry": true,
        "$comment": "§4, правило 7 (RULE-106). Причина удержания не из списка: нарушение удержания — не за перерыв, перерыв по истечении срока уходит в очередь"
      },
      {
        "fn": "holdReasonIn",
        "args": [
          "reasonIds"
        ],
        "argTypes": {
          "reasonIds": "list<string>"
        },
        "expr": "incident.holdReasonId in reasonIds",
        "onFail": "hide",
        "failKeys": [
          "workflow.guard.other_hold_reason"
        ],
        "extendsBaseRegistry": true,
        "$comment": "§12.3. Причина удержания из списка: возврат в очередь по долгому молчанию касается только отложенных системой."
      },
      {
        "fn": "stateIs",
        "args": [
          "stateIds"
        ],
        "argTypes": {
          "stateIds": "list<string>"
        },
        "expr": "incident.state in stateIds",
        "onFail": "hide",
        "failKeys": [
          "workflow.guard.wrong_state"
        ],
        "extendsBaseRegistry": true,
        "$comment": "§6.3. Состояние инцидента из списка — для действий без смены состояния и настроек, где нет from[]."
      },
      {
        "fn": "settingEnabled",
        "args": [
          "settingKey"
        ],
        "argTypes": {
          "settingKey": "setting"
        },
        "expr": "settingKey == true",
        "onFail": "hide",
        "failKeys": [
          "workflow.guard.setting_off"
        ]
      },
      {
        "fn": "settingIs",
        "args": [
          "settingKey",
          "value"
        ],
        "argTypes": {
          "settingKey": "setting",
          "value": "dyn"
        },
        "expr": "settingKey == value",
        "onFail": "hide",
        "failKeys": [
          "workflow.guard.setting_other"
        ],
        "extendsBaseRegistry": true,
        "$comment": "Настройка схемы равна значению: например, escalation.onResolutionOverdue — alert или escalate (§9)."
      },
      {
        "fn": "isOwnerOrUnowned",
        "args": [],
        "argTypes": {},
        "expr": "incident.owner == me || unowned(incident)",
        "onFail": "disable",
        "failKeys": [
          "workflow.guard.not_owner"
        ],
        "extendsBaseRegistry": true,
        "$comment": "§11. Инцидент ничей (новый) или мой: объединять можно только такие"
      },
      {
        "fn": "mergePrimaryValid",
        "args": [],
        "argTypes": {},
        "expr": "cel.bind(ps, incidentById(form.primaryId), size(ps) > 0 && ps[0].id != incident.id && ps[0].linkedTo == '' && (ps[0].state == 'new' || (ps[0].state == 'in_progress' && ps[0].owner == me)))",
        "onFail": "disable",
        "failKeys": [
          "workflow.guard.merge_primary"
        ],
        "extendsBaseRegistry": true,
        "$comment": "§11. Основной (form.primaryId) — другой, открытый, не привязанный, виден оператору; новый или мой в работе"
      },
      {
        "fn": "sameScenarioAsPrimary",
        "args": [],
        "argTypes": {},
        "expr": "cel.bind(ps, incidentById(form.primaryId), size(ps) > 0 && ps[0].scenario == incident.scenario)",
        "onFail": "disable",
        "failKeys": [
          "workflow.guard.merge_scenario"
        ],
        "extendsBaseRegistry": true,
        "$comment": "§11. Сценарий тот же, что у основного (form.primaryId): как одно берутся только события одного сценария"
      },
      {
        "fn": "primaryEditable",
        "args": [],
        "argTypes": {},
        "expr": "cel.bind(ps, incidentById(incident.linkedTo), size(ps) > 0 && (ownership(me, ps[0]) == 'owner' || unowned(ps[0])))",
        "onFail": "disable",
        "failKeys": [
          "workflow.guard.primary_not_editable"
        ],
        "extendsBaseRegistry": true,
        "$comment": "§11.4. Отсоединять может тот, кто ведёт основной — он мой (§2.4), в работе или отложен, — или любой, пока основной новый. У основного «Ожидает принятия» — только после «Принять», одинаково для человека и группы (RULE-78)"
      },
      {
        "fn": "primaryClosed",
        "args": [],
        "argTypes": {},
        "expr": "cel.bind(ps, incidentById(incident.linkedTo), size(ps) > 0 && isDone(ps[0]))",
        "onFail": "hide",
        "failKeys": [
          "workflow.guard.primary_open"
        ],
        "extendsBaseRegistry": true,
        "$comment": "§11. Основной инцидент привязанного закрыт"
      },
      {
        "fn": "hasTransferTarget",
        "errorCode": "TARGET_CANNOT_ACCEPT",
        "args": [],
        "argTypes": {},
        "expr": "transferTargets().exists(t, offersTransferTo(me, t, incident) && linkedOf(incident.id).all(e, isDone(e) || hasAccess(t, e)))",
        "onFail": "disable",
        "failKeys": [
          "workflow.guard.no_transfer_target"
        ],
        "extendsBaseRegistry": true,
        "$comment": "§8.1 (BUG-85). Есть хоть один адресат — тот, кого форма «Передать» предложит доступным (optionExpr и enabledExpr поля targetId): иначе кнопка активна, а список пуст"
      },
      {
        "fn": "targetHasAccessToLinked",
        "errorCode": "TARGET_NO_ACCESS",
        "args": [],
        "argTypes": {},
        "expr": "form.targetId == '' || linkedOf(incident.id).all(e, isDone(e) || hasAccess(form.targetId, e))",
        "onFail": "disable",
        "failKeys": [
          "workflow.guard.target_no_access_linked"
        ],
        "extendsBaseRegistry": true,
        "$comment": "§11, §5. У адресата передачи (form.targetId) есть доступ к объектам всех привязанных инцидентов; до заполнения формы условие выполнено"
      },
      {
        "fn": "primaryAddresseeHasAccess",
        "args": [
          "expected"
        ],
        "argTypes": {
          "expected": "bool"
        },
        "expr": "cel.bind(ps, incidentById(incident.linkedTo), cel.bind(who, size(ps) > 0 && !isDone(ps[0]) ? addressee(ps[0]) : '', who != '' && hasAccess(who, incident) == expected))",
        "failKey": "cel.bind(ps, incidentById(incident.linkedTo), size(ps) > 0 && !isDone(ps[0]) && addressee(ps[0]) != '' ? 'workflow.guard.primary_addressee_access' : 'workflow.guard.no_addressee')",
        "onFail": "hide",
        "failKeys": [
          "workflow.guard.no_addressee",
          "workflow.guard.primary_addressee_access"
        ],
        "extendsBaseRegistry": true,
        "$comment": "§11.4, §5 (RULE-71). Есть ли у адресата основного доступ к объекту привязанного; группе хватает одного участника. Основной закрыт или без владельца и адресата — условие не выполнено при любом ожидании"
      }
    ],
    "effects": [
      {
        "fn": "setOwner",
        "kind": "transactional",
        "args": [
          "who"
        ],
        "argTypes": {
          "who": "expr<string>"
        },
        "do": [
          {
            "set": "incident.owner",
            "value": "who"
          }
        ]
      },
      {
        "fn": "setAssignmentGroup",
        "kind": "transactional",
        "args": [
          "group"
        ],
        "argTypes": {
          "group": "expr<string>"
        },
        "do": [
          {
            "set": "incident.assignmentGroup",
            "value": "group"
          },
          {
            "if": "group != ''",
            "then": [
              {
                "set": "incident.lastAssignedGroup",
                "value": "group"
              }
            ]
          }
        ],
        "$comment": "§8.1, §2.2 (решение 16 плана 90). Дежурная группа-адресат. Непустая группа пишется и в lastAssignedGroup — последнюю группу, которой адресовали инцидент: адресация из правила, передача группе, автоэскалация на группу, уход адресата в его группу. Очистка адреса ('') lastAssignedGroup не трогает: отклонившая группа — всё равно последняя, кому инцидент адресовали. По lastAssignedGroup первое принятие и закрытие без взятия ставят acceptedGroup"
      },
      {
        "fn": "setHoldReason",
        "kind": "transactional",
        "args": [
          "reason"
        ],
        "argTypes": {
          "reason": "expr<string>"
        },
        "do": [
          {
            "set": "incident.holdReasonId",
            "value": "reason"
          }
        ]
      },
      {
        "fn": "clearHoldReason",
        "kind": "transactional",
        "args": [],
        "argTypes": {},
        "do": [
          {
            "set": "incident.holdReasonId",
            "value": "''"
          }
        ]
      },
      {
        "fn": "startTimer",
        "kind": "transactional",
        "args": [
          "timerId",
          "mode",
          "ifStopped"
        ],
        "argTypes": {
          "timerId": "string",
          "mode": "string",
          "ifStopped": "bool"
        },
        "defaults": {
          "mode": "",
          "ifStopped": false
        },
        "do": [
          {
            "if": "ifStopped && incident.timers[timerId].due != 0",
            "then": [],
            "else": [
              {
                "if": "timerDef(timerId).startsOnce",
                "then": [
                  {
                    "call": "resumeTimer",
                    "args": {
                      "timerId": "timerId"
                    }
                  }
                ],
                "else": [
                  {
                    "if": "mode == 'continue' && incident.timers[timerId].paused",
                    "then": [
                      {
                        "set": "incident.timers[timerId].due",
                        "value": "now + incident.timers[timerId].left"
                      },
                      {
                        "set": "incident.timers[timerId].paused",
                        "value": "false"
                      },
                      {
                        "set": "incident.timers[timerId].left",
                        "value": "0"
                      }
                    ],
                    "else": [
                      {
                        "let": "sec",
                        "value": "timerSec(incident, timerId, mode == 'continue' ? '' : mode)"
                      },
                      {
                        "set": "incident.timers[timerId].due",
                        "value": "sec < 0 ? 0 : now + sec * 1000"
                      },
                      {
                        "set": "incident.timers[timerId].since",
                        "value": "now"
                      },
                      {
                        "set": "incident.timers[timerId].paused",
                        "value": "false"
                      },
                      {
                        "set": "incident.timers[timerId].left",
                        "value": "0"
                      }
                    ]
                  }
                ]
              }
            ]
          }
        ],
        "$comment": "§14.8. Запускает таймер с полного норматива (mode: '' — норматив, byEscalationLevel — норматив уровня эскалации; continue — с остатка, запомненного при остановке, а остатка нет — с полного норматива: «Вернуть в очередь» продолжает реакцию, RULE-104). ifStopped = true — только если таймер не идёт: идущий продолжается (RULE-76, «Передать» — реакция из «Новое» и «Ожидает принятия» не начинается заново)."
      },
      {
        "fn": "stopTimer",
        "kind": "transactional",
        "args": [
          "timerId",
          "forget"
        ],
        "argTypes": {
          "timerId": "string",
          "forget": "bool"
        },
        "defaults": {
          "forget": false
        },
        "do": [
          {
            "if": "timerDef(timerId).startsOnce",
            "then": [
              {
                "call": "pauseTimer",
                "args": {
                  "timerId": "timerId"
                }
              }
            ],
            "else": [
              {
                "if": "forget",
                "then": [
                  {
                    "set": "incident.timers[timerId].left",
                    "value": "0"
                  },
                  {
                    "set": "incident.timers[timerId].paused",
                    "value": "false"
                  },
                  {
                    "set": "incident.timers[timerId].due",
                    "value": "0"
                  },
                  {
                    "set": "incident.timers[timerId].since",
                    "value": "0"
                  }
                ],
                "else": [
                  {
                    "if": "incident.timers[timerId].due == 0",
                    "then": [],
                    "else": [
                      {
                        "let": "keep",
                        "value": "timerDef(timerId).keepsLeft && incident.timers[timerId].due != 0 && incident.timers[timerId].fired != incident.timers[timerId].due && incident.timers[timerId].due > now"
                      },
                      {
                        "set": "incident.timers[timerId].left",
                        "value": "keep ? incident.timers[timerId].due - now : 0"
                      },
                      {
                        "set": "incident.timers[timerId].paused",
                        "value": "keep"
                      },
                      {
                        "set": "incident.timers[timerId].due",
                        "value": "0"
                      },
                      {
                        "set": "incident.timers[timerId].since",
                        "value": "0"
                      }
                    ]
                  }
                ]
              }
            ]
          }
        ],
        "$comment": "§14.8. Останавливает таймер; у таймера с keepsLeft остаток до ещё не наступившего срока запоминается (paused, left) — с него startTimer(continue) продолжает реакцию после «Вернуть в очередь», выхода и «Отсоединить», время в работе не считается, а остаток не растёт (RULE-104, RULE-121, RULE-128). Таймер уже стоит — остаток не трогается: «Перехватить» его не стирает (RULE-120). forget = true — остаток забывается: «Закрыть» и «Переоткрыть» (RULE-120)"
      },
      {
        "fn": "pauseTimer",
        "kind": "transactional",
        "args": [
          "timerId"
        ],
        "argTypes": {
          "timerId": "string"
        },
        "do": [
          {
            "if": "!timerDef(timerId).pausable",
            "then": [
              {
                "set": "incident.timers[timerId].due",
                "value": "0"
              },
              {
                "set": "incident.timers[timerId].since",
                "value": "0"
              }
            ],
            "else": [
              {
                "if": "incident.timers[timerId].due != 0",
                "then": [
                  {
                    "set": "incident.timers[timerId].left",
                    "value": "incident.timers[timerId].due - now > 0 ? incident.timers[timerId].due - now : 0"
                  },
                  {
                    "set": "incident.timers[timerId].paused",
                    "value": "true"
                  },
                  {
                    "set": "incident.timers[timerId].due",
                    "value": "0"
                  }
                ]
              }
            ]
          }
        ]
      },
      {
        "fn": "restartTimer",
        "kind": "transactional",
        "args": [
          "timerId",
          "sec"
        ],
        "argTypes": {
          "timerId": "string",
          "sec": "expr<int>"
        },
        "do": [
          {
            "set": "incident.timers[timerId].due",
            "value": "now + (sec > 0 ? sec : norm(incident, timerDef(timerId))) * 1000"
          },
          {
            "set": "incident.timers[timerId].paused",
            "value": "false"
          },
          {
            "set": "incident.timers[timerId].left",
            "value": "0"
          }
        ],
        "extendsBaseRegistry": true,
        "$comment": "§4, правило 6 (RULE-11). Запускает таймер заново, без остатка. Второй аргумент — длительность, с, выражением (limits.reopenResolutionSec); 0 — обычный норматив по §4. Переоткрытие запускает так норматив закрытия."
      },
      {
        "fn": "recordBreach",
        "kind": "transactional",
        "args": [
          "kind",
          "groupLogKey"
        ],
        "argTypes": {
          "kind": "string",
          "groupLogKey": "string"
        },
        "do": [
          {
            "let": "breach",
            "value": "{'kind': kind, 'at': deadline, 'owner': addressee(before)}"
          },
          {
            "append": "incident.breaches",
            "value": "breach"
          },
          {
            "set": "incident.slaBreached",
            "value": "true"
          },
          {
            "forEach": "e",
            "in": "groupMembersAt(incident, deadline)",
            "do": [
              {
                "append": "e.breaches",
                "value": "breach"
              },
              {
                "set": "e.slaBreached",
                "value": "true"
              },
              {
                "world": "log",
                "args": {
                  "incident": "e",
                  "key": "groupLogKey",
                  "actor": "'dispatcher'",
                  "vars": "{'primaryNumber': incident.number, 'timer': [timerDef(kind).labelKey]}"
                }
              },
              {
                "world": "touch",
                "args": {
                  "incident": "e"
                }
              }
            ]
          }
        ],
        "extendsBaseRegistry": true,
        "$comment": "§2.2 (RULE-12). Дописывает в breaches запись: вид нарушения (reaction / resolution / hold), когда, чей — владелец в этот момент. У основного — и каждому, кто был привязан к нему в момент нарушения, та же запись: у группы один срок (§11.4). Отсоединённому после срока, пока нарушение не записано (окно manualWinsOverTimer), — тоже, присоединённому после срока — нет. Второй аргумент — запись в журнал каждого, кому нарушение записано так ({primaryNumber}, {timer}) (RULE-98). sla_breached — есть хоть одна запись. Записи не стираются, в том числе при переоткрытии."
      },
      {
        "fn": "resumeTimer",
        "kind": "transactional",
        "args": [
          "timerId"
        ],
        "argTypes": {
          "timerId": "string"
        },
        "do": [
          {
            "if": "!timerDef(timerId).pausable",
            "then": [
              {
                "let": "sec",
                "value": "timerSec(incident, timerId, '')"
              },
              {
                "set": "incident.timers[timerId].due",
                "value": "sec < 0 ? 0 : now + sec * 1000"
              },
              {
                "set": "incident.timers[timerId].since",
                "value": "now"
              }
            ],
            "else": [
              {
                "if": "incident.timers[timerId].due == 0",
                "then": [
                  {
                    "let": "left",
                    "value": "incident.timers[timerId].paused ? incident.timers[timerId].left : timerSec(incident, timerId, '') * 1000"
                  },
                  {
                    "set": "incident.timers[timerId].due",
                    "value": "left == 0 && incident.timers[timerId].fired != 0 ? incident.timers[timerId].fired : now + left"
                  },
                  {
                    "set": "incident.timers[timerId].paused",
                    "value": "false"
                  },
                  {
                    "set": "incident.timers[timerId].left",
                    "value": "0"
                  }
                ]
              }
            ]
          }
        ],
        "$comment": "§14.8. Продолжает таймер с остатка; ещё не запускавшийся — запускает с полного норматива. Поэтому claim, accept, resume и takeover используют один эффект; reopen — restartTimer."
      },
      {
        "fn": "increment",
        "kind": "transactional",
        "args": [
          "field"
        ],
        "argTypes": {
          "field": "string"
        },
        "do": [
          {
            "set": "incident.${field}",
            "value": "incident.${field} + 1"
          }
        ]
      },
      {
        "fn": "setFlag",
        "kind": "transactional",
        "args": [
          "field",
          "value"
        ],
        "argTypes": {
          "field": "string",
          "value": "expr<dyn>"
        },
        "do": [
          {
            "set": "incident.${field}",
            "value": "value"
          }
        ]
      },
      {
        "fn": "appendLog",
        "kind": "transactional",
        "args": [
          "key"
        ],
        "argTypes": {
          "key": "string"
        },
        "do": [
          {
            "world": "log",
            "args": {
              "incident": "incident",
              "key": "key"
            }
          }
        ]
      },
      {
        "fn": "renormTimer",
        "kind": "transactional",
        "args": [
          "timerId",
          "mode"
        ],
        "argTypes": {
          "timerId": "string",
          "mode": "string"
        },
        "do": [
          {
            "let": "t",
            "value": "incident.timers[timerId]"
          },
          {
            "let": "raw",
            "value": "(timerSec(incident, timerId, mode) - timerSec(before, timerId, mode)) * 1000"
          },
          {
            "let": "delta",
            "value": "raw > 0 && linkedOf(incident.id).exists(m, m.state == 'linked') ? 0 : raw"
          },
          {
            "if": "t.due != 0 && t.due > now && t.fired != t.due",
            "then": [
              {
                "set": "incident.timers[timerId].due",
                "value": "t.due + delta > now ? t.due + delta : now"
              }
            ],
            "else": [
              {
                "if": "timerDef(timerId).pausable && t.due == 0 && t.paused && t.left > 0",
                "then": [
                  {
                    "set": "incident.timers[timerId].left",
                    "value": "t.left + delta > 0 ? t.left + delta : 1"
                  }
                ]
              }
            ]
          }
        ],
        "extendsBaseRegistry": true,
        "$comment": "§4, правило 8, §11.4, ТЗ-13. У основного с привязанными срок группы не продлевается: сдвиг только назад (min(пересчитанный, прежний), у остатка на паузе — так же): прежний срок уже учитывает паузы группы и самого строгого участника. После смены приоритета (before — прежний уровень): ненаступивший срок сдвигается на разницу нормативов нового и прежнего уровня — то же, что срок от прежней точки отсчёта по новому нормативу. Идёт — сдвигается дедлайн (прошёл по новому нормативу — наступает сейчас); на паузе у приостанавливаемого (resolution) — остаток; по новому нормативу срок прошёл — остаток 1 мс: наступит сразу после возобновления (остаток 0 без срабатывания — запрещённое состояние, инвариант dueNotPausedUnprocessed модели). Наступивший, нарушенный и выполненный (остановленная реакция с остатком у взятого) не меняются. mode — как у timerSec: byEscalationLevel у реакции, у эскалированного норматив уровня от приоритета не зависит; у таймера со сроком из справочника (hold) разница 0"
      },
      {
        "fn": "appendPriorityLog",
        "kind": "transactional",
        "args": [
          "key"
        ],
        "argTypes": {
          "key": "string"
        },
        "do": [
          {
            "world": "log",
            "args": {
              "incident": "incident",
              "key": "key",
              "vars": "{'from': before.priority, 'to': incident.priority, 'comment': form.comment}"
            }
          }
        ],
        "extendsBaseRegistry": true,
        "$comment": "§6.3, §12.4, ТЗ-13. Запись смены приоритета: было → стало (числа уровней), причина; кто — автор записи"
      },
      {
        "fn": "appendComment",
        "kind": "transactional",
        "args": [
          "key"
        ],
        "argTypes": {
          "key": "string"
        },
        "do": [
          {
            "world": "log",
            "args": {
              "incident": "incident",
              "key": "key",
              "vars": "{'comment': form.comment, 'files': size(form.files)}",
              "attachments": "form.files"
            }
          }
        ],
        "extendsBaseRegistry": true,
        "$comment": "§6.3, §12.4, ТЗ-18, 19. Запись комментария в журнал: подстановки — текст и число файлов, сами файлы — вложениями записи (JournalEntry.attachments). Запись неизменяема."
      },
      {
        "fn": "returnToQueue",
        "kind": "transactional",
        "args": [],
        "argTypes": {},
        "do": []
      },
      {
        "fn": "evictOpenCard",
        "kind": "transactional",
        "args": [
          "who"
        ],
        "argTypes": {
          "who": "string"
        },
        "do": [
          {
            "world": "evict",
            "args": {
              "incident": "incident",
              "who": "who == 'owner' ? incident.owner : before.owner"
            }
          }
        ],
        "$comment": "§9, §14.8. Открытая у человека карточка переходит в режим просмотра с уведомлением (incident.card_evicted в потоке); карточка не закрывается."
      },
      {
        "fn": "setCursor",
        "kind": "transactional",
        "args": [
          "mode"
        ],
        "argTypes": {
          "mode": "string"
        },
        "do": [
          {
            "world": "setCursor",
            "args": {
              "incident": "incident"
            }
          }
        ],
        "extendsBaseRegistry": true,
        "$comment": "§14.5. Курсор сценария — на первый незаполненный шаг (firstOpenStep): текущий шаг прохождения, у завершённого — последний шаг пути. Считает машина сценариев. У «Взять», «Принять», «Возобновить», «Перехватить», «Переоткрыть»."
      },
      {
        "fn": "setLinkedTo",
        "kind": "transactional",
        "args": [
          "primary"
        ],
        "argTypes": {
          "primary": "expr<string>"
        },
        "do": [
          {
            "set": "incident.linkedTo",
            "value": "primary"
          },
          {
            "set": "incident.linkedAt",
            "value": "now"
          }
        ],
        "extendsBaseRegistry": true,
        "$comment": "§11. linked_to — основной инцидент (form.primaryId), linked_at — момент привязки: нарушение группы получают те, кто был в группе в момент срока (§11.4, BUG-73)"
      },
      {
        "fn": "clearLink",
        "kind": "transactional",
        "args": [
          "ownLogKey",
          "primaryLogKey"
        ],
        "argTypes": {
          "ownLogKey": "string",
          "primaryLogKey": "string"
        },
        "defaults": {
          "ownLogKey": "",
          "primaryLogKey": ""
        },
        "do": [
          {
            "if": "incident.linkedTo != ''",
            "then": [
              {
                "let": "ps",
                "value": "incidentById(incident.linkedTo)"
              },
              {
                "set": "incident.leftGroup",
                "value": "{'primaryId': incident.linkedTo, 'linkedAt': incident.linkedAt, 'at': now}"
              },
              {
                "set": "incident.linkedTo",
                "value": "''"
              },
              {
                "set": "incident.linkedAt",
                "value": "0"
              },
              {
                "if": "size(ps) > 0 && ownLogKey != ''",
                "then": [
                  {
                    "world": "log",
                    "args": {
                      "incident": "incident",
                      "key": "ownLogKey",
                      "vars": "{'primaryNumber': ps[0].number}"
                    }
                  }
                ]
              },
              {
                "if": "primaryLogKey != ''",
                "then": [
                  {
                    "forEach": "p",
                    "in": "ps",
                    "do": [
                      {
                        "world": "log",
                        "args": {
                          "incident": "p",
                          "key": "primaryLogKey",
                          "vars": "{'number': incident.number}"
                        }
                      }
                    ]
                  }
                ]
              }
            ],
            "else": [
              {
                "set": "incident.linkedTo",
                "value": "''"
              },
              {
                "set": "incident.linkedAt",
                "value": "0"
              }
            ]
          }
        ],
        "extendsBaseRegistry": true,
        "$comment": "§11. Связь с основным снимается; если была — запоминается left_group: основной, linked_at, момент выхода — нарушение по сроку, прошедшему до выхода, достаётся и ему (§11.4, BUG-73). С шаблонами [событию, основному] — если связь была, запись в журнал события и основного: переоткрытое событие, закрытое вместе с основным, работает само по себе (BUG-42)"
      },
      {
        "fn": "copyAnswersToPrimary",
        "kind": "transactional",
        "args": [
          "logKey"
        ],
        "argTypes": {
          "logKey": "string"
        },
        "do": [
          {
            "world": "shareAnswers",
            "args": {
              "from": "incident",
              "to": "form.primaryId",
              "logKey": "logKey"
            }
          }
        ],
        "extendsBaseRegistry": true,
        "$comment": "§11. Заполненные шаги сценария привязанного — в незаполненные шаги основного (сценарий у них один, версии могут различаться); заполненное в основном не перезаписывается, у привязанного ответы остаются как история. Что переносится, решает машина сценариев (shareAnswers, профиль МИ). Перенесено — запись в журнале основного ключом из аргумента"
      },
      {
        "fn": "relinkToPrimary",
        "kind": "transactional",
        "args": [
          "logKey"
        ],
        "argTypes": {
          "logKey": "string"
        },
        "do": [
          {
            "let": "ps",
            "value": "incidentById(form.primaryId)"
          },
          {
            "if": "size(ps) > 0",
            "then": [
              {
                "forEach": "c",
                "in": "linkedOf(incident.id).filter(e, !isDone(e))",
                "do": [
                  {
                    "set": "c.leftGroup",
                    "value": "{'primaryId': c.linkedTo, 'linkedAt': c.linkedAt, 'at': now}"
                  },
                  {
                    "set": "c.linkedTo",
                    "value": "ps[0].id"
                  },
                  {
                    "set": "c.linkedAt",
                    "value": "now"
                  },
                  {
                    "world": "log",
                    "args": {
                      "incident": "c",
                      "key": "logKey",
                      "vars": "{'primaryNumber': ps[0].number}"
                    }
                  }
                ]
              }
            ]
          }
        ],
        "extendsBaseRegistry": true,
        "$comment": "§11. Открытые привязанные объединяемого переходят к новому основному: привязанного у привязанного не бывает. У каждого — left_group прежнего основного и новый linked_at (BUG-73), запись в журнале ключом из аргумента ({primaryNumber}); закрытые вместе с прежним основным остаются при нём как история"
      },
      {
        "fn": "copyCloseFromPrimary",
        "kind": "transactional",
        "args": [],
        "argTypes": {},
        "do": [
          {
            "let": "ps",
            "value": "incidentById(incident.linkedTo)"
          },
          {
            "if": "size(ps) > 0",
            "then": [
              {
                "set": "incident.closeResultId",
                "value": "ps[0].closeResultId"
              },
              {
                "set": "incident.closeCauseId",
                "value": "ps[0].closeCauseId"
              },
              {
                "set": "incident.closeCauseLabel",
                "value": "ps[0].closeCauseLabel"
              },
              {
                "set": "incident.result",
                "value": "ps[0].result"
              },
              {
                "set": "incident.closedBy",
                "value": "ps[0].closedBy"
              },
              {
                "set": "incident.owner",
                "value": "ps[0].closedBy"
              }
            ]
          }
        ],
        "extendsBaseRegistry": true,
        "$comment": "§11, §2.1. Результат, причина, комментарий и закрывший — от основного; владелец закрытого — тот, кто закрыл основной (BUG-89)"
      },
      {
        "fn": "tightenPrimaryDeadline",
        "kind": "transactional",
        "args": [
          "timerId",
          "logKey"
        ],
        "argTypes": {
          "timerId": "string",
          "logKey": "string"
        },
        "do": [
          {
            "let": "ps",
            "value": "incidentById(form.primaryId)"
          },
          {
            "if": "size(ps) > 0 && leftOf(incident, timerId, now) >= 0 && !spent(incident, timerId, now) && !spent(ps[0], timerId, now)",
            "then": [
              {
                "let": "t",
                "value": "ps[0].timers[timerId]"
              },
              {
                "let": "left",
                "value": "leftOf(incident, timerId, now)"
              },
              {
                "let": "was",
                "value": "t.due != 0 ? t.due - now : (t.paused ? t.left : timerSec(ps[0], timerId, '') * 1000)"
              },
              {
                "if": "left < was",
                "then": [
                  {
                    "forEach": "p",
                    "in": "ps",
                    "do": [
                      {
                        "if": "t.due != 0",
                        "then": [
                          {
                            "set": "p.timers[timerId].due",
                            "value": "now + left"
                          }
                        ],
                        "else": [
                          {
                            "set": "p.timers[timerId].left",
                            "value": "left"
                          },
                          {
                            "set": "p.timers[timerId].paused",
                            "value": "true"
                          }
                        ]
                      },
                      {
                        "world": "log",
                        "args": {
                          "incident": "p",
                          "key": "logKey",
                          "vars": "{'number': incident.number}",
                          "once": "true"
                        }
                      }
                    ]
                  }
                ]
              }
            ]
          }
        ],
        "extendsBaseRegistry": true,
        "$comment": "§11.3, §11.4. Срок основного (form.primaryId) по таймеру из аргумента — самый ранний из своего и остатка привязываемого: у группы один срок. Идёт — сдвигается дедлайн, на паузе или ещё не запускался — остаток (основной новый — с полного норматива, его берёт grouping.takeWith). Уже нарушенный норматив привязываемого срок не сжимает: нарушение записано. Срок стал раньше — запись в журнал основного шаблоном из второго аргумента ({number} — чей срок стал сроком группы), одна на объединение (RULE-98). Перед pauseTimer того же таймера"
      },
      {
        "fn": "copyPrimaryDeadline",
        "kind": "transactional",
        "args": [
          "timerId"
        ],
        "argTypes": {
          "timerId": "string"
        },
        "do": [
          {
            "let": "ps",
            "value": "incidentById(incident.linkedTo)"
          },
          {
            "if": "size(ps) > 0 && leftOf(ps[0], timerId, now) >= 0",
            "then": [
              {
                "set": "incident.timers[timerId].due",
                "value": "0"
              },
              {
                "set": "incident.timers[timerId].left",
                "value": "leftOf(ps[0], timerId, now)"
              },
              {
                "set": "incident.timers[timerId].paused",
                "value": "true"
              },
              {
                "if": "leftOf(ps[0], timerId, now) == 0",
                "then": [
                  {
                    "set": "incident.timers[timerId].fired",
                    "value": "spent(ps[0], timerId, now) ? ps[0].timers[timerId].fired : ps[0].timers[timerId].due"
                  }
                ]
              }
            ]
          }
        ],
        "extendsBaseRegistry": true,
        "$comment": "§11.4. Остаток срока основного (linked_to) по таймеру из аргумента — привязанному, на паузе: отсоединённый не получает своего прежнего срока. Наступивший у основного — отработанным и у него (RULE-50): нарушение группы ему допишется по окончании окна или уже записано, своего не будет (BUG-75). Перед clearLink"
      },
      {
        "fn": "markAccepted",
        "kind": "transactional",
        "args": [],
        "argTypes": {},
        "do": [
          {
            "if": "incident.acceptedAt == 0 && !incident.noReaction",
            "then": [
              {
                "set": "incident.acceptedAt",
                "value": "now"
              },
              {
                "set": "incident.acceptedBy",
                "value": "actor"
              },
              {
                "set": "incident.acceptedGroup",
                "value": "before.lastAssignedGroup != '' ? before.lastAssignedGroup : dutyGroupOf(actor)"
              }
            ]
          }
        ],
        "extendsBaseRegistry": true,
        "$comment": "§2.2, §23.2 (решение 12 плана 90). Первое принятие: при входе в in_progress — когда (accepted_at) и кто (accepted_by) первым взял инцидент в работу, и дежурная группа до принятия (accepted_group, решение 16 плана 90): последняя группа-адресат до перехода (lastAssignedGroup), а если инцидент ни одной группе не адресовали — первая дежурная группа принявшего (dutyGroupOf); он ни в одной не состоит — пусто. Только если accepted_at пусто и нет пометки no_reaction: повторный вход в работу (после «Вернуть в очередь», передачи, перехвата) первое принятие не перезаписывает, закрытый без взятия его не получает никогда. У «Взять» (и «Взять в работу» на выборке — основной, grouping.takeWith), «Принять», «Перехватить», «Возобновить»; «Переоткрыть» — нет. На переходы не влияет — поле для отчётов: реакция оператора — от появления до accepted_at"
      },
      {
        "fn": "markNoReaction",
        "kind": "transactional",
        "args": [],
        "argTypes": {},
        "do": [
          {
            "if": "incident.acceptedAt == 0",
            "then": [
              {
                "if": "!incident.noReaction",
                "then": [
                  {
                    "set": "incident.acceptedGroup",
                    "value": "before.lastAssignedGroup != '' ? before.lastAssignedGroup : dutyGroupOf(incident.closedBy)"
                  }
                ]
              },
              {
                "set": "incident.noReaction",
                "value": "true"
              }
            ]
          }
        ],
        "extendsBaseRegistry": true,
        "$comment": "§2.2 (решение 2026-11-17, план 90). Закрытый без взятия реакции не имеет: закрытие с пустым accepted_at — «Массовым сбоем» из очереди или привязанного вместе с основным — ставит no_reaction. Её ничто не снимает, в том числе «Переоткрыть»: после нового взятия accepted_at остаётся пустым (markAccepted). У всех входов в closed. В тот же момент — дежурная группа до принятия (accepted_group, решение 16 плана 90): последняя группа-адресат до перехода (lastAssignedGroup), иначе первая дежурная группа закрывшего (closedBy: у «Закрыть» — выполняющий, у закрытия вместе с основным — закрывший основной); ставится один раз — повторное закрытие переоткрытого без взятия (no_reaction уже стоит) её не меняет"
      },
      {
        "fn": "logSiblings",
        "kind": "transactional",
        "args": [
          "results",
          "key"
        ],
        "argTypes": {
          "results": "list<string>",
          "key": "string"
        },
        "do": [
          {
            "if": "incident.closeResultId in results",
            "then": [
              {
                "forEach": "s",
                "in": "siblingsOf(incident).filter(x, !isDone(x))",
                "do": [
                  {
                    "world": "log",
                    "args": {
                      "incident": "s",
                      "key": "key",
                      "vars": "{'number': incident.number, 'result': closeResults.filter(i, i.id == incident.closeResultId).map(i, i.labelKey)}"
                    }
                  },
                  {
                    "world": "touch",
                    "args": {
                      "incident": "s"
                    }
                  }
                ]
              }
            ]
          }
        ],
        "extendsBaseRegistry": true,
        "$comment": "§6.1, §11.4, ARCH-15 (В9), RULE-139. Закрыт одним из результатов results — каждому открытому соседу (siblingsOf: инциденты того же события, другие службы; привязанному к другому основному — тоже) запись key в журнал ({number} — номер закрытого, {result} — подпись результата) и новая версия, как у нарушения группы. Результат — уже записанный в инцидент (closeResultId): у «Закрыть» — из формы, у close_linked — от основного. Закрытым соседям — ничего; соседи не закрываются: ложное для одной службы не значит ложное для другой. В транзакции перехода; уведомление тем, кто ведёт соседей, — отдельный эффект notifySiblings, после неё"
      },
      {
        "fn": "notify",
        "kind": "external",
        "args": [
          "whom",
          "alert"
        ],
        "argTypes": {
          "whom": "expr<string>",
          "alert": "bool"
        },
        "defaults": {
          "alert": false
        },
        "do": [
          {
            "if": "whom != '' && whom != actor",
            "then": [
              {
                "world": "notify",
                "args": {
                  "incident": "incident",
                  "to": "whom",
                  "recipients": "recipients(whom, incident)",
                  "alert": "alert",
                  "emptyLog": "alert ? alerts.noRecipientLog : ''"
                }
              }
            ]
          }
        ],
        "$comment": "§9, §14.2. Уведомление whom — человеку или дежурной группе: прежнему владельцу (before.owner), новому адресату (addressee(incident)), получателю оповещений (alerts.target). Себе и никому — не уведомляется (BUG-30). Получат — recipients. Второй аргумент — это оповещение: его задаёт переход, а не совпадение получателя с alerts.target — передача или автоэскалация на получателя оповещений остаётся обычным уведомлением. Оповещение, которое некому получить, — запись alerts.noRecipientLog в журнал"
      },
      {
        "fn": "externalCommand",
        "kind": "external",
        "args": [
          "command"
        ],
        "argTypes": {
          "command": "string"
        },
        "do": [
          {
            "world": "command",
            "args": {
              "incident": "incident",
              "command": "command"
            }
          }
        ]
      },
      {
        "fn": "notifySiblings",
        "kind": "external",
        "args": [
          "results"
        ],
        "argTypes": {
          "results": "list<string>"
        },
        "do": [
          {
            "if": "incident.closeResultId in results",
            "then": [
              {
                "forEach": "s",
                "in": "siblingsOf(incident).filter(x, !isDone(x))",
                "do": [
                  {
                    "let": "lead",
                    "value": "s.linkedTo != '' ? cel.bind(ps, incidentById(s.linkedTo), size(ps) > 0 && !isDone(ps[0]) ? addressee(ps[0]) : '') : addressee(s)"
                  },
                  {
                    "if": "lead != '' && lead != incident.closedBy",
                    "then": [
                      {
                        "world": "notify",
                        "args": {
                          "incident": "s",
                          "to": "lead",
                          "recipients": "recipients(lead, s).filter(m, m != incident.closedBy)",
                          "alert": "false",
                          "about": "incident"
                        }
                      }
                    ]
                  }
                ]
              }
            ]
          }
        ],
        "extendsBaseRegistry": true,
        "$comment": "§6.1, §11.4, ARCH-15 (В9), RULE-138, RULE-139. Закрыт одним из результатов results — тому, кто ведёт каждого открытого соседа (siblingsOf: инциденты того же события, другие службы), уведомление об этом инциденте (notify с about — закрытый инцидент). Кто ведёт: у привязанного к основному (linkedTo) своего адресата нет — адресат основного, пока основной открыт (§11.4, решение 2026-10-29); у остальных — addressee соседа: владелец, адресат передачи или дежурная группа. Получат — recipients(кто ведёт, сосед), как у notify: на месте и с доступом к соседу, кроме закрывшего. Результат и закрывший — уже записанные в инцидент (closeResultId, closedBy): так эффект стоит и у «Закрыть» (из формы), и у close_linked (от основного, у которого формы нет; решение 2026-10-29). Некому — не уведомляется: новому соседу без адресата, закрывшему (BUG-30); когда закрывший в дежурной группе-адресате — получают остальные её участники (решение 2026-10-29); закрытым соседям — ничего. Уведомление — после транзакции перехода, через очередь исходящих (kind external): сбой доставки закрытие не откатывает. Запись в журнал соседей — отдельный эффект logSiblings, в транзакции"
      }
    ]
  },
  "validation": {
    "$comment": "§14.7. Проверки при сохранении схемы. Бэкенд обязан выполнять их до публикации. Что разрешают роли, МИ не знает (§5, RULE-01): проверки, зависящие от прав, идут на типовых наборах прав из typicalPermissionSets.",
    "rules": [
      "unreachable_state",
      "non_terminal_state_without_outgoing",
      "state_without_incoming",
      "permission_set_state_without_any_transition",
      "target_permission_set_cannot_exit_state",
      "unknown_permission_reference",
      "unused_permission"
    ],
    "typicalPermissionSets": {
      "$comment": "§14.7. Примеры наборов прав для валидатора и симулятора. Это не роли: настоящие роли и их состав настраиваются во внешней системе.",
      "items": [
        {
          "id": "operator",
          "labelKey": "workflow.validation.set.operator",
          "permissions": [
            "incident:claim",
            "incident:accept",
            "incident:hold",
            "incident:release",
            "incident:close",
            "incident:transfer:own",
            "incident:bulk",
            "incident:run_action",
            "incident:comment",
            "agent:set_not_ready"
          ]
        },
        {
          "id": "senior",
          "labelKey": "workflow.validation.set.senior",
          "permissions": [
            "incident:claim",
            "incident:accept",
            "incident:hold",
            "incident:release",
            "incident:close",
            "incident:close:unprocessed",
            "incident:reopen",
            "incident:transfer:own",
            "incident:transfer:any",
            "incident:reassign",
            "incident:bulk",
            "incident:run_action",
            "incident:comment",
            "incident:priority",
            "agent:set_not_ready",
            "maintenance:edit"
          ]
        }
      ]
    },
    "claimWithoutExitPermission": {
      "$comment": "§10.3. Требование к набору прав пользователя: с incident:claim или incident:accept нужен хотя бы один выход из карточки. Роли собираются во внешней системе, поэтому проверяется не при публикации схемы, а при входе: если выхода нет, права из disables не действуют — факт мира can(who, …) для них ложь. Значит, такой пользователь не возьмёт и не примет инцидент, и передать ему нельзя: canAccept смотрит can(id, 'incident:accept') (§8.1). Администратору уходит предупреждение. Требование передаётся внешней системе вместе с каталогом прав (RULE-102). Встроенный сервер прототипа эту проверку не делает — §17.",
      "checkedOn": "session_start",
      "appliesTo": [
        "incident:claim",
        "incident:accept"
      ],
      "requiresAnyOf": [
        "incident:hold",
        "incident:release",
        "incident:close"
      ],
      "requiresAnyOfWithHoldLimit": [
        "incident:release",
        "incident:close"
      ],
      "$commentWithHoldLimit": "RULE-136. Задан limits.maxOnHold — «Отложить» выходом не считается: лимит может его закрыть (§10.2), например, занятый инцидентом, который система отложила сама («Нет связи»). Тогда выход — только из этого списка",
      "disables": [
        "incident:claim",
        "incident:accept"
      ]
    }
  },
  "adminSettings": {
    "$comment": "RULE-44. Что настраивает администратор (право incident:schema:admin) — вкладки будущей админки. Настройка — значение, которое подстраивают под площадку, не меняя логику переходов; переходы, состояния, формы и бейджи — модель, а не настройки. path — где значение в этой машине (у списка — по id элемента); source — запрос, которым читаются данные МИ, которых в схеме нет. Из раздела собирается SETTINGS.md (tools/build_workflow.py), по нему рисуется экран настроек прототипа; check_machine.py проверяет, что пути существуют и что каждый ключ разделов-настроек либо в перечне, либо в notSettings с причиной.",
    "sections": [
      "timers",
      "reasonCatalogs",
      "escalation",
      "alerts",
      "sound",
      "limits",
      "session",
      "shift",
      "queueSort",
      "retention",
      "maintenance"
    ],
    "valueLabels": {
      "$comment": "Подписи машинных значений в перечне настроек (BUG-26): условия уточнений нормативов, цвета приоритетов и повтор звука (§21.2, sound.*.repeat). Названия самих приоритетов — данные справочника (§2.5), не ключи. values у настройки — подписи значений её перечня.",
      "priority": "workflow.settings.word.priority",
      "eventType": "workflow.settings.word.eventType",
      "sourceGroup": "workflow.settings.word.sourceGroup",
      "red": "workflow.priority.color.red",
      "amber": "workflow.priority.color.amber",
      "blue": "workflow.priority.color.blue",
      "grey": "workflow.priority.color.grey",
      "none": "workflow.sound.repeat.none",
      "once": "workflow.sound.repeat.once",
      "until_taken": "workflow.sound.repeat.until_taken"
    },
    "tabs": [
      {
        "id": "timing",
        "labelKey": "workflow.settings.tab.timing",
        "rules": "§4, §8.3, §9",
        "groups": [
          {
            "id": "norms",
            "labelKey": "workflow.settings.tab.norms",
            "rules": "§4"
          },
          {
            "id": "escalation",
            "labelKey": "workflow.settings.tab.escalation",
            "rules": "§8.3, §9"
          }
        ],
        "items": [
          {
            "path": "invariants.manualWinsOverTimer.graceSec",
            "labelKey": "workflow.settings.invariants.manualWinsOverTimer.graceSec",
            "whatKey": "workflow.settings.invariants.manualWinsOverTimer.graceSec.what",
            "group": "norms"
          },
          {
            "path": "timers.reaction.defaultSec",
            "labelKey": "workflow.settings.timers.reaction.defaultSec",
            "whatKey": "workflow.settings.timers.reaction.defaultSec.what",
            "group": "norms"
          },
          {
            "path": "timers.reaction.overrides",
            "labelKey": "workflow.settings.timers.reaction.overrides",
            "whatKey": "workflow.settings.timers.reaction.overrides.what",
            "group": "norms"
          },
          {
            "path": "timers.resolution.defaultSec",
            "labelKey": "workflow.settings.timers.resolution.defaultSec",
            "whatKey": "workflow.settings.timers.resolution.defaultSec.what",
            "group": "norms"
          },
          {
            "path": "timers.resolution.byPriority",
            "labelKey": "workflow.settings.timers.resolution.byPriority",
            "whatKey": "workflow.settings.timers.resolution.byPriority.what",
            "group": "norms"
          },
          {
            "path": "timers.resolution.overrides",
            "labelKey": "workflow.settings.timers.resolution.overrides",
            "whatKey": "workflow.settings.timers.resolution.overrides.what",
            "group": "norms"
          },
          {
            "path": "limits.reopenWindowMin",
            "labelKey": "workflow.settings.limits.reopenWindowMin",
            "whatKey": "workflow.settings.limits.reopenWindowMin.what",
            "group": "norms"
          },
          {
            "path": "limits.reopenResolutionSec",
            "labelKey": "workflow.settings.limits.reopenResolutionSec",
            "whatKey": "workflow.settings.limits.reopenResolutionSec.what",
            "group": "norms"
          },
          {
            "path": "escalation.enabled",
            "labelKey": "workflow.settings.escalation.enabled",
            "whatKey": "workflow.settings.escalation.enabled.what",
            "group": "escalation"
          },
          {
            "path": "escalation.levels",
            "labelKey": "workflow.settings.escalation.levels",
            "whatKey": "workflow.settings.escalation.levels.what",
            "group": "escalation"
          },
          {
            "path": "escalation.maxLevel",
            "labelKey": "workflow.settings.escalation.maxLevel",
            "whatKey": "workflow.settings.escalation.maxLevel.what",
            "group": "escalation"
          },
          {
            "path": "escalation.onResolutionOverdue",
            "labelKey": "workflow.settings.escalation.onResolutionOverdue",
            "whatKey": "workflow.settings.escalation.onResolutionOverdue.what",
            "values": {
              "alert": "workflow.settings.escalation.onResolutionOverdue.value.alert",
              "escalate": "workflow.settings.escalation.onResolutionOverdue.value.escalate"
            },
            "group": "escalation"
          },
          {
            "path": "escalation.reasonKey",
            "labelKey": "workflow.settings.escalation.reasonKey",
            "whatKey": "workflow.settings.escalation.reasonKey.what",
            "group": "escalation"
          },
          {
            "path": "alerts.target",
            "labelKey": "workflow.settings.alerts.target",
            "whatKey": "workflow.settings.alerts.target.what",
            "group": "escalation"
          },
          {
            "path": "alerts.noRecipientLog",
            "labelKey": "workflow.settings.alerts.noRecipientLog",
            "whatKey": "workflow.settings.alerts.noRecipientLog.what",
            "group": "escalation"
          }
        ]
      },
      {
        "id": "operator",
        "labelKey": "workflow.settings.tab.operator",
        "rules": "§7, §10.2, §11, §12.3, §20",
        "groups": [
          {
            "id": "queue",
            "labelKey": "workflow.settings.tab.queue",
            "rules": "§7"
          },
          {
            "id": "limits",
            "labelKey": "workflow.settings.tab.limits",
            "rules": "§10.2, §11"
          },
          {
            "id": "session",
            "labelKey": "workflow.settings.tab.session",
            "rules": "§12.3"
          },
          {
            "id": "shift",
            "labelKey": "workflow.settings.tab.shift",
            "rules": "§20, §23.1"
          },
          {
            "id": "links",
            "labelKey": "workflow.settings.tab.links",
            "rules": "§7",
            "source": "GET /operator/reference/help-links",
            "whatKey": "workflow.settings.tab.links.what"
          }
        ],
        "items": [
          {
            "path": "queueSort.default",
            "labelKey": "workflow.settings.queueSort.default",
            "whatKey": "workflow.settings.queueSort.default.what",
            "values": {
              "priority_then_oldest": "workflow.settings.queueSort.default.value.priority_then_oldest",
              "priority_then_newest": "workflow.settings.queueSort.default.value.priority_then_newest",
              "oldest_first": "workflow.settings.queueSort.default.value.oldest_first",
              "reaction_deadline": "workflow.settings.queueSort.default.value.reaction_deadline"
            },
            "group": "queue"
          },
          {
            "path": "queueSort.operatorMayChange",
            "labelKey": "workflow.settings.queueSort.operatorMayChange",
            "whatKey": "workflow.settings.queueSort.operatorMayChange.what",
            "group": "queue"
          },
          {
            "path": "limits.maxActive",
            "labelKey": "workflow.settings.limits.maxActive",
            "whatKey": "workflow.settings.limits.maxActive.what",
            "nullKey": "workflow.settings.unlimited",
            "group": "limits"
          },
          {
            "path": "limits.maxOnHold",
            "labelKey": "workflow.settings.limits.maxOnHold",
            "whatKey": "workflow.settings.limits.maxOnHold.what",
            "nullKey": "workflow.settings.unlimited",
            "group": "limits"
          },
          {
            "path": "limits.maxBulk",
            "labelKey": "workflow.settings.limits.maxBulk",
            "whatKey": "workflow.settings.limits.maxBulk.what",
            "nullKey": "workflow.settings.unlimited",
            "group": "limits"
          },
          {
            "path": "session.heartbeatSec",
            "labelKey": "workflow.settings.session.heartbeatSec",
            "whatKey": "workflow.settings.session.heartbeatSec.what",
            "group": "session"
          },
          {
            "path": "session.idleHoldSec",
            "labelKey": "workflow.settings.session.idleHoldSec",
            "whatKey": "workflow.settings.session.idleHoldSec.what",
            "group": "session"
          },
          {
            "path": "session.idleReleaseSec",
            "labelKey": "workflow.settings.session.idleReleaseSec",
            "whatKey": "workflow.settings.session.idleReleaseSec.what",
            "group": "session"
          },
          {
            "path": "shift.starts",
            "labelKey": "workflow.settings.shift.starts",
            "whatKey": "workflow.settings.shift.starts.what",
            "group": "shift"
          },
          {
            "path": "shift.timeZone",
            "labelKey": "workflow.settings.shift.timeZone",
            "whatKey": "workflow.settings.shift.timeZone.what",
            "group": "shift"
          }
        ]
      },
      {
        "id": "sound",
        "labelKey": "workflow.settings.tab.sound",
        "rules": "§21",
        "items": [
          {
            "path": "sound.byPriority",
            "labelKey": "workflow.settings.sound.byPriority",
            "whatKey": "workflow.settings.sound.byPriority.what"
          },
          {
            "path": "sound.personal",
            "labelKey": "workflow.settings.sound.personal",
            "whatKey": "workflow.settings.sound.personal.what"
          },
          {
            "path": "sound.alert",
            "labelKey": "workflow.settings.sound.alert",
            "whatKey": "workflow.settings.sound.alert.what"
          },
          {
            "path": "sound.busyHears.minPriority",
            "labelKey": "workflow.settings.sound.busyHears.minPriority",
            "whatKey": "workflow.settings.sound.busyHears.minPriority.what",
            "nullKey": "workflow.settings.sound.busyHears.minPriority.none"
          },
          {
            "path": "sound.busyHears.personal",
            "labelKey": "workflow.settings.sound.busyHears.personal",
            "whatKey": "workflow.settings.sound.busyHears.personal.what"
          },
          {
            "path": "sound.busyHears.alert",
            "labelKey": "workflow.settings.sound.busyHears.alert",
            "whatKey": "workflow.settings.sound.busyHears.alert.what"
          },
          {
            "path": "sound.muteMinutes",
            "labelKey": "workflow.settings.sound.muteMinutes",
            "whatKey": "workflow.settings.sound.muteMinutes.what"
          },
          {
            "path": "sound.volumeFloor",
            "labelKey": "workflow.settings.sound.volumeFloor",
            "whatKey": "workflow.settings.sound.volumeFloor.what"
          }
        ]
      },
      {
        "id": "reasons",
        "labelKey": "workflow.settings.tab.reasons",
        "rules": "§2.2, §4, §12.1",
        "items": [
          {
            "path": "reasonCatalogs.hold.items",
            "labelKey": "workflow.settings.reasonCatalogs.hold.items",
            "whatKey": "workflow.settings.reasonCatalogs.hold.items.what"
          },
          {
            "path": "reasonCatalogs.mass_fault.items",
            "labelKey": "workflow.settings.reasonCatalogs.mass_fault.items",
            "whatKey": "workflow.settings.reasonCatalogs.mass_fault.items.what"
          },
          {
            "path": "reasonCatalogs.false_alarm_cause.items",
            "labelKey": "workflow.settings.reasonCatalogs.false_alarm_cause.items",
            "whatKey": "workflow.settings.reasonCatalogs.false_alarm_cause.items.what"
          },
          {
            "path": "session.breakReasons",
            "labelKey": "workflow.settings.session.breakReasons",
            "whatKey": "workflow.settings.session.breakReasons.what",
            "fields": [
              {
                "name": "maxMinutes",
                "labelKey": "workflow.settings.session.breakReasons.maxMinutes",
                "hintKey": "workflow.settings.session.breakReasons.maxMinutes.hint",
                "placeholderKey": "workflow.settings.session.breakReasons.maxMinutes.placeholder",
                "kind": "int",
                "min": 1,
                "max": 480
              }
            ]
          }
        ]
      },
      {
        "id": "maintenance",
        "labelKey": "workflow.settings.tab.maintenance",
        "rules": "§14.12",
        "groups": [
          {
            "id": "maintenance_mode",
            "labelKey": "workflow.settings.tab.maintenance_mode",
            "rules": "§14.12"
          },
          {
            "id": "maintenance_windows",
            "labelKey": "workflow.settings.tab.maintenance_windows",
            "rules": "§14.12",
            "source": "GET /operator/maintenance-windows"
          }
        ],
        "items": [
          {
            "path": "maintenance.mode",
            "labelKey": "workflow.settings.maintenance.mode",
            "whatKey": "workflow.settings.maintenance.mode.what",
            "values": {
              "suppress": "workflow.settings.maintenance.mode.value.suppress",
              "mark": "workflow.settings.maintenance.mode.value.mark"
            },
            "group": "maintenance_mode"
          }
        ]
      },
      {
        "id": "storage",
        "labelKey": "workflow.settings.tab.storage",
        "rules": "§14.11",
        "seeAlso": "system_status",
        "groups": [
          {
            "id": "retention",
            "labelKey": "workflow.settings.tab.retention",
            "rules": "§14.11"
          }
        ],
        "items": [
          {
            "path": "retention.closedIncidentsDays",
            "labelKey": "workflow.settings.retention.closedIncidentsDays",
            "whatKey": "workflow.settings.retention.closedIncidentsDays.what",
            "group": "retention"
          },
          {
            "path": "retention.auditDays",
            "labelKey": "workflow.settings.retention.auditDays",
            "whatKey": "workflow.settings.retention.auditDays.what",
            "group": "retention"
          },
          {
            "path": "limits.commentMaxLength",
            "labelKey": "workflow.settings.limits.commentMaxLength",
            "whatKey": "workflow.settings.limits.commentMaxLength.what",
            "group": "retention"
          },
          {
            "path": "limits.commentMaxFiles",
            "labelKey": "workflow.settings.limits.commentMaxFiles",
            "whatKey": "workflow.settings.limits.commentMaxFiles.what",
            "group": "retention"
          },
          {
            "path": "limits.attachmentMaxBytes",
            "labelKey": "workflow.settings.limits.attachmentMaxBytes",
            "whatKey": "workflow.settings.limits.attachmentMaxBytes.what",
            "group": "retention"
          },
          {
            "path": "limits.attachmentTypes",
            "labelKey": "workflow.settings.limits.attachmentTypes",
            "whatKey": "workflow.settings.limits.attachmentTypes.what",
            "group": "retention"
          }
        ]
      },
      {
        "id": "priorities",
        "labelKey": "workflow.settings.tab.priorities",
        "rules": "§2.5",
        "source": "GET /operator/reference/priorities",
        "whatKey": "workflow.settings.tab.priorities.what"
      },
      {
        "id": "access_groups",
        "labelKey": "workflow.settings.tab.access_groups",
        "rules": "§5",
        "source": "GET /operator/admin/access-groups",
        "whatKey": "workflow.settings.tab.access_groups.what"
      },
      {
        "id": "duty_groups",
        "labelKey": "workflow.settings.tab.duty_groups",
        "rules": "§8.1",
        "source": "GET /operator/admin/duty-groups",
        "whatKey": "workflow.settings.tab.duty_groups.what"
      },
      {
        "id": "source_groups",
        "labelKey": "workflow.settings.tab.source_groups",
        "rules": "§19",
        "source": "GET /operator/reference/source-groups",
        "whatKey": "workflow.settings.tab.source_groups.what"
      },
      {
        "id": "camera_links",
        "labelKey": "workflow.settings.tab.camera_links",
        "rules": "§19.1",
        "source": "GET /operator/admin/camera-links",
        "whatKey": "workflow.settings.tab.camera_links.what"
      },
      {
        "id": "system_status",
        "$comment": "Решение 2026-11-15: наблюдение — отдельный раздел, не настройки. Только чтение; refreshSec — автообновление, пока раздел открыт. Право im.system.view, в первой версии — incident:schema:admin (§5)",
        "labelKey": "workflow.settings.tab.system_status",
        "rules": "§14.11, §20",
        "source": "GET /operator/admin/system-status",
        "whatKey": "workflow.settings.tab.system_status.what",
        "refreshSec": 60
      }
    ],
    "notSettings": [
      {
        "path": "sound.patterns",
        "why": "каталог встроенных звуков — рецепты в коде клиента, модель (§21)"
      },
      {
        "path": "timers.reaction",
        "why": "кроме нормативов — устройство таймера: когда запускается и останавливается (модель, §4)"
      },
      {
        "path": "timers.resolution",
        "why": "кроме нормативов — устройство таймера (модель, §4)"
      },
      {
        "path": "timers.hold",
        "why": "срок удержания задаёт причина — вкладка «Причины»"
      },
      {
        "path": "display.lateSec",
        "why": "оформление отсчёта, а не правило поста; меняется вместе с дизайном"
      },
      {
        "path": "session.transitions",
        "why": "смены состояния оператора — устройство машины оператора (§12), а не настройка; право на перерыв — у состояния not_ready"
      },
      {
        "path": "queueSort.keys",
        "why": "что значит каждый порядок — устройство порядка, а не настройка: администратор выбирает порядок из queueSort.options"
      },
      {
        "path": "alerts.targetKind",
        "why": "вид адресата — пользователь или дежурная группа — следует из выбранного адресата alerts.target"
      },
      {
        "path": "queueSort.options",
        "why": "список порядков — модель: каждый порядок реализует сервер, администратор выбирает из него (§7)"
      },
      {
        "path": "reasonCatalogs.close_result",
        "why": "результаты закрытия — модель: от них зависят права, состояния и отчёты (§2.2)"
      },
      {
        "path": "reasonCatalogs.hold",
        "why": "кроме списка причин — поле и обязательность (модель)"
      },
      {
        "path": "reasonCatalogs.mass_fault",
        "why": "кроме списка причин — поле и обязательность (модель)"
      },
      {
        "path": "reasonCatalogs.false_alarm_cause",
        "why": "кроме списка причин — поле и обязательность (модель)"
      },
      {
        "path": "session.states",
        "why": "состояния оператора — модель (§12.1)"
      },
      {
        "path": "maintenance.modes",
        "why": "список режимов окна работ — модель: каждый режим исполняет сервер, администратор выбирает режим (maintenance.mode)"
      },
      {
        "path": "maintenance.startSkewSec",
        "why": "допуск на расхождение часов — устройство проверки начала окна (§14.12), а не правило поста"
      },
      {
        "path": "shift.refreshSec",
        "why": "период опроса блока «Сейчас» — устройство экрана «Смена и статистика», а не правило поста (§23.2)"
      },
      {
        "path": "maintenance.markPriority",
        "why": "какой приоритет у помеченного инцидента — правило §14.12 (низший уровень справочника), а не настройка"
      }
    ]
  },
  "invariants": {
    "$comment": "§10.1. Проверяются сервером на каждом переходе. actorSeesIncident — оператор видит инцидент и действует над ним, только если у него есть доступ к объекту (§5): невидимого нет в очереди, поиске, карточке и потоке событий, запрос к нему — 404; это не условие перехода — кнопки недоступного действия нет, потому что нет самого инцидента. readOnlyByAgentState — в состояниях оператора с readOnly (перерыв, вышел) доступен только просмотр: переходы отклоняет условие agentReady (§10.1, правило 2).",
    "atomicServerSideTransition": true,
    "optimisticLocking": {
      "$comment": "§14.1, RULE-142. Действие оператора сверяет не номер версии (он растёт от всего: эскалации, записи о нарушении, чужого комментария), а то, на чём основано решение, — concurrency.expects перехода: state — состояние, addressee — адресат (определение addressee; \"\" — ничей), priority — уровень приоритета (у смены приоритета, RULE-143), news — новые события после journalSeen. Сверка — под блокировкой, в той же транзакции, что и запись. Не совпало — 412 INCIDENT_CHANGED с тем, что изменилось; не прислано — 428. journalNews — какие записи журнала новое событие: после journalSeen (seq), не свои, вида из kinds; записи таймеров и системы (kind system) — нет: состояние и адресата они не меняют, а то, что меняет, поймает сверка. Итог макроса и команды (виды macro, external) — не новое событие, кто бы его ни записал (RULE-144, решение 2026-11-17): сервер стенда пишет итог от агента, и он остановил бы закрытие. templates — записи, которые новое событие при любом виде: «сосед закрыт ложной тревогой» (logSiblings) пишет система, но это новость для того, кто закрывает соседа",
      "by": "expects",
      "journalNews": {
        "kinds": [
          "transition"
        ],
        "ownExcluded": true,
        "templates": [
          "workflow.journal.sibling_closed"
        ]
      }
    },
    "readOnlyByAgentState": true,
    "transferToSelfForbidden": true,
    "terminalOnlyViaReopen": true,
    "actorSeesIncident": true,
    "oneIncidentPerEventScenario": true,
    "$commentOneIncidentPerEventScenario": "§14.5, ARCH-15. На событие — не больше одного инцидента каждого сценария (intake.uniqueKey): повтор события и пересекающиеся правила одного сценария второго инцидента не дают. Бэкенд — UNIQUE(event_guid, scenario_guid) и одна транзакция на событие.",
    "manualWinsOverTimer": {
      "graceSec": 3,
      "$comment": "§10.1, правило 5 (RULE-63). Переход по таймеру выполняется через graceSec после дедлайна; ручное действие в это окно выигрывает: срабатывание отменяется, нарушение, которое записал бы отменённый переход, записывается на момент дедлайна, в журнал — workflow.journal.timer_overridden; в ответе — canceledTimerTrigger. Ручное действие, после которого таймер продолжается (continuesOn — «Передать», «Отклонить» у реакции), срабатывание не отменяет: переход по таймеру выполняется по окончании окна, из нового состояния (RULE-83). Окно ждёт только действия человека: системный переход, готовый в окне, выполняется после перехода по таймеру, как без окна (RULE-67). 0 — окна нет."
    }
  }
};
