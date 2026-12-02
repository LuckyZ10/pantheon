# Pantheon DSH plugin · 身份卡

> English: see [README.en.md](README.en.md). 中文为准。

这是 Pantheon 的 DeepSeek Harness 插件包。

**它的宿主一半开始活了。** 这个包现在有真的功能代码：`host.js` 打包了内核和 DSH 适配层，装进 DSH 后会开出 `/api/pantheon/*` 通道（读、命令、推送流），把队伍存进宿主的储物柜，并在启动时把配置里写的一支队伍搬进内核。见同目录上层的[骨架说明](../SCAFFOLD.md)。

**目前从本地目录安装。** 界面已接上真后台（PR #28）。隔离测试宿主用离线模拟 AI 跑过图纸、对话、批注和连线的断开接回。另一次隔离宿主验收与一位使用真实模型的测试队员完成一轮对话，关闭重开后读回了同一轮问答。正式工作台和队长行为仍待验证。

从本地目录装（想尝鲜的开发者）：

```bash
git clone https://github.com/LuckyZ10/pantheon.git
cd pantheon/packages/dsh-plugin && node scripts/build-host.mjs
dsh plugin --profile <你的profile> add <这个目录的绝对路径>
```

| | 现在 | 以后 |
|---|---|---|
| 能装吗 | 只能从本地目录装 | 第一个可安装版本发布时进市场索引 |
| `private` | `true`（npm 拒绝发布） | 发布前移除 |
| 版本 | `0.0.0`（占位） | 语义化版本，见仓库根的[更新日志](../../CHANGELOG.md) |
| 界面 | 总目录、图纸、对话面板、批注和连线的断开接回均走 `/api/pantheon/*`（PR #28）。已在隔离宿主验证与一位测试队员的一轮真实对话 | 验证正式工作台和队长行为 |

想了解 Pantheon 是什么，读仓库根的[首页](../../README.zh.md)。
