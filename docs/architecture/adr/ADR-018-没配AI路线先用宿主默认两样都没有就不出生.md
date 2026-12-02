# ADR-018 · 没配 AI 路线：先用宿主默认，两样都没有就不出生

**简体中文（权威）** | [English](ADR-018-没配AI路线先用宿主默认两样都没有就不出生.en.md)

> **人话摘要：**一支队伍要干活，每位队员都得知道“用哪个 AI”。以前万神殿只认自己配置里写的那一个，没写就等于谁都没 AI：队伍照样出生，到第一次说话才出错，还把方向指错，说成「AI 的授权没配好」。现在分三步：先看万神殿配置里写的；没写，就用你在 DeepSeek Harness「设置 → 模型」里选的那个；两样都没有，队伍不出生，图上直接写「这支队伍还没配 AI」和去哪里配。你配好了，把万神殿关掉再打开，它接着出生。

- 状态：**已定，待 Athena 两处定稿**（2026-12-03；草案写于 2026-12-02）。方向 Hermes 已点头（W242、W251）；修法 Atlas 已落地（PR #37，头 `f4d2da9`，未合），逐条对过（文末「对账」一节）。还悬着的只有两处，都归 Athena：两句话的字（句 2、句 3）、被拒时队员的名牌。她定稿前按下面的草稿和 Atlas 落地的做；她定了字，以她的为准，这里补一句演进说明。
- 范围：队员用哪个 AI 路线由谁定；两样都没有时怎么办；图上怎么说。按队员选 AI 档位（「回答问题的 AI」）不在这次。
- 权威定义：本文「决定」一节。落到 `contracts.md` §7 错误话表和 `packages/contract/src/schema.ts` 的那几处由 Atlas 那笔同步；本 ADR 只记理由和边界。
- 两句话（句 2、句 3）先用下面的草稿；**定稿权在 Athena**，她改了字以她的为准。页名照宿主自己的中文说明写。

## 背景

- Atlas W235 查出（读代码核实、没跑）：不配 `modelRoute` 时谁都没模型，暖路径也一样。`agents.ts:64` 的注释「不配就用宿主默认」不成立；`index.ts:31` 把 `modelRoute` 写成「开发和测试用」。
- 原文（所据提交 `9fa7929`）：`index.ts:92` 只在配置里有 `modelRoute` 时才把它当 `agentOptions` 传下去，`agents.ts:218、233` 没有就不传。宿主不替通过 `ctx.agents.create`、`startActivation` 建出来的 agent 套默认模型，要入口自己去问 `agentDefaultModel`（dsh-agent-default-model 的 README.zh.md:28：「因此创建 agent 的入口查询它，而不必重新实现默认值」）。
- 出生不查模型，第一次用模型才抛 `has no provider/model`（dsh-agent-loop/src/agent.ts:294–296）。所以今天不配路线，队伍是带着病出生：图上看不出问题，一说话才出错。
- 出错那句话还指错方向：`humanProblem`（`agents.ts:34`）把 `no provider` 也归成「AI 的授权还没配好」，宿主那句正好撞上。路线丢了，不是授权没配。
- 宿主部分读的是 DSH 0.2.2-rc.5 的源码和说明，没有跑过；路径都相对于 `app.asar` 里的 `dsh/node_modules/@deepseek-ai/`。
- 依据和验证状态（W242 第 4 点「不能只写日志」原是我按代码现状的推断）：〔推断，已核实〕图纸会一直“正在组队”、底栏却写「一切正常」——`project.ts:212–223、232–250`（`9fa7929`），Atlas 的测试钉住了（`birth-refused.test.ts` 第 183 行那条：没被拒的图纸不受影响；第 76 行那条：被拒的说“需要你”）。〔原文，转述〕真宿主 `dsh web` 不把插件的 `ctx.logger` 日志打到终端、也不落文件，只进内存——Atlas 在 #37 正文里写的，我没有自己跑。〔原文，转述〕只配好默认模型、不关开插件，图纸仍是“需要你”——同上，测试「被拒之后……把插件关掉再打开 → 队伍活过来」钉的是这一条。

## 决定

