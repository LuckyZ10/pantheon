# 万神殿项目现状

**简体中文（权威）** | [English](status.en.md)

万神殿还没有面向用户发布的可安装版本，公开安装指南和插件索引也尚未发布。开发者可以从本地代码试装开发版。界面和后台都已有代码，正在接起来。 [插件包说明](../packages/dsh-plugin/README.md)

表里的「做完」指这一项已经交付到仓库的主分支。「设计推演」指方案已写下来。「测试跑通」指在预览或测试环境里跑过。「真跑通」只用于实际跑过的检查或实验，以每行所写的范围为准。完整插件怎样才算跑通，见 [0.1.0 验收清单](first-release.md)。

## 做完

| 工作 | 验证到哪 | 依据 |
|---|---|---|
| 三份设计说明写进仓库 | **设计推演。** 分别说明队伍怎么组成、队员怎么商量、界面和后台怎么交换信息。 | [队伍](architecture/hypergraph-model.md) · [商量](architecture/negotiation-runtime.md) · [界面与后台](architecture/contracts.md) |
| 开源仓库和自动检查 | **真跑通（仓库检查）。** 仓库已公开。GitHub 会自动检查中英文档和链接，并运行后台测试。 | [仓库](https://github.com/LuckyZ10/pantheon) · [自动检查记录](https://github.com/LuckyZ10/pantheon/actions/workflows/ci.yml) |
| 万神殿图纸的界面 | **测试跑通。** 用假后台预览翻图纸、点队员说话、写批注、先断开再接回连线。浅色和深色各通过 44 项检查。 | [界面合并记录 #1](https://github.com/LuckyZ10/pantheon/pull/1) · [界面检查脚本](../packages/dsh-plugin/scripts/verify.mjs) |
| 后台骨架 | **测试跑通。** 在单独开的 DeepSeek Harness 测试环境里，从本地目录装入开发版，用测试 AI 跑过读图纸、对话、批注和断开接回。 | [后台合并记录 #2](https://github.com/LuckyZ10/pantheon/pull/2) · [验证说明](../packages/SCAFFOLD.md) |
| 商量中继 | **测试跑通。** 测试覆盖后台替队员转话、数轮、到上限交给队长，以及把决定写回连线。 | [商量合并记录 #3](https://github.com/LuckyZ10/pantheon/pull/3) · [叫停修复 #7](https://github.com/LuckyZ10/pantheon/pull/7) |
| 核对界面和后台的约定 | **设计推演。** 定清了批注送到谁、没有圈主时谁来答，以及两边怎样核对各自用的版本。 | [约定勘误 #5](https://github.com/LuckyZ10/pantheon/pull/5) · [修订说明](architecture/contracts.md) |
| 派活、排队和队长负荷的后台 | **测试跑通。** 测试覆盖有冲突的活排队、重启后接续，以及队长忙不过来时提醒母体的队长。 | [排队 #9](https://github.com/LuckyZ10/pantheon/pull/9) · [派活 #11](https://github.com/LuckyZ10/pantheon/pull/11) · [重启 #12](https://github.com/LuckyZ10/pantheon/pull/12) · [队长负荷 #17](https://github.com/LuckyZ10/pantheon/pull/17) |
| 从会话记录里取出队员的话 | **真跑通（取话实验）。** 在 17 个真实会话里核对了队员的回话记录。 | [实验报告 #4](validate/experiments-report.md) |
| 把变化实时送到界面 | **真跑通（本地推送实验）。** 本地试验成功收到了连续更新。万神殿插件在真实桌面会话中收到第一条更新，仍待验证。 | [实验报告 #4](validate/experiments-report.md) |

## 在做

| 工作 | 验证到哪 | 依据 |
|---|---|---|
| 把图纸界面接到真实后台 | **尚未真跑通。** 界面和后台各有测试结果，接起来后还要在真实的 DeepSeek Harness 里从图纸点一遍。 | [界面合并记录 #1](https://github.com/LuckyZ10/pantheon/pull/1) · [接线约定](architecture/contracts.md) |
| 把万神殿的七位队员搬到插件里 | **尚未真跑通。** 后台试过搬一支演示队伍，七位队员还要用各自的档案一起跑一遍。 | [后台验证说明](../packages/SCAFFOLD.md) · [搬家验收](first-release.md) |

## 没开始

| 工作 | 验证到哪 | 依据 |
|---|---|---|
| 第一个面向用户的可安装版本 | **尚未真跑通。** 目前只有本地试装的开发版。首个公开版本要过安装和图纸上的实际使用验收。 | [插件包说明](../packages/dsh-plugin/README.md) · [0.1.0 验收清单](first-release.md) |

往后想做什么，见 [路线图](../ROADMAP.md)。
