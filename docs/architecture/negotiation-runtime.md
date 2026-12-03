# 协商式运行时：队伍怎么跑，怎么商量，商量好了怎么写回图

**简体中文（权威）** | [English](negotiation-runtime.en.md)

> 正式版 · Daedalus · 2026-11-30 · 基于 DeepSeek Harness 0.2.2-rc.5
> 方向问题已全部拍板。A0 已定：先让万神殿自己这张图活起来；“说一句话孵出一支队伍”的机制在本文第 8 节，**标为第二步实现**。
> 配套：[hypergraph-model.md](hypergraph-model.md) · [contracts.md](contracts.md)；`persistence-versioning.md` 和 `validate-pantheon.md` 尚在旧工作区，未迁入本仓库。
> 本版吸收了 PPT 项目 Apollo 的第 1 包回流（2026-11-29 晚）——第一次有项目团队用真实运行替我们验证“纸上设计”和“实际跑起来”的差别。四处落点在文中标了「Apollo 1」。
> 2026-12-01 吸收万神殿自己昨晚踩的三个坑（Hermes 的架构笔记 §1–§3）：派了不等于动了、等锁显示成空闲、队长自己过载没人看。落点见第 13 节。

## 人话摘要（给不懂代码的你）

- **队伍不是一个接一个执行的步骤，是一群会说话的帮手。** 你按“试一次”，队长给每人派活；活沿着连线流；哪一步接不上，接不上的那位开口说“我要的是什么”，对方回一句。一来一回算一轮。
- **轮数是平台数的，而且查得到。** 默认最多 5 轮。到 5 轮还没谈拢，平台拦住它们，把两边的主意交给队长。队长能定就定；只有你知道的事，才来问你。你也可以说“让它们继续，再给 3 轮”。——这一条是第一个项目团队当晚就踩出来的：他们靠帮手自己数轮数，数丢了，也没地方查。（Apollo 1）
- **它们商量，你看得见全过程。** 谁跟谁、第几轮、各自说了什么，图上都有。（Apollo 2）
- **谈成了，改动直接出现在图上。** 那根线上多了一行约定。旁边有“撤销”。
- **你写的批注，就是它的活。** 贴在谁身上，谁就收到一条消息。它先回你“收到，两分钟”，改完回你“改好了，改了什么”。
- **一根线先断开，活就攒在上游，不丢。** 接上时自动交过去。
- **领导不满意，你只跟队长说一句。** 队长把新的理解翻译给相关的人。每个人自己改自己的理解，回报队长。队长先告诉你这次要动哪里，你点头，再重来。
- **坑回母体只有一条路。** 队长提炼 → 你看一眼 → 母体收下 → 别的图纸下次继承时收到。
- **问你名字的时候，总有一条“你先替我起一个”。** 不想打字就不会卡住。（Apollo 4）
- **派了不等于动了，图上分得清。** 一件活有四种样子：已投递、在等锁、在干、已完成。在等锁的，图上写明在等谁、排第几；你可以叫停、换人，或让它先干别的。不再有假的“空闲”。（万神殿 2）
- **队长自己压垮了，母体知道。** 平台给每位队长看三个数：收件箱里几条没读、几件活没收回、多久没动静。读不到的就说“不知道”，不写 0。过线就自动报给母体的队长，由它派人或改派，不用等谁发现。（万神殿 3）
- **一张图纸一次只跑一轮。** 上一轮还在忙，或者你按了“先停下”，「试一次」就不亮，旁边写明原因。想嘱咐一句，直接跟队长说。（2026-12-01 加）

---

## 0. 一句话的模型

> **内核是一个“受预算约束的消息中继”。** 它不替队员说话，不让队员按顺序排队执行。它做四件事：把活从一根线交到另一头；两位队员接不上时，让它们互发消息并数轮数；到点了拦住、往上转；谈成了把结果写成一条改动。

这和工作流引擎（DAG 执行器）的根本区别：工作流引擎**驱动**每一步；我们的内核**只投递和记账**，队员自己决定什么时候干、干不干得了、找谁商量。（ADR-004）

---

## 1. 状态：图纸的六个状态

图纸的状态是派生的，从队员和商量推出来。它和 Athena 原型底部状态栏那句一一对应。

```
                  ┌──────────────────────────────────────┐
                  ▼                                      │
 idle ──(试一次)──▶ working ──(有人接不上)──▶ negotiating │
  ▲                  │                        │          │
  │                  │                   (谈成了)         │(5 轮没谈拢)
  │                  │                        │          ▼
  │                  │                        └────▶ working ◀──┐
  │                  │                                     │   │
  │              (全做好了)                                 │   │(你定了 / 队长定了)
  └──────────────────┘                                     │   │
                                                           │   │
  needs-you ◀──────────────────────────────────────────────┘   │
     │                                                           │
     │(你答了)                                                    │
     └───────────────────────────────────────────────────────────┘
```

