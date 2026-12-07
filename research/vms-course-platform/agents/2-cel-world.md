# Условия рёбер МИ на CEL над «миром» платформы SVC

Источники: машина МИ `IM/Specification/Workflow_machine/workflow_schema.v1.json` (WS: `registries.guards`, `cel.definitions`, `cel.world`, `cel.types`, `cel.settings`), справка `CEL.md`; платформа `Roman/server-vms-course/Platform` (SVC). Пути SVC ниже — от `Platform/`.

## 0. Что считали

- В WS 43 условия в реестре, в 36 переходах используются 41 (`requiredStepsFilled` и `stateIs` не используются ни одним переходом).
- 7 уже есть в job: `withinActiveLimit`, `withinHoldLimit`, `timerExpired` (реестр `under_limit_active`, `under_limit_hold`, `deadline_due`), `isOwner`, `isTarget` (поле `actor` ребра), `settingIs`, `settingEnabled` (выбор при публикации).
- Остальные **34** разобраны ниже.

Где используются (переход → условия с аргументами), для справки:
- `claim/accept/reject/hold/resume/release/takeover/reopen/comment/change_priority/merge/detach/close/transfer` — 14 ручных, у всех `agentReady`.
- Системные по присутствию (`scope: incidents_owned_by_agent`, «я» = владелец): `system_hold_break`, `system_hold_idle`, `system_release_idle`, `addressee_signed_out_to_group/_queue`, `owner_signed_out`.
- Системные по правам: `addressee_lost_access`, `addressee_cannot_accept`, `linked_lost_access`; по связи: `close_linked`.
- По таймеру: `auto_escalate`, `escalation_ceiling`, `resolution_escalate`, `resolution_ceiling`, `hold_overdue`, `break_hold_release`, `no_link_hold_release`.
- Появление (`trigger: event`): `create`, `create_to_group`, `rule_group_cannot_accept` — `ruleAddressingIs`.

## 1. Предлагаемый мир платформы

Принцип: **мир** — то, что даёт платформа одинаково для любого процесса; **определения** (`addressee`, `canAccept`, `isSelf`…) — как в МИ, пишет сам процесс в своей ревизии поверх мира. Тогда «мир» маленький, а предметные слова живут в определениях и настройках процесса.

### 1.1 Имена верхнего уровня

| Имя | Тип | Откуда |
|---|---|---|
| `me` | person id | вызывающий двери; у служебного ребра по присутствию — `work.owner` (как `transition_held(user…)`, P/13.3-R009) |
| `now` | int, мс | часы допуска job (P/13.3-R006) |
| `work` | Work | текущая работа (job) |
| `form` | объект | тело перехода: поля, объявленные процессом для ребра |
| `settings` | объект | данные процесса под `process_revision` (P/13.3-R011: нормативы, причины удержания, уровни эскалации — уже данные процесса) |
| `surface` | string | где спрашивают (карточка, очередь). **Только МИ**, в job такого нет; нужен одному условию (`closeResultAllowed`) — можно убрать, перенеся «какие результаты где показывать» в интерфейс |

### 1.2 Поля работы `work.*`

| Поле | Есть в job? | Опора |
|---|---|---|
| `id`, `state`, `owner`, `addressee`, `addresseeKind` (`person`/`group`), `priority`, `subject`, `createdBy` | да | 13.1 ru `ru/spec/13.1-job.norms.md:86-87`, 101-103 |
| `linkedTo` | да (связь объединения) | P/13.3-R013, `13-job/ru/spec/13.3-job.norms.md:187-198` |
| `answers` | да (ответы опросника) | P/13.3-R012, `13.3-job.norms.md:176-185` |
| `finishedAt` (время конечного перехода) | выводится из факта потока (время допуска) | P/13.3-R006, `13.3-job.norms.md:117-119` |
| `holdReasonId` | нет — поле, объявленное процессом (значение формы «Отложить», сохраняется в работе) | — |
| `escalationLevel` | нет — поле процесса; уровни эскалации — данные процесса (P/13.3-R011), но уровень работы в полях не назван | `13.3-job.norms.md:171-174` |
| `scenario` | нет — поле процесса (из создания, `fields` действия `create`) | `13.1-job.norms.md:310-311` |
| `ruleGroup` (группа правила при появлении) | нет — поле создания; по сути «предложенный адресат-группа» | `13.1-job.norms.md:310-311` |

