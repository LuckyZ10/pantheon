# Pantheon DSH plugin · 身份卡

> English: see [README.en.md](README.en.md). 中文为准。

这是 Pantheon 的 DeepSeek Harness 插件包。

**它的宿主一半开始活了。** 这个包现在有真的功能代码：`host.js` 打包了内核和 DSH 适配层，装进 DSH 后会开出 `/api/pantheon/*` 通道（读、命令、推送流），把队伍存进宿主的储物柜，并在启动时把配置里写的一支队伍搬进内核。见同目录上层的[骨架说明](../SCAFFOLD.md)。

**还不能装。** 它只在本地目录里验证过：开发机上起一个隔离的测试宿主、从本地目录装进去、配一个不联网的测试 AI，跑通了图纸、对话、批注、断开接回全套。界面那一半（`dsh.client`）已经接上真后台（PR #28）；但那套验证里的回话都是测试 AI 的固定回复，和真实队员的对话还没验证过——这一步过了之前，不对外发布。装上后通道和内核是真的在跑——所以这份声明是真的，不是骗人的。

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
| 界面 | 画布已接入真后台（`/api/pantheon/*`，PR #28）：总目录、图纸、对话面板、批注、断开接回都走真通道；隔离宿主里的对话测试用的是离线模拟 AI，和真实队员的对话尚未验证 | 真实队员对话验证通过后写进这里 |

想了解 Pantheon 是什么，读仓库根的[首页](../../README.zh.md)。