| 状态 | 界面上说 | 什么时候进入 |
|---|---|---|
| `idle` | 一切正常 · N 位队员等着接活 | 没人在干活，没有商量，没有需要你的，也没有没收回的活（在等锁、已投递、在干的都没有） |
| `working` | N 位队员正在工作 · 不用你管 | 至少一位队员在干活，**或有活派出去还没动手**（在等锁、刚投递）。后一种状态栏说“还有 N 件活没动手 · 不用你管”，不说“一切正常”（2026-12-01 补，W119） |
| `negotiating` | 正在商量 N 件事 · 不用你管 | 至少一场商量进行中，且没人需要你 |
| `needs-you` | 需要你定一件事 | 一场商量超了轮数且队长定不了；或有一道题在等你 |
| `paused` | 先停着 | 你按了“先停下” |
| `done` | 这一次试运行做好了 · 用了 X · 花了 Y | 这一轮所有终点队员都做好了 |
| `assembling` | 正在组队 | 队长空壳期（第 8 节） |

优先级：`needs-you` > `paused` > `negotiating` > `working` > `done` > `idle`。状态栏永远只显示最高那级的那句。

### 1.1 队员的状态也是派生的

| 队员状态 | 界面上说 | 从哪推 |
|---|---|---|
| `idle` | 空闲 | 工作台里 `agent.status === 'idle'`，没别的 |
| `working` | 正在工作 | 工作台里 `running` |
| `negotiating` | 正在商量 | 参与一场进行中的商量 |
| `fixing` | 正在改 | 身上有 `fixing` 的批注 |
| `needs-you` | 需要你 | 它参与的商量升到了用户 |
| `done` | 做好了 | 本轮它的活交出去了 |
| `paused` / `queued` | 先停着 / 排队中 | 图纸 paused / 上游的线断着 |
| `waiting-lock` | 在等锁 | 这位队员有一件活 `delivery === 'waiting-lock'`（§2.5）。角标说明里写“在等谁” |

`stateNote`（角标后面那句）从队员最近一条消息里取（“正在画第 5 页，画好一半了”）；没有就按状态给一句默认的。**一位队员身上同时有几种状态时，角标只显示最要紧的一种**，其余在说明里数出来：“正在工作 · 另有 1 件在等锁”。要紧程度：`needs-you` > `paused` > `negotiating` > `fixing` > `working` > `waiting-lock` > `queued` > `done` > `idle`。**队员没有任何活、也不在等锁时才显示“空闲”**；“在等锁”永远不能画成“空闲”。

---

## 2. 试一次：活怎么沿连线流

### 2.1 你按“试一次”

```
内核：run.start(sheetId, { input })
  ├─ 给队长发一条：「开始一轮。用户的要求：<原文>。样例：<...>」
  └─ 队长自己决定怎么派活：对每位队员调 task_assign(nodeId, { what, forWhom, caresMost, deadline?, budget?, costCap? })
```

内核**不替队长派活**。队长是一位真的 agent，它读了队伍的约定，自己决定谁先谁后。

**一张图纸一次只跑一轮**（2026-12-01 补，W119）。什么时候开始、什么时候不开始，**由图纸的状态推出**（§1），不另立一套判断：

| 此刻图纸的状态 | 按了“试一次” | 内核做什么 |
|---|---|---|
| `idle`、`done` | 开始 | 给队长发「开始一轮」。话送到了才记 `run.started`；上一轮没记完就静下来的，先补记一条 `run.finished`（没跑完），再记新的 |
| `working`、`negotiating` | 不开始 | 回 `sheet-busy`：「上一轮还在跑，等它做完或者先停下」 |
| `needs-you` | 不开始 | 回 `needs-you`：「有一件事等你定」 |
| `paused` | 不开始 | 回 `sheet-paused`：「这张图纸先停着，点“继续”再试」 |
| `assembling` | 不开始 | 回 `assembling`（队长还没出生，话送不到） |

- 界面上「试一次」亮不亮、亮不了的原因，和这里的回执是**同一个判定**：contracts §1 `canRun` / `cantRun`、§3.1。界面不自己从状态推。
- **想嘱咐一句，不走“试一次”**：直接对队长说（`node.talk`），它自己决定怎么安排。先停着的时候也能说——这是“你随时能对任意队员说话”，不受上面拦。
- 一轮在跑时不接第二轮，是因为活和锁会串：两轮的任务单排在同一条队里，分不清哪件属于哪一轮。

### 2.2 一件活怎么从甲交到乙

队员甲做完，调 `hand_over(edgeId, { key, what, detail })`：

```
内核：hand_over(edgeId, thing)
  ├─ edge.state === 'disconnected' → thing 进 edge.hoarded，回甲「攒着了，接上再交」；改动 flow.hoarded
  ├─ edge.state === 'cut'          → 同上，回甲「这头的人不在了，活先放着」
  └─ edge.state === 'connected'
        ├─ 按 thing.key 去重（乙的收件箱里有没有同样的）
        ├─ ctx.subagents.sendMessage(甲, 乙, 「<甲>交来：<thing>。约定：<contract.terms 逐条>」)
        └─ 乙被唤醒，开始干；改动 flow.handed-over（过程记录）
```

乙接到后干什么，内核不管：能做就做完交下一位；接不了就 `raise_issue` 进入商量；只有用户知道的事就写进结果里让队长去问。

### 2.3 终点

没有出边的队员就是终点。本轮所有终点队员都 `done`，图纸进 `done`，内核发改动 `run.finished`，带用了多久、花了多少。

### 2.4 等太久了

