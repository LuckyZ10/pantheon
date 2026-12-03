# 七位接上图纸：图纸上的队员接到现在的 Bot 本人

**简体中文（权威）** | [English](attach-live-bots.en.md)

> 状态：**设计稿（待领袖认可）**。用户拍板的只有一句：第一张图纸「跟现在的七位接着说」，图上的队员接现在这七位本人和原对话，不用档案副本开新对话（2026-12-03，选择卡上定的，Hermes 在 W279 任务书里转述）。其余每条都标了性质。
> **这份是设计稿；已经定了的和它对不上的地方以 [ADR-019](adr/ADR-019-接上活着的Bot用编号当身份证.md) 为准**（2026-12-04 加；ADR-019 还是草案，待 Hermes 过目）。逐条对账在 ADR-019「对账」第一节；正文只有两处改动：去掉一个真实的 Bot 编号样本，改一处中英夹杂的用词。
> 所据提交：万神殿主线 `52e9d4e`；宿主各包 `0.2.2-rc.5`；DS Bot `0.4.3`。引行号都按这几个版本。
> 读完这份只要记住一句：**Bot 稳定编号当身份证，会话编号只是它此刻住在哪个房间。**

## 人话摘要

现在万神殿给自己造的队员，都是新开的对话——图纸上有七个名字，但和你天天聊的那七位不是同一个人。这份设计让图纸上的名字指向你现在就在聊的那位本人：你在图上点一下 Iris，接的就是 Iris 本人和她原来的记忆。

要改的只有一件事：以前万神殿用「对话编号」认人，可是一位 Bot 的对话会换（压缩一次就换一个编号），所以认不准。改成用「Bot 编号」认人——这个编号从 Bot 出生起就不变。认准了人，叫醒、送批注、看对话都顺着这个编号去找它现在住在哪个对话里。

有三样东西要当心：万神殿和 DS Bot 都往同一位身上挂工具（两个主人）；图上看到的对话和 DS Bot 聊天窗里的可能不是同一份（串话）；万神殿给队员写的一份「你是谁」会和 DS Bot 给 Bot 写的重复（多一份提示）。每一样都写了怎么防。

分四步落地，第二步做完用户就能在图上点一位队员接着说。

---

## 1. 为什么要改（Theseus 的调查，逐条对过源码）

Theseus 的 W277 原文我**没拿到**（我对话里搜不到）。下表是我按 Hermes 任务书里列的改动点，逐条对主线源码核出来的；Theseus 标「推断」的那一条我自己读宿主源码查实了。读代码得出、没有真跑，全部算**推断**。

| # | Theseus 说的 | 我核到的（所据 `52e9d4e`） | 结论 |
|---|---|---|---|
| 1 | 档案没有身份字段 | `TeamSpec`、`TeamMemberSpec` 在 `core/src/kernel.ts:144–163`，`NodeRecord` 在 `core/src/model.ts:95–115`；都没有「这是哪个 Bot」的字段 | 成立 |
| 2 | 每次启动都出生 | `dsh-adapter/src/team.ts:19–45` `bootstrapTeam`：图纸有了就空操作，队长没 `sessionId` 就 `agents.create`，队员没 `sessionId` 就 `startActivation`；`index.ts:128–130` 每次插件启动都跑 | 成立 |
| 3 | 按会话编号认人 | `kernel.ts:211` `nodeBySession: Map<会话编号, 队员>`；`:409–415` 重建；`nodeOfSession`（`:1722`）、`briefing`（`:1745`）和所有队员工具都按会话编号查 | 成立 |
| 4 | 冷队员叫醒走不通（推断） | `agents.ts:167–202`：冷队员走 `subagents().prompt`。宿主 `dsh-subagent/src/manager.ts:586–619` `resolveCreationAncestry`：子会话头要有 `parentSession` 且投影里有 `subagent` 身份，否则 `:618` 抛 `agent "…" is not a member of this subagent tree`（`UNAUTHORIZED`）。DS Bot 的普通根会话没有这两样 | **成立**（我读了宿主原文） |
| 5 | 只读一个会话 | `agents.ts:137–152` `eventsOf` 只认一个编号；`:218` `conversation` 只认 `node.sessionId` | 成立，且比说的更严重：Bot 的历史分好几段，各是一个会话（§3.4） |
| 6 | 批注走 `agents.send` | `kernel.ts:1456–1461` `notifyAnchor`、`:1463–1469` `notifyEnds` | 成立，但**不用改内核**：改 `agents.send` 里面的投递路径就行（§5） |

