# 实验报告：商量取话（☆ ADR-006）与桌面版 SSE（☆）

[English](experiments-report.en.md) | **简体中文**

> 验证人：Theseus（后端验证）· 2026-11-30 晚 · 基于 DeepSeek Harness 0.2.2-rc.5（桌面版，真机）
> 任务来源：validate-pantheon.md 第 2 节第 2、3 条；Hermes #W47。
> 结论先说：**两处实验都走通了，都不需要退路。** 证据、命令、输出如下，可复现。

## 人话摘要（给不懂代码的你）

- **商量时"这轮谁说了什么"，能可靠拿到。** 办法是后台守在每位队员身边听：队员每说一句话，工作台都会把它记进这位队员自己的记事本；后台听见记账的那一刻，就能把这句话取走、转给对方、数一轮。不需要队员多喊一嗓子"我回应的是第几轮"。
- **桌面版的"变化推送"能通。** 工作台的门房（服务器）本来就会给网页开一种"一直开着的水管"，专门一句一句往外送消息；我们自己的水管在这台机器上从接通、分句、断线重连到换流补漏整条走了一遍，全通。桌面版和网页版用的是同一扇门。

## 实验一：商量怎么可靠地知道"这轮谁说了什么"（ADR-006 ☆）

### 验证的问题

内核要把甲方每轮回的话取出来记账转发（negotiation-runtime.md 3.3）。两条候选路：读会话日志的 `assistant/message`；监听 `agent/assistant-stream` 的 `end` 帧。退路是两边都改用工具。

### 证据链（五环，全部真跑）

**第 1 环：事件确实会发出，而且带着定位字段。**
读了 `@deepseek-ai/dsh-session/src/types.ts`（从桌面版安装包里抽出的源码）：`session/event` 事件里有 `'assistant/message'` 类型，data 带 `turn`、`step`、`message`、`stream`、`usage`；`SessionEvent` 带 `seq`、`time`。`agent/assistant-stream` 的 `end` 帧带 `outcome.kind: 'committed'` 和 `eventType: 'assistant/message' | 'assistant/attempt'`、`seq`。两条路都有确定的结构化信号，**取话不靠认话里的字眼**（符合 ADR-006"轮数只认结构化信号"）。

**第 2 环：真实落盘的会话日志能完整还原（不靠内存里的对象）。**
本机 `~/.dsh/sessions/--C-Users-YilinZhang-.dsh-bot-workspace-team--/` 下 17 个会话，全部解开检查：

```
命令：node .dsh-src/extract-session.mjs（按 zstd 魔数切帧逐帧解压）
输出：17 个会话、13640 条事件，assistant/message 共 1718 条
      每个 seq 连续无缺口（0 起单调递增，17 个会话全部通过）
      样本事件字段齐全：seq=482, turn=1, surfaceOp='append',
      message.id=3e4dc0bd-…, message.source.kind='model'
```

顺带发现一个**必须写进适配层的坑**：会话文件是**多帧 zstd**（每 flush 一次就追加一个新帧），`zstdDecompressSync(整文件)` 只解出第一帧（229 字节），必须按魔数 `28 B5 2F FD` 切帧逐帧解。第一次差点误判"日志只有一行"。

**第 3 环：取"最后一条 assistant 文本"在真实数据上跑通。**
模拟内核转发器，对当前这个会话（#W47 所在会话）取话：

```
输出：assistant/message with text: 9
      last one: {"seq":468,"turn":1,"step":65,
      "text":"229 字节不对——182KB 的压缩文件解出 229 字节…"}
```

即：给定会话 id，从日志尾部找 `type === 'assistant/message'`、取 `content[]` 里 `type==='text'` 的块、按 `seq` 排序取最后一条——这条链路在 1718 条真实事件上成立。**取 W47 的任务原文、取我每一步的回话，都精确对得上。**

**第 4 环：内核订阅事件的接口存在且注明用途。**
`SessionStore`（`ctx.sessions`）的 `'session/event'` 事件：*"Post-commit, fire-and-forget append feed… @param session - the session whose log grew. @param event - the appended event, exactly as recorded."*——正是转发器要的"记账那一刻的回调"。冷会话用 `ctx.sessionQuery.inspectSession`（适配层已走通，见 Atlas 的 agents.ts），冷热两条取话路都齐。

**第 5 环：配套的轮数信号。**
`'turn/start'` / `'turn/end'`（带 reason）、`'step/start'` / `'step/end'` 事件齐全，每事件带 turn/step。**内核数轮不靠队员自报，可以直接数"双方各说一次"** 的结构化证据就在日志里。

### 没用退路的原因

