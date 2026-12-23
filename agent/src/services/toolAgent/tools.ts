import type { FormJson } from '../../schemas/refinePlan.js'
import type { InteractionHandler, InteractionScenario } from '../../schemas/interactionOutput.js'
import { buildFormIndex, type FormIndexNode } from '../formIndex.js'
import { validateFullCanvas } from '../interactionApply.js'
import { checkHandlersNetworkStatic } from '../interactionNetworkPolicy.js'
import {
  applyInteractionOutput,
  readExistingHandlerCode,
} from '../interactionMerger.js'
import {
  ALL_REFERENCE_APIS,
  EVENT_CONTEXTS,
  renderInteractionApiReferenceMarkdown,
} from '../../knowledge/interactionApiReference.js'
import type { ToolAgentDiff, ToolAgentVerificationReport } from '../../schemas/toolAgent.js'
import { normalizeToolScenarios } from './scenarioNormalize.js'

export type ToolAgentState = {
  baseline: FormJson
  candidate: FormJson
  handlers: InteractionHandler[]
  scenarios: InteractionScenario[]
  lastPreview: ToolAgentVerificationReport | null
  warnings: string[]
  eventDiff: ToolAgentDiff['events']
  structureDiff: string[]
}

type WidgetNode = {
  type?: string
  id?: string
  options?: Record<string, unknown>
  widgetList?: WidgetNode[]
  tabs?: WidgetNode[]
  cols?: WidgetNode[]
  rows?: Array<WidgetNode & { cells?: WidgetNode[] }>
}

function cloneForm(formJson: FormJson): FormJson {
  return JSON.parse(JSON.stringify(formJson)) as FormJson
}

function truncate(text: string, max = 6000): string {
  if (text.length <= max) return text
  return `${text.slice(0, max)}…[truncated]`
}

function findParentTab(index: ReturnType<typeof buildFormIndex>, node: FormIndexNode): string | undefined {
  let cur: FormIndexNode | undefined = node
  while (cur?.parentKey) {
    const parent = index.byKey.get(cur.parentKey)
    if (!parent) break
    if (parent.type === 'tab-pane' || parent.type === 'tab') {
      return parent.name || parent.label || parent.id
    }
    cur = parent
  }
  return undefined
}

function walkFind(formJson: FormJson, hint: string): WidgetNode | undefined {
  const h = String(hint || '').trim()
  if (!h) return undefined
  const stack: WidgetNode[] = [...((formJson.widgetList || []) as WidgetNode[])]
  while (stack.length) {
    const w = stack.shift()!
    if (String(w.options?.name || '') === h || w.id === h || String(w.options?.label || '') === h) {
      return w
    }
    if (w.widgetList) stack.push(...w.widgetList)
    if (w.tabs) stack.push(...w.tabs)
    if (w.cols) stack.push(...w.cols)
    if (w.rows) {
      for (const row of w.rows) {
        if (row.cols) stack.push(...row.cols)
        if (row.cells) stack.push(...row.cells)
        if (row.widgetList) stack.push(...row.widgetList)
      }
    }
  }
  return undefined
}

export function createToolAgentState(
  baseline: FormJson,
  candidate?: FormJson,
  handlers?: InteractionHandler[],
  scenarios?: InteractionScenario[],
  lastPreview?: ToolAgentVerificationReport | null,
): ToolAgentState {
  return {
    baseline: cloneForm(baseline),
    candidate: cloneForm(candidate || baseline),
    handlers: [...(handlers || [])],
    scenarios: [...(scenarios || [])],
    lastPreview: lastPreview || null,
    warnings: [],
    eventDiff: [],
    structureDiff: [],
  }
}

export function buildDiff(state: ToolAgentState): ToolAgentDiff {
  return {
    structure: [...state.structureDiff],
    events: [...state.eventDiff],
  }
}

