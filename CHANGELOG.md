# 更新日志

**简体中文** | [English](CHANGELOG.en.md)

本项目的全部重要改动都记在这里。

格式遵循 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，版本号遵循[语义化版本](https://semver.org/lang/zh-CN/)。

## [Unreleased]

### 新增

- 仓库骨架：中英双语的首页与社区文件、行为准则、参与指南、安全说明。
- 自动检查（`scripts/check-repo.mjs`，配合 CI）：双语文件配对、JSON 合法性、包清单字段、更新日志格式、相对链接、占位符提醒。
- `packages/dsh-plugin/` 插件包骨架：只有身份信息，还没有任何可安装的内容。
- 后端三个包 + 插件宿主一半（`feat/kernel-and-channel`）：`packages/contract`（前后端契约与 `PantheonClient` 真实现）、`packages/core`（内核：改动流、撤销、投影成人话）、`packages/dsh-adapter`（DSH 适配层）、`packages/dsh-plugin` 的宿主入口与 `/api/pantheon/*` 通道。已带测试并在隔离的真 DSH 宿主上端到端验证过；商量中继、恢复到这一刻等命令尚未实现。见 `packages/SCAFFOLD.md`。
- `packages/dsh-plugin/` 界面壳：总目录翻到“万神殿”图纸，七位神的卡片、三个继承圈、队长的框和连线；点卡片跟它说话、写批注、断开/接回连线、看状态随推送变。用内存假后台跑通；真后台到了只换 `PantheonClient` 的实现。React Flow 私有打进界面包，样式只用宿主主题变量。

[Unreleased]: ../../compare/HEAD
