import { EVENT_KEYS_NEVER } from '../knowledge/eventShapeRegistry.js'
import { getWidgetCatalog } from '../knowledge/widgetCatalogStore.js'
import type { PreviewAct } from '../knowledge/createCapabilityPolicy.js'
import type { InteractionOutput } from '../schemas/interactionOutput.js'
import { checkHandlersNetworkStatic } from './interactionNetworkPolicy.js'

type WidgetNode = {
  type?: string
  id?: string
  options?: Record<string, unknown>
  widgetList?: WidgetNode[]
  tabs?: WidgetNode[]
  cols?: WidgetNode[]
  rows?: Array<WidgetNode & { cells?: WidgetNode[] }>
}

/** 纯前端可写事件键（排除接口类）；须与 Catalog create.eventKeys 取交集 */
export const INTERACTION_EVENT_KEYS = new Set([
  'onFormCreated',
  'onFormMounted',
  'onFormDataChange',
  'onFormValidate',
  'onCreated',
  'onMounted',
  'onClick',
  'onInput',
  'onChange',
  'onFocus',
  'onBlur',
  'onValidate',
  'onAppendButtonClick',
  'onTabClick',
  'onSubFormRowAdd',
  'onSubFormRowInsert',
  'onSubFormRowDelete',
  'onSubFormRowChange',
])

const FORM_EVENT_KEYS = new Set([
  'onFormCreated',
  'onFormMounted',
  'onFormDataChange',
  'onFormValidate',
])

/** scenario act 键 → Catalog previewCapabilities.acts */
const ACT_TO_PREVIEW: Record<string, PreviewAct | 'global'> = {
  input: 'input',
  clear: 'clear',
  select: 'select',
  toggle: 'toggle',
  rate: 'rate',
  slide: 'slide',
  pickDate: 'pickDate',
  pickTime: 'pickTime',
  click: 'click',
  mount: 'mount',
  switchTab: 'switchTab',
  observeText: 'observeText',
  submit: 'global',
  wait: 'global',
  addSubFormRow: 'global',
}

export type WidgetIdBinding = {
  id: string
  name: string
  type: string
  /** 若节点在 tab 容器下，记父 tab 控件 name（非 pane） */
  parentTabName?: string
}

export function collectFormNames(formJson: { widgetList?: unknown[] }): {
  names: Set<string>
  ids: Set<string>
  typesByName: Map<string, string>
  idBindings: Map<string, WidgetIdBinding>
} {
  const names = new Set<string>()
  const ids = new Set<string>()
  const typesByName = new Map<string, string>()
  const idBindings = new Map<string, WidgetIdBinding>()

  function walk(list: WidgetNode[] | undefined, parentTabName?: string) {
    if (!list) return
    for (const w of list) {
      if (!w || typeof w !== 'object') continue
      const name = typeof w.options?.name === 'string' ? w.options.name : undefined
      const type = typeof w.type === 'string' ? w.type : ''
      const nextTab = type === 'tab' && name ? name : parentTabName
      if (typeof w.id === 'string') {
        ids.add(w.id)
        if (name && type) {
          idBindings.set(w.id, {
            id: w.id,
            name,
            type,
            parentTabName: type === 'tab' ? name : parentTabName,
          })
        }
      }
      if (name) {
        names.add(name)
        if (type) typesByName.set(name, type)
      }
      walk(w.widgetList, nextTab)
      walk(w.tabs, nextTab)
      walk(w.cols, nextTab)
      if (Array.isArray(w.rows)) {
        for (const row of w.rows) walk(row.cells, nextTab)
      }
    }
  }

  walk(formJson.widgetList as WidgetNode[] | undefined)
  return { names, ids, typesByName, idBindings }
}