export const TOOL_SCHEMAS = [
  {
    name: 'get_form_json',
    description: '获取当前候选表单摘要（控件 name/type/label/path）。full=true 时返回截断后的 formJson。',
    parameters: {
      type: 'object',
      properties: {
        full: { type: 'boolean' },
      },
    },
  },
  {
    name: 'search_widgets',
    description: '按 query（name/label/id 子串）、type、tab（所属 tab-pane name/label）搜索控件。',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string' },
        type: { type: 'string' },
        tab: { type: 'string' },
      },
    },
  },
  {
    name: 'get_widget_detail',
    description: '按 name/id/label 取控件详情：options 摘要、事件键、所属 tab。',
    parameters: {
      type: 'object',
      properties: {
        name: { type: 'string' },
      },
      required: ['name'],
    },
  },
  {
    name: 'read_api_doc',
    description: '按符号检索 VForm 渲染态 API / 事件上下文手册片段；空符号返回总览节选。',
    parameters: {
      type: 'object',
      properties: {
        symbol: { type: 'string' },
      },
    },
  },
  {
    name: 'patch_event',
    description:
      '向候选表单写入/覆盖事件代码。target=form 或控件 name；mode 默认 overwrite。number 字段用 setFieldValue；static-text 用 setWidgetOption(textContent)。',
    parameters: {
      type: 'object',
      properties: {
        target: { type: 'string' },
        eventKey: { type: 'string' },
        code: { type: 'string' },
        mode: { type: 'string', enum: ['overwrite', 'append', 'prepend'] },
        explain: { type: 'string' },
        id: { type: 'string' },
      },
      required: ['target', 'eventKey', 'code'],
    },
  },
  {
    name: 'patch_form_json',
    description:
      '受限结构补丁。ops: setOption{name,key,value} | createWidget{tempRef,type,label,parent?}。禁止删除/网络字段。',
    parameters: {
      type: 'object',
      properties: {
        ops: { type: 'array', items: { type: 'object' } },
      },
      required: ['ops'],
    },
  },
  {
    name: 'run_preview',
    description:
      '对候选做静态冒烟：语法/网络禁令、画布校验。可附带 scenarios 供客户端真预览。返回 pass/errors。',
    parameters: {
      type: 'object',
      properties: {
        scenarios: { type: 'array' },
      },
    },
  },
  {
    name: 'read_preview_errors',
    description: '读取最近一次 run_preview 或客户端 verificationReport 的失败明细。',
    parameters: { type: 'object', properties: {} },
  },
] as const

export type ToolName = (typeof TOOL_SCHEMAS)[number]['name']

export type ToolResult = {
  ok: boolean
  summary: string
  data?: unknown
}

function summarizeForm(formJson: FormJson) {
  const index = buildFormIndex(formJson)
  return {
    widgetCount: index.nodes.length,
    fingerprint: index.fingerprint,
    widgets: index.nodes.slice(0, 80).map((n) => ({
      name: n.name,
      id: n.id,
      label: n.label,
      type: n.type,
      path: n.path,
      tab: findParentTab(index, n),
    })),
    truncated: index.nodes.length > 80,
  }
}