Вывод: job нужно разрешить процессу **объявлять свои поля работы** (типизированные, пишутся эффектами), иначе 6 условий не на чем писать.

Отображение МИ → job, важное для перевода: в МИ у «Ожидает принятия» в `owner` уже записан адресат-человек (BUG-60), в job `owner` пуст до `claim`, а адресат — в `addressee`. Поэтому `addressee(x)` МИ = `work.owner != '' ? work.owner : work.addressee`, а `ownership(...)=='owner'` МИ = `work.owner == me`.

### 1.3 Поля формы `form.*`

`form.priority`, `form.comment`, `form.files[] {size, mime}`, `form.target {kind, id}` (пара, как `addressee_kind`/`addressee` в job — тогда функция «это группа?» не нужна), `form.resultId`, `form.causeId`, `form.primaryId`.

### 1.4 Настройки процесса `settings.*`

`limits.{commentMaxLength, commentMaxFiles, attachmentMaxBytes, attachmentTypes, reopenWindowMin}`, `priorities` (справочник уровней: значение формы → число), `holdReasons[] {id, setBy}`, `closeResults[] {id, permission, fromStates, ownerOnlyInStates, surfaces, requiredStepSet, causeCatalog}`, `causeCatalogs{id: {items[] {id, commentRequired}}}`, `escalation.{levels[] {level, target{kind,id}}, maxLevel}`, `session.{idleHoldSec, idleReleaseSec}`.

### 1.5 Функции мира (11)

`can(who, right)`, `hasAccess(person, work)`, `members(group)`, `groupsOf(person)`, `presence(person)`, `silentSec(person)`, `workById(id)`, `linkedOf(id)`, `candidates()`, `stepsFilled(work, setId)`, `category(state)`. Подробно — раздел 3.

Определения процесса (не мир, пишутся в ревизии, как `cel.definitions` МИ):
```
holder(w)            = w.owner != '' ? {kind:'person', id:w.owner} : {kind:w.addresseeKind, id:w.addressee}
isSelf(me, t)        = t.id != '' && (t.id == me || (t.kind == 'group' && me in members(t.id)))
addressedTo(me, w)   = isSelf(me, holder(w))
reach(t, w)          = t.kind == 'group' ? members(t.id).exists(m, hasAccess(m, w)) : hasAccess(t.id, w)
canAcceptP(m, w)     = can(m, 'accept') && hasAccess(m, w)
canAccept(t, w, ex)  = t.kind == 'group' ? members(t.id).exists(m, m != ex && canAcceptP(m, w)) : canAcceptP(t.id, w)
signedIn(p)          = presence(p) != 'out'
canAcceptNow(t,w,ex) = t.kind == 'group'
                         ? members(t.id).exists(m, m != ex && signedIn(m) && canAcceptP(m, w))
                         : canAcceptP(t.id, w) && (signedIn(t.id) || cel.bind(gs, groupsOf(t.id), size(gs) > 0 &&
                             members(gs[0]).exists(m, m != ex && m != t.id && signedIn(m) && canAcceptP(m, w))))
isDone(w)            = category(w.state) == 'final'
```

## 2. 34 условия

Столбец «Выражение» — в терминах мира и определений 1.5. «Раскрытие WS» — до функций и полей `cel.world` МИ.

