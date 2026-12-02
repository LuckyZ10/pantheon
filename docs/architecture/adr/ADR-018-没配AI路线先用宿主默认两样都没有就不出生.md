# ADR-018 · 没配 AI 路线：先用宿主默认，两样都没有就不出生

**简体中文（权威）** | [English](ADR-018-没配AI路线先用宿主默认两样都没有就不出生.en.md)

> **人话摘要：**一支队伍要干活，每位队员都得知道“用哪个 AI”。以前万神殿只认自己配置里写的那一个，没写就等于谁都没 AI：队伍照样出生，到第一次说话才出错，还把方向指错，说成「AI 的授权没配好」。现在分三步：先看万神殿配置里写的；没写，就用你在 DeepSeek Harness「设置 → 模型」里选的那个；两样都没有，队伍不出生，图上直接写「这支队伍还没配 AI」和去哪里配。你配好了，把万神殿关掉再打开，它接着出生。

- 状态：**草案**（2026-12-02）。方向 Hermes 已点头（W242、W251），修法已照此派给 Atlas（W250）。**细则以 Atlas 实际落地的为准**：他交回的清单到了，逐条对一遍，对不上的改这里，再把状态改成“已定”。
- 范围：队员用哪个 AI 路线由谁定；两样都没有时怎么办；图上怎么说。按队员选 AI 档位（「回答问题的 AI」）不在这次。
- 权威定义：本文「决定」一节。落到 `contracts.md` §7 错误话表和 `packages/contract/src/schema.ts` 的那几处由 Atlas 那笔同步；本 ADR 只记理由和边界。
- 两句话（句 2、句 3）先用下面的草稿；**定稿权在 Athena**，她改了字以她的为准。页名照宿主自己的中文说明写。

## 背景

- Atlas W235 查出（读代码核实、没跑）：不配 `modelRoute` 时谁都没模型，暖路径也一样。`agents.ts:64` 的注释「不配就用宿主默认」不成立；`index.ts:31` 把 `modelRoute` 写成「开发和测试用」。
- 原文（所据提交 `9fa7929`）：`index.ts:92` 只在配置里有 `modelRoute` 时才把它当 `agentOptions` 传下去，`agents.ts:218、233` 没有就不传。宿主不替通过 `ctx.agents.create`、`startActivation` 建出来的 agent 套默认模型，要入口自己去问 `agentDefaultModel`（dsh-agent-default-model 的 README.zh.md:28：「因此创建 agent 的入口查询它，而不必重新实现默认值」）。
- 出生不查模型，第一次用模型才抛 `has no provider/model`（dsh-agent-loop/src/agent.ts:294–296）。所以今天不配路线，队伍是带着病出生：图上看不出问题，一说话才出错。
- 出错那句话还指错方向：`humanProblem`（`agents.ts:34`）把 `no provider` 也归成「AI 的授权还没配好」，宿主那句正好撞上。路线丢了，不是授权没配。
- 宿主部分读的是 DSH 0.2.2-rc.5 的源码和说明，没有跑过；路径都相对于 `app.asar` 里的 `dsh/node_modules/@deepseek-ai/`。

## 决定

**D1 · 路线只出一个函数：显式的 ＞ 宿主默认。**配置里写了 `modelRoute` 就用它；没写，就读宿主的默认模型——`ctx.get('agentDefaultModel')`，可选读，不进 `inject`（和 `agents.ts:76` 读 `agents` 一个办法）。照宿主自己的入口给“活的”取值函数，不抄一份值（dsh-api-session-controller/src/agent.ts:453–461 用 getter 现读）。“跟着变”只影响从没答过话的队员：答过一次，路线记在会话自己那里（dsh-agent/src/model-selection.ts:105–110）。换了 `modelRoute`，答过话的队员不跟着换，这是宿主的规矩。`index.ts:31`、`agents.ts:64` 两处注释改成“不配就用宿主默认”。

**D2 · 两样都没有，出生前就拒。**`agents.spawn` 里、还没在宿主里建会话之前，抛 `KernelError('needs-you', 句 2, 句 3)`（先例 `team.ts:21`）。不在宿主里留一个没有模型的空会话。

**D3 · 这一抛不能让整块插件哑。**〔原文〕出生在 `ready` 里（`index.ts:128–130`）；`ready` 一抛，读写全回「遇到一个问题，它们正在整理」（`index.ts:143–150`、`contract/src/host.ts:106`）。所以 `index.ts:129` 那一处只接 `needs-you`，照 D4 记下原因，`ready` 照常完成；别的错照旧抛进去（`index.ts:101–102` 的规矩：如实起不来）。

**D4 · 原因记在图纸档案上，图上的每一样都从它推。**只写宿主日志不够：图纸会一直“正在组队”，底栏却写「一切正常 · N 位队员等着接活」（`project.ts:246–247`），说话按钮暗着，没人知道为什么。