**D1 · 路线只出一个函数：显式的 ＞ 宿主默认。**配置里写了 `modelRoute` 就用它；没写，就读宿主的默认模型——`ctx.get('agentDefaultModel')`，可选读，不进 `inject`（和 `agents.ts:76` 读 `agents` 一个办法）。照宿主自己的入口给“活的”取值函数，不抄一份值（dsh-api-session-controller/src/agent.ts:453–461 用 getter 现读）。“跟着变”只影响从没答过话的队员：答过一次，路线记在会话自己那里（dsh-agent/src/model-selection.ts:105–110）。换了 `modelRoute`，答过话的队员不跟着换，这是宿主的规矩。`index.ts:31`、`agents.ts:64` 两处注释改成“不配就用宿主默认”。**宿主默认“有没有”这么判**（落地时补上的，见「对账」第二节第 5 条）：服务回不了、回的不是对象、`provider` 或 `model` 任一缺或空，都算没有，而且这个判定不许抛——一炸就成了“别的错”，整块插件起不来（D3 的底线）。

**D2 · 两样都没有，出生前就拒。**`agents.spawn` 里、还没在宿主里建会话之前，抛 `KernelError('needs-you', 句 2, 句 3)`（先例 `team.ts:21`）。不在宿主里留一个没有模型的空会话。

**D3 · 这一抛不能让整块插件哑。**〔原文〕出生在 `ready` 里（`index.ts:128–130`）；`ready` 一抛，读写全回「遇到一个问题，它们正在整理」（`index.ts:143–150`、`contract/src/host.ts:106`）。所以出生那一步只接 `needs-you`，照 D4 记下原因，`ready` 照常完成；别的错照旧抛进去（`index.ts:101–102` 的规矩：如实起不来）。落地时接的人不在 `index.ts`，在 `team.ts` 的 `bootstrapTeam`（`:37`，`f4d2da9`）——草稿写 `index.ts:129`（`9fa7929`），因为出生是那一行调进去的；接在离抛最近的那一层更对，行为一样。

**D4 · 原因记在图纸档案上，图上的每一样都从它推。**只写宿主日志不够：图纸会一直“正在组队”，底栏却写「一切正常 · N 位队员等着接活」（`project.ts:246–247`），说话按钮暗着，没人知道为什么。

- 记在哪：图纸记录（`SheetRecord`，`model.ts:20–50`）加一个内部字段，记“出生被拒”的两句话。**落地叫 `birthRefused?: { message; whatYouCanDo?; at }`**（草稿建议的 `birthBlocked` 不用）：`team.ts` 的 `bootstrapTeam` 接住以后调内核的 `noteBirthRefused` 写上，和 `sealCaptain` 走同一条路；出生成功时 `sealCaptain` 把它拿掉（键整个没了，不留在内存里）。它是内核的持久化字段，**不进契约**。
- 图纸状态：`deriveSheetStatus`（`project.ts:212–223`）先看它，回 `needs-you`「需要你」，排在 `assembling` 前面。被拒的图纸不是在组队，是在等你。
- 名牌：没出生的队员今天落 `idle`「等着接活」（`project.ts:71–100`）。草稿建议被拒时改落 `needs-you`、`note` 写句 2；**Atlas 落地的不是这样，对账后决定改成：队员的卡照旧，这一句写在队长圈的名牌上**（队长圈的 `name` 写句 2，见下面「落地以后多出来的一条」；理由在「对账」第二节第 1 条）。队长圈的名牌长什么样、队员卡上那句「等着接活」要不要跟着改，**待 Athena 确认**（W269）。
- 底栏：`statusLineOf`（`project.ts:232–250`）被拒时第一段写句 2，不写「一切正常」，也不写「N 位队员等着接活」。**落地：整句只写句 2**（`project.ts:237`，`f4d2da9`）。
- 总目录：`counts.needsYou`（`project.ts:479`）加上它，和母体队长过载同一个加法；卡片的 `status` 跟着是 `needs-you`。
- 「试一次」和说话：`run.start`（`:1275`）先看它，拒绝时抛句 2、句 3。草稿还写 `canRunOf` 先看它、`cantRun` 回 `'needs-you'`；**落地：`canRunOf` 没改**，被拒的图纸 `assembling` 仍为真，所以 `canRun` 是 `false`，`run.start` 回 `needs-you` 句 2、句 3；`cantRun` 只有契约文档里有，代码里没有（见「对账」第二节第 2 条）。`node.talk`（`:972`）、`domain.talk`（`:1146`）今天回 `assembling`「还没出生」「稍等」，被拒时改成 `needs-you` 句 2、句 3。`can.talk`（`project.ts:136`）照旧是暗的。

**落地以后多出来的一条：队长圈的 `name` 此刻写句 2。** Atlas 让被拒的图纸把队长那个圈投出去的 `name`（`DomainView.name`）写成句 2（`project.ts:433`，`f4d2da9`）——字段是契约里现成的，只是此刻该说的是这句；队伍生出来，`sealCaptain` 以后它写回圈名。这不是契约的新字段，但读 `captain.name` 的地方要知道：**它不永远是圈名**。界面今天拿 `name` 画名牌（`parts.tsx:84–86`），照抄就对。