| # | Условие (WS) | По-человечески | Раскрытие WS до мира МИ | Выражение над миром платформы | Функции мира |
|---|---|---|---|---|---|
| 1 | `hasPermission(p)` | у смотрящего есть право на действие | `can(me, p)` | `can(me, p)` | can |
| 2 | `hasScopedPermission(own, any)` (у «Передать», scopeRule: новый, мой, мне адресован) | своё право на «свой» инцидент, общее — на чужой | `can(me, (x.state=='new' \|\| x.owner==me \|\| (a!='' && (a==me \|\| (isGroup(a) && me in members(a))))) ? own : any)`, `a = x.owner!='' ? x.owner : x.assignmentGroup` | `can(me, (work.state=='new' \|\| work.owner==me \|\| addressedTo(me, work)) ? own : any)` | can, members |
| 3 | `isNotOwner` | инцидент смотрящему не «мой» | `ownership(me,x)!='owner'` ⇔ `x.owner!=me \|\| (x.state=='pending_acceptance' && isTarget(me,x))` | `work.owner != me` (в job владелец пуст до принятия — оговорка BUG-60 уходит) | — |
| 4 | `isNotTarget` | инцидент смотрящему не «адресован» | `ownership!='target'` ⇔ `!isSelf(me,addressee(x)) \|\| (x.state!='pending_acceptance' && x.owner==me)` | `!addressedTo(me, work) \|\| work.owner == me` | members |
| 5 | `priorityChanged` | новый приоритет отличается от текущего | `form.priority=='' \|\| priorityOf(form.priority) != x.priority` | `form.priority=='' \|\| settings.priorities[form.priority] != work.priority` | — |
| 6 | `commentWithinLength` | комментарий не длиннее предела | `size(form.comment) <= limits.commentMaxLength` | то же над `settings.limits` | — |
| 7 | `commentFilesWithinLimit` | файлов не больше предела | `size(form.files) <= limits.commentMaxFiles` | то же | — |
| 8 | `commentFilesWithinSize` | каждый файл не больше предела | `form.files.all(f, f.size <= limits.attachmentMaxBytes)` | то же | — |
| 9 | `commentFilesAllowedType` | тип файла разрешён | `form.files.all(f, f.mime in limits.attachmentTypes)` | то же | — |
| 10 | `targetIsNotSelf` | не передаю себе и своей группе | `!(t!='' && (t==me \|\| (isGroup(t) && me in members(t))))`, `t=form.targetId` | `!isSelf(me, form.target)` | members |
| 11 | `targetCanAccept` | адресат может принять: право и доступ; у группы — хоть один участник | `t=='' \|\| (isGroup(t) ? members(t).exists(m, can(m,'incident:accept') && access(m,x)) : can(t,'incident:accept') && access(t,x))` | `form.target.id=='' \|\| canAccept(form.target, work, '')` | members, can, hasAccess |
| 12 | `targetHasAccess` | адресату виден предмет | `t=='' \|\| (isGroup(t) ? members(t).exists(m, access(m,x)) : isOperator(t) && access(t,x))` | `form.target.id=='' \|\| reach(form.target, work)` | members, hasAccess |
| 13 | `agentReady` | смотрящий «на месте», не перерыв и не вышел | `!session.states.exists(s, s.id==agentState(me) && s.readOnly)` ⇔ `agentState(me)=='ready'` (readOnly — `not_ready`, `offline`) | `presence(me) == 'ready'` | presence |
| 14 | `agentStateIs(id)` (`not_ready`, `offline`) | владелец на перерыве / вышел | `agentState(me)==id` | `presence(work.owner) == 'break'` / `== 'out'` | presence |
| 15 | `agentIdleFor(sec)` (`idleHoldSec`=300, `idleReleaseSec`=1200) | сессия владельца молчит не меньше N секунд | `idleSec(me) >= settings[sec]` | `silentSec(work.owner) >= settings.session.idleHoldSec` | silentSec |
| 16 | `addresseeHasAccess(exp)` | у владельца/адресата есть (нет) доступа к предмету | `a!='' && (isGroup(a) ? members(a).exists(m,access(m,x)) : isOperator(a) && access(a,x)) == exp` | `holder(work).id!='' && reach(holder(work), work) == exp` | members, hasAccess |
| 17 | `addresseeCanAccept(exp)` | адресат может (не может) принять | `a!='' && canAccept(a,x,'')==exp` → members, can, access | `holder(work).id!='' && canAccept(holder(work), work, '') == exp` | members, can, hasAccess |
| 18 | `ruleAddressingIs(exp)` (появление) | куда адресовать новый: нет группы правила / группе / в очередь | `(x.ruleDutyGroup=='' ? 'none' : isGroup(g) && members(g).exists(m, agentState(m)!='offline' && can(m,'incident:accept') && access(m,x)) ? 'group' : 'queue') == exp` | `(work.ruleGroup=='' ? 'none' : canAcceptNow({kind:'group',id:work.ruleGroup}, work, '') ? 'group' : 'queue') == exp` | members, presence, can, hasAccess |
| 19 | `ownerHasDutyGroup(exp)` | вышедший адресат состоит в дежурной группе | `(x.owner!='' && size(dutyGroups().filter(g, x.owner in members(g)))>0) == exp` | `(holder(work).kind=='person' && size(groupsOf(holder(work).id)) > 0) == exp` | groupsOf |
| 20 | `hasHoldReasons` | у поста есть причина удержания для оператора | `holdReasons.exists(r, r.setBy != 'system')` | `settings.holdReasons.exists(r, r.setBy != 'system')` | — |
| 21 | `closeCauseAllowed` | причина закрытия — из справочника результата, «Другое» — с комментарием | `r=='' \|\| c=='' \|\| !closeResults.exists(i, i.id==r && i.causeCatalog!='') \|\| (causeOk(r,c) && (!causeCommentRequired(r,c) \|\| form.comment!=''))`; `causeOk`/`causeCommentRequired` — только `closeResults`, `causeCatalogs` | то же над `settings.closeResults`, `settings.causeCatalogs` | — |
| 22 | `withinReopenWindow` | с закрытия прошло не больше N минут | `now - x.closedAt <= limits.reopenWindowMin*60000` | `now - work.finishedAt <= settings.limits.reopenWindowMin*60000` | — (но см. «не выражается») |
| 23 | `closeResultAllowed` | есть результат закрытия, доступный мне по праву, состоянию, владению и заполненным шагам | `os = closeResults.filter(i, can(me,i.permission) && x.state in i.fromStates && !(x.state in i.ownerOnlyInStates && x.owner!=me) && (surface=='' \|\| size(i.surfaces)==0 \|\| surface in i.surfaces))`; `r!='' ? os.exists(o, o.id==r && ok(o)) : os.exists(o, ok(o))`, `ok(o) = o.requiredStepSet=='none' \|\| stepsFilled(x, o.requiredStepSet)` | то же над `settings.closeResults`, `work`, `form.resultId`, `surface` | can, stepsFilled |
| 24 | `escalationTargetAvailable(exp)` | есть следующий уровень эскалации, адресат которого может принять сейчас | `(size(escalation.levels.filter(l, l.level > x.escalationLevel && l.level <= escalation.maxLevel && l.target != addressee(x) && canAcceptNow(l.target, x, x.owner))) > 0) == exp`; `canAcceptNow` → members, agentState, can, access, dutyGroups | `(settings.escalation.levels.exists(l, l.level > work.escalationLevel && l.level <= settings.escalation.maxLevel && l.target != holder(work) && canAcceptNow(l.target, work, work.owner))) == exp` | members, groupsOf, presence, can, hasAccess |
| 25 | `holdReasonNotIn(ids)` | причина удержания не из списка | `!(x.holdReasonId in ids)` | `!(work.holdReasonId in ids)` | — |
| 26 | `holdReasonIn(ids)` | причина удержания из списка | `x.holdReasonId in ids` | `work.holdReasonId in ids` | — |
| 27 | `isOwnerOrUnowned` | инцидент мой или ничей | `x.owner==me \|\| (x.owner=='' && x.assignmentGroup=='')` | `work.owner==me \|\| (work.owner=='' && work.addressee=='')` | — |
| 28 | `mergePrimaryValid` | основной для объединения — другой, не привязанный, новый или мой в работе | `ps=incidentById(form.primaryId)`: `size(ps)>0 && ps[0].id!=x.id && ps[0].linkedTo=='' && (ps[0].state=='new' \|\| (ps[0].state=='in_progress' && ps[0].owner==me))` | `workById(form.primaryId).exists(p, p.id!=work.id && p.linkedTo=='' && (p.state=='new' \|\| (p.state=='in_progress' && p.owner==me)))` | workById |
| 29 | `sameScenarioAsPrimary` | у основного тот же сценарий | `size(ps)>0 && ps[0].scenario == x.scenario` | `workById(form.primaryId).exists(p, p.scenario == work.scenario)` | workById |
| 30 | `primaryEditable` | основной привязанного мой или ничей — тогда можно отсоединить | `ps=incidentById(x.linkedTo)`: `size>0 && (ownership(me,ps[0])=='owner' \|\| unowned(ps[0]))` | `workById(work.linkedTo).exists(p, p.owner==me \|\| (p.owner=='' && p.addressee==''))` | workById |
| 31 | `primaryClosed` | основной закрыт | `size(ps)>0 && states.exists(s, s.id==ps[0].state && s.category=='done')` | `workById(work.linkedTo).exists(p, isDone(p))` | workById, category |
| 32 | `hasTransferTarget` | есть хоть один, кому можно передать (и он видит все привязанные) | `transferTargets().exists(t, !isSelf(me,t) && t!=addressee(x) && canAccept(t,x,'') && !(isOperator(t) && agentState(t)=='offline' && isSelf(me, dutyGroupOf(t))) && linkedOf(x.id).all(e, isDone(e) \|\| hasAccess(t,e)))` | `candidates().exists(t, !isSelf(me,t) && t!=holder(work) && canAccept(t,work,'') && !(t.kind=='person' && presence(t.id)=='out' && size(groupsOf(t.id))>0 && isSelf(me,{kind:'group',id:groupsOf(t.id)[0]})) && linkedOf(work.id).all(e, isDone(e) \|\| reach(t,e)))` | candidates, members, groupsOf, can, hasAccess, presence, linkedOf, category |
| 33 | `targetHasAccessToLinked` | адресату видны предметы всех открытых привязанных | `t=='' \|\| linkedOf(x.id).all(e, isDone(e) \|\| hasAccess(t,e))` | `form.target.id=='' \|\| linkedOf(work.id).all(e, isDone(e) \|\| reach(form.target, e))` | linkedOf, category, members, hasAccess |
| 34 | `primaryAddresseeHasAccess(exp)` | адресату открытого основного виден предмет привязанного | `ps=incidentById(x.linkedTo); who = size(ps)>0 && !isDone(ps[0]) ? addressee(ps[0]) : ''; who!='' && hasAccess(who,x)==exp` | `cel.bind(ps, workById(work.linkedTo), size(ps)>0 && !isDone(ps[0]) && holder(ps[0]).id!='' && reach(holder(ps[0]), work) == exp)` | workById, category, members, hasAccess |

