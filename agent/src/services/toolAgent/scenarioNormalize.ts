import {
  interactionScenarioSchema,
  type InteractionHandler,
  type InteractionScenario,
} from '../../schemas/interactionOutput.js'

export type ScenarioNormalizeResult = {
  scenarios: InteractionScenario[]
  dropped: string[]
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  return value as Record<string, unknown>
}

function coerceAct(step: unknown): Record<string, unknown> | null {
  const raw = asRecord(step)
  if (!raw) return null
  const known = [
    'input',
    'clear',
    'select',
    'toggle',
    'rate',
    'slide',
    'pickDate',
    'pickTime',
    'click',
    'switchTab',
    'mount',
    'addSubFormRow',
    'submit',
    'wait',
  ]
  if (known.some((key) => key in raw)) return raw

  const type = String(raw.type || '').toLowerCase()
  const field = String(raw.field || raw.target || raw.name || '')
  if (!type) return null
  if ((type === 'click' || type === 'button') && field) return { click: field }
  if ((type === 'select' || type === 'change' || type === 'input') && field) {
    return type === 'input'
      ? { input: field, value: raw.value }
      : { select: field, value: raw.value }
  }
  if (type === 'switchtab' || type === 'tab') {
    return { switchTab: raw.value ?? raw.field ?? raw.target }
  }
  if (type === 'mount') return { mount: true }
  if (type === 'clear' && field) return { clear: field }
  if (type === 'blur') return null
  return null
}

function coerceAssert(item: unknown): Record<string, unknown> | null {
  const raw = asRecord(item)
  if (!raw) return null
  if (raw.value === 'today' || raw.text === 'today') return null
  const type = String(raw.type || '')
  if (type === 'tabIndex' || type === 'activeTab') {
    return { activeTab: raw.value ?? raw.activeTab }
  }
  if (type === 'message' || type === 'noMessage') return null
  if ('field' in raw && ('value' in raw || 'text' in raw || 'hidden' in raw || 'disabled' in raw || 'required' in raw || 'label' in raw)) {
    return raw
  }
  if ('activeTab' in raw || 'focused' in raw || 'valid' in raw || 'dialogVisible' in raw || 'subFormRows' in raw) {
    return raw
  }
  if (raw.noNetwork === true) return { noNetwork: true }
  if (raw.noError === true) return { noError: true }
  return null
}

function defaultHandlerRefs(handlers: InteractionHandler[] | undefined): string[] {
  const refs = (handlers || [])
    .map((h) => `${h.target}:${h.eventKey}`)
    .filter((ref) => ref.length > 1 && ref.length <= 128)
  return refs.length ? refs.slice(0, 8) : ['form']
}

type WidgetNodeLike = {
  options?: Record<string, unknown>
  widgetList?: WidgetNodeLike[]
  tabs?: WidgetNodeLike[]
  cols?: WidgetNodeLike[]
  rows?: Array<{ cols?: WidgetNodeLike[]; cells?: WidgetNodeLike[]; widgetList?: WidgetNodeLike[] }>
}

/** 收集「有选项值域」的控件（radio/select/checkbox 等）name → 合法值集合。 */
function collectOptionValueDomains(formJson: unknown): Map<string, Set<string | number>> {
  const map = new Map<string, Set<string | number>>()
  const root = (formJson as { widgetList?: WidgetNodeLike[] } | undefined)?.widgetList
  const stack: WidgetNodeLike[] = [...(root || [])]
  while (stack.length) {
    const w = stack.shift()
    if (!w || typeof w !== 'object') continue
    const opts = (w.options || {}) as Record<string, unknown>
    const name = String(opts.name || '')
    const items = Array.isArray(opts.optionItems)
      ? opts.optionItems
      : Array.isArray(opts.options)
        ? opts.options
        : null
    if (name && Array.isArray(items) && items.length) {
      const values = new Set<string | number>()
      for (const it of items) {
        if (it && typeof it === 'object' && 'value' in (it as Record<string, unknown>)) {
          const v = (it as Record<string, unknown>).value
          if (typeof v === 'string' || typeof v === 'number') values.add(v)
        }
      }
      if (values.size) map.set(name, values)
    }
    if (w.widgetList) stack.push(...w.widgetList)
    if (w.tabs) stack.push(...w.tabs)
    if (w.cols) stack.push(...w.cols)
    if (Array.isArray(w.rows)) {
      for (const row of w.rows) {
        if (row?.cols) stack.push(...row.cols)
        if (row?.cells) stack.push(...row.cells)
        if (row?.widgetList) stack.push(...row.widgetList)
      }
    }
  }
  return map
}