- 再试：配好以后把万神殿关掉再打开，`bootstrapTeam` 再跑一遍——队长的会话编号还没有，就再出生一次（`team.ts:8、27–31`）。这是句 3 后半句的依据。宿主那边配好模型不用重启（guide/index.zh.md:9），要重启的是万神殿这块插件。

**契约线上不加字段。**上面用到的 `SheetView.sheet.status`、`statusLine`、`badge.state`、`badge.note`、`SheetSummary.counts.needsYou` 都是现成的字段和现成的取值（`contracts.md:60–62、71、78、89`）。变的只是什么时候取这个值。

**那句话要改：`humanProblem`（`agents.ts:31–38`）。**第 34 行的正则去掉 `no provider`，「AI 的授权还没配好」留给真的 401、403 和没填 API key。它前面加一条，认宿主的 `has no provider/model`，回句 2。它只回一句话（`:31`、`:184`），句 3 走不了它；句 3 只在出生前被拒时跟句 2 一起给。

**两句话（草稿）。**

- 句 2「现在用不了 AI：这支队伍还没配 AI」
- 句 3「去 DeepSeek Harness 的「设置 → 模型」里选一个；选好了，在「插件」里把万神殿关掉再打开」

页名的出处：宿主用户指南 dsh/docs/user/guide/index.zh.md:9「打开**设置 → 模型**」；插件管理器的 README.zh.md:14 写侧栏**插件**入口、`:85` 写开关调 `pluginManager.setPluginEnabled`。落地放在 `packages/dsh-adapter/src/phrases.ts` 的 `BIRTH_REFUSED`（`:8–13`，`f4d2da9`），只有 `agents.ts:36、272` 引它；内核不硬编码，只把记下的原因原样回出来——Athena 改字只改这一处。已经记在档案上的旧字，下次启动出生再被拒时会换成新的（`birth-refused.test.ts:162–181`）。

## 分工

**Atlas**（W250，已落地：PR #37，头 `f4d2da9`）

1. 路线函数（D1）：`agents.ts` 的 `routeOf()`，队长 `create`、队员 `startActivation` 都带 `agentOptions: route`；两处注释照 D1 改。
2. 出生前拒绝（D2、D3）：`agents.ts` 的 `spawn` 第一步（`:271–272`）；`team.ts` 的 `bootstrapTeam` 只接 `needs-you`（`:36–42`）；`index.ts` 没加接的人，出生照旧在 `ready` 里（`:132`）。
3. 记在档案上并推出来（D4）：上面七条，加队长圈 `name` 那一条。
4. `humanProblem` 照上面改。
5. 测试：(a) 只配 `modelRoute`，队员用它；(b) 不配、宿主有默认，用宿主默认；(c) 两样都没有——`spawn` 抛 `needs-you`，宿主里没有新会话，`ready` 照常完成、读写可用，图纸 `needs-you`，底栏句 2，总目录数上它，`cantRun` 是 `needs-you`，`node.talk` 和 `run.start` 回两句；(d) 配好后重启，出生成功，内部字段拿掉；(e) `humanProblem` 认得 `has no provider/model`，401 仍回「授权没配好」。

   落地的情况（对 `f4d2da9` 的测试文件）：(a)「路 1」、(b)「路 2」、(c)「路 3」三条适配层各有一条（`default-model.test.ts:233、256、282`），内核侧另有一组六条（`birth-refused.test.ts`）；其中「`cantRun` 是 `needs-you`」**没法测**——代码里没有 `cantRun`（见「对账」第二节第 2 条），测的是 `canRun` 是 `false`；(d)「被拒之后……队伍活过来」（`default-model.test.ts:376`）＋内核侧「出生成功（队长合上）时清掉」（`birth-refused.test.ts:138`）；(e) **没有测试**：`humanProblem` 改了（`agents.ts:36、38`），两个测试文件里没有一条断言它的返回值。

**Athena**（经 Hermes 转，W269）：两句话定稿；被拒时队长圈的名牌长什么样；队员卡上那句「等着接活」要不要跟着改（D4 第三条）。她定稿前，界面照 Atlas 落地的画：底栏和队长圈名牌写句 2。

**Iris**：这次不用改。图上的句子都由后台给，界面照抄。界面今天还没有读 `cantRun`（`packages/dsh-plugin/src/client` 里没有它），接上它是另一笔，不挡这次。