Сводка использования: `can` — 8 условий (1, 2, 11, 17, 18, 23, 24, 32); `hasAccess` — 9 (11, 12, 16, 17, 18, 24, 32, 33, 34); `members` — 12 (2, 4, 10, 11, 12, 16, 17, 18, 24, 32, 33, 34); `presence` — 5 (13, 14, 18, 24, 32); `silentSec` — 1 (15); `groupsOf` — 3 (19, 24, 32); `workById` — 5 (28–31, 34); `linkedOf` — 2 (32, 33); `candidates` — 1 (32); `stepsFilled` — 1 (23); `category` — 4 (31–34).

Итого по 34: **12** — без функций мира, только `work`/`form`/`settings` (3, 5–9, 20–22, 25–27); **4** — только своё чтение job (28–31); **18** — читают чужие подсистемы (1, 2, 4, 10–19, 23, 24, 32–34).

## 3. Функции мира: источник, чужое чтение, опора в нормах SVC

| Функция | Сигнатура | Смысл | Источник данных | Чтение чужой подсистемы в момент перехода | Опора в нормах SVC |
|---|---|---|---|---|---|
| `can` | `(person, right) → bool` | у человека есть право на действие процесса | P/08: роли (`assigned` людям и группам), гранты, функция `may` | **да, P/08** | `may` — `common/ru/contracts/may.md:35-60` (ранги `cap` none/view/edit/admin над единицей); права-операции вида `(kind, create)`, `(kind, intervene)` — `13-job/ru/spec/13.1-job.norms.md:73,106`. **Частично:** именованных прав процесса (`accept`, `close`, `transfer:own/any`) в SVC нет — нужен открытый набор операций `(kind, op)`, объявленный процессом |
| `hasAccess` | `(person, work) → bool` | человеку виден предмет работы (`subject`) | P/08 гранты и роли человека + **подсистема предмета**: метки и цепочки папок единицы (для МИ — камера и её группы устройств VMS) | **да, P/08 и подсистема предмета** | Видимость только **для вызывающего**: `subject_visible_to_caller`, P/13.3-R010 — `13-job/ru/spec/13.3-job.norms.md:200-209`; вход `unit {sub, id, labels, chains}` — `may.md:41-50`. Для **другого** человека (адресат, участники группы, уровень эскалации) нормы нет. Близко: сигнал потери права человека на предмет работы — `07-operator/ru/spec/07.1-operator.norms.md:86`, `13.3-job.norms.md:151-157` (P/13.3-R009) |
| `members` | `(group) → list<person>` | нынешний состав группы | P/08 `domain/groups` (`members`) | **да, P/08** | job читает участников дежурной группы из P/08 при `assign` — P/13.3-R008, `13.3-job.norms.md:139-146`; дверь `GET /domain/groups` — `08-domain/ru/spec/08.4-domain.norms.md:1102`. В МИ состав = записанные + люди с ролями группы; в P/08 — явный `members` (роли назначаются группам, не наоборот) |
| `groupsOf` | `(person) → list<group>` | группы, в которые человек входит, по порядку | P/08 группы | **да, P/08** | «его дежурная группа» при захвате — P/13.3-R007, `13.3-job.norms.md:126-127`; ловушка: P/08 отдаёт группы по `name` (`08.4:1102`), а МИ берёт **первую по порядку набора** (`dutyGroups()`); у SVC «дежурная» = любая группа P/08 (`13.3-job.norms.md:22-28`) — понятие «дежурной» и порядок придётся задать процессом (`settings.dutyGroups`) |
| `presence` | `(person) → 'ready' \| 'break' \| 'away' \| 'out'` | состояние человека на смене | P/07 `GET /operator/v1/presence/users/{user}` (роль `job`) | **да, P/07** | чтение — `07.1-operator.norms.md:84`; job присутствия не держит и читает его — P/13.3-R008/R009, `13.3-job.norms.md:22-28,139-145,151-157`. **Частично:** P/07 отдаёт `ready/break/away`, где `away` склеивает явный «отошёл», тишину и конец сессии; МИ различает «вышел» (`offline`) и «молчит». Различие есть только в событиях `presence.exit` / `presence.silent` (`07.1:86`) — нужно 4-е значение `out` в чтении или поле `ended` |
| `silentSec` | `(person) → int` | сколько секунд сессия не шлёт пульс | P/07 (окно пульса) | **да, P/07** | **нет.** P/07 знает момент последнего пульса (`07.1:82`), но наружу даёт только факт тишины по **постоянной платформы** `PRESENCE_SILENCE_AFTER = 45 s` (`07-operator/forms/runtime-constants.tsv:7`). МИ нужны два порога процесса — 300 и 1200 с |
| `workById` | `(id) → list<Work>` | другая работа по id (пусто, если нет) | job (своё хранилище) | нет | job читает родителя/источник и проверяет видимость — `13.1-job.norms.md:90-92`; объединение с основной — P/13.3-R013 (`13.3:187-198`). Видимость основной вызывающему (P/13.3-R010) — проверять. **Оговорка:** R013 прямо говорит, что для `detach` основную «читать не требуется» (`13.3:191-192`) — а `primaryEditable` МИ её читает |
| `linkedOf` | `(id) → list<Work>` | работы, привязанные к основной `id` (открытые и закрытые) | job (запрос по `linked_to`) | нет | связь `linked_to` — P/13.3-R013 (`13.3:187-188`); запроса «все привязанные» в нормах нет — внутреннее чтение job |
| `candidates` | `() → list<{kind,id}>` | все люди и группы, кому вообще можно адресовать | P/08 `GET /domain/users`, `GET /domain/groups` | **да, P/08** | двери — `08.4-domain.norms.md:1098,1102`; в job такого чтения нет. Нужно одному условию — `hasTransferTarget` |
| `stepsFilled` | `(work, setId) → bool` | шаги набора заполнены | job: опросник процесса (`answers`) + наборы шагов в `settings` | нет (в МИ это **другая машина** — сценариев; в SVC опросник внутри job) | опросник — P/13.3-R012, `13.3:176-185`. **Частично:** «набора обязательных шагов» и ветвлений опросника в job нет; без ветвлений хватит выражения `settings.stepSets[id].all(s, s in work.answers)` и функция не нужна |
| `category` | `(state) → 'wait'\|'active'\|'hold'\|'final'` | категория состояния машины | job: машина процесса | нет | категории состояний — `13.1-job.norms.md:165-170` |

