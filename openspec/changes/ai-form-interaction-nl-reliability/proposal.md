# Proposal: ai-form-interaction-nl-reliability

## Target

- Version: `v0.15.0`
- Primary requirement: `docs/requirements/ai-form-interaction-nl-reliability.md`
- Design: `docs/design/ai-form-interaction-nl-reliability.md`
- Status: ready
- Depends on: `ai-form-autonomy-hardening` / Dock `ai-form-fullscreen-agent-workspace`

## Problem

mixed 交互失败时 UI 像成功却无候选；自动修正锁定场景导致 2 轮空转；static-text 断言与 API 易错。

## Proposed change

1. P0：失败可见 — 生成失败/无候选/修正耗尽状态与钉死 error。
2. P1：Critic/合并失败改澄清；static-text 断言规范化；prompt 加固。
3. P1：failureClassify 对字段/textContent 类失败走 replan/clarify；耗尽返回 nextSteps。
4. 保持预览验证通过才能写入。

## Contracts

- 前端：AiChat / AiWorkspace 状态与失败卡片。
- 后端：`/api/agent/v1/interaction` generate/repair 响应可含澄清、issues、nextSteps。
- 验收：agent 脚本 + 窄 E2E/脚本证据。

## Non-goals

- 绕过预览写入；确定性总分编译器；放宽修正改场景。

## Risks

- 澄清增多可能打断流畅度 → 问题须具体可答。
- Critic→clarify 误伤 → 仅对 structure_* / merge 失败路径转换。

## Acceptance

见 PRD §4。