## 对账：和 Atlas 落地的逐条对（PR #37，头 `f4d2da9`，未合；所据提交都读自这一个）

**一、四行对账表。**（「决定」一节没写「落地」的行号按 `9fa7929`；这一节右栏的行号都按 `f4d2da9`。）

| 哪一条 | 草稿怎么写 | Atlas 实际落地（`f4d2da9`） | 对得上吗 |
|---|---|---|---|
| D4 记在哪 | 图纸记录加内部字段 `birthBlocked?: { message; hint }`，经内核一个方法写、`sealCaptain` 清 | 叫 `birthRefused?: { message; whatYouCanDo?; at }`（`model.ts`，内核持久化字段，不进契约）；`team.ts:37–41` 接住后调 `kernel.noteBirthRefused`（`kernel.ts:1741`）写；`sealCaptain`（`:1849–1855`）写 `birthRefused: undefined`，`commitInQueue` 剔掉值为 `undefined` 的顶层键——键整个没了 | **对得上**（名字、形状不同，路子一样） |
| D4 名牌 | 被拒的队员落 `needs-you`，`note` 是句 2 | **没有这样做。**队员照旧落 `idle`「等着接活」（`project.ts:71–100` 没改）；改成：队长圈的 `name` 写句 2（`project.ts:433`） | **对不上（i）**：见第二节 |
| D3 接住的那一行 | `index.ts:129` 只接 `needs-you` | `index.ts` 只改了注释，没有接（出生照旧在 `ready` 里，`index.ts:132`）；接的人在 `team.ts:37` 的 `bootstrapTeam` 里，只接 `KernelError` 且 `code === 'needs-you'`，别的往上抛 | **对得上**（接的位置从 `index.ts` 挪到 `team.ts`，行为一样） |
| D1 宿主默认怎么读 | `ctx.get('agentDefaultModel')` 可选读，给活的取值函数 | `agents.ts:99–100` `ctx.get('agentDefaultModel')`，不进 `inject`；`routeOf()`（`:127–142`）回一个带 getter 的对象，每次现问 `currentSelection()`；另加 `blankHostSelection()`（`:109–117`）：回不了、不是对象、任一字段缺或空都算没有 | **对得上**，多出一个判空函数（见第二节） |

**二、对不上的、和决定没覆盖到的。**分两类：(i) 实现和决定不一致，(ii) 决定没覆盖、这次才暴露。

1. **(i) 队员名牌落 `needs-you`——没有做。**草稿写“被拒的队员落 `needs-you`，`note` 是句 2”。Atlas 落地的是队长圈的 `name` 写句 2，队员的状态没动（`project.ts:71–100` 的 `deriveNode` 没改，没出生的队员仍是 `idle`）。我的判断：**不改实现，改决定。**理由三条。①队长圈的名牌是用户打开图纸第一眼看到的东西，它写句 2 已经“出声”；②队员的状态是 `deriveNode` 按各自的活算的（`project.ts:71–100`）；为一场整队的出生被拒去改七位队员的派生，是把“图纸的事”写进“队员的事”，也让七张卡各自发一遍“需要你”——ADR-009 的方向是“需要你”从队长（树根）发出（它说的是问用户的通道，这里借的是方向）；③队员卡上那句「等着接活」此刻不是实话，但把它改成“需要你”会让人以为七位队员各自有一件事等他定——其实只有一件：去配模型。所以决定改成：**图纸和队长圈说这一句，队员的卡照旧。**队员卡那句「等着接活」要不要跟着改，归 Athena（W269）；她若要改，改的是 `deriveNode` 里“没出生”那一个分支的 `note`，不是状态。

2. **(i) `cantRun` 回 `'needs-you'`——没有做，而且做不了。**草稿写 `canRunOf` 先看它、`cantRun` 回 `'needs-you'`。落地：`canRunOf`（`kernel.ts:2502–2506`）没改，`assembling` 为真就回 `false`，所以被拒的图纸 `canRun` 是 `false`（测试断言了，`birth-refused.test.ts:91`），这没错；可 `cantRun` **全仓库的代码里没有**：只有契约文档里有（`contracts.md:59–63`，写着必填、2026-12-01 加、W119），`packages/contract/src/schema.ts` 里没有它（`:144` 只有 `canRun`），内核 `projectSheet`（`project.ts:450`）只给 `canRun`，界面一处不读（主线 `52e9d4e`、`f4d2da9`、#39 的 `5485746` 三处都查过）。`cantRun: 'needs-you'` 这个取值今天没有任何代码路径能产生。我的判断：**决定不改，另立一件。**这是一笔旧欠账，不是这次引入的：契约文档加了必填字段，契约代码、内核、界面三处都没落，文档和代码已经各说各话。归 Atlas 还是 Iris 由 Hermes 派，本 ADR 只记“被拒的图纸 `canRun` 是 `false`，`run.start` 回 `needs-you` 句 2、句 3”这一句。