Не вошли в мир, хотя есть в `cel.world` МИ: `isOperator`/`isGroup` (заменены парой `{kind, id}`, как `addressee_kind` в job), `agentState`/`idleSec` (заменены `presence`/`silentSec`), `priorityOf` (стал `settings.priorities`), `dutyGroups` (стал `groupsOf` + настройка), `transferTargets` (`candidates`), `incidentById` (`workById`), `countMine` (нужен только `withinActiveLimit`/`withinHoldLimit` — они уже в реестре job).

## 4. Чтения чужих подсистем в момент перехода — тонкое место

Чужие чтения: `can`, `members`, `groupsOf`, `candidates` (P/08), `presence`, `silentSec` (P/07), `hasAccess` (P/08 **и** подсистема предмета). Их используют 18 из 34 условий.

1. **Транзакция.** Охраняемая запись job подтверждает только своё: состояние, владельца, факт, лимит (P/13.3-R007, `13.3:135-137`; R009, `13.3:166-168`). Состав группы, присутствие, права в эту транзакцию не входят. Образец SVC уже есть — `assign` (P/13.3-R008, `13.3:145`): подтверждённые при отборе чтения — «наблюдения прохода до записи», их изменение действует на следующий проход; неподтверждённое присутствие исключает человека. Предложение: так же для условий — снимок прочитанного входит в факт перехода (для повтора и векторов, как «лента» `ctx.*` в CEL.md МИ), гонка с изменением прав/состава — допускается и чинится следующим системным переходом (`addressee_lost_access`, `addressee_cannot_accept`).
2. **Права.** Видеть чужое присутствие может только роль `job` (`07.1:84`); чтение грантов и ролей других людей — P/08, нужен доверенный вход job. Главное: `hasAccess` о **третьем лице** (не вызывающем) в SVC не нормирован — R010 только про вызывающего.
3. **Недоступность.** Неподтверждённое обязательное чтение у job → `503 unavailable` (`13.3:207-209`). Для ручных рёбер так и оставить; для служебных и таймерных (эскалация, потеря доступа) — «не решено», ребро не выполняется в этом проходе, а не «false»: иначе `escalationTargetAvailable(false)` при сбое P/08 запишет ложное «потолок эскалации».
4. **Цена.** Худшие: `hasTransferTarget` (все люди и группы × участники × права × доступ × присутствие × все привязанные) и `escalationTargetAvailable` (уровни × участники × присутствие × права × доступ). Это проверка «список не пуст», а не правило — её можно вынести из стражей в форму (список адресатов), оставив стражу `targetCanAccept`.
5. **Задержка.** Системные переходы по присутствию у SVC идут сигналами P/07 через auto → `transition_held` (P/13.3-R009), а не опросом условия; `agentStateIs`/`agentIdleFor` там — сам сигнал. Порог молчания процесса сигнал не несёт.