- 记在哪：图纸记录（`SheetRecord`，`model.ts:20–50`）加一个内部字段，记“出生被拒”的两句话（建议 `birthBlocked?: { message; hint }`，名字 Atlas 定）。适配层接住以后调内核的一个方法写上，和 `sealCaptain`（`kernel.ts:1813`）走同一条路；出生成功时 `sealCaptain` 把它拿掉。
- 图纸状态：`deriveSheetStatus`（`project.ts:212–223`）先看它，回 `needs-you`「需要你」，排在 `assembling` 前面。被拒的图纸不是在组队，是在等你。
- 名牌：没出生的队员今天落 `idle`「等着接活」（`project.ts:71–100`）；被拒时建议改落 `needs-you`，`note` 写句 2。队长和队员都这样，还是只队长这样，**待 Athena 确认**。
- 底栏：`statusLineOf`（`project.ts:232–250`）被拒时第一段写句 2，不写「一切正常」，也不写「N 位队员等着接活」。
- 总目录：`counts.needsYou`（`project.ts:479`）加上它，和母体队长过载同一个加法；卡片的 `status` 跟着是 `needs-you`。
- 「试一次」和说话：`canRunOf`（`kernel.ts:2461–2465`）和 `run.start`（`:1275`）先看它，`cantRun` 回 `'needs-you'`，拒绝时抛句 2、句 3；`node.talk`（`:972`）今天回 `assembling`「还没出生」「稍等」，被拒时改成 `needs-you` 句 2、句 3。`can.talk`（`project.ts:136`）照旧是暗的。判定和投影出自同一个函数。
- 再试：配好以后把万神殿关掉再打开，`bootstrapTeam` 再跑一遍——队长的会话编号还没有，就再出生一次（`team.ts:8、27–31`）。这是句 3 后半句的依据。宿主那边配好模型不用重启（guide/index.zh.md:9），要重启的是万神殿这块插件。

**契约线上不加字段。**上面用到的 `SheetView.sheet.status`、`statusLine`、`badge.state`、`badge.note`、`SheetSummary.counts.needsYou`、`cantRun` 都是现成的字段和现成的取值（`contracts.md:60–62、71、78、89`）。变的只是什么时候取这个值。

**那句话要改：`humanProblem`（`agents.ts:31–38`）。**第 34 行的正则去掉 `no provider`，「AI 的授权还没配好」留给真的 401、403 和没填 API key。它前面加一条，认宿主的 `has no provider/model`，回句 2。它只回一句话（`:31`、`:184`），句 3 走不了它；句 3 只在出生前被拒时跟句 2 一起给。

**两句话（草稿）。**

- 句 2「现在用不了 AI：这支队伍还没配 AI」
- 句 3「去 DeepSeek Harness 的「设置 → 模型」里选一个；选好了，在「插件」里把万神殿关掉再打开」

页名的出处：宿主用户指南 dsh/docs/user/guide/index.zh.md:9「打开**设置 → 模型**」；插件管理器的 README.zh.md:14 写侧栏**插件**入口、`:85` 写开关调 `pluginManager.setPluginEnabled`。

## 分工

**Atlas**（W250）

1. 路线函数（D1）：改 `index.ts:92`、`agents.ts:218、233` 两处传参，两处注释照 D1 改。
2. 出生前拒绝（D2、D3）：`agents.ts` 的 `spawn`、`team.ts` 的 `bootstrapTeam`、`index.ts:129`。
3. 记在档案上并推出来（D4）：上面七条。
4. `humanProblem` 照上面改。
5. 测试：(a) 只配 `modelRoute`，队员用它；(b) 不配、宿主有默认，用宿主默认；(c) 两样都没有——`spawn` 抛 `needs-you`，宿主里没有新会话，`ready` 照常完成、读写可用，图纸 `needs-you`，底栏句 2，总目录数上它，`cantRun` 是 `needs-you`，`node.talk` 和 `run.start` 回两句；(d) 配好后重启，出生成功，内部字段拿掉；(e) `humanProblem` 认得 `has no provider/model`，401 仍回「授权没配好」。

**Athena**（经 Hermes 转）：两句话定稿；被拒时名牌的样子（D4 第三条）。

**Iris**：这次不用改。图上的句子都由后台给，界面照抄。界面今天还没有读 `cantRun`（`packages/dsh-plugin/src/client` 里没有它），接上它是另一笔，不挡这次。

## 待对 Atlas 的落地

下面几处是这份草案自己定的做法；Atlas 的清单到了逐条对，对不上的在这里标出来。

| 哪一条 | 草稿怎么写 | Atlas 实际落地 |
|---|---|---|
| D4 记在哪 | 图纸记录加内部字段，经内核一个方法写、`sealCaptain` 清 | 待填 |
| D4 名牌 | 被拒的队员落 `needs-you`，`note` 是句 2 | 待填 |
| D3 接住的那一行 | `index.ts:129` 只接 `needs-you` | 待填 |
| D1 宿主默认怎么读 | `ctx.get('agentDefaultModel')` 可选读，给活的取值函数 | 待填 |

## 不在这次范围

- 按队员选 AI 档位（大模型管理圈的「回答问题的 AI」，`mother.ts:18`）：内核不读，等模型路由做起来再说（ADR-017 演进说明）。
- 组队期底栏跟不跟 `say` 走（`contracts.md:400` 和 `project.ts:232–250` 不一致）：待修，归谁由 Hermes 定；这份只定了“被拒时写句 2”。
- 界面读 `cantRun`、照它给动作（`contracts.md:63`）。
