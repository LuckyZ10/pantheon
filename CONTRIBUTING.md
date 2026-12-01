# 参与指南

谢谢你想出力。这份指南说怎么参与；动手前请先读[行为准则](CODE_OF_CONDUCT.md)。

> **English**: see [CONTRIBUTING.en.md](CONTRIBUTING.en.md). The Chinese version of this file is authoritative; the English version is its translation. 当两份说法不一致时，以中文为准。

## 现在可以做什么

**还没有面向用户的可安装版本**，所以门槛最低、也最值钱的贡献不是代码：

1. **挑毛病的字眼。** 首页和宣言是给不懂代码的人看的。哪里读不懂、哪里说得含糊、哪里像术语，[开个议题](https://github.com/LuckyZ10/pantheon/issues/new/choose)告诉我们，引用原句，说哪里卡住了。
2. **出主意。** 想要什么功能、想到什么用场，选“功能想法”模板。说清“你想做成什么事”，不用管怎么实现。
3. **翻译与错别字。** 全部文档中英成对，中文为准。发现两份说法不一致，报“文档”议题。
4. **提问。** 请去[讨论区](https://github.com/LuckyZ10/pantheon/discussions)，不要开议题提问。

项目做到哪了，见[项目现状](docs/status.md)；第一个版本要过什么，见[0.1.0 验收清单](docs/first-release.md)。

## 提交代码

- 各个包的开发环境见[插件包说明](packages/dsh-plugin/README.md)；自动检查每次改动都会跑仓库检查、三组测试和类型检查。
- 本机跑测试和类型检查需要 Node 24 以上（自动检查用的也是 24）；Node 22 及以下一启动测试就报错退出。
- 改动一律走合并请求；一份合并请求只做一件事。
- 分支从最新 `main` 开出；合并请求合并后，那条分支就封存，后续改动从 `main` 另开新分支——往已合并的分支再推提交，不会触发检查和审查。
- 提交说明用前缀：`feat:` 加功能、`fix:` 修问题、`docs:` 改文档、`chore:` 杂务。正文中文或英文都行。
- 由 Pantheon 团队的成员代劳的提交，提交说明正文末尾加一行：`由万神殿团队的〈名字〉提交 / Committed by 〈name〉 of the Pantheon team`。仓库主人本人的提交不要求。
- 动了 `packages/core`、`packages/contract`、`packages/dsh-adapter` 里的任何文件，提交前都在 `packages/dsh-plugin` 下运行 `npm run build:host`；重打出来的 `host.js` 有变化，就和改动放进同一个合并请求（它是从这三个包打出来的，不重打就跟源码对不上；自动检查会比一遍，不一致就红）。

## 双语规矩

- 给人读的文档一律成对：`X.md`（中文，权威）+ `X.en.md`（英文），放在同一个目录。
- **首页例外**：面向国际访客，`README.md` 是英文，`README.zh.md` 是中文（权威版）。
- 例外：`LICENSE` 与 `.github/` 下的模板不配对——前者是第三方标准文本的英文原文，后者中英并列在一份文件里。
- 改了其中一份，同一次提交里改另一份。中文先改，英文跟上。
- 产品的词以[术语表](docs/glossary.md)为准；新词先登记再用。
- 插件自己读的文件按 DeepSeek Harness 的规矩命名（语言包、详情页），不按本仓库的配对规矩。

## 提交改动前

```
node scripts/check-repo.mjs
```

它检查双语配对、JSON、包清单字段、更新日志格式、相对链接。全绿再提；占位符提醒不阻断，但要知道自己留了占位。

## 行为准则

参与本项目的每一个人——议题、讨论、代码、文档——都受[行为准则](CODE_OF_CONDUCT.md)约束。
