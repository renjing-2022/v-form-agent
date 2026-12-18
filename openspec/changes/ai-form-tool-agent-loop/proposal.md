# Proposal: ai-form-tool-agent-loop

## Target

- Version: `v0.16.0`
- Primary requirement: `docs/requirements/ai-form-tool-agent-loop.md`
- Design: `docs/design/ai-form-tool-agent-loop.md`
- Status: applied (P0 implemented; DG acceptance pending sources)
- Depends on: interaction / catalog 既有能力；**不**依赖整仓 RAG

## Locked decisions（2026-12-18）

- D1=A 可看 diff  
- D2=默认预览闸；开发者模式可强警告写入  
- D3=A 新开 Tool-Agent 通道  
- P0 先做工具循环 + tab 求和题库  

## Problem

一次生成自由 JS + 修正≤2 无法达到 Cursor 级任意交互准度；读全源码也不能替代 tool loop。

## Proposed change（P0）

1. 服务端 Agent 工具循环（读表 / 搜控件 / 补丁事件 / 预览 / 读错再改）。
2. Dock：diff + 确认写入；开发者模式旁路闸（强警告）。
3. 与旧 `/interaction` 并存；题库含 tab radio→number 总分。
4. 知识按需 `read_api_doc` / catalog；禁止整仓灌模型主路径。

## Non-goals（P0）

改框架源码；网络写；纯小白零概念；废弃全部旧 interaction。

## Risks

- Token/延迟上升 → 步数预算与工具结果截断  
- 补丁损坏表单 → 强制 diff + 未确认不写画布  
- 「任意」长尾 → 题库滚动扩展，不宣称 100%  

## Acceptance

见 PRD §4 与 `tasks.md` P0。