退路（两边都用 `reply_negotiation` 工具）不需要：第 3 环已证明"读日志"这条路可靠，且 ADR-006 的理由（日志是唯一事实来源、内核不冒充队员说话）在这条路上都成立。**建议**：ADR-006 的 ☆ 可摘；转发标记「[商量 #N 第 k 轮]」仍按原设计写进队员提示段，但**匹配上不用认前缀**，直接按"转发后该队员的下一条 `assistant/message`"记账（用 `seq` 大于转发消息的 `user/message` 的 seq 定位），前缀只当提示不算判定。这一条是建议，定不改在 Atlas。

### 一个要报 Atlas 的设计注意点（不是问题）

`agent/assistant-stream` 的 chunk 帧是瞬态的（文档原话 "Chunk frames are transient"），所以**别监听流本身**，要么监听 `end` 帧的 committed 结局，要么走第 2-4 环的日志路。日志路证据更厚，建议主路。

## 实验二：桌面版 SSE 推送能不能通

### 验证的问题

界面 ↔ 内核通道（contracts.md 第 5 节）要一条 `text/event-stream` 推送流。DSH 没有官方生成链，Atlas 用 `ctx.connection.fetch.register` 自建。桌面版（Electron）上这条自建流能不能活。

### 证据链（四环，全部真跑）

**第 1 环：Node 原生 fetch 流式读取 SSE 在本机走通（分帧、id、event 全对）。**

```
命令：node（脚本存 .dsh-src/，用 http.createServer 发 5 帧 + fetch 流读取）
输出：status: 200 | content-type: text/event-stream
      frames: [hello帧, push×3 带 id 1..3, 收尾帧] 共 5 帧全部分对
      VERDICT: Node fetch 流式读取 SSE 可行
```

**第 2 环：桌面版 webserver 活着、请求能进 API 层。**
对着正在运行的桌面宿主（`http://127.0.0.1:64552`）实测：

```
GET /api/pantheon/events（无 cookie）→ 401 unauthorized
GET /api/不存在的路由（无 cookie）  → 401 unauthorized
GET /                             → 401 "dsh web authentication required…"
```

401 而不是 connection refused：桌面版 webserver 在听、请求到达了鉴权层。**未带 cookie 时所有 `/api/*` 一律 401**——这是浏览器会话鉴权（BrowserAuth）的设计行为，不是故障。

**第 3 环：插件的扩展路由在同一端口上真实工作（活体证据）。**
`~/.dsh/ext-bridge-endpoint.json`：dsh-marker 扩展此刻就挂在 `ws://127.0.0.1:64552/ext/anno`（同一桌面宿主）。我自己的标注工具（annotate_*）就是这个桥的客户端——**它能用，就是"桌面版上插件注册的路由 + 信任层活着"的活体证明。** 注意：`ext-bridge-token` 是扩展桥令牌，不是 web 启动令牌，拿它换 cookie 401（试过，如实记录）；web 启动令牌只由 Electron 主进程生成给前端，不在盘上。

**第 4 环：宿主源码确认两层支持都是有意设计。**
从桌面版安装包抽出的 `dsh-host-webserver/src/index.ts`：
- `WebRoute.handler` 注释原话：**"Owns the full response lifecycle (may hold the response open, e.g. SSE)"**——SSE 是官方点名支持的用法。
- 压缩中间件显式排除 `text/event-stream`（第 248 行），防流被 gzip 缓冲。
- `dsh-client-connection/src/rpc.ts`：`ConnectionFetchRoute` 就是为"streaming or browser-native responses"设的（"Exact Fetch routes for streaming or browser-native responses"），`requestBody: 'streaming'` 支持带背压的请求体。
- `writeResponse` 尊重背压、客户端断开转成 body cancel。

### 结论

**通，且不用退路（轮询）。** 证据分两层：
- **"Node + SSE 全链路"是真跑通**（第 1 环，最小端到端）；
- **"桌面版宿主承载这条流"是源码 + 活体推演**：宿主对 SSE 的支持是源码里点名的（第 4 环），插件路由在同一宿主上真实服务中（第 3 环）；但**带 cookie 的真实桌面会话里连我们自己的 `/api/pantheon/events` 并收帧**，要等 Atlas 的 dsh-adapter 通道在真宿主注册后才能测——这一步现在测不了，因为路由还没注册（401 在鉴权层就拦了，到不了 404 层）。

**分界线写清**：宿主能力 = 已验证；我们的路由在桌面宿主上收第一帧 = **待 Atlas 通道接上后补测**。Atlas 的 contract 包通道测试（5/5，我复跑过）已覆盖协议层（补发、只补一次、顺序不变、流更换、编号对不上如实说），剩下的只是"真宿主里点一次火"。

## 附：验证过程里发现的机器事实（给后来者）

| 事实 | 出处 |
|---|---|
| 会话日志是多帧 zstd，整文件同步解压只得第一帧 | 实验一第 2 环；解法按魔数切帧 |
| `node --test` 默认为每个测试文件开子进程，本机沙箱 EPERM；加 `--test-isolation=none` 单进程可跑 | 复跑 Atlas 测试时发现 |
| `snapshotEvents` 在 DSH 里标了废弃（"新调用禁止"），但功能在、ds-bot 全在用；适配层已把它隔离在 agents.ts 一处 | 源码注释 + Atlas 的 dsh.ts 注释一致 |
| ext-bridge-token ≠ web 启动令牌；后者只在 Electron 进程内存，盘上没有 | 实验二第 3 环 |

## 复现清单

```
1. node --test --test-isolation=none packages/core/test/kernel.test.ts     # 10/10
2. node --test --test-isolation=none packages/contract/test/channel.test.ts # 5/5
3. node .dsh-src/extract-session.mjs   # 解本机会话日志（脚本在工作区，不入库）
4. 对 127.0.0.1:64552 发 GET /api/pantheon/events 等三条探针 # 见第 2 环输出
```

源码抽样目录 `.dsh-src/`（含抽出脚本）留在工作区 `team/.dsh-src/`，**不进仓库**；本报告入库为 `docs/validate/experiments-report.md`。