**DS Bot 那边怎么认人（原文）**：稳定的是 `bot.id`（形如 `session-<uuid>`），`bot.sessionId` 是当前这一段；`threads.js:13` `currentSession = bot => bot?.sessionId ?? bot?.id`；`store.js:1042` `chatOf = botId => sessionIdOf(botOf(botId)?.sessionId) ?? botId`。换段时旧段进 `bot.segments`、新段写进 `bot.sessionId`（`threads.js:105–118`）。

**实测 state.json（只读，只看键名和编号，2026-12-03）**：八位里每位 `segments[0].sessionId` 就是自己的 `bot.id`，当前 `bot.sessionId` 都不等于 `bot.id`；段数 3–12 不等。

## 2. 身份怎么带（问题 a）

### 2.1 加什么字段

**本人建议**：`TeamMemberSpec` 加一个可选字段 `botId?: string`——这位队员接的是哪个 Bot。`NodeRecord` 同样加 `botId?: string`。

- 不叫 `sessionId`：它本来就不是会话编号。
- 可选：不填就是今天的样子（出生一个新对话）。两种队员在同一张图上并存。
- 放 `TeamMemberSpec` 和 `NodeRecord` 两处，不另立表：队员记录本来就是「这位是谁」的唯一出处（ADR-003 事实只存一处）。
- 这是**加字段**，按 `contracts.md:509` 算小版本；它不进界面契约（界面不需要知道 Bot 编号），所以**契约线上不加字段**，只改内核持久化记录和适配层。算不算契约改动这一条，**待 Atlas 确认**（契约是他的领域）。

### 2.2 从哪来

八个编号 Hermes 已给（W279 任务书附的），和 state.json 里逐个对上。编号不写进这份公开文档——**事实只存一处**：写进母体图的 team-spec 文件，文档只指向它。

### 2.3 现有母体图怎么升级

**原文**：现有 `team-spec-pantheon.json` **不是** `TeamSpec` 的形状。它是以 Bot 名为键的一张表，每条只有 `name / role / color / work_dir / charter` 五个键，没有 `id`、`duty`、`bounds`，也没有任何编号。

所以不是「加一个字段」，而是**要重新生成一份**。**本人建议**：

1. 从 state.json 读八位的 `bot.id`，按名字对上；
2. `duty` 从 `role` 来，`bounds` 先留空（Bot 的宪章里写了「不管的事」的，等 Athena 定要不要拆出来）；
3. 队长 = Hermes，队员 = 其余七位；
4. 生成器放在适配层的一个脚本里，以后八位有增减重跑一遍——**不让手抄编号**。

`importTeam`（`kernel.ts:1768–1806`）对已存在的图纸是空操作，所以已经导过的母体图不会自动升级。**本人建议**：`importTeam` 加一条——图纸存在时，只把 `botId` 补进对得上名字的队员，别的什么都不动。这是一次性迁移，写进改动流（可撤销）。

## 3. 认人：内核按 Bot 编号查，不按会话编号（问题 b、c）

### 3.1 两个索引，一个真相

今天 `nodeBySession` 一个索引管所有事。**本人建议**改成：

- `nodeBySession` 留着——出生出来的队员、`agent/created` 时挂工具，还是按会话认；
- 新加 `nodeByBot: Map<Bot编号, 队员>`——带 `botId` 的队员按它认；
- 所有 `this.nodeBySession.get(sessionId)` 的调用点（`kernel.ts` 里 15 处 `this.nodeBySession.get(`，按 `52e9d4e` 数的）前面过一道 `nodeOf(sessionId)`：先查会话，查不到就把会话编号翻成 Bot 编号再查。

「会话编号 → Bot 编号」这一步，内核**不自己知道**。它需要一个口子（Port），由适配层填。

### 3.2 口子长什么样

```
/** 适配层填：这个会话是哪个 Bot 的；不是任何 Bot 的回 undefined。 */
sessionBot?: (sessionId: string) => string | undefined
/** 适配层填：这个 Bot 现在住在哪个会话；没有回 undefined。 */
botSession?: (botId: string) => string | undefined
```

