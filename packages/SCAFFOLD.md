# 内核骨架与通道（中文版）

> Atlas · 2026-11-30 · 分支 `feat/kernel-and-channel`
> English: see [SCAFFOLD.md](SCAFFOLD.en.md)

Pantheon 的后端骨架：契约、内核、DSH 适配层三个包，加上能装进 DeepSeek Harness 的插件包。本文说明每个包是什么、怎么验证、还差什么。

## 包一览

| 包 | 干什么 | 依赖 |
|---|---|---|
| `packages/contract` | 前后端契约：zod 类型、通道协议（地址、分帧）、`PantheonClient` 真实现、宿主侧通道处理器 | 只依赖 zod |
| `packages/core` | 内核：九张业务表 + 内部表、一条只往后加的改动流、撤销与重做、投影成人话、和外面世界的端口 | 只依赖 zod 和 contract 的类型 |
| `packages/dsh-adapter` | DSH 适配层（薄薄一层）：储物柜、队员的会话、消息、工具、`/api/pantheon/*` 挂载。全部碰 DSH 接口的代码都在这 | 只依赖 core 和 DSH 的包（全部在 peerDependencies） |
| `packages/dsh-plugin` | 能装进 DSH 的组合包：宿主入口 host.js（打包了内核+适配层）、语言包 | host 构建工具在 devDependencies |

## 怎么验证

```bash
cd packages/contract && node --test "test/**/*.test.ts"   # 通道：5 个测试
cd packages/core && node --test "test/**/*.test.ts"       # 内核：10 个测试
cd packages/dsh-plugin && npx tsc -p tsconfig.json        # 全部类型检查
cd packages/dsh-plugin && node scripts/build-host.mjs     # 打出 host.js
```

内核测试不依赖 DSH：给一个内存储物柜和一个假的队员口子，就能验证改动流、撤销、批注生命周期、断线攒活、崩溃恢复、人话用词。

端到端验证走真宿主：隔离的 `DSH_HOME` 起一个 `dsh web`，把 `packages/dsh-plugin` 装进去，配一个不联网的测试 AI，启动时自动搬进一支演示队伍，然后用 `PantheonClient` 走 `/api/pantheon/*` 完成图纸、对话、批注、断开接回全套。

## 和契约（contracts.md）的对齐

- 通道地址、命令信封、回执、推送的形状全部照 contracts.md 第 1–5 节；类型在 `contract/src/schema.ts` 用 zod 声明一遍，类型从 schema 推出。
- 有几处设计文档没写死的，按已报备 Daedalus 的方式定的：命令信封 `{ commandId, sheetId, type, payload }`；改动流加了 `flow.user-said`/`flow.node-said` 两类"只给过程记录看"的流；批注"贴上"在待看且无人回复时可撤销。
- 储物柜的键只能是字母数字下划线连字符（per-record 布局每条记录一个文件），所以图纸编号是小写词、改动编号是 `demo_12`、母体表键是 `domain_mother-llm`。界面拿到的编号都是不透明的，照原样传来传去。

## 两处实验的结论（validate-pantheon.md 第 2 节）

1. **取话**：`session/event` 里 `user/message` 和 `assistant/message` 都带完整正文和稳定 `MessageId`，能当场区分；模型思考走独立的 ReasoningBlock，不会混进正文。活会话靠订阅事件实时拿，冷会话靠 `sessionQuery.inspectSession` 读。重启后对话完整回放已验证。
2. **桌面版推送**：桌面版界面从 `dsh-app://app` 装的，所有 `/api/*` 走 Electron 主进程转发，回应体原样透传（流式保留）。宿主装更新时只给在办请求 10 秒收尾，所以事件流每 6 秒主动换新条，界面带"记到第几条"立即接回、后台补发。实测跨多次换流一条不丢、不重、顺序不变。

## 还差什么（第一版还没做）

- 商量中继：`Negotiation` 的数据结构在，转发器、数轮、超 5 轮拦截、升级链没实现。
- 命令：`run.start`、恢复到这一刻、请走/换人、回流都如实回"还没做好"，不装成功。
- 七位神搬家：明确放最后做。
- 快照层：恢复走"从最近状态重放"，快照还没有。
