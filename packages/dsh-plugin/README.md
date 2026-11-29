# Pantheon DSH plugin · 身份卡

> English: see [README.en.md](README.en.md). 中文为准。

这是 Pantheon 的 DeepSeek Harness 插件包。

**它还不是插件。** 这个包现在只有一张身份卡（`package.json`）：名字、版本、说明。没有功能代码，没有安装清单，装不了，也装不到任何东西。

为什么现在不放更多东西：DeepSeek Harness 的插件包是“`package.json` 里声明了 `dsh.bundle.patch` 的包”，没有这份声明就只能当普通依赖装，什么都不会激活。放一份空的声明，装上后插件页会显示“已安装”却什么都不做——那是在骗人。所以我们等真的有东西可装了，再加声明。

等什么：内核设计（队伍、图纸、商量怎么存、怎么转）定稿后，第一行功能代码才会开工。那时这个包会补上：`dsh.bundle.patch`、`engines.dsh`、界面与宿主两半的入口、语言包、图标。

| | 现在 | 以后 |
|---|---|---|
| 能装吗 | 不能 | 第一个可安装版本发布时 |
| `private` | `true`（npm 拒绝发布） | 发布前移除 |
| 版本 | `0.0.0`（占位） | 语义化版本，见仓库根的[更新日志](../../CHANGELOG.md) |

想了解 Pantheon 是什么，读仓库根的[首页](../../README.zh.md)。