队长 `task_assign` 给的 `deadline`（没给就用母体默认 10 分钟）到了，这位队员既没 `hand_over` 也没 `raise_issue` 也没回话 → 改动 `node.timeout`，图纸 `needs-you`：“「出图的」等太久了，先停下。继续等 / 让它重来 / 你来看看”。

### 2.5 一件活的四种样子，和锁（2026-12-01 加，万神殿 2）

万神殿自己昨晚踩的坑：活派出去了，被工作台悄悄跳过，图上（和状态里）显示“空闲”。“派了”和“动了”是两回事，用户得一眼分清。数据见 hypergraph-model §2.10，这里说怎么走。

```
队长：task_assign(nodeId, { what, …, writeScope? })
内核：
  ├─ 新建 Task{ delivery: 'waiting-lock' }；记改动 task.assigned（流）
  ├─ 要占的锁 = 这位队员（teammate）+ writeScope.facts 每样一把（fact）
  │            + workspace: 'shared' 时共用树一把 + 冷队员要唤醒时在场名额一把（capacity）
  ├─ 都拿得到 → 一次全拿到（按固定顺序拿，不插队）→ delivery: 'delivered'；改动 task.delivered
  │             → 任务单送给队员（[任务单 #T]，标记表见 contracts §10）。宿主没确认收到就不算已投递
  ├─ 有拿不到的 → 留在 waiting-lock；waitingFor 写第一把拿不到的锁：谁占着、排第几、等了多久
  │             → 占着的那件完工 / 叫停 / 换人 / 出错 → 内核放锁、叫醒队首，重走上一行
  └─ 宿主报这位队员在工作 → delivery: 'running'；改动 task.started
队员：hand_over / resolve_annotation / 报完成 → delivery: 'done'，outcome 按实际；内核放掉它的全部锁
```

| delivery | 图上 | 什么时候 | 用户能做 |
|---|---|---|---|
| `waiting-lock` | **在等锁** · “在等「会调研」改完那根线 · 排第 2 · 3 分钟” | 锁没拿齐，还没送去 | 叫停、换人、让它先干别的 |
| `delivered` | **已投递** · “任务单已送到，还没开始” | 锁已占、任务单已送达，队员还没动手 | 叫停 |
| `running` | **在干** · “正在画第 5 页” | 宿主报这位队员在工作 | 先停下（`run.pause` 整张图纸） |
| `done` | **已完成** / 已交出去 / 没做成 / 叫停了 | 完工、失败或被叫停；锁已放 | 看结果；没做成的重派 |
| `shelved` | 先放着 · “你让它先干别的” | 用户对一件 `waiting-lock` 的活点了“先放着” | 队长可重新排队 |

**三个动作（都是用户的命令，contracts §3.9；内核办，并告诉队长）**：

| 动作 | 内核做什么 |
|---|---|
| 叫停 `task.stop` | 任何未完成的活都能叫停。`delivery → done`、`outcome: 'stopped'`；已送出的给队员发“这件不用做了”；放锁；队首接上 |
| 换人 `task.reassign` | 任务留着，`assignee` 换人，`delivery` 回 `waiting-lock` 重新排队；原队员若已在干，收到“这件交给别人了，停下”，它的锁放掉 |
| 让它先干别的 `task.shelve` | 只对 `waiting-lock` 的活有效（已送出的只能叫停）。离开队列，`delivery → shelved`；这位队员空出来，接别的活。队长可 `task.resume` 重新排队，或换人，或不再管 |

**宿主那边出的事，内核必须知道并显示出来。** 宿主拒收（名额满、队员不可达）不算已投递，活留在 `waiting-lock` 或标 `done/failed` 并写明原因；宿主把活推迟了，内核收到状态就改成 `waiting-lock`。任何情况下都不出现“派了、没动、显示空闲”。

---

## 3. 商量：数轮、到点拦、往上转

内核最要紧的一段。

### 3.1 怎么开始

```
乙接不了甲交来的东西，调 raise_issue(edgeId, { topic, want })
内核：
  ├─ 新建 Negotiation { parties: [甲, 乙], about: edge, openedBy: 乙, topic, rounds: [], budget: ?, status: 'open' }
  ├─ 改动 negotiation.opened（图纸 → negotiating；甲乙 → negotiating）
  └─ 把乙的话作为第 1 轮的上半句转发给甲：
        sendMessage(乙, 甲, 「[商量 #N 第 1 轮] 关于「<edge 名>」：<topic>。我要的是：<want>」)
```

### 3.2 预算从哪来

`budget` 由这场商量**关于的那根线**所在的圈定：

- 先找这根线 `to` 队员“所在的框”；框的 `settings.maxRounds` 有就用；没有就往上找母体“大模型管理”圈的默认值。
- 默认 **5**。队长可以给某位队员、某根线单独调，在母体定的上限之内（A10：能调“给谁、给多少”）。
- 同一项有两个调的地方（2026-12-02 补，W251）：**按队员调的**在大模型管理圈（`mother/llm`，1–8 轮，记在那个圈记录的 `settings.node[队员]`），**整张调的**在队长的框（从 `mother/lead` 来的那个圈，1–10 轮，记在它的 `settings.sheet`）。**读法（Daedalus 的建议，未定，待 Hermes 确认；内核今天不这么读，别照着改）**：先读 `to` 队员按队员调的那项，没有再读队长的框里整张的那项，都没有才是默认 5。今天内核只读整张的那项（`kernel.ts:1935–1939`，主线 `52748ca`），所以按队员调的那项调了不生效。
- 这笔预算记在 `Negotiation.budget`，商量进行中不变；用户追加时另记一条 `negotiation.budget-granted`。