放进 `KernelOptions`（`kernel.ts:176–181`），和 `store`、`agents` 并列。测试里不填，行为和今天完全一样。

**为什么不让内核直接读 DS Bot 的 state.json**：内核不依赖界面、不依赖 DSH 的接口（已定选型）；state.json 是 DS Bot 的私有格式，内核读了就被它绑死。

### 3.3 适配层怎么填这两个口子

**本人建议**：适配层问宿主。DS Bot 自己用 `ctx.provide('dsBotPlugins', …)`（`plugins/index.js:3103`）对外提供过服务，照这个样子——但 Theseus 说「DS Bot 无 ctx.set」，我**没查到** DS Bot 现在提供「按 Bot 编号查会话」的服务。

所以分两档：

- **正路**（要 DS Bot 配合，**待 Hermes 决定要不要提**）：DS Bot 再 `ctx.provide('dsBotRoster', { chatOf, selfOf, botOf })`——这三个函数它已经有了（`store.js:1042、1138`，`store.js:1252` 挂在 `rt` 上）。万神殿 `ctx.get('dsBotRoster')` 可选读，读不到就当没有。
- **兜底**（不动 DS Bot）：适配层自己读 DS Bot 的 HTTP 接口 `GET /v1/bots`（`api/routes.js:1074–1134`），回每位的 `id` 和 `sessionId`。**但令牌从哪来我没查到**（`api/auth.js` 不许读），这条先不写死。

**本人的判断**：正路更干净，而且 DS Bot 已经对外提供过两个服务，不是先例之外的事。但这是跨仓库的请求，不由我定。

### 3.4 会话换了怎么办

三种换法，三种处理（**全部本人建议**）：

| 换法 | DS Bot 那边发生什么 | 万神殿要做什么 |
|---|---|---|
| 压缩换段（最常见） | `bot.sessionId` 指向新段，旧段进 `segments` | **什么都不做**。`nodeOf(sessionId)` 每次都现问，新会话一来就对上。`agent/created` 带 `source:'resume'` 或 `'compact'` 再发一次（宿主 `dsh-agent-loop/src/index.ts:638、826`），`mountMember` 认出来、补挂工具 |
| 重启 DSH | 所有 agent 冷了 | 同上。用户点一位队员，`resolveAgent` 把它叫活，`agent/created` 补挂 |
| 用户在 DS Bot 里「新开对话」 | 同压缩换段 | 同上 |

关键一条：**`node.sessionId` 对带 `botId` 的队员不再是真相**，只是「上次见到它住在哪」。真相是 `botSession(botId)`。所以：

- `node.sessionId` 照旧写（别的代码还要用它判断「出生了没有」），但带 `botId` 的队员**每次用之前现查**；
- `conversationIdOf`（`kernel.ts:734`）对带 `botId` 的队员回 `bot:<botId>`，不回会话编号——这样界面按 `conversationId` 合并推送时，换段前后是同一个对话（`contracts.md:662`）。

### 3.5 「原对话」怎么读

这是 Theseus 第 5 条的深处。`eventsOf`（`agents.ts:137–152`）只读 `node.sessionId` 那一段。Bot 的历史是好几段。

**本人建议**：`AgentPort.conversation` 对带 `botId` 的队员，按 `segments` 倒着读——先读当前段，不够 `limit` 再读上一段，直到够或读完。每段读法不变。

**限制如实写**：段与段之间 DS Bot 会写一段交接说明（`segments[].hasNote`），万神殿不另做处理，照会话事件读出来是什么就是什么。翻页游标 `beforeMessageId` 跨段时可能找不到——找不到就按今天的规矩报「翻不到那一页了」，不悄悄跳。

## 4. 出生怎么跳过（问题 b）

`bootstrapTeam`（`team.ts:19–45`）**本人建议**改成：

```
队长：有 botId → 不 create，记 node.sessionId = botSession(botId) ?? botId；sealCaptain
队员：有 botId → 不 startActivation，记 node.sessionId = botSession(botId) ?? botId
```

三条细则：