## 5. Что не выражается общими функциями или нормами SVC

- **`agentIdleFor`** — нет `silentSec`: P/07 даёт только тишину по постоянной 45 с, а МИ нужны пороги процесса 300/1200 с. Нужна правка P/07 (чтение момента последнего пульса или порог тишины от потребителя).
- **`agentStateIs('offline')`** (и `signedIn` внутри 18, 24, 32) — P/07 склеивает «вышел» и «молчит» в `away`. Нужно различие в чтении.
- **`withinReopenWindow`** — само условие выражается, но ребро `reopen` из закрытого невозможно: в SVC из состояния `final` рёбер нет (`13.1-job.norms.md:169-170`). То же у `comment` из `closed`. МИ придётся либо сделать «Закрыт» не `final`, либо переоткрытие — новой работой.
- **`primaryEditable`** — противоречит P/13.3-R013: для `detach` основную не читают (`13.3:191-192`), а МИ разрешает отсоединять только владельцу основной.
- **Доступ третьего лица** (`hasAccess` в 11, 12, 16–18, 24, 32–34) — функция общая, но в SVC есть лишь «право вызывающего на предмет» (R010) и сигнал потери права.
- **Предметные слова, без которых не обойтись** (общими функциями не становятся, остаются полями/настройками процесса): `scenario` (29), `ruleGroup` (18), `holdReasonId` (25, 26), `escalationLevel` (24), справочники `closeResults`/`causeCatalogs` (21, 23), контекст `surface` (23, только интерфейс МИ). Они выразимы, если job разрешит процессу свои поля работы и данные ревизии.
- **Именованные права** (`incident:accept`, `transfer:own/any`) — `can` общий, но в SVC права — ранги над единицей и операции `(kind, create/intervene)`; нужен открытый набор операций процесса.
- **Состав группы и «первая группа»** — в МИ состав = записанные + люди с ролями группы, порядок групп — набора; в P/08 — явный `members`, порядок — по имени. Условие 19 и запасной путь в 24, 32 зависят от порядка.
- Условия 6–9 (комментарий, файлы) — по сути проверка формы, а не страж ребра; их место — схема формы ребра.