**轮数由内核数，不靠队员数。** 这是 Apollo 第 1 包回流的第 1 条（「Apollo 1」）：项目团队当晚靠队员自己数，数丢了。内核数，才有确定的记账。

### 3.3 一轮是什么

```
甲收到，回一句（普通回复）。内核怎么知道甲是在“回这场商量”？
  → 转发时消息里带了标记「[商量 #N 第 k 轮 · 回复时请以「商量 #N」开头]」
  → 内核订阅 session/event，只看甲的 assistant/message，匹配「商量 #N」前缀
  → 记 Round[k] = { 乙: topic, 甲: 回复 }，sendMessage(甲, 乙, 「[商量 #N 第 k 轮] <甲的回复>」)
  → 乙再回 → Round[k+1] = { … } ……
```

一轮 = **提出方说一句 + 对方回一句**。两边各说了一次才记一轮。

**查得到（Apollo 1 的后半句）**：

- 用户：`NegotiationView.round / budget / elapsed / turns`（契约里已有），图上琥珀气泡点开就是“第 2 轮 · 最多 5 轮”。
- **队长**：它是 agent，不会看图。内核给它注册一个只读工具 **`negotiation_status(id?)`**，返回所有进行中的商量：谁跟谁、关于哪根线、第几轮、上限几轮、双方最后一句。队长随时能查。
- 队员：自己参与的商量，转发消息里每条都带着“第几轮”。

**☆ 必须先验证**：内核怎么可靠地取到“甲这一轮回了一句什么”。两条路：读会话日志的 `assistant/message`（建议）；监听 `agent/assistant-stream` 的 `end` 帧。Atlas 第二周做原型。不稳就退到两边都用 `reply_negotiation(id, { text })` 工具。

### 3.4 谈成了

任何一方调 `agree(negotiationId, { proposal?, pit?, fix? })`（第一版只认工具调用，不认话里的“行 / 好”——记账要有确定信号）：

```
内核：
  ├─ Negotiation.status = 'agreed'，outcome.kind = 'contract-change'
  ├─ 新建 ContractVersion：what/terms 按提案改，version +1，changedBy: 'negotiation'
  ├─ 改动 edge.contract-changed（图上那根线旁多一行小字，带“撤销”）
  ├─ 改动 negotiation.agreed（图纸 → working，甲乙 → working）
  └─ 给甲乙各发：「商量好了。以后这根线上：<新约定>。接着干。」→ 乙重新接那件攒着的活
```

带 `pit/fix` 的，同时新建 `Pit{ status: 'filled' }`，图上留绿记号。

### 3.5 到 5 轮了

```
内核记完第 budget 轮，两边都没调 agree：
  ├─ Negotiation.status = 'escalated'；不再转发任何一方的话
  ├─ 改动 negotiation.escalated
  └─ 给队长：「「甲」和「乙」为「<edge>」商量了 5 轮没谈拢。甲的主意：…… 乙的主意：…… 你能定吗？定不了，调 ask_user。」
```

### 3.6 队长仲裁

队长读了两边的主意：

- **能定**（队伍内部的事）→ `decide_negotiation(negotiationId, { decision, reason })`。内核记 `decided`，照 3.4 写回约定。
- **只有用户知道** → `ask_user({ question, options, suggested })`。内核转成 DSH 的 `ctx.userQuestions.ask()`（队长是树根，有权），图纸 → `needs-you`。

**队长也是商量的一方时**：仲裁者是母体图纸的队长（万神殿团队图纸的 Hermes）。同样的流程，只是 `parties` 里有队长。

### 3.7 用户出手

图纸 `needs-you` 时，界面给三样（Athena 原型场景 e）：

| 按钮 | 内核做什么 |
|---|---|
| 选 A / 选 B | `negotiation.decide({ id, choice })` → 记 decided，写回 |
| 我来定（自己说一句） | `negotiation.decide({ id, choice: { text } })` → 同上，你的话作为约定的来源 |
| 让它们继续，再给 3 轮 | `negotiation.grant({ id, rounds: 3 })` → budget += 3，status 回 open，恢复转发 |
| 先停下 | `run.pause` → 图纸 paused，进行中的商量挂起 |

### 3.8 商量看得见（Apollo 2）

Apollo 第 1 包第 2 条：队员商量时，用户只能看事后转述，看不到过程，“会害怕它们到底在干什么”。**第一版就要有**，不是“以后”：

- 图上：连线旁琥珀气泡“正在商量”；两位队员角标变琥珀。
- 点气泡：右侧面板一列一列，谁说的、第几轮、离上限还有几轮、用了多久。
- 数据来源：`Negotiation.rounds`（内核记的索引），**不读会话**。商量的话分散在两位队员各自的会话里各一半，内核转发时记了下来。
- 过程记录（`getLog`）里也有：“10:32:00 出图的画到第 5 页，资料不够，和管资料的商量”。

### 3.9 母体督察队长（2026-12-01 加，万神殿 3）

