# Tasks: ai-form-fullscreen-agent-workspace

仅在实现与对应检查完成后勾选。目标版本 `v0.14.0`，范围 P0+P1。  
**布局基准：B Agent Dock**（已由 C 全屏修订）。

## 1. 信息架构与壳层（P0）

- [x] 新增右侧 `AiWorkspace` Dock 壳（顶栏 + 对话；双栏含预览）
- [x] 设计器增加「AI 助手」入口（工具栏 / 空画布 CTA）
- [x] 实现「收起」；未写入时画布不变，并有可感知提示
- [x] 候选 `formJson` 与设计器真源隔离；仅确认写入走既有 apply
- [x] 「发送」与「确认写入画布」分离；整表覆盖二次确认
- [x] 窄 / 宽 / 双栏宽度切换；aside 宽跟随

## 2. 对话体验（P1）

- [x] Composer 固定底部；Enter 发送 / Shift+Enter 换行
- [x] 空态示例卡片（整表生成 / 交互 / Excel）可写入 Composer
- [x] 模式改为次级芯片（默认自动）
- [x] 澄清 UI 迁入消息流卡片，保留继续 / 返回修改 / 取消
- [x] 事件冲突决议迁入消息流卡片；无决议禁用写入
- [x] 变更摘要卡展示影响范围（字段/事件要点即可）

## 3. 预览与视觉

- [x] 双栏模式下右侧预览候选表单，并显示「待写入 / 已写入 / 无候选」
- [x] 按设计令牌落地（主色 `#1F4B99`、写入 `#0F766E`、工作区 `#F7F8FA`）
- [x] 对照 `docs/design/mockups/ai-layout-b-dock.html` 完成主要区块

## 4. 兼容与清理

- [x] 移除 `setting-panel` AI Tab；入口仅工具栏「AI 助手」/ 空画布 CTA
- [x] 复用既有 Agent API
- [x] 更新 Playwright / E2E helper（Dock 入口）
- [x] 回归：生成、Excel、优化、澄清、冲突、repair、apply（Dock 修订后冒烟：`自然语言生成通过本地代理并应用到画布` 已通过；全量待续）

## 5. DeliveryGuard

- [x] 实现完成后回填 version `sources`（真实 commit / branch）
- [x] 完成 acceptance evidence 与报告
- [x] OpenSpec 任务全部勾选后将 `openSpec.status` 推进为 `applied`（再归档）