/** 模型常把控件 id 当成 name；在校验前把 id 改写为 name（tab-pane 上的 tab 事件改写到父 tab） */
export function rewriteOutputTargetsByWidgetId(
  output: InteractionOutput,
  formJson: { widgetList?: unknown[] },
): InteractionOutput {
  const { names, idBindings } = collectFormNames(formJson)

  const resolveRef = (raw: string, opts?: { tabEvent?: boolean }): string => {
    if (!raw || names.has(raw)) return raw
    const hit = idBindings.get(raw)
    if (!hit) return raw
    // tab 容器事件写在 pane id 上时，改写到父 tab name
    if (opts?.tabEvent && hit.type === 'tab-pane' && hit.parentTabName) {
      return hit.parentTabName
    }
    return hit.name
  }

  const handlers = (output.handlers || []).map((h) => {
    const tabEvent = h.eventKey === 'onTabClick' || h.eventKey === 'onTabChange'
    const target = resolveRef(h.target, { tabEvent })
    return target === h.target ? h : { ...h, target }
  })

  const scenarios = (output.scenarios || []).map((sc) => {
    const arrange = sc.arrange
      ? {
          ...sc.arrange,
          activeTab:
            typeof sc.arrange.activeTab === 'string'
              ? resolveRef(String(sc.arrange.activeTab))
              : sc.arrange.activeTab,
          values: sc.arrange.values
            ? Object.fromEntries(
                Object.entries(sc.arrange.values).map(([k, v]) => [resolveRef(k), v]),
              )
            : sc.arrange.values,
        }
      : sc.arrange
    const act = (sc.act || []).map((step) => {
      const rec = { ...(step as Record<string, unknown>) }
      if (typeof rec.switchTab === 'string') rec.switchTab = resolveRef(String(rec.switchTab))
      if (typeof rec.click === 'string') rec.click = resolveRef(String(rec.click))
      if (typeof rec.input === 'string') rec.input = resolveRef(String(rec.input))
      if (typeof rec.select === 'string') rec.select = resolveRef(String(rec.select))
      return rec
    })
    const assert = (sc.assert || []).map((a) => {
      if (!a || typeof a !== 'object') return a
      const rec = { ...(a as Record<string, unknown>) }
      if (typeof rec.field === 'string') rec.field = resolveRef(String(rec.field))
      return rec
    })
    const handlerRefs = (sc.handlerRefs || []).map((ref) => {
      // 保持 handler id；仅当 ref 本身是 widget id 时改写
      return idBindings.has(ref) ? resolveRef(ref) : ref
    })
    return { ...sc, arrange, act, assert, handlerRefs }
  })

  return { ...output, handlers, scenarios }
}

function collectTabPaneNames(formJson?: { widgetList?: unknown[] }): string[] {
  if (!formJson?.widgetList) return []
  const panes: string[] = []
  const walk = (list: WidgetNode[] | undefined) => {
    if (!list) return
    for (const w of list) {
      if (!w || typeof w !== 'object') continue
      if (w.type === 'tab-pane') {
        const name = typeof w.options?.name === 'string' && w.options.name ? w.options.name : String(w.id || 'pane')
        panes.push(name)
      }
      walk(w.widgetList)
      walk(w.tabs)
      walk(w.cols)
      if (Array.isArray(w.rows)) {
        for (const row of w.rows) walk(row.cells)
      }
    }
  }
  walk(formJson.widgetList as WidgetNode[] | undefined)
  return panes
}

/** 计划中将新建的控件 name / tempRef → type；传入 formJson 时展开 eachTabPane 派生名 */
export function collectPlannedCreates(
  output: InteractionOutput,
  formJson?: { widgetList?: unknown[] },
): {
  names: Set<string>
  typesByTarget: Map<string, string>
} {
  const names = new Set<string>()
  const typesByTarget = new Map<string, string>()
  const paneNames = collectTabPaneNames(formJson)
  for (const op of output.structure) {
    if (op.op === 'addButton') {
      const btn = op as { name?: string; eachTabPane?: boolean }
      if (btn.name) {
        names.add(btn.name)
        typesByTarget.set(btn.name, 'button')
        if (btn.eachTabPane) {
          for (const pane of paneNames) {
            const derived = `${btn.name}__${pane}`
            names.add(derived)
            typesByTarget.set(derived, 'button')
          }
        }
      }
      continue
    }
    if (op.op === 'createWidget') {
      const cw = op as { name?: string; tempRef?: string; type: string }
      if (cw.name) {
        names.add(cw.name)
        typesByTarget.set(cw.name, cw.type)
      }
      if (cw.tempRef) {
        names.add(cw.tempRef)
        typesByTarget.set(cw.tempRef, cw.type)
      }
    }
  }
  return { names, typesByTarget }
}