升级链原来是：队员 → 队长 → 用户（ADR-009：问用户的题只能树根发）。这一节把链子反过来补上最后一环：**队长自己也是被督察的一方，督察者是母体的队长**（万神殿队伍的队长）。不给每位队长配一位督察队员——万神殿自己的 Kairos 能看不能叫，靠人靠不住。**督察靠数据**：内核记账，过线自动报，母体队长拿到数字再派人或改派。

```
内核给每张图纸的队长看三个数。都是读的时候现算，不另存一份、不过期（2026-12-01 改成实话，W123）
  unreadReports    这位队长的收件箱里此刻躺着的条数——是“没读的收件”，不只是队员的回报
                   直接读宿主的活收件箱（dsh-agent 的 Inbox）。那是宿主的真相，内核不另记
                   nextTurn 是等着各起一轮的话，nextStep 是等着插到下一步的话——装的都是 UserMessage，不看来源
                   里面有队员的 hand_over / resolve_annotation / 商量回复 / 任务单结果，
                   也有你直接对它说的话、以 user 角色投进来的通知。内核分不清来源，所以都数，也不挑
                   宿主读不到 → null（不知道），不写 0
  openDelegations  这位队长派出去、还没完成的活
                   = Task.delivery ∈ { waiting-lock, delivered, running } 的件数
                   内核自己的账；重启后从改动流重建，永远读得到
  silence          = 现在 − 内核最后一次看见这位队长干完一轮的时刻
                   —— 只有还有没读的收件时才算“静默”；没事可做时的安静不是问题
                   这个时刻只在内核内存里：重启后就没了 → null，直到它再干完一轮；不拿 0 冒充“刚干完”
重启后能重放的是已提交的东西：过线的判定和通知记录（改动流里的 captain.load）、没收回的活。
收件箱和“最后一次干完”不重放——它们各有自己的真相来源（宿主的收件箱；宿主的 agent/status 事件）。
```

**第一周的线**（放在母体“领袖”圈 `mother/lead` 的 `adjustable` 里，队长和用户能调；跑一周按记录调）：

| 级别 | 条件（任一） | 内核做什么 |
|---|---|---|
| `watch` 留意 | `unreadReports ≥ 3`，或 `openDelegations ≥ 6` | 只记。总目录卡片角标“队长有点忙”。不打扰任何人 |
| `over` 过载 | `unreadReports ≥ 5`，或 `openDelegations ≥ 10`，或（`unreadReports ≥ 1` 且 `silence ≥ 10 分钟`） | 记改动 `captain.load`（流，进过程记录）。总目录卡片标“需要母体”。**给母体队长发一条**：“「做 PPT」的队长压着 7 条回报没读、8 件活没收回，已静默 12 分钟。” |

- **读到的数里有“不知道”时**（`null`）：那一项不参与比较。不知道收件有几条，就只按没收回的活判；不因为“不知道”报过载，也不因为“不知道”报正常——级别照常给，但总目录卡片和给母体队长的话里要照实带上“不知道”（“「做 PPT」的队长压着几条没读还不知道、8 件活没收回”）。静默那条本来就以“还有没读的收件”为前提：收件数不知道，就不按静默判。给母体队长的话里现在仍说“N 条回报没读”。它窄于实际数到的东西——统计范围是收件箱里一切还没处理的话（`nextTurn` + `nextStep`，都是 `UserMessage`，不看来源）。**建议**改成不带来源的“消息”（“还有 N 条消息没看”）；用哪个词由 Athena 定，定之前这句不算数（2026-12-01，待确认）。
- **三个数读的时候现算**：`captain_load` 工具、总目录（`SheetSummary.captain`）、母体视图（`MotherView.captains`）每次读都从各自的真相算一遍，不缓存、不过期。
- **什么时候查**（2026-12-01 定，W123）：**任何改动进这张图纸的流，都顺手查一次**——派了新活、活开始等锁、有人交来东西、队员状态变了，都算。原来只在队员状态变时查，全队安静着的时候静默过了线也没人知道。另有一个钟管静默：**只在这位队长还有没读的收件或没收回的活时才上**，到静默阈值查一次；没有未决就没有钟。这是给提醒者定过的原则搬进内核——醒着不打扰、静默才提醒（ADR-016）。
- **不刷屏**：过线报一次；一直过线，每 30 分钟最多再报一次；回到线下报一次“缓解了”。“上次什么时候报的”启动时从改动流里每张图纸最后一条 `captain.load` 重建，所以重启不重报已经报过的那次。
- **报的是数字，不是评价**：谁、几个、多久。怎么处置是母体队长的事（派人、改派、让这位队长先停一停），内核不替它决定，也不替过载的队长派活——那是“领袖只动脑”的规矩。
- **母体队长有工具看全貌**：`captain_load(sheetId?)` 返回每张图纸队长的三个数（读不到的数是 `null`；每次读现算）、在等的活和每把锁在谁手里。它拿着数字决定，不靠转述。
- **队长自己也能喊**：`escalate_load(reason)`——内核看到的只是数字，队长自己知道卡在哪。同一条通道送到母体队长，不改账。
- **母体队长自己也过线**：万神殿那张图纸标 `needs-you`，问用户（它是树根，有权 `ask_user`）。链子走到头：队员 → 队长 → 母体队长 → 用户。
- **怎么送**：母体队长在另一棵树里，`subagents.sendMessage` 到不了（只同树）。内核用自己的端口直接投递到它的会话（开头是 `[通知] [督察]`，标准 `UserMessage`，ADR-012）；它是冷的就唤醒。图纸之间仍然零直连——这是内核的记账通知，不是队员互相说话（ADR-013）。

