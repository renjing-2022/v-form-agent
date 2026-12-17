# Proposal: ai-form-fullscreen-agent-workspace

## Target

- Version: `v0.14.0`
- Primary requirement: `docs/requirements/ai-form-fullscreen-agent-workspace.md`
- Design: `docs/design/ai-form-fullscreen-agent-workspace.md`
- Mockups: `docs/design/mockups/`
- Status: ready
- Depends on: `ai-form-autonomy-hardening`（v0.13.0 released）

## Decision revision

初稿选型 **C 全屏 Agent 工作台**。实现后产品反馈同屏交互更重要，**修订为 B Agent Dock**（右侧可拖宽；窄/宽/双栏）。changeId 与目录名保留，避免 DeliveryGuard 断链；文档与实现以 Dock 为准。

## Problem

AI 挂在属性 Tab，像配置表单；发送与整表覆盖并排。需要画布旁可持续对话的助手，而不是离开画布的全屏页。

## Proposed change

1. 采用 **B Agent Dock**：右侧占用设计器 aside，与属性面板互斥。
2. 窄 / 宽 / 双栏宽度切换；双栏内嵌候选预览。
3. Composer 置底；空态示例；模式芯片化。
4. 澄清、冲突、变更摘要进消息流。
5. 「发送」与「确认写入画布」分离；覆盖二次确认。
6. 复用既有 Agent API；P0+P1 范围。

## Contracts

- 前端：Dock 开闭、aside 宽度、候选与真源隔离、apply 门闩。
- 后端：不新增公共端点。
- E2E：入口为「AI 助手」/ Dock testid。

## Safety

- 沿用 Ask-before-act、冲突决议、禁网 JS、风险等级。
- 未写入收起时画布不变。

## Non-goals

- C 全屏为主路径；
- P2/P3；云端历史；放宽安全边界。

## Risks

- Dock 过宽挤压画布 → 默认 480、max-width；
- 属性面板争用 → 互斥显示；
- E2E 选择器 → 共享 helper。

## Acceptance

见 PRD §6。