3. **(ii) 9 处「还没出生 / 稍等」没加这个判断。**Atlas 只改了 `node.talk`、`domain.talk`、`run.start` 三条（`kernel.ts:973–974、1155–1156、1282–1283`），都在 `assembling` 判断之前；没被拒、只是在组队的图纸，这三条照旧回「稍等」。另外 9 处（`:694、1029、1030、1347、1406、1852、1875、1949、2180`）没改。我的判断：**内核里算漏洞，但今天的用户撞不到，不挡这次。**读代码（推断，没跑）：这 9 处要么只在图纸没有队长记录时才走到（`:694、1406、1852`；被拒的图纸有队长记录），要么是队长、队员自己的工具（没出生，调不到：`:1875、1949、2180`），要么要先有一件活（`:1347`），要么是界面今天不发的命令（`node.add`，`:1029–1030`；主线和 #39 的 `src/client` 里都没有它）。建议：记进 #37 的欠账就行，不要求 Atlas 这次改。补一句边界：这 9 处的“稍等”在没被拒、只是在组队的图纸上今天也是这么回的，不是这次引入的。

4. **(ii) `whatYouCanDo` 可选时，名牌和底栏只写句 2，够不够。**我的判断：**够，但有一个前提要写死。**`birthRefused.whatYouCanDo` 可选，是为了让“只给一句话的拒绝”也能记（比如以后别的原因）；今天适配层抛的永远带两句（`agents.ts:272` 两条都带）。名牌和底栏只写句 2，句 3 只在说话、开始被拒的回执里出现（界面 `Panel.tsx:139` 把 `message` 和 `whatYouCanDo` 拼起来显示）。这有一个代价：用户打开被拒的图纸，看到底栏「现在用不了 AI：这支队伍还没配 AI」，**去哪里配那一句要他点一下说话才看得到**。我建议不改代码：句 3 有页名和分号，放进名牌太长；Athena 若认为“不点说话也该看到去哪里配”，那是画面的事，归她（W269）。

5. **(ii) `blankHostSelection`——决定没写、实现加了，我认。**宿主对“没给”的配置回 `undefined`、不是空串（Atlas 读宿主原文核出来的，`cosmikit/src/volatile.ts:10`，我没有自己核），照 `string` 写会在这一步 `TypeError`，一炸就成了“别的错”、插件起不来。这个函数守住的是 D3 的底线，补进 D1：**宿主默认“有没有”的判定，和宿主自己发请求前的判定一致——`provider` 或 `model` 任一缺或空就是没有，且这个判定不许抛。**补一条测试的要求：(b) 那组要带“服务在、字段缺”的样例（Atlas 已写，`default-model.test.ts:350`）。

**三、没测到的一处（建议 Atlas 补，不挡合并）。**

- `humanProblem`：改了（`agents.ts:36、38`），两个测试文件里没有一条断言它的返回值。(e) 那条测试缺——「认得 `has no provider/model`、401 仍回授权没配好」这两句现在没有东西钉着，以后有人动正则不会红。`domain.talk` 不在此列：落地了（`kernel.ts:1155`），测试有（`birth-refused.test.ts:108`、`default-model.test.ts:320`）。

## 不在这次范围

- 按队员选 AI 档位（大模型管理圈的「回答问题的 AI」，`mother.ts:18`）：内核不读，等模型路由做起来再说（ADR-017 演进说明）。
- 组队期底栏跟不跟 `say` 走（`contracts.md:400` 和 `project.ts:232–250` 不一致）：待修。字归 Athena 定（W256 起），从哪推由这份定：**还是从图纸的状态推**（`deriveSheetStatus`，`project.ts:212–223`），不从每位队员的 `say` 推——组队期图纸是 `assembling`，底栏写组队的那一句；被拒是 `needs-you`，写句 2。改的是 `statusLineOf`（`:232–250`）里组队期那一段的文字，和 `contracts.md:400` 那半句。实现归 Atlas，排在 ADR-018 对账之后、不单独立件（Hermes，W270）；本 ADR 只定了“被拒时写句 2”。
- `cantRun` 落进契约代码、内核和界面：投影它，界面照它给动作（`contracts.md:59–63`；今天只有契约文档里有，见「对账」第二节第 2 条）。