1. **`botSession` 回 `undefined` 时用 `botId` 本身**：实测每位 `segments[0].sessionId === bot.id`，第一段就是它。这是兜底，不是依赖。
2. **不发出生那句话**。今天出生会给队长和队员各发一段 charter 当第一条消息（`team.ts:27–31、35–40`）。接的是本人，宪章早就在它的对话里了，再发一遍是吵它。
3. **`assembling` 直接合上**：`sheet.assembling = false`、队长 `assembling = false`，和 `sealCaptain` 做的一样（`kernel.ts:1809–1815`）。没有「正在组队」这个阶段。

## 5. 冷队员怎么叫醒（问题 d）

### 5.1 结论

**本人建议**：不走 HTTP，走宿主已经有的口子 `sessionController.resolveAgent`，然后 `agent.followup`。

```
带 botId 的队员：sessionController.resolveAgent(botSession(botId) ?? botId)
                 → 活的直接给；冷的宿主自己 resume（同一会话并发去重）
                 → agent.followup(createUserMessage({ content, source: { kind: 'user' } }))
出生出来的队员：照旧 subagents.prompt（它们本来就是子代理，这条路通）
```

### 5.2 为什么是这个

- **宿主原文**（`dsh-api-session-controller/src/agent.ts:151–210`）：`resolveAgent` 活的直接给、冷的自己 `resume`、同一会话并发去重（`:175–179`）；是子代理会话回 `session/agent-busy`，写权被占回 `session/writer-held`。DS Bot 自己就用它（`delivery.js:16–24`，一百多处 `rt.resolveAgent`）。
- **`agent/created` 会再发**（`dsh-agent-loop/src/index.ts:638`，`source:'resume'`），万神殿的 `mountMember` 认出来就补挂工具。
- **为什么不是 HTTP**：`POST /v1/bots/:id/messages` 是给**进程外**的调用方用的，要令牌；令牌从哪来我没查到（`api/auth.js` 不许读）。进程内有一条不要令牌的路，就不该绕出去。**有没有不用令牌的路**——这条就是。

### 5.3 `agents.send` 改成什么样

`agents.ts:167–202` 的分支从两条变三条（**本人建议**）：

```
带 botId 的队员 → §5.1 那条
队长 / 活着的   → 照旧（followup）
冷的出生队员   → 照旧（先叫队长，再 subagents.prompt）
```

`notifyAnchor`、`notifyEnds`、`node.talk`、`task.assign`——**内核一行不用改**。它们都调 `agents.send`，`send` 里面认出是 Bot 就走新路。这就是 Theseus 第 6 条的答案：批注还是走 `agents.send`，变的是 `send` 里面。

### 5.4 叫不醒怎么办

`resolveAgent` 回错时（`session/not-found`、`session/writer-held`、`gateway/internal`）翻成和今天冷队员一样的两句：「这位队员现在叫不醒，这句话没送到」／「过一会儿再说一次；还不行就先跟队长说」。`KernelError('unknown', …)`，和 `agents.ts:200` 同一对。

## 6. 批注怎么送到本人手上（问题 e）

答案在 §5.3：**还是 `agents.send`**。补两条细则（**本人建议**）：

- 批注的标记格式不变（`contracts.md:513–524`）：`[批注 #A]`。本人收到时它已经带着万神殿的队员工具（`mountMember` 挂的），`ack_annotation` 按得动。
- **送批注前先确认挂上了**。`resolveAgent` 回来后、`followup` 之前，查 `mounts.has(agent.id)`；没挂就先 `mountMember` 一次。`agent/created` 是串行等的（宿主 `dsh-agent/src/runtime-types.ts:291`），理论上回来时已经挂好；这一查是保险，防插件重载后账和宿主对不上。

## 7. Theseus 没查到底的三处（问题 f）

三处我都读了源码。**全部是推断，没跑**；每处最后列了要 Theseus 真跑的。

### 7.1 两个主人（`unloadPantheon`）

**是什么**：万神殿往队员身上挂工具，记在 `MemberMounts`（`tools.ts:388–438`），按**会话编号**记账；卸载时 `disposeAll`（`:427–437`）一位一位卸。DS Bot 也在同一会话上挂工具和遮罩，记在它自己的 `scoped` 表里，也按**会话编号**（`tools.js:2266–2280`）。

**风险在哪**：

