# 技术设计：Tool-Agent 循环（v0.16.0）

| 项 | 内容 |
|---|---|
| 文档 ID | `ai-form-tool-agent-loop-design` |
| 类型 | technical-design |
| 目标版本 | `v0.16.0` |
| 关联 PRD | `docs/requirements/ai-form-tool-agent-loop.md` |

## 1. 总览

```text
NL → Agent Loop (server)
  tools: get_form_json, search_widgets, get_widget_detail,
         read_api_doc, patch_form_json, patch_event,
         run_preview, read_preview_errors
  → candidate formJson + event patches + optional scenarios
UI: stream tool traces (可折叠) + diff + 确认写入
写入闸: 默认需 preview pass；devMode 可 bypass（强警告）
```

与 v0.9 `/interaction` 并存：新端点（建议 `POST /api/agent/v1/tool-agent`）或 `action=tool_loop`；前端 Dock 增加「Tool Agent」模式或默认切新通道。

## 2. 工具契约（P0 最小集）

| Tool | 输入 | 输出 |
|---|---|---|
| `get_form_json` | — | 当前候选/画布 formJson 摘要或全量 |
| `search_widgets` | query / type / tab | 命中 name/id/path/type |
| `get_widget_detail` | name | options、事件键、所属 tab |
| `read_api_doc` | symbol | API 手册片段 |
| `patch_event` | target, eventKey, mode, code | 更新后候选 |
| `patch_form_json` | 受限结构 op | 更新后候选 |
| `run_preview` | scenarios? 或内置冒烟 | report |
| `read_preview_errors` | — | 失败明细 |

步数预算：默认 maxSteps=15；超限 → 澄清或失败摘要，不静默成功。

## 3. 类型感知

- number / 表单项：优先 `setFieldValue`
- static-text / html-text：`setWidgetOption(textContent|htmlContent)`
- 控件 id 自动映射 name；tab-pane 事件提升到父 tab（沿用 v0.15 改写思路）

## 4. UI

- Diff：结构变更列表 + 事件前后对比
- 工具轨迹默认折叠
- 开发者模式开关 → 允许预览未过仍写入（二次确认文案）

## 5. 与旧管线

- P0：Dock 可切换；默认新通道（或 feature flag）
- 旧 interaction 保留兼容与回归；新需求不在旧「修 2 轮」上加功能