export function executeTool(
  state: ToolAgentState,
  name: string,
  args: Record<string, unknown>,
): ToolResult {
  switch (name) {
    case 'get_form_json': {
      const full = Boolean(args.full)
      const summary = summarizeForm(state.candidate)
      if (!full) {
        return { ok: true, summary: `widgets=${summary.widgetCount}`, data: summary }
      }
      return {
        ok: true,
        summary: `full formJson widgets=${summary.widgetCount}`,
        data: {
          ...summary,
          formJson: truncate(JSON.stringify(state.candidate), 12000),
        },
      }
    }
    case 'search_widgets': {
      const query = String(args.query || '')
        .trim()
        .toLowerCase()
      const type = String(args.type || '')
        .trim()
        .toLowerCase()
      const tab = String(args.tab || '')
        .trim()
        .toLowerCase()
      const index = buildFormIndex(state.candidate)
      const hits = index.nodes
        .filter((n) => {
          if (type && String(n.type || '').toLowerCase() !== type) return false
          if (tab) {
            const t = String(findParentTab(index, n) || '').toLowerCase()
            if (!t.includes(tab)) return false
          }
          if (!query) return true
          const hay = `${n.name || ''} ${n.label || ''} ${n.id || ''}`.toLowerCase()
          return hay.includes(query)
        })
        .slice(0, 40)
        .map((n) => ({
          name: n.name,
          id: n.id,
          label: n.label,
          type: n.type,
          path: n.path,
          tab: findParentTab(index, n),
        }))
      return {
        ok: true,
        summary: `hits=${hits.length}`,
        data: { hits },
      }
    }
    case 'get_widget_detail': {
      const hint = String(args.name || '').trim()
      if (!hint) return { ok: false, summary: 'name required' }
      const index = buildFormIndex(state.candidate)
      const node =
        index.byName.get(hint)?.[0] ||
        index.byId.get(hint)?.[0] ||
        index.byLabel.get(hint)?.[0]
      const w = walkFind(state.candidate, hint)
      if (!w && !node) return { ok: false, summary: `widget not found: ${hint}` }
      const options = { ...(w?.options || {}) }
      const eventKeys = Object.keys(options).filter((k) => /^on[A-Z]/.test(k))
      const safeOptions: Record<string, unknown> = {}
      for (const key of [
        'name',
        'label',
        'optionItems',
        'defaultValue',
        'hidden',
        'required',
        'textContent',
        'htmlContent',
        'placeholder',
      ]) {
        if (key in options) safeOptions[key] = options[key]
      }
      for (const ek of eventKeys) {
        const code = String(options[ek] || '')
        safeOptions[ek] = code ? truncate(code, 800) : ''
      }
      return {
        ok: true,
        summary: `detail ${hint} type=${w?.type || node?.type}`,
        data: {
          name: node?.name || options.name,
          id: w?.id || node?.id,
          type: w?.type || node?.type,
          label: node?.label || options.label,
          tab: node ? findParentTab(index, node) : undefined,
          eventKeys,
          options: safeOptions,
        },
      }
    }
    case 'read_api_doc': {
      const symbol = String(args.symbol || '')
        .trim()
        .toLowerCase()
      if (!symbol) {
        return {
          ok: true,
          summary: 'api overview',
          data: { markdown: truncate(renderInteractionApiReferenceMarkdown(), 5000) },
        }
      }
      const apis = ALL_REFERENCE_APIS.filter(
        (a) =>
          a.name.toLowerCase().includes(symbol) ||
          a.signature.toLowerCase().includes(symbol) ||
          a.owner.toLowerCase().includes(symbol),
      ).slice(0, 12)
      const events = EVENT_CONTEXTS.filter(
        (e) => e.eventKey.toLowerCase().includes(symbol) || e.owner.toLowerCase().includes(symbol),
      ).slice(0, 8)
      if (!apis.length && !events.length) {
        return { ok: false, summary: `no api doc for ${symbol}` }
      }
      return {
        ok: true,
        summary: `apis=${apis.length} events=${events.length}`,
        data: {
          apis: apis.map((a) => ({
            owner: a.owner,
            signature: a.signature,
            note: a.note,
          })),
          events,
          tips: [
            'number / 表单项：优先 this.setFieldValue(name, value)',
            'static-text：this.setWidgetOption(name, "textContent", text)',
            'html-text：this.setWidgetOption(name, "htmlContent", html)',
            '字段事件内取表单：this.getFormRef()',
          ],
        },
      }
    }
    case 'patch_event': {
      const target = String(args.target || '').trim()
      const eventKey = String(args.eventKey || '').trim()
      const code = String(args.code || '')
      const mode = (String(args.mode || 'overwrite') as 'overwrite' | 'append' | 'prepend') || 'overwrite'
      const explain = String(args.explain || '')
      const id = String(args.id || `h_${state.handlers.length + 1}`)
      if (!target || !eventKey || !code) {
        return { ok: false, summary: 'target/eventKey/code required' }
      }
      const before = readExistingHandlerCode(state.candidate, target, eventKey)
      const output = {
        intent: 'interaction' as const,
        summary: explain || `patch ${target}.${eventKey}`,
        structure: [],
        handlers: [{ id, target, eventKey, code, explain }],
        scenarios: [],
        unsupported: [],
      }
      const merged = applyInteractionOutput(state.candidate, output, {
        confirmOverwrite: mode === 'overwrite',
        eventResolutions:
          mode === 'overwrite'
            ? undefined
            : [{ target, eventKey, mode }],
        previewForceOverwrite: mode === 'overwrite',
      })
      if (!merged.ok) {
        return { ok: false, summary: merged.error }
      }
      state.candidate = merged.formJson
      state.warnings.push(...merged.warnings)
      const existingIdx = state.handlers.findIndex((h) => h.target === target && h.eventKey === eventKey)
      const handler: InteractionHandler = { id, target, eventKey, code, explain }
      if (existingIdx >= 0) state.handlers[existingIdx] = handler
      else state.handlers.push(handler)
      state.eventDiff.push({ target, eventKey, before, after: code, mode })
      return {
        ok: true,
        summary: `patched ${target}.${eventKey} (${mode})`,
        data: { target, eventKey, mode, warnings: merged.warnings },
      }
    }
    case 'patch_form_json': {
      const ops = Array.isArray(args.ops) ? (args.ops as Array<Record<string, unknown>>) : []
      if (!ops.length) return { ok: false, summary: 'ops required' }
      const structure: unknown[] = []
      const setOptionNotes: string[] = []
      for (const op of ops) {
        const kind = String(op.op || '')
        if (kind === 'setOption') {
          const name = String(op.name || '').trim()
          const key = String(op.key || '').trim()
          if (!name || !key) {
            return { ok: false, summary: 'setOption needs name+key' }
          }
          if (/^on[A-Z]/.test(key)) {
            return { ok: false, summary: 'use patch_event for event keys' }
          }
          const w = walkFind(state.candidate, name)
          if (!w) return { ok: false, summary: `setOption target not found: ${name}` }
          w.options = { ...(w.options || {}), [key]: op.value }
          setOptionNotes.push(`${name}.${key}`)
          state.structureDiff.push(`setOption ${name}.${key}`)
          continue
        }
        if (kind === 'createWidget') {
          structure.push(op)
          continue
        }
        return { ok: false, summary: `unsupported op: ${kind || '(missing)'}` }
      }
      if (structure.length) {
        const output = {
          intent: 'interaction' as const,
          summary: 'structure patch',
          structure,
          handlers: [],
          scenarios: [],
          unsupported: [],
        }
        const merged = applyInteractionOutput(state.candidate, output as any, {
          confirmOverwrite: true,
          previewForceOverwrite: true,
        })
        if (!merged.ok) return { ok: false, summary: merged.error }
        state.candidate = merged.formJson
        state.warnings.push(...merged.warnings)
        for (const op of structure) {
          state.structureDiff.push(`createWidget ${(op as any).type || ''} ${(op as any).label || ''}`)
        }
      }
      const canvasErrors = validateFullCanvas(state.candidate, state.baseline)
      if (canvasErrors.length) {
        return {
          ok: false,
          summary: `structure applied but canvas invalid: ${canvasErrors.slice(0, 3).join('; ')}`,
          data: { errors: canvasErrors, setOptionNotes },
        }
      }
      return {
        ok: true,
        summary: `structure ops=${ops.length}`,
        data: { setOptionNotes, created: structure.length },
      }
    }
    case 'run_preview': {
      const incoming = Array.isArray(args.scenarios) && args.scenarios.length ? args.scenarios : state.scenarios
      const normalized = normalizeToolScenarios(incoming, state.handlers, state.candidate)
      state.scenarios = normalized.scenarios
      const errors: string[] = []
      for (const reason of normalized.dropped) errors.push(`scenario invalid: ${reason}`)
      if (!state.scenarios.length) errors.push('no executable scenarios')
      const net = checkHandlersNetworkStatic(state.handlers)
      if (!net.ok) errors.push(net.message)
      const canvasErrors = validateFullCanvas(state.candidate, state.baseline)
      errors.push(...canvasErrors)
      for (const h of state.handlers) {
        if (!String(h.code || '').trim()) errors.push(`empty handler ${h.target}.${h.eventKey}`)
      }
      const report: ToolAgentVerificationReport = {
        runner: 'static-smoke',
        runtimeVerified: false,
        results: state.scenarios.map((s) => ({
          scenarioId: s.id,
          ok: errors.length === 0,
          error: errors.length ? errors[0] : undefined,
          unverifiable: true,
        })),
        pass: errors.length === 0,
        errors,
      }
      state.lastPreview = report
      return {
        ok: report.pass === true,
        summary: report.pass
          ? `static preview pass; scenarios=${state.scenarios.length} (client runtime still required)`
          : `static preview fail: ${errors.slice(0, 3).join('; ')}`,
        data: report,
      }
    }
    case 'read_preview_errors': {
      if (!state.lastPreview) {
        return { ok: true, summary: 'no preview yet', data: { errors: [] } }
      }
      const errors = [
        ...(state.lastPreview.errors || []),
        ...(state.lastPreview.results || []).filter((r) => !r.ok).map((r) => r.error || r.scenarioId),
      ]
      return {
        ok: true,
        summary: `errors=${errors.length} pass=${state.lastPreview.pass}`,
        data: {
          pass: state.lastPreview.pass,
          runner: state.lastPreview.runner,
          errors,
          results: state.lastPreview.results,
        },
      }
    }
    default:
      return { ok: false, summary: `unknown tool: ${name}` }
  }
}

export function ingestClientVerification(
  state: ToolAgentState,
  report: ToolAgentVerificationReport,
): void {
  state.lastPreview = report
}