1. **DS Bot 的遮罩可能遮掉万神殿的工具**。`maskPluginTools`（`tools.js:2095–2171`）按前缀/精确名拒绝工具：`prefixes`、`exact` 来自 `rt.pluginDeniedRules(botId)`。万神殿的工具名（`hand_over`、`ack_annotation`、`task_assign`…）在不在某个 Bot 的拒绝清单里，**我没查**——这是用户在 DS Bot 插件页配的。
2. **换段后账对不上**。万神殿的账按会话编号。Bot 压缩换段，新会话上 `agent/created` 再发，`mountMember` 挂上、记进账——**旧段的账还留着**，`disposeAll` 会去卸一个已经不存在的 agent 上的工具。`unmount` 里每个 `dispose()` 抛了都接着往下走（`:415–421`），不会卡住，但会留一条报错日志。
3. **卸载次序**。`unloadPantheon`（`tools.ts:453–461`）先卸工具、再关内核、最后关储物柜，这个次序对。DS Bot 的工具不归万神殿管，万神殿卸了不影响 DS Bot 的——两本是两本。

**怎么防**（**本人建议**）：

- 风险 1：`mountMember` 挂完已经核过「看得见才算」（`tools.ts:485–492`，`missing` 非空就抛）。这已经防住了「被遮掉还不知道」。**要加一条**：被遮掉时日志里写清楚是哪位、哪个工具，不只写数字。
- 风险 2：`MemberMounts` 记账时多记一个 `botId`（有就记）；`agent/disposed` 时（宿主 `runtime-types.ts:300`）按会话编号把那条账划掉。换段后旧 agent 一定 disposed，账就干净了。
- 风险 3：不用防，已经对。

**要 Theseus 真跑**：① 开一位 Bot，看 `agent.ctx.tools.definitions(agent)` 里万神殿的工具在不在、`restrict` 有没有把它们拒了；② 人为换一段（发够多让它压缩），看 `MemberMounts` 里旧段那条有没有被划掉、卸载插件时有没有报错。

### 7.2 串话（`onAgentMessage`）

**是什么**：`onAgentMessage`（`kernel.ts:1600–1613`）按会话编号认队员，只记 `by:'node'` 的回话，触发 `onNegotiationReply`、记 `flow.node-said`、推对话。用户说的由命令侧记。`toMessage`（`agents.ts:45–59`）只认 `source.kind === 'user'` 的 `user/message` 和 `assistant/message`。

**我先纠正自己取证时的一处错**：我原以为用户在 DS Bot 聊天窗说的话会被记成 `flow.node-said`。读了 `:1605`——`by !== 'node'` 直接 return，**不会**。

**真正的风险在哪**：

1. **DS Bot 送的话，万神殿一条都看不见**。DS Bot 自己投递用 `source.kind = 'bot'`（`constants.js:41` `SOURCE_KIND = 'bot'`）。`toMessage` 只认 `'user'`，所以 Hermes 派给 Iris 的活、Iris 交回的回报——在图上打开 Iris 的对话，**这些一条都没有**。只有 Iris 自己回的话（`assistant/message`）和用户亲手打的字在。这不是串话，是**缺话**：用户以为看到了她的原对话，其实只看到一半。
2. **`conversationOf` 给用户的话剥标记**（`kernel.ts:751`，`MARKER_LEADING`）：用户在 DS Bot 里打的字开头要恰好是 `[批注 #` 之类的，会被当成万神殿的标记剥掉。概率低，但存在。
3. **万神殿送的话以 `source.kind:'user'` 落进 Bot 的对话**（§5.1）。DS Bot 聊天窗里会显示成「用户说的」——用户在两个窗口看到自己「说」了没说过的话。这是**真正的串话**，方向是万神殿 → DS Bot。

**怎么防**（**本人建议**）：

- 风险 1：`toMessage` 加认 `source.kind === 'bot'`，`by` 记成一个新值 `'teammate'`（不是 `'user'`、不是 `'node'`），`text` 照抄。`onAgentMessage` 对 `'teammate'` 和 `'user'` 一样不记 `flow.node-said`。界面怎么显示「别人说的话」归 Athena 定——**待设计确认**。
- 风险 2：`MARKER_LEADING` 只对万神殿自己送进去的消息剥——办法是送的时候带一个只有万神殿认得的 source 字段，读的时候看字段剥，不靠正则猜。**待 Atlas 看宿主 `MessageSource` 允不允许自定义字段**；不允许就退回只对 `by:'node'` 剥。
- 风险 3：万神殿送的话用宿主的 `source: { kind: 'user', rpcId }` 走 `sessionController.prompt`（`commands.ts:321–387`），和 DS Bot 走同一条——DS Bot 聊天窗靠 `rpcId` 前缀认自己的（`api/runs.js:1908` 用 `api:<keyId>:<runId>:v`）。万神殿用自己的前缀，DS Bot 就能认出这不是它送的。**但 DS Bot 聊天窗会不会把它显示成别的样子，我没查**。