/** @deprecated 使用 collectPlannedCreates().names */
export function plannedButtonNames(output: InteractionOutput): Set<string> {
  return collectPlannedCreates(output).names
}

export function catalogEventKeysForType(type: string): string[] {
  const entry = getWidgetCatalog().widgets.find((w) => w.type === type)
  return entry?.create?.eventKeys ? [...entry.create.eventKeys] : []
}

export function catalogPreviewActsForType(type: string): string[] {
  const entry = getWidgetCatalog().widgets.find((w) => w.type === type)
  return entry?.create?.previewCapabilities?.acts
    ? [...entry.create.previewCapabilities.acts]
    : []
}

function resolveTargetType(
  target: string,
  typesByName: Map<string, string>,
  plannedTypes: Map<string, string>,
): string | undefined {
  return typesByName.get(target) || plannedTypes.get(target)
}

function fieldNameFromAct(step: Record<string, unknown>): string | undefined {
  for (const key of [
    'input',
    'clear',
    'select',
    'toggle',
    'rate',
    'slide',
    'pickDate',
    'pickTime',
    'click',
  ] as const) {
    if (key in step && typeof step[key] === 'string') return String(step[key])
  }
  return undefined
}

export type InteractionValidationIssue = { path: string; message: string }

export function validateInteractionOutput(
  output: InteractionOutput,
  formJson: { widgetList?: unknown[] },
): InteractionValidationIssue[] {
  const issues: InteractionValidationIssue[] = []
  const { names, typesByName } = collectFormNames(formJson)
  const planned = collectPlannedCreates(output, formJson)
  const knownTargets = new Set<string>([...names, ...planned.names, 'form'])

  if (output.intent === 'need_clarification') {
    if (!output.questions || output.questions.length === 0) {
      issues.push({ path: 'questions', message: 'need_clarification requires questions[]' })
    }
    return issues
  }

  if (output.intent === 'structure_only') {
    return issues
  }

  if (output.intent === 'unsupported') {
    if (output.unsupported.length === 0) {
      issues.push({ path: 'unsupported', message: 'unsupported intent requires unsupported[]' })
    }
    return issues
  }

  if (output.handlers.length === 0 && output.structure.length === 0) {
    issues.push({ path: 'handlers', message: 'interaction/mixed requires handlers or structure' })
  }

  const net = checkHandlersNetworkStatic(output.handlers)
  if (!net.ok) {
    issues.push({ path: 'handlers', message: net.message })
  }

  output.handlers.forEach((h, i) => {
    const hid = h.id || `${h.target}:${h.eventKey}:${i}`
    if (!knownTargets.has(h.target) && h.target !== 'form') {
      issues.push({
        path: `handlers[${i}].target`,
        message: `unknown target "${h.target}" (not in form and not planned createWidget/addButton)`,
      })
    }
    if (!INTERACTION_EVENT_KEYS.has(h.eventKey) || EVENT_KEYS_NEVER.has(h.eventKey)) {
      issues.push({
        path: `handlers[${i}].eventKey`,
        message: `eventKey "${h.eventKey}" not allowed for interaction pipeline`,
      })
    } else if (h.target === 'form') {
      if (!FORM_EVENT_KEYS.has(h.eventKey)) {
        issues.push({
          path: `handlers[${i}].eventKey`,
          message: `form target 仅允许 ${[...FORM_EVENT_KEYS].join('/')}`,
        })
      }
    } else {
      const type = resolveTargetType(h.target, typesByName, planned.typesByTarget)
      if (type) {
        const allowed = catalogEventKeysForType(type)
        if (allowed.length && !allowed.includes(h.eventKey)) {
          issues.push({
            path: `handlers[${i}].eventKey`,
            message: `eventKey "${h.eventKey}" 不在 type=${type} 的 Catalog create.eventKeys`,
          })
        }
        if (type === 'button' && h.eventKey === 'onChange') {
          issues.push({
            path: `handlers[${i}].eventKey`,
            message: 'button target should use onClick, not onChange',
          })
        }
      }
    }
    if (!String(h.code || '').trim()) {
      issues.push({ path: `handlers[${i}].code`, message: 'handler code must not be empty' })
    }
    void hid
  })

  if (output.handlers.length > 0 && output.scenarios.length === 0) {
    issues.push({ path: 'scenarios', message: 'handlers require at least one scenario' })
  }

  for (const [si, sc] of output.scenarios.entries()) {
    for (const ref of sc.handlerRefs) {
      const matched = output.handlers.some((h, i) => {
        const id = h.id || `${h.target}:${h.eventKey}:${i}`
        return id === ref || `${h.target}:${h.eventKey}` === ref || h.target === ref
      })
      // 纯结构事务（handlers 为空）允许 scenario 引用 createWidget 计划目标（name/tempRef），
      // 前提是该 ref 确实是本事务计划创建的控件，而不是表单上不存在的目标。
      if (!matched && output.handlers.length === 0 && planned.names.has(ref)) continue
      if (!matched) {
        issues.push({
          path: `scenarios[${si}].handlerRefs`,
          message: `handlerRef "${ref}" does not match any handler`,
        })
      }
    }

    sc.act.forEach((step, ai) => {
      const rec = step as Record<string, unknown>
      const actKey = Object.keys(rec).find((k) => k in ACT_TO_PREVIEW)
      if (!actKey) return
      const previewAct = ACT_TO_PREVIEW[actKey]
      if (previewAct === 'global') return
      const field = fieldNameFromAct(rec)
      if (!field) return
      const type = resolveTargetType(field, typesByName, planned.typesByTarget)
      if (!type) return
      const allowedActs = catalogPreviewActsForType(type)
      if (allowedActs.length && !allowedActs.includes(previewAct)) {
        issues.push({
          path: `scenarios[${si}].act[${ai}]`,
          message: `act "${actKey}" 不在 type=${type} 的 previewCapabilities.acts`,
        })
      }
    })

    sc.assert.forEach((a, ai) => {
      const field = 'field' in a && a.field != null ? String(a.field) : ''
      if (!field) return
      const type = resolveTargetType(field, typesByName, planned.typesByTarget)
      if (!type) return

      if ((type === 'static-text' || type === 'html-text') && 'value' in a && !('text' in a)) {
        issues.push({
          path: `scenarios[${si}].assert[${ai}]`,
          message: `${type} "${field}" 禁止仅用 {field,value} 断言；请用 {field,text} 断言完整 textContent/htmlContent`,
        })
      }

      if (!('text' in a)) return
      const entry = getWidgetCatalog().widgets.find((w) => w.type === type)
      const asserts = entry?.create?.previewCapabilities?.asserts || []
      if (asserts.length && !asserts.includes('text')) {
        issues.push({
          path: `scenarios[${si}].assert[${ai}]`,
          message: `assert text 不在 type=${type} 的 previewCapabilities.asserts`,
        })
      }
    })
  }

  output.handlers.forEach((h, i) => {
    const hid = h.id || `${h.target}:${h.eventKey}:${i}`
    const covered = output.scenarios.some((sc) =>
      sc.handlerRefs.some(
        (ref) => ref === hid || ref === `${h.target}:${h.eventKey}` || ref === h.target || ref === h.id,
      ),
    )
    if (!covered) {
      issues.push({
        path: `handlers[${i}]`,
        message: `handler ${hid} is not covered by any scenario.handlerRefs`,
      })
    }
  })

  return issues
}
