# 更新日志

**简体中文** | [English](CHANGELOG.en.md)

本项目的全部重要改动都记在这里。

格式遵循 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，版本号遵循[语义化版本](https://semver.org/lang/zh-CN/)。

## [Unreleased]

### 新增

- 仓库骨架：中英双语的首页与社区文件、行为准则、参与指南、安全说明。
- 自动检查（`scripts/check-repo.mjs`，配合 CI）：双语文件配对、JSON 合法性、包清单字段、更新日志格式、相对链接、占位符提醒。
- 自动检查加内核/契约测试与类型检查（PR #10）：每次改动在干净环境（Linux、Node 24）跑 `packages/core` 与 `packages/contract` 的测试，再对四个包的源码做类型检查——以前这些只在开发者本机过。
- 参与指南加分支规矩（PR #10 前后）：分支从最新 `main` 开出；合并请求合并后那条分支就封存，往已合并的分支再推提交不会触发检查和审查。
- `packages/dsh-plugin/` 插件包骨架：只有身份信息，还没有任何可安装的内容。
- 后端三个包 + 插件宿主一半（`feat/kernel-and-channel`）：`packages/contract`（前后端契约与 `PantheonClient` 真实现）、`packages/core`（内核：改动流、撤销、投影成人话）、`packages/dsh-adapter`（DSH 适配层）、`packages/dsh-plugin` 的宿主入口与 `/api/pantheon/*` 通道。已带测试并在隔离的真 DSH 宿主上端到端验证过；恢复到这一刻等命令尚未实现。见 `packages/SCAFFOLD.md`。
- `packages/dsh-plugin/` 界面壳：总目录翻到“万神殿”图纸，七位神的卡片、三个继承圈、队长的框和连线；点卡片跟它说话、写批注、断开/接回连线、看状态随推送变。用内存假后台跑通；真后台到了只换 `PantheonClient` 的实现。React Flow 私有打进界面包，样式只用宿主主题变量。
- 商量中继、仲裁与可撤销写回（`feat/kernel-and-channel`，PR #3）：内核数轮、到预算停止转发并升级队长；用户加轮、插话、叫停；队长仲裁与用户决定写回连线，决定可撤销。工具：`raise_issue` / `agree` / `negotiation_status` / `decide_negotiation`。见 `docs/architecture/adr/ADR-014-批注回显与接口版本.md`。
- 契约勘误与接口版本（`docs/architecture`，PR #5）：`contracts.md` 中英成对迁入；§12.4–12.6 定案——批注按会话回显、无圈主由母体队长代答、通道统一标接口版本（HTTP 响应头 + 每条推送带 `apiVersion`，版本对不上如实报错不将错就错）。
- 任务锁与投递状态、母体督察队长（`docs/architecture`，PR #6）：锁的对象是任务不是内核写入；一件活四种真实样子（在等锁/已投递/在干/已完成），"在等锁"永不画成"空闲"；母体督察队长——内核记三个数（未读回报/未收回的活/静默时长），过线自动报母体。`hypergraph-model`、`negotiation-runtime` 双语迁入；ADR-003/007/009 演进说明；新 ADR-015/016。
- `docs/validate/`：两处前置实验的验证报告（商量取话 ADR-006 ☆、桌面版 SSE ☆），全部基于真机证据、可复现。
- 任务与锁（W87，PR #8、#9）：契约加 `TaskView`/`LockView`、四条 `task.*` 命令、`waiting-lock` 状态（`NodeView.tasks` 与 `SheetView.locks` 必填，忘了投影当场暴露）；内核 `locks.ts` 纯逻辑——一次全拿不死锁、一把锁一条队先来后到；`assignTask` 派活先拿锁再送任务单（宿主确认收到才算已投递）；完工/叫停/换人/出错四种放锁时机，放完队首自动接上；`tasks` 表进储物柜与投影。

### 修复

- 商量回话与用户叫停撞车的竞态（PR #7）：回话的核对（商量还在不在、轮到谁说）与记账移到图纸队列内完成；迟到的回话丢弃、不改状态，过程记录里留一句——不再拿进队前的旧样子把「叫停」覆盖回去。顺带修了转发目标只带编号不带记录、转发被静默跳过的问题。

[Unreleased]: ../../compare/HEAD