**要 Theseus 真跑**：① 万神殿给一位 Bot 送一句话，看 DS Bot 聊天窗里这条显示成什么（用户说的／别的）；② 在 DS Bot 里让 Hermes 派 Iris 一件活，然后在图上开 Iris 的对话，看派活那句在不在；③ 用户在 DS Bot 里打一句开头是 `[批注 #1]`，看图上对话剥不剥。

### 7.3 多一份提示（`briefingText`）

**是什么**：`briefingText`（`tools.ts:289–313`）给每位队员写一节系统提示「# 你在这支队伍里」：身份＋charter＋bounds＋要求＋连线＋规矩＋队长的五样本事，order 10200，按 `context.agent?.id` 现查（`:522–534`）。接上本人后，这节会**叠在** DS Bot 给 Bot 的 `bot.instructions` 之上。

**风险在哪**：

1. **charter 重复**。`briefingText` 第 293 行放整段 charter。Bot 的 `instructions` 里就是同一段宪章。同一段话在系统提示里出现两遍。
2. **两份「你是谁」打架**。万神殿说「你是「Iris（前端开发）」。<duty>」，DS Bot 说「你是 Iris，彩虹…」。措辞不同、职位相同，模型多半能容忍，但不是零风险。
3. **规矩那一段和 DS Bot 的工具冲突**。`briefingText:301` 说「只有用户知道的事，写进你的结果里，让队长去问，不要自己猜」；`:307` 说队长「用宿主的 ask_user_question 去问」。DS Bot 的规矩（`tools.js:2292`）是「Bots cannot use ask_user_question. Ask with ask_user in your own chat」——**两句直接矛盾**。

**怎么防**（**本人建议**）：

- 风险 1、2：带 `botId` 的队员，`briefingText` **不放 charter、不放身份那句**——只放「你在这支队伍里」之后的部分：要求、连线、规矩、队长的本事。宪章归 DS Bot 一处写（事实只存一处）。
- 风险 3：`briefingText:307` 那句改成「只有用户知道的事才用宿主的 ask_user 去问」——万神殿在 DS Bot 里跑的时候，`ask_user_question` 本来就被 DS Bot 拦了。这句改不改**待 Atlas 确认**（他写过队长的五样本事）。

**要 Theseus 真跑**：接上一位 Bot 后，把它的系统提示整段打出来（`ctx.systemPrompt` 组装结果），看 charter 是不是两遍、两份「你是谁」长什么样。

## 8. 分几步落地（问题 g）

**本人建议**，依赖顺序从上到下。每步谁做照 Hermes 的分工：Atlas 实现、Iris 界面、Theseus 验证。

| 步 | 做什么 | 谁 | 依赖 | 做完用户能 |
|---|---|---|---|---|
| 1 | `TeamMemberSpec`、`NodeRecord` 加 `botId`；`KernelOptions` 加 `sessionBot`、`botSession` 两个口子；`nodeOf(sessionId)` 包住 15 处 `nodeBySession.get`。不填口子时行为和今天一样（测试全绿为准） | Atlas | 无 | 看不出变化 |
| 2 | 适配层填口子：`ctx.get('dsBotRoster')` 可选读，读不到回 `undefined`；`bootstrapTeam` 见 `botId` 跳过出生；`agents.send` 加第一条分支（`resolveAgent` → `followup`）；重新生成母体图 team-spec（八个编号）；`importTeam` 补 `botId` 的一次性迁移 | Atlas | 步 1；**正路要 DS Bot 加 `ctx.provide('dsBotRoster')`，兜底不要** | **在图上点一位队员，接着说。批注送得到。** 对话只看得到当前段 |
| 3 | `conversation` 跨段读；`conversationIdOf` 对 Bot 回 `bot:<id>`；`toMessage` 认 `source.kind:'bot'` 记 `'teammate'`；`briefingText` 对 Bot 不放 charter 和身份；`MemberMounts` 记 `botId`、`agent/disposed` 划账 | Atlas；界面显示「别人说的话」归 Iris＋Athena | 步 2 | 看到完整原对话；两个主人的账干净 |
| 4 | 送话走 `sessionController.prompt` 带 `rpcId` 前缀；`MARKER_LEADING` 改成按字段剥；`briefingText:307` 改措辞（待 Atlas） | Atlas | 步 3；**要 Theseus 先跑 §7.2 的①** | DS Bot 聊天窗里万神殿送的话不再是「用户说的」 |