---

## 4. 批注：你写一句，它去改

### 4.1 贴上去

```
annotation.create({ anchor: { kind:'node', id: 出图的 }, text })
内核：新建 Annotation{ status: 'pending' }；改动 annotation.created；
      给「出图的」发一条 UserMessage（source: user，开头「[批注 #A]」）→ 它被唤醒
```

### 4.2 它回应

队员看到 `[批注 #A]`，调 `ack_annotation(A, { reply: '收到，第 3 页我重排一下，两分钟。', eta: 120 })` → `status: 'fixing'`，`replies.push`；改动 `annotation.status`（图上批注 → 在改；队员角标 → 正在改，边框发亮）。

### 4.3 改好了

队员改完，调 `resolve_annotation(A, { summary: '第 3 页重排，字从 12 行减到 6 行。', changes: [changeId…] })` → `status: 'done'`；改动 `annotation.resolved`（批注变绿；卡片下“已改 N 处 · 看看前后”）。`changes` 里每一条都走命令流，所以“看看前后”和“撤销”天然有。

### 4.4 钉在哪，谁看到

| 钉在 | 谁收到 |
|---|---|
| 队员 | 那一位 |
| 连线 | `from` 和 `to` **两位**（可能因此开始一场商量） |
| 圈 | 圈主 + 圈里全体 |
| 队长 | 队长（可能触发“传新的理解”，第 6 节） |

批注存在超图里，不随会话滚走。“所有批注”面板读 `annotations`，按 status 分三组。处理完的不删。

---

## 5. 先断开、接上、拆掉、请走

| 动作 | 命令 | 内核做什么 | 图上 |
|---|---|---|---|
| 先断开 | `edge.disconnect` | `state = 'disconnected'`；之后交给这根线的活进 `hoarded` | 线在，中间留缺口，小标签“先断开了 · 点这里接回” |
| 接上 | `edge.reconnect` | `state = 'connected'`；`hoarded` 里的东西按原序一次性投递 | 线复原；“已接回 · 攒着的 N 件活交过去了” |
| 拆掉 | `edge.remove` | 整条 Edge 删掉（可撤销） | 线没了，只剩“撤销” |
| 请走一位 | `node.depart({ handOverTo })` | `live = false, departedAt`；连着的线 `cut`；活转给 `handOverTo`；东西队长保管 30 天 | 卡片没了；线断在原地，“谁 不在了 · 换个人接” |
| 换个人接 | `edge.retarget({ to })` | `edge.to = 新的`，`state = 'connected'`，投递 hoarded | 线接到新人 |
| 后悔 | `node.restore` | 30 天内恢复，线和活一起回来 | 人和线一起回来 |

“先断开时两头的东西不丢”：`hoarded` 存的是完整内容，在超图里。上游照常干活、照常 `hand_over`，只是攒着。

---

## 6. 传新的理解（回头路）

```
领导：「重点不对，我更关心 B 的风险。」
用户在队长身上贴批注 → 队长收到

队长判断哪些队员相关（调 trace_downstream(nodeId) 看这根线通到谁），对每位调：
   cognition_update(nodeId, { because: '领导更关心 B 的风险', changed: '风险是第一位的' })

内核：给那位队员发「理解更新单——因为：<because>；变了什么：<changed>。请你更新自己的理解，然后回报。」
队员自己改自己的认知，调 cognition_ack(updateId, { myChange: '我的理解变了什么' })
内核：记 CognitionEntry，改动 cognition.updated（图上“理解更新了——……”，带撤销）
队长收齐回报，告诉你「这一次要重画第 2、3 页」→ ask_user 让你点头 → 你点头 → 重新派活，只动要动的
```

两个原则：**队长只发更新单，不替队员改**；**重来之前先告诉你动哪里**。

---

## 7. 回流：坑回母体

```
1. 队员 agree 时带 { pit, fix } → Pit{ status: 'filled' }，图上绿记号
2. 队长提炼（去掉公司名、项目细节），调 pit_propose_return(pitId, { lesson })
3. 内核：ask_user（队长发）「把这条经验交回母体？交回 / 先不」+ detail: <lesson>
   （05 已定：回到母体之前，给用户看一眼）
4. 用户点“交回” → 母体新建 Lesson{ fromSheet }；Pit.status = 'returned'
   → 改动 lesson.adopted（母体）+ pit.returned（图纸）
   → 通知所有其他图纸的队长「母体新收了一条经验：<lesson>」，每位自己决定用不用（lesson_apply）
```

**图纸之间零直连。** `Lesson.fromSheet` 只是标注。

**继承怎么更新**（母体改了，各图纸怎么同步）：

- 母体的通用圈定义变了（多了一个可调项）：内核对每张图纸追加 `domain.inherited-refreshed`，inherited 圈重新读母体的 `gives` 和 `adjustable`，`settings` 保留（去掉母体不再允许的键），对活着的队员重做注册。
- 母体收了新 Lesson：通知，不是强制。