/** 校验场景 arrange/act 写入值是否落在控件真实可选值域内；返回 null 表示通过，否则返回原因。 */
function checkValueDomain(
  scenarios: Array<Record<string, unknown>>,
  formJson: unknown,
): Map<string, string> {
  const domains = collectOptionValueDomains(formJson)
  const problems = new Map<string, string>()
  if (!domains.size) return problems

  const checkFieldValue = (id: string, field: unknown, value: unknown) => {
    const name = String(field || '')
    const domain = domains.get(name)
    if (!domain) return
    // 空串 / null 视为「未选/清空」语义，合法放行；其余必须落在真实可选值域内
    if (value === '' || value === null || value === undefined) return
    const ok = typeof value === 'string' || typeof value === 'number'
      ? domain.has(value as string | number)
      : false
    if (!ok) {
      const sample = [...domain].slice(0, 5).map((v) => JSON.stringify(v)).join(', ')
      problems.set(id, `${name} 取值 ${JSON.stringify(value)} 不在可选值域内（合法值：${sample}）`)
    }
  }

  for (const sc of scenarios) {
    const id = String(sc.id || '')
    const arrange = asRecord(sc.arrange) || {}
    const values = asRecord(arrange.values)
    if (values) {
      for (const [k, v] of Object.entries(values)) checkFieldValue(id, k, v)
    }
    const acts = Array.isArray(sc.act) ? sc.act : []
    for (const a of acts) {
      const step = asRecord(a)
      if (!step) continue
      if ('select' in step) checkFieldValue(id, step.select, step.value)
      if ('input' in step) checkFieldValue(id, step.input, step.value)
    }
  }
  return problems
}

export function normalizeToolScenarios(
  raw: unknown,
  handlers?: InteractionHandler[],
  formJson?: unknown,
): ScenarioNormalizeResult {
  const list = Array.isArray(raw) ? raw : []
  const scenarios: InteractionScenario[] = []
  const dropped: string[] = []

  list.forEach((item, index) => {
    const src = asRecord(item)
    if (!src) {
      dropped.push(`#${index + 1} 不是对象`)
      return
    }
    const title = String(src.title || src.name || `场景${index + 1}`).slice(0, 200)
    const id = String(src.id || src.name || `sc_${index + 1}`)
      .replace(/\s+/g, '_')
      .slice(0, 64)
    const acts = Array.isArray(src.act)
      ? src.act
      : Array.isArray(src.steps)
        ? src.steps
        : src.act
          ? [src.act]
          : []
    const asserts = (Array.isArray(src.assert) ? src.assert : [])
      .map(coerceAssert)
      .filter((a): a is Record<string, unknown> => Boolean(a))
    const candidate = {
      id: id || `sc_${index + 1}`,
      title: title || `场景${index + 1}`,
      handlerRefs:
        Array.isArray(src.handlerRefs) && src.handlerRefs.length
          ? src.handlerRefs.map(String).slice(0, 8)
          : defaultHandlerRefs(handlers),
      arrange: asRecord(src.arrange) || {},
      act: acts.map(coerceAct).filter((a): a is Record<string, unknown> => Boolean(a)),
      assert: asserts,
    }
    const parsed = interactionScenarioSchema.safeParse(candidate)
    if (!parsed.success) {
      dropped.push(`${title}: ${parsed.error.issues[0]?.message || 'schema'}`)
      return
    }
    scenarios.push(parsed.data)
  })

  // 值域校验：arrange/act 写入值必须落在控件真实可选值域内，防止非法值触发 NaN 死循环等运行态错误
  if (formJson) {
    const problems = checkValueDomain(scenarios as unknown as Array<Record<string, unknown>>, formJson)
    for (const [sid, reason] of problems) {
      const idx = scenarios.findIndex((s) => s.id === sid)
      if (idx >= 0) {
        const removed = scenarios.splice(idx, 1)[0]
        dropped.push(`${removed.title}: ${reason}`)
      }
    }
  }

  return { scenarios, dropped }
}