**步 2 的前提**要先定：DS Bot 加不加 `dsBotRoster`。不加就走兜底（HTTP 读 `/v1/bots`），但令牌从哪来没查到——**这条要先 Theseus 查**，不然步 2 开不了工。

## 9. 已定与待定

**用户拍板**（经 Hermes 转述，我没见到选择卡原文）：
- 第一张图纸跟现在的七位接着说，不用档案副本开新对话。

**领袖认可**（W279 任务书原文）：
- 「要改的全在万神殿侧，宿主和 DS Bot 不用动」——Theseus 的结论，Hermes 读的是回报。**我核后有一条保留**：§3.3 正路要 DS Bot 加一个 `ctx.provide`。不加也行（兜底），但要先查令牌。这条**待 Hermes 定**。
- 「HTTP 接口是不是正路、令牌从哪来、有没有不用令牌的路」——§5.2 答：不是正路；令牌没查到；不用令牌的路是 `sessionController.resolveAgent`。

**本人建议**（这份文档的全部「本人建议」标处）：
- 字段叫 `botId`，放 `TeamMemberSpec` 和 `NodeRecord`，可选；
- 两个索引、两个口子；
- 叫醒走 `resolveAgent`；
- `briefingText` 对 Bot 不放 charter；
- `toMessage` 加 `'teammate'`；
- 四步落地。

**待定**：
- DS Bot 加不加 `dsBotRoster`——待 Hermes；
- `botId` 算不算契约改动、`briefingText:307` 改不改措辞——待 Atlas；
- 「别人说的话」在对话里怎么显示——待 Athena（Iris 实现）；
- HTTP 令牌从哪来——待 Theseus 查（只在 Hermes 不选正路时才要）。

## 10. 要 Theseus 真跑的清单

全部是读代码得出的推断，一条都没跑。按步排：

| # | 跑什么 | 证明什么 | 步 |
|---|---|---|---|
| T1 | 一位 Bot 冷着，万神殿 `resolveAgent(botSession(botId))` 再 `followup`，看话到没到、`agent/created` 发没发 | §5.1 这条路通 | 2 |
| T2 | 同一位并发送两句，看 `resolveAgent` 去重、不抛 `writer-held` | 并发安全 | 2 |
| T3 | 人为让它压缩换一段，再送一句，看还送得到、`mountMember` 补挂 | §3.4 换段不用管 | 2 |
| T4 | 图上开一位 Bot 的对话，和 DS Bot 聊天窗并排看，数一数少了哪些 | §7.2 风险 1「缺话」 | 3 |
| T5 | §7.1 的①② | 两个主人 | 3 |
| T6 | §7.2 的①②③ | 串话、剥标记 | 3、4 |
| T7 | §7.3：打整段系统提示 | 多一份提示 | 3 |
| T8 | 母体图 team-spec 重新生成后 `importTeam`，看八位 `botId` 都补上了、别的没动 | §2.3 迁移 | 2 |

## 附：这份文档没做的

- 没写 ADR。这份是设计稿，等 Hermes 认可步 2 的前提后再写 ADR-019（「Bot 编号当身份证」），把这份里「本人建议」升格成「已定」的才进去。
- 没改 `contracts.md`。`botId` 不进契约线（§2.1）；`ConversationMessage.by` 加 `'teammate'` 是契约改动（加字段值＝小版本），留到步 3 写。
- 没查 DS Bot 的 `pluginDeniedRules` 对八位各拒了哪些工具名（§7.1 风险 1）——那是用户的配置，不在源码里。
- 没拿到 Theseus W277 原文。§1 的表是我按任务书清单逐条对的，和他原文的措辞可能有出入。
