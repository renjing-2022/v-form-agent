/**
 * 场景契约：模型常见坏形状必须被改写成可执行场景，或明确丢弃。
 * 不调用 LLM，不改 DeliveryGuard 已发布证据。
 */
import { normalizeToolScenarios } from '../src/services/toolAgent/scenarioNormalize.js'
import { createToolAgentState, executeTool } from '../src/services/toolAgent/tools.js'

function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(msg)
}

const samples: Array<{ id: string; raw: unknown; expectId?: boolean; expectAct?: string }> = [
  {
    id: 'ta-01',
    raw: {
      name: 'A区求和',
      arrange: { values: { a_q1: 1, a_q2: 2 } },
      assert: [{ field: 'a_total', value: 3 }],
    },
    expectId: true,
  },
  {
    id: 'ta-04',
    raw: {
      name: '选是显示住院号',
      arrange: { values: { hospitalized: 'yes' } },
      act: { type: 'select', field: 'hospitalized', value: 'yes' },
      assert: [{ field: 'hospitalNo', hidden: false }],
    },
    expectAct: 'select',
  },
  {
    id: 'ta-06',
    raw: {
      name: '必填已填时切换',
      act: [{ type: 'click', target: 'next1' }],
      assert: [{ type: 'tabIndex', value: 1 }],
    },
    expectAct: 'click',
  },
  {
    id: 'ta-09',
    raw: {
      name: '挂载后申请日期为今天',
      act: [],
      assert: [{ field: 'applyDate', value: 'today' }],
    },
  },
]

for (const sample of samples) {
  const result = normalizeToolScenarios([sample.raw], [
    { id: 'h1', target: 'form', eventKey: 'onFormDataChange', code: 'return', explain: '' },
  ])
  if (sample.id === 'ta-09') {
    assert(result.scenarios.length === 0, 'today 占位断言必须丢弃')
    continue
  }
  assert(result.scenarios.length === 1, `${sample.id} 应保留 1 条可执行场景，dropped=${result.dropped.join(';')}`)
  const sc = result.scenarios[0]
  assert(sc.id && sc.title && sc.assert.length, `${sample.id} 缺 id/title/assert`)
  if (sample.expectAct) {
    assert(sample.expectAct in (sc.act[0] || {}), `${sample.id} act 未改写成 ${sample.expectAct}`)
  }
}

const state = createToolAgentState({
  widgetList: [{ type: 'number', id: 'n1', options: { name: 'amount', label: '金额' } }],
  formConfig: {},
})
executeTool(state, 'patch_event', {
  target: 'form',
  eventKey: 'onFormDataChange',
  code: "this.setFieldValue('amount', 1)",
})
const preview = executeTool(state, 'run_preview', {})
assert(preview.ok === false, '没有可执行场景时静态预览不得通过')
assert((preview.data as { runtimeVerified?: boolean }).runtimeVerified === false, '静态预览不得标记运行时通过')

const withScenario = executeTool(state, 'run_preview', {
  scenarios: [
    {
      name: '金额',
      arrange: { values: { amount: 1 } },
      assert: [{ field: 'amount', value: 1 }],
    },
  ],
})
assert(withScenario.ok === true, `合法场景静态检查应通过: ${withScenario.summary}`)
assert(state.scenarios[0]?.id, '场景应补上 id')
assert((withScenario.data as { runtimeVerified?: boolean }).runtimeVerified === false, '静态通过仍不是运行时通过')

console.log('tool-agent preview contract OK')
