# 技术设计：AI Agent Dock 布局与对话体验（v0.14.0）

| 项 | 内容 |
|---|---|
| 文档 ID | `ai-form-fullscreen-agent-workspace-design` |
| 类型 | technical-design |
| 目标版本 | `v0.14.0` |
| 修订 | 2（2026-12-17：由 C 全屏改为 **B Agent Dock**） |
| 关联 PRD | `docs/requirements/ai-form-fullscreen-agent-workspace.md` |
| 关联 OpenSpec | `ai-form-fullscreen-agent-workspace` |
| 设计图 | `docs/design/mockups/` |
| 现状入口 | `AiChat`；壳层 `AiWorkspace`（Dock） |

## 1. 设计目标

将 AI 从「属性 Tab 内配置面板 / 全屏覆盖」升级为「右侧可拖宽 Agent Dock」，且：

1. 画布始终可见（同屏对照）；
2. 发送与写入分离；
3. 双栏时在 Dock 内预览候选，不直接写设计器真源。

## 2. 信息架构

```text
[设计器]
  组件库 | 画布 | 属性面板  ⟷  AI Dock（互斥占用右侧）

[AI Dock]
  顶栏：标题 | 窄/宽/双栏 | 状态 | 确认写入 | 收起
  窄/宽：对话列（Composer 置底）
  双栏：左对话 | 右 PreviewPane
```

### 2.1 决策修订

| 版本 | 布局 |
|---|---|
| 初稿 | C 全屏工作台 |
| 修订 | **B Agent Dock**（本技术设计基准） |

### 2.2 宽度

| 模式 | 约宽 | 内容 |
|---|---|---|
| 窄 | 480px | 仅对话 |
| 宽 | 700px | 仅对话（默认；经 el-aside width prop 生效） |
| 双栏 | 980px | 对话 + 候选预览 |

## 3. 前端结构

```text
v-form/src/components/
  AiWorkspace/index.vue     # Dock 壳：宽度模式 + 顶栏 + 可选 PreviewPane
  AiWorkspace/PreviewPane.vue
  AiChat/index.vue          # 对话列（消息流 / Composer）
form-designer/index.vue     # 右侧 aside 在属性面板与 Dock 间切换
```

打开 Dock：`aiWorkspaceOpen=true`，隐藏 `setting-panel`，aside 宽跟随 `width-change`。
收起：恢复属性面板。`settingPanelRef` 保持挂载（`v-show`），以便 apply / getCurrentFormJson。

## 4. 状态与数据流

与修订前相同：

- 候选 `formJson` 仅预览；
- `confirmWrite` → 既有 apply；
- 澄清 / 冲突未完成则禁用写入。

## 5. UI 规格

视觉令牌不变：工作区 `#F7F8FA`，主色 `#1F4B99`，写入 `#0F766E`，边框 `#E5E7EB`。

对话列、Composer、流内卡片规格同 P1；顶栏按钮文案「确认写入画布」「收起」。

## 6. 设计图索引

| 文件 | 说明 |
|---|---|
| `ai-layout-comparison.html` | A/B/C 对比；**B 已选定** |
| `ai-layout-b-dock.html` | **B 实施基准线框** |
| `ai-layout-c-workspace.html` | C 历史备选 |
| `ai-layout-*-*.jpg` | 示意渲染 |

## 7. 后端与契约

不改 Agent HTTP 契约。

## 8. 测试影响

- E2E 入口：工具栏「AI 助手」→ `[data-testid=ai-workspace]` + `.ai-agent-panel`
- 断言保留发送 / 澄清 / 冲突 / 确认写入
- 增加：收起未写入时画布不变；可选断言窄/宽/双栏

## 9. 分期

| 阶段 | 内容 | 本版本 |
|---|---|---|
| P0 | Dock 壳、入口/收起、发送与写入分离、宽度模式 | 是 |
| P1 | 空态、消息流卡片、模式芯片 | 是 |
| P2 | 变更 diff 增强 | 否 |
| P3 | 选中组件上下文 | 否 |

## 10. 风险与回滚

- 属性区已去除 AI Tab；入口为工具栏「AI 助手」与空画布 CTA。
- Dock `min-width` 覆盖属性面板 750px 限制，避免窄模式被撑开。
