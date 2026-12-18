# Tasks: ai-form-interaction-nl-reliability

目标版本 `v0.15.0`。仅在实现与对应检查完成后勾选。

## 1. DeliveryGuard / OpenSpec

- [x] 注册 version `v0.15.0` 与本 change
- [x] 撰写 PRD / design / proposal / tasks

## 2. P0 失败可见（前端）

- [x] AiWorkspace 状态区分「生成失败 / 无候选 / 待写入 / 已写入」
- [x] AiChat 钉死 error/issues/Critic；失败态告警文案优先 error
- [x] 无候选时弱化代码展示；修正耗尽引导改描述

## 3. P1 后端澄清与断言

- [x] Critic replan / 合并失败 → need_clarification
- [x] static-text 断言规范化 + generator prompt 加固
- [x] failureClassify 字段/textContent → replan/clarify；耗尽 nextSteps

## 4. 验收

- [x] agent/脚本覆盖澄清与断言拦截（`npm run v0150:acceptance`）
- [x] 写出 acceptance 证据与报告（version.acceptance 暂 pending，待 commit 回填 sources 后改 passed）
