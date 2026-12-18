# 技术设计：自然语言交互可靠性（v0.15.0）

| 项 | 内容 |
|---|---|
| 文档 ID | `ai-form-interaction-nl-reliability-design` |
| 类型 | technical-design |
| 目标版本 | `v0.15.0` |
| 关联 PRD | `docs/requirements/ai-form-interaction-nl-reliability.md` |

## 1. 前端失败态

- `AiWorkspace` 预览状态扩展：`empty | pending | applied | failed`；失败显示「生成失败」。
- `AiChat`：`status` 为 `error`/`failed`，或 `generated` 但无 `formJsonCandidate` 时，固定展示 `error`/`issues`/Critic findings。
- 无可用候选时弱化代码/场景展示；修正轮次耗尽展示 `nextSteps`。

## 2. 后端澄清闸

- Plan/Scenario Critic 的 `replan` 与合并失败：转为 `need_clarification`（带 findings 派生问题），不下发 `formJsonCandidate`。
- static-text/html-text：场景禁止仅用 `{field,value}` 作展示断言；要求 `{field,text}` 或生成前 rewrite/澄清。

## 3. 修正路由

- `failureClassify`：匹配未知字段、textContent、getWidgetRef null → `structure`/`intent`。
- 预算耗尽：repair API 返回 `nextSteps`；前端禁用自动修正。

## 4. 写入闸

不变：`interactionVerifiedPass` 为真才可确认写入。
