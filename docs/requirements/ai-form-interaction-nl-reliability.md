# 产品需求：自然语言交互可靠性（v0.15.0）

| 项 | 内容 |
|---|---|
| 文档 ID | `ai-form-interaction-nl-reliability-prd` |
| 类型 | product-requirement |
| 目标版本 | `v0.15.0` |
| 关联 OpenSpec | `ai-form-interaction-nl-reliability` |

## 1. 问题

mixed「建控件 + 写逻辑」能力存在，但失败时常表现为：有候选事件代码、顶栏「无候选」、按钮全灰；预览失败后「自动修正」最多 2 轮且不能改场景，易空转至 2/2。用户无法用自然语言稳定完成「多 tab 加总分并汇总」。

## 2. 目标

1. 失败可理解、可行动：固定展示 error/issues/Critic 发现与预览 expected vs actual。
2. 缺结构或断言不适配时走澄清，禁止残缺 handlers 伪装成可写候选。
3. static-text 展示断言规范化；修正路由对字段/textContent 类失败走 replan/clarify。
4. 保持严格写入闸：预览未通过不得确认写入画布。

## 3. 非目标

- 绕过预览写入。
- 完整「总分」确定性编译器替代 LLM。
- 扩大修正轮次或允许修正改 scenarios。

## 4. 验收要点

- 「无候选 / 生成失败 / 2/2 耗尽」时 UI 钉死原因与下一步，无需猜 Network。
- 「每个 tab 加 static-text 总分并汇总」→ `generated`+候选，或澄清含字段/父级；不得长期「有代码无候选」。
- static-text 仅用 `{field,value}` 断言 → 生成阶段拦截或澄清。
- 修正耗尽后不可再点无效修正，并提示改描述重发。
