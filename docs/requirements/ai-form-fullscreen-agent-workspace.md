# PRD：AI Agent Dock 布局与对话体验（v0.14.0）

| 项 | 内容 |
|---|---|
| 文档 ID | `ai-form-fullscreen-agent-workspace-prd` |
| 类型 | product-requirement |
| 目标版本 | `v0.14.0` |
| 修订 | 2（2026-12-17：布局决策由 C 全屏改为 **B Agent Dock**） |
| 状态 | implemented（acceptance evidence 已齐；sources / acceptance passed / openSpec applied 待提交回填） |
| 关联 OpenSpec | `ai-form-fullscreen-agent-workspace`（changeId 保留；内容已对齐 Dock） |
| 前置版本 | `v0.13.0` released |
| 设计图 | `docs/design/mockups/` |

## 1. 背景与问题

当前 AI 能力挂在设计器右侧「属性面板」同级 Tab（`AiChat`），呈现为模式按钮 + 大文本框 + 「发送 / 整表覆盖」并排的配置表单。主路径偏整表生成与结构/交互改造，但界面像附属设置项，导致：

1. 信息架构错位：用户以为 AI 是配置项，不是协作助手；
2. 危险操作抢眼：「应用到设计器（整表覆盖）」与「发送」并列，误覆盖风险高；
3. 对话体验弱：空态无引导，澄清 / 冲突 / 验证散落在输入框下方；
4. 全屏工作台会切断与画布的同屏对照，交互成本偏高。

决策（产品确认，修订后）：

- 布局采用 **B Agent Dock**（右侧可拖宽；窄 / 宽 / 双栏）；
- 第一期范围 **P0+P1**（信息架构 + 对话体验）；
- 属性微调仍回组件设置；Dock 与属性面板切换打开，不长期互相覆盖。

曾评估 C 全屏工作台：适合沉浸生成，但与画布对照弱；已改为 B。

## 2. 目标

把 AI 做成画布旁的可展开 Dock：

1. 默认宽 Dock 对话；双栏时对话 + 候选预览同屏；
2. 发送与写入画布拆开；澄清、冲突、变更确认进入消息流；
3. 收起 Dock 后画布真源不变（未确认写入时）；
4. 保留既有 Agent 能力契约，本版本以 **前端呈现与导航** 为主。

## 3. 用户与主路径

| 角色 | 主任务 |
|---|---|
| 表单搭建者 | 用自然语言或 Excel 生成/改造表单，确认写入后微调 |
| 表单维护者 | 打开 Dock 改结构/交互，同时看画布 |

主路径：

```text
设计器（画布可见）
  → 打开「AI 助手」Dock
  → 对话生成 / 澄清（可选双栏预览）
  → 确认写入画布
  → 收起 Dock，用属性面板微调
```

## 4. 功能需求

### FR-1 Dock 入口与收起

- 设计器工具栏提供「AI 助手」入口；空画布 CTA 可打开同一 Dock。属性区不再提供 AI Tab。
- Dock 顶栏提供「收起」；未确认写入时画布不变，并有可感知提示。
- 打开 Dock 时属性面板让出右侧区域；收起后恢复属性面板。

### FR-2 宽度模式

- **窄 / 宽 / 双栏** 可切换。
- 窄、宽：以对话为主（画布仍可见）。
- 双栏：Dock 内左对话、右候选预览。

### FR-3 对话体验（P1）

- 空态示例卡片；Composer 置底；Enter 发送 / Shift+Enter 换行。
- 模式默认「自动」，以芯片呈现。
- 澄清、冲突、变更摘要为消息流卡片。

### FR-4 发送与写入分离

- 「发送」只产生候选；「确认写入画布」在顶栏，受 canApply 门闩约束。
- 整表覆盖须二次确认；不与发送并排常驻。

### FR-5 职责边界

- Dock：生成、较大结构/交互、澄清与确认写入。
- 设计器：拖拽与属性精调。
- 不做全屏沉浸为主路径（C 仅作历史备选记录）。

## 5. 非目标

- 不以 C 全屏为主布局；
- 不做云端会话历史、完整 diff IDE、选中组件情境感知（P3）；
- 不放宽后端安全边界；
- 不移除组件设置 / 全局设置 / 数据源。

## 6. 验收标准

1. 可从工具栏打开右侧 AI Dock，收起后未写入时画布不变。
2. 窄/宽/双栏可切换；双栏可见候选预览。
3. 整表生成：对话 →（可选预览）→ 确认写入 → 画布更新。
4. Excel、澄清、冲突路径在 Dock 内可完成。
5. 「发送」不写画布；「确认写入」与发送分离。
6. 关键 E2E 入口改为 Dock，行为断言保持。

## 7. 风险

| 风险 | 缓解 |
|---|---|
| Dock 过宽挤压画布 | 默认宽 700；双栏可收起；max-width 限制 |
| 预览与设计器不一致 | 双栏复用 VFormRender；写入后再核对 |
| 属性面板与 Dock 争用右侧 | 互斥显示；收起即回属性 |

## 8. 文档与设计资产

| 资产 | 路径 |
|---|---|
| 本 PRD | `docs/requirements/ai-form-fullscreen-agent-workspace.md` |
| 技术设计 | `docs/design/ai-form-fullscreen-agent-workspace.md` |
| 三方案对比 | `docs/design/mockups/ai-layout-comparison.html` |
| B 实施基准 | `docs/design/mockups/ai-layout-b-dock.html` |
| OpenSpec | `openspec/changes/ai-form-fullscreen-agent-workspace/` |
