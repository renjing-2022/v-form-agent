# Tasks: ai-form-tool-agent-loop

目标版本 `v0.16.0`。仅在实现与检查完成后勾选。

## 0. 定案

- [x] 锁定 D1=A / D2 默认闸+开发者旁路 / D3=新通道 / P0 范围
- [x] 注册 PRD / design / proposal / version `v0.16.0`

## 1. P0 服务端 Tool-Agent

- [x] 定义 tool schema 与 `maxSteps` 循环 runtime
- [x] 实现 get_form_json / search_widgets / get_widget_detail / read_api_doc
- [x] 实现 patch_event / patch_form_json（候选隔离）
- [x] 实现 run_preview / read_preview_errors；失败可继续 patch
- [x] 新 API 端点或 action；与旧 interaction 并存

## 2. P0 前端 Dock

- [x] Tool-Agent 模式入口（或默认旗标）
- [x] 工具轨迹折叠展示
- [x] 结构/事件 diff + 确认写入
- [x] 开发者模式：预览未过强警告仍可写入

## 3. P0 题库与验收

- [x] 题库 ≥10，含 tab 内 radio 求和写 number 总分
- [x] agent 脚本 / E2E 证据（`npm run v0160:acceptance` → `docs/evidence/v0.16.0/`）
- [x] 写出 acceptance 证据与报告（version.acceptance 暂 pending，待 commit 回填 sources 后改 passed）

## 后续（非本版勾选任务）

- P1 类型感知强化与步数策略
- P2 长尾交互与可选源码片段检索