---

## 8. 孵化：从一句话到一支队伍（**第二步实现**）

A0 已定先做活图纸。这一节的机制现在设计好，**第二版实现**。

### 8.1 第一步：说想法、问清楚

```
sheet.create({ brief }) → 新建空 Sheet{ status: 'assembling' } → 母体队长（Hermes）拿到 brief
Hermes：ask_user 问几个问题（每个带建议答案），复述一遍，用户点“好”
```

**凡要用户报名字，选项里必须有一条“你先替我起一个临时的，随时能改”。**（Apollo 第 1 包第 4 条：问项目名单时用户两次都只点选项、没打字，靠这一项才生得出第一位队员。）写进 `ask_user` 工具的说明。

### 8.2 第二步：定队员和连线

第一版由 Hermes 照孵化简报做（Daedalus 定队员、怎么连，写进简报），不是算法。

### 8.3 第三步：出生——队长先出生为空壳（ADR-010）

```
1. ctx.agents.create() 队长（树根 lead）。Node{ kind: captain, assembling: true }；图上队长框出现，标“正在组队”
2. 队长按简报顺序，一位一位 startActivation({ provider: 'spawn', parent: 队长, name, prompt: 队员的 charter })
   每派一位：node.born + 进各圈（domain.member-joined）+ agent/created 监听里按成员关系注册本事；图上卡片落下 + 自我介绍
3. 全部到齐 → 队长 assembling: false；队长的框成员填满；改动 captain.sealed
4. 交接：母体把 handoff 当第一件工作交给队长 → 平台退到幕后
```

**交接前逐项核对**（Apollo 第 1 包第 3 条：队长接手时项目目录只有 3 份文件，出生模板 1 分钟后才出现，设计稿是队长自己去母体目录复制进来的）。交接这一步是一条命令 `sheet.handoff`，内核在执行前核对孵化简报的目录清单，缺的先补，补不了就标出来告诉用户“还差什么”，**不带着缺口交接**。

### 8.4 平台回来：新生一位

用户在队长身上写“加一位，管 S 项目的资料” → 队长调 `node_request_birth({ name, duty, charter, bounds, tools, edges })` → 转母体 → 母体 `startActivation` 派出（parent 是这张图纸的队长）→ `node.born`。

---

## 9. 内核给 agent 注册的工具

注册在 `agent.ctx.tools` 上，按 `kind` 分。工具的定义就是内核对 agent 的全部要求。

**工具名一律下划线写法**（`hand_over`、`task_assign`、`captain_load`……），和代码一致；带点号的是界面发给内核的命令（contracts §3）和改动流里的改动名（`task.assigned`、`captain.load`），三者不是一回事。（2026-12-01 对齐，W123）

### 9.1 队员的

| 工具 | 参数 | 干什么 |
|---|---|---|
| `hand_over(edgeId, thing)` | `{ key, what, detail? }` | 把活交给这根线的另一头 |
| `raise_issue(edgeId, { topic, want })` | | 接不了，开始商量 |
| `reply_negotiation(id, { text })` | | （☆ 退路）回这场商量一句 |
| `agree(negotiationId, { proposal?, pit?, fix? })` | | 谈成了 |
| `negotiation_status()` | | 我参与的商量：第几轮、上限几轮 |
| `ack_annotation(id, { reply, eta? })` | | 收到批注，先回一句 |
| `resolve_annotation(id, { summary, changes? })` | | 按批注改好了 |
| `cognition_ack(updateId, { myChange })` | | 我的理解变了什么 |
| `handoff_escalate(reason)` | | 这件活我定不了，要问用户（写进结果，让队长去问） |

### 9.2 队长的（也有队员的全部）

| 工具 | 参数 | 干什么 |
|---|---|---|
| `task_assign(nodeId, { what, forWhom, caresMost, deadline?, budget?, costCap?, writeScope? })` | | 派活，一人一张任务单。`writeScope` 声明这件活要占什么（hypergraph §2.10）；内核先拿锁再送 |
| `task_status(nodeId?)` | | 这张图纸的锁和队：谁占着什么、谁在等、排第几（§2.5） |
| `task_resume(taskId)` | | 把一件用户先放着的活重新排队 |
| `escalate_load(reason)` | | 队长自己喊“我压不住了，卡在……”，送到母体队长（§3.9） |
| `decide_negotiation(negotiationId, { decision, reason })` | | 仲裁一场商量 |
| `ask_user({ question, options, suggested? })` | | 问用户（转 DSH `userQuestions.ask`；队长是树根，有权） |
| **`negotiation_status(id?)`** | | **全队的商量**：谁跟谁、关于哪根线、第几轮、上限、双方最后一句。**Apollo 1：队长查轮数的地方** |
| `cognition_update(nodeId, { because, changed })` | | 发理解更新单 |
| `trace_downstream(nodeId)` | | 这根线通到谁（算“相关”） |
| `pit_propose_return(pitId, { lesson })` | | 提炼后提议回流 |
| `lesson_apply(lessonId, { how })` | | 把母体的一条经验用到本图纸 |
| `node_request_birth({ … })` | | 要新生一位队员（转母体） |
| `node_request_depart(nodeId, { handOverTo })` | | 要请走一位 |
| `sheet_handoff_check()` | | 交接前核对目录清单（8.3） |

