import type { FormJson } from '../../schemas/refinePlan.js'
import type { InteractionHandler, InteractionScenario } from '../../schemas/interactionOutput.js'
import { chatCompletion, type ChatMessage } from '../deepseek.js'
import {
  TOOL_AGENT_MAX_STEPS,
  type ToolAgentDiff,
  type ToolAgentResponse,
  type ToolAgentVerificationReport,
  type ToolTrace,
} from '../../schemas/toolAgent.js'
import {
  TOOL_SCHEMAS,
  buildDiff,
  createToolAgentState,
  executeTool,
  ingestClientVerification,
  type ToolAgentState,
} from './tools.js'

function truncate(text: string, max = 4000): string {
  if (text.length <= max) return text
  return `${text.slice(0, max)}…[truncated]`
}

function extractJsonObject(raw: string): unknown {
  let text = String(raw || '')
    .replace(/^\uFEFF/, '')
    .replace(/```json\s*/gi, '```')
    .trim()
  // 去掉常见 thinking / 围栏噪声
  text = text.replace(/```/g, '\n').trim()
  const candidates: string[] = []
  if (text) candidates.push(text)
  const first = text.indexOf('{')
  const last = text.lastIndexOf('}')
  if (first >= 0 && last > first) candidates.push(text.slice(first, last + 1))
  // 贪婪匹配多个 {...}，取最长可解析者
  const matches = text.match(/\{[\s\S]*?\}(?=\s*(?:\{|$))/g) || []
  for (const m of matches) candidates.push(m)
  const greedy = text.match(/\{[\s\S]*\}/g) || []
  for (const m of greedy) candidates.push(m)

  let lastErr: Error | null = null
  const tried = new Set<string>()
  for (const c of candidates) {
    const key = c.slice(0, 200)
    if (tried.has(key)) continue
    tried.add(key)
    try {
      return JSON.parse(c)
    } catch (e) {
      lastErr = e instanceof Error ? e : new Error(String(e))
      // 尝试修常见尾逗号
      try {
        return JSON.parse(c.replace(/,\s*([}\]])/g, '$1'))
      } catch (e2) {
        lastErr = e2 instanceof Error ? e2 : new Error(String(e2))
      }
    }
  }
  throw new Error(
    `Tool-Agent 响应不是 JSON: ${(lastErr?.message || 'empty').slice(0, 120)}; preview=${JSON.stringify(String(raw || '').slice(0, 180))}`,
  )
}

function parseAgentDecision(raw: string): {
  type: 'tool_call' | 'finish' | 'clarify'
  name?: string
  arguments?: Record<string, unknown>
  summary?: string
  scenarios?: InteractionScenario[]
  questions?: string[]
} {
  const parsed = extractJsonObject(raw)
  const obj = (Array.isArray(parsed) ? parsed[0] : parsed) as Record<string, unknown>
  if (!obj || typeof obj !== 'object') {
    throw new Error('Tool-Agent JSON 根节点无效')
  }
  const type = String(obj.type || obj.action || '').toLowerCase()
  if (type === 'tool_call' || type === 'tool' || obj.tool || obj.name) {
    return {
      type: 'tool_call',
      name: String(obj.name || obj.tool || ''),
      arguments: (obj.arguments || obj.args || {}) as Record<string, unknown>,
    }
  }
  if (type === 'clarify' || type === 'need_clarification') {
    return {
      type: 'clarify',
      summary: String(obj.summary || '需要澄清'),
      questions: Array.isArray(obj.questions) ? obj.questions.map(String) : [],
    }
  }
  // 无 type 但有 summary → finish；否则仍 finish 以免空转
  return {
    type: 'finish',
    summary: String(obj.summary || '完成'),
    scenarios: Array.isArray(obj.scenarios) ? (obj.scenarios as InteractionScenario[]) : undefined,
  }
}

function systemPrompt(): string {
  return [
    '你是 VForm 表单 Tool-Agent。通过工具多轮修改「当前候选 formJson」的事件与受限结构，逼近用户自然语言目标。',
    '只改当前表单，不改框架源码，禁止网络请求。',
    '类型规则：number/表单项 → setFieldValue；static-text → setWidgetOption(textContent)；html-text → setWidgetOption(htmlContent)。',
    '控件 id 与 name 不同时，事件 target 必须用 name。tab-pane 上的逻辑事件应写到父 tab 或 form 级合适事件。',
    '多字段求和/联动：优先一个 form.onFormDataChange（setFieldValue 写 number 总分）；不要默认拆成每个 radio.onChange，除非用户明确要求。',
    'onFormDataChange 参数含 formModel；求和用 Number(formModel[name] ?? this.getFieldValue(name) ?? 0)，写总分用 this.setFieldValue(target, sum)；值未变则不要 set，防循环。',
    'scenarios：arrange.values 填齐参与计算的字段；assert 写期望总分。act 可空（客户端会 flush 一次 change）；若写 act，用 select/input 触发变更。',
    '每步只能输出一个 JSON 对象，且必须是以下之一：',
    '1) {"type":"tool_call","name":"<tool>","arguments":{...}}',
    '2) {"type":"finish","summary":"...","scenarios":[...可选]}',
    '3) {"type":"clarify","summary":"...","questions":["..."]}',
    '可用工具：',
    JSON.stringify(TOOL_SCHEMAS, null, 0),
    '建议流程：search_widgets / get_widget_detail → read_api_doc（需要时）→ patch_event / patch_form_json → run_preview → 若失败继续 patch → finish。',
    'finish 前尽量 run_preview。scenarios 供客户端真预览：assert 对 number 用 field+value，对 static-text 用 field+text。',
  ].join('\n')
}

async function decideNext(
  messages: ChatMessage[],
): Promise<ReturnType<typeof parseAgentDecision>> {
  let lastErr: Error | null = null
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const raw = await chatCompletion(
        attempt === 0
          ? messages
          : [
              ...messages,
              {
                role: 'user',
                content:
                  '上一步输出无法解析为 JSON。请只输出一个 JSON 对象，不要 Markdown、不要解释。格式必须是 {"type":"tool_call"|"finish"|"clarify",...}',
              },
            ],
      )
      return parseAgentDecision(raw)
    } catch (err) {
      lastErr = err instanceof Error ? err : new Error(String(err))
    }
  }
  throw lastErr || new Error('Tool-Agent 决策失败')
}

function pushToolTrace(
  traces: ToolTrace[],
  step: number,
  tool: string,
  args: Record<string, unknown>,
  result: { ok: boolean; summary: string; data?: unknown },
) {
  traces.push({
    step,
    tool,
    args,
    ok: result.ok,
    summary: result.summary,
    resultPreview: truncate(JSON.stringify(result.data ?? result.summary), 4000),
  })
}

export type RunToolAgentInput = {
  instruction: string
  currentFormJson: FormJson
  formJsonCandidate?: FormJson
  messages?: Array<{ role: 'user' | 'assistant'; content: string }>
  handlers?: InteractionHandler[]
  scenarios?: InteractionScenario[]
  toolTraces?: ToolTrace[]
  stepsUsed?: number
  maxSteps?: number
  verificationReport?: ToolAgentVerificationReport
}

export async function runToolAgentLoop(input: RunToolAgentInput): Promise<ToolAgentResponse> {
  const maxSteps = Math.min(input.maxSteps || TOOL_AGENT_MAX_STEPS, TOOL_AGENT_MAX_STEPS)
  let stepsUsed = input.stepsUsed || 0
  const traces: ToolTrace[] = [...(input.toolTraces || [])]
  const state = createToolAgentState(
    input.currentFormJson,
    input.formJsonCandidate,
    input.handlers,
    input.scenarios,
    input.verificationReport || null,
  )
  if (input.verificationReport) {
    ingestClientVerification(state, input.verificationReport)
  }

  if (!process.env.DEEPSEEK_API_KEY?.trim()) {
    return {
      status: 'error',
      summary: 'DEEPSEEK_API_KEY 未配置，无法运行 Tool-Agent',
      warnings: [],
      formJson: input.currentFormJson,
      applied: false,
      toolTraces: traces,
      stepsUsed,
      maxSteps,
      error: 'DEEPSEEK_API_KEY is not configured',
    }
  }

  const historyNotes = (input.messages || [])
    .slice(-6)
    .map((m) => `${m.role}: ${truncate(m.content, 500)}`)
    .join('\n')

  const priorTraceSummary = (input.toolTraces || [])
    .slice(-12)
    .map((t) => `#${t.step} ${t.tool} ok=${t.ok} ${truncate(t.summary, 120)}`)
    .join('\n')

  const messages: ChatMessage[] = [
    { role: 'system', content: systemPrompt() },
    {
      role: 'user',
      content: [
        `用户目标：${input.instruction}`,
        historyNotes ? `最近对话：\n${historyNotes}` : '',
        priorTraceSummary ? `上一轮工具轨迹摘要（勿重复无进展步骤）：\n${priorTraceSummary}` : '',
        input.handlers?.length
          ? `当前已有 handlers：${input.handlers.map((h) => `${h.target}.${h.eventKey}`).join(', ')}`
          : '',
        input.verificationReport
          ? `客户端预览报告：${truncate(JSON.stringify(input.verificationReport), 2000)}`
          : '',
        '请立刻输出 JSON 决策（tool_call / finish / clarify）。优先 patch_event 完成目标，避免重复只读工具。',
      ]
        .filter(Boolean)
        .join('\n\n'),
    },
  ]

  let finishSummary = ''
  let clarifyQuestions: string[] | undefined

  while (stepsUsed < maxSteps) {
    let decision: ReturnType<typeof parseAgentDecision>
    try {
      decision = await decideNext(messages)
    } catch (err) {
      return {
        status: 'error',
        summary: err instanceof Error ? err.message : String(err),
        warnings: state.warnings,
        formJson: input.currentFormJson,
        formJsonCandidate: state.candidate,
        handlers: state.handlers,
        scenarios: state.scenarios,
        applied: false,
        toolTraces: traces,
        stepsUsed,
        maxSteps,
        diff: buildDiff(state),
        previewReport: state.lastPreview || undefined,
        error: err instanceof Error ? err.message : String(err),
      }
    }

    if (decision.type === 'clarify') {
      clarifyQuestions = decision.questions?.length ? decision.questions : ['请补充更具体的控件与期望行为']
      finishSummary = decision.summary || '需要澄清'
      break
    }

    if (decision.type === 'finish') {
      finishSummary = decision.summary || '已完成候选'
      if (decision.scenarios?.length) state.scenarios = decision.scenarios
      // 若从未预览，自动静态跑一次
      if (!state.lastPreview) {
        const auto = executeTool(state, 'run_preview', {})
        pushToolTrace(traces, stepsUsed, 'run_preview', {}, auto)
      }
      break
    }

    const toolName = String(decision.name || '').trim()
    const toolArgs = decision.arguments || {}
    if (!toolName) {
      messages.push({
        role: 'assistant',
        content: JSON.stringify(decision),
      })
      messages.push({
        role: 'user',
        content: '无效决策：缺少 tool name。请输出 tool_call / finish / clarify JSON。',
      })
      stepsUsed += 1
      continue
    }

    const result = executeTool(state, toolName, toolArgs)
    pushToolTrace(traces, stepsUsed, toolName, toolArgs, result)
    stepsUsed += 1

    messages.push({
      role: 'assistant',
      content: JSON.stringify({ type: 'tool_call', name: toolName, arguments: toolArgs }),
    })
    messages.push({
      role: 'user',
      content: truncate(
        JSON.stringify({
          tool: toolName,
          ok: result.ok,
          summary: result.summary,
          data: result.data,
        }),
        6000,
      ),
    })
  }

  if (clarifyQuestions?.length) {
    return {
      status: 'need_clarification',
      summary: finishSummary || '需要澄清',
      warnings: state.warnings,
      questions: clarifyQuestions,
      formJson: input.currentFormJson,
      formJsonCandidate: state.candidate,
      handlers: state.handlers,
      scenarios: state.scenarios,
      applied: false,
      toolTraces: traces,
      stepsUsed,
      maxSteps,
      diff: buildDiff(state),
      previewReport: state.lastPreview || undefined,
      nextSteps: ['回答澄清问题后继续', '或改写指令后重新 run'],
    }
  }

  if (!finishSummary && stepsUsed >= maxSteps) {
    return {
      status: 'step_budget_exhausted',
      summary: `已达步数上限 ${maxSteps}，候选可能未完成`,
      warnings: state.warnings,
      formJson: input.currentFormJson,
      formJsonCandidate: state.candidate,
      handlers: state.handlers,
      scenarios: state.scenarios,
      applied: false,
      toolTraces: traces,
      stepsUsed,
      maxSteps,
      diff: buildDiff(state),
      previewReport: state.lastPreview || undefined,
      nextSteps: ['用 continue 带上预览错误继续改', '或缩小目标后重试'],
    }
  }

  const hasCandidate = Boolean(state.candidate?.widgetList)
  return {
    status: hasCandidate ? 'generated' : 'failed',
    summary: finishSummary || '已生成 Tool-Agent 候选',
    warnings: state.warnings,
    formJson: input.currentFormJson,
    formJsonCandidate: state.candidate,
    handlers: state.handlers,
    scenarios: state.scenarios,
    applied: false,
    toolTraces: traces,
    stepsUsed,
    maxSteps,
    diff: buildDiff(state),
    previewReport: state.lastPreview || undefined,
    nextSteps: [
      '核对 diff',
      '在预览中验证场景',
      '通过后确认写入；开发者模式可强警告写入',
    ],
  }
}

/** 无 LLM：按脚本化步骤跑工具（验收/题库确定性路径） */
export function runToolAgentScripted(opts: {
  currentFormJson: FormJson
  steps: Array<{ tool: string; args?: Record<string, unknown> }>
  maxSteps?: number
}): {
  state: ToolAgentState
  traces: ToolTrace[]
  diff: ToolAgentDiff
  stepsUsed: number
} {
  const maxSteps = opts.maxSteps || TOOL_AGENT_MAX_STEPS
  const state = createToolAgentState(opts.currentFormJson)
  const traces: ToolTrace[] = []
  let stepsUsed = 0
  for (const step of opts.steps) {
    if (stepsUsed >= maxSteps) break
    const result = executeTool(state, step.tool, step.args || {})
    pushToolTrace(traces, stepsUsed, step.tool, step.args || {}, result)
    stepsUsed += 1
  }
  return { state, traces, diff: buildDiff(state), stepsUsed }
}