### 9.3 母体圈主的

第一版母体的圈主不是独立 agent，是内核里的服务。圈主在图上是一个可点的节点；点它说话，由母体图纸的队长（万神殿团队的 Hermes）代答。

### 9.4 母体队长的（2026-12-01 加）

| 工具 | 参数 | 干什么 |
|---|---|---|
| `captain_load(sheetId?)` | | 每张图纸队长的三个数（没读的收件、没收回的活、静默多久；读不到的数是 null）、在等的活、每把锁在谁手里。每次读现算。督察靠它，不靠转述（§3.9） |

---

## 10. 花费怎么记

- DSH 的 `dsh-token-meter` 从会话日志回放算 token。内核在每轮结束、每场商量结束、每条批注改完时读一次相关队员的 token 用量，记进改动。
- 钱的换算：一张“模型 → 单价”配置表，默认空；空就只显示 token（界面说“花了 N 千字”）。
- 花费上限：母体“大模型管理”圈的 `adjustable` 里有一项 `costCap`（`sheet` 级）。队长 `task_assign` 给的 `costCap` 不超过它。超了 → `needs-you`：“花费到上限了，继续吗”。

---

## 11. DSH 约束清单（读源码得到的）

| 约束 | 来源 | 怎么绕 |
|---|---|---|
| 子代理不能直接问用户 | `dsh-user-questions/README.md` | 所有 `ask_user` 从队长发 |
| 子代理审批钉为 `never`，权限出生时固定 | `dsh-subagent/src/child-agent.ts` | 队员工具白名单只给安全的 |
| `tools.restrict` 名单必须是已知工具 | `dsh-tools/src/index.ts:179` | 逻辑名 → 实际名映射 |
| `sendMessage` 只在同树 | `dsh-subagent/src/index.ts:368` | 图纸之间走母体数据 |
| `startActivation` 要活的 parent | `dsh-subagent/src/index.ts:275` | 队长先出生（8.3） |
| 不往会话日志追加自定义事件 | `practices.md` | 所有给队员的都是 `UserMessage`，文本带标记 |
| 深度默认 1、在场名额默认 8。**都是宿主的用户设置**（`.volatile()`）：用户在工作台上随时能改，用户改的盖过 bundle 配的；宿主每次新派或冷恢复前现读名额。名额没有公开读法，深度有（`resolveMaxDepth()`） | `dsh-subagent/src/index.ts:186–198, 239`、`manager.ts:337`；README“Delegation settings”“Activation capacity” | 内核不记“名额是几”，只认宿主的拒绝：被拒了才排 `capacity` 锁（hypergraph-model §2.10 第 5 条）。深度这一项内核用不到：它直接调服务、不传请求深度，队员恒为深度 1（`manager.ts:337` 只看请求里的深度）；这项设置管的是宿主“派子代理的工具”，不是为了嵌套。**bundle 两项都不配，用宿主默认**（Hestia 定，理由见 ADR-015 演进说明） |

---

## 12. Apollo 第 1 包回流：四条各自的落点

| Apollo 的条 | 落在哪 | 状态 |
|---|---|---|
| 1 轮数没地方查 | 3.2 内核数；3.3 用户查 + 队长查（`negotiation_status` 工具） | ✓ 本版 |
| 2 商量过程用户看不到 | 3.8 图上气泡 + 面板一列一列；数据源 `Negotiation.rounds` | ✓ 本版，第一版就要有 |
| 3 交接缺文件 | 8.3 `sheet.handoff` 前逐项核对目录清单 | ✓ 本版 |
| 4 问名字要备“你先替我起一个” | 8.1 `ask_user` 工具的说明 | ✓ 本版 |

这是第一次有项目团队替我们验证“纸上设计”和“实际跑起来”的差别。四条都在纸上设计里有位置，但**没有一条是我在纸上先想到的**——都是跑起来才冒出来的。记进 lessons。

---

## 13. 万神殿自己踩的三个坑：落点（2026-12-01，W87）

来源：Hermes 的架构笔记 §1–§3 和末尾三条“待补”。用户原话「你解呀，互相能够配合着合作起来」——不许留成待补。这次是万神殿自己替产品踩的坑，每条落一个节号。

| 坑 | 落在哪 | 状态 |
|---|---|---|
| 1 几十位队员时，锁怎么分 | hypergraph §2.10（任务、锁、七条规则）；本文 §2.5（怎么走）；contracts §3.9；ADR-015 | ✓ 本版。锁的对象是任务，不是内核的写入：图上的事实仍只有一个写者 |
| 2 队员在等锁时，用户看到什么、能做什么 | 本文 §1.1、§2.5（四种样子 + 三个动作）；contracts §1 `NodeView.tasks`、§3.9；Athena 画第四种状态 | ✓ 本版。“在等锁”永远不能画成“空闲” |
| 3 队长自己过载，谁督察队长 | 本文 §3.9（母体督察队长：三个数、两条线、什么时候查、`captain_load` 工具）、§9.4；contracts §1 `SheetSummary.captain`、§2 `MotherView.captains`、§13；ADR-016 | ✓ 本版。链子补全：队员 → 队长 → 母体队长 → 用户 |

和 Apollo 那四条一样：三处纸上都有位置，但**没有一条是纸上先想到的**。
