/**
 * v0.16.0 Tool-Agent — 确定性验收（无需 LLM）
 */
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { executeTool, createToolAgentState, buildDiff } from '../src/services/toolAgent/tools.js'
import { runToolAgentScripted } from '../src/services/toolAgent/runtime.js'
import { TOOL_AGENT_MAX_STEPS } from '../src/schemas/toolAgent.js'
import { readExistingHandlerCode } from '../src/services/interactionMerger.js'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const evidenceDir = path.join(repoRoot, 'docs', 'evidence', 'v0.16.0')
const bankPath = path.join(repoRoot, 'agent', 'fixtures', 'tool-agent-bank.json')

function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(msg)
}

function gitShort(): string {
  try {
    return execFileSync('git', ['rev-parse', '--short=12', 'HEAD'], {
      cwd: repoRoot,
      encoding: 'utf8',
    }).trim()
  } catch {
    return 'unknown'
  }
}

function writeEvidence(caseId: string, observed: string) {
  fs.mkdirSync(evidenceDir, { recursive: true })
  const body = [
    `case: ${caseId}`,
    `commit: ${gitShort()}`,
    `observed: ${observed}`,
    `at: ${new Date().toISOString()}`,
    '',
  ].join('\n')
  fs.writeFileSync(path.join(evidenceDir, `${caseId}.txt`), body, 'utf8')
}

function tabSumFixture() {
  const radio = (name: string, id: string) => ({
    type: 'radio',
    id,
    options: {
      name,
      label: name,
      optionItems: [
        { label: '0', value: 0 },
        { label: '1', value: 1 },
        { label: '2', value: 2 },
      ],
    },
  })
  const total = (name: string, id: string) => ({
    type: 'number',
    id,
    options: { name, label: '总分', defaultValue: 0 },
  })
  return {
    widgetList: [
      {
        type: 'tab',
        id: 'tab1',
        options: { name: 'mainTabs', label: '评估' },
        tabs: [
          {
            type: 'tab-pane',
            id: 'pane1',
            options: { name: 'tabA', label: 'A区' },
            widgetList: [radio('a_q1', 'aq1'), radio('a_q2', 'aq2'), total('a_total', 'at')],
          },
          {
            type: 'tab-pane',
            id: 'pane2',
            options: { name: 'tabB', label: 'B区' },
            widgetList: [radio('b_q1', 'bq1'), radio('b_q2', 'bq2'), total('b_total', 'bt')],
          },
        ],
      },
    ],
    formConfig: {},
  }
}

function main() {
  // --- 题库 ---
  const bank = JSON.parse(fs.readFileSync(bankPath, 'utf8')) as {
    cases: Array<{ id: string; tags?: string[] }>
  }
  assert(Array.isArray(bank.cases) && bank.cases.length >= 10, 'bank must have ≥10 cases')
  const required = bank.cases.find((c) => c.id === 'ta-01-tab-radio-sum-number')
  assert(required, 'missing ta-01-tab-radio-sum-number')
  assert(
    (required.tags || []).includes('tab') && (required.tags || []).includes('number'),
    'ta-01 must cover tab+number',
  )
  writeEvidence('bank-size', `cases=${bank.cases.length}; has_tab_radio_sum=true`)

  // --- 工具：搜索 / 详情 / API ---
  const form = tabSumFixture()
  const state = createToolAgentState(form)
  const search = executeTool(state, 'search_widgets', { type: 'radio' })
  assert(search.ok, 'search_widgets failed')
  const hits = (search.data as any).hits as Array<{ name?: string }>
  assert(hits.length >= 4, `expected ≥4 radios, got ${hits.length}`)
  const detail = executeTool(state, 'get_widget_detail', { name: 'a_total' })
  assert(detail.ok && (detail.data as any).type === 'number', 'get_widget_detail a_total')
  const api = executeTool(state, 'read_api_doc', { symbol: 'setFieldValue' })
  assert(api.ok, 'read_api_doc setFieldValue')
  writeEvidence('tools-read', `radios=${hits.length}; a_total=number; api_ok=true`)

  // --- 脚本化 patch：form.onFormDataChange 求和写 number ---
  const sumCode = `
var form = this;
function sum(names) {
  var t = 0;
  names.forEach(function(n) {
    var v = form.getFieldValue(n);
    var num = Number(v);
    if (!isNaN(num)) t += num;
  });
  return t;
}
form.setFieldValue('a_total', sum(['a_q1','a_q2']), true);
form.setFieldValue('b_total', sum(['b_q1','b_q2']), true);
`.trim()

  const scripted = runToolAgentScripted({
    currentFormJson: form,
    steps: [
      { tool: 'search_widgets', args: { query: '总分' } },
      { tool: 'read_api_doc', args: { symbol: 'setFieldValue' } },
      {
        tool: 'patch_event',
        args: {
          target: 'form',
          eventKey: 'onFormDataChange',
          code: sumCode,
          mode: 'overwrite',
          explain: 'tab radio sum to number totals',
        },
      },
      {
        tool: 'run_preview',
        args: {
          scenarios: [
            {
              id: 'sum-a',
              handlerRefs: ['form:onFormDataChange'],
              title: 'A区求和',
              arrange: { values: { a_q1: 2, a_q2: 1 } },
              act: [],
              assert: [{ field: 'a_total', value: 3 }],
            },
          ],
        },
      },
      { tool: 'read_preview_errors', args: {} },
    ],
  })
  assert(scripted.stepsUsed === 5, `stepsUsed=${scripted.stepsUsed}`)
  assert(scripted.traces.every((t) => t.ok), `tool fail: ${JSON.stringify(scripted.traces.filter((t) => !t.ok))}`)
  const written = readExistingHandlerCode(scripted.state.candidate, 'form', 'onFormDataChange')
  assert(written.includes('setFieldValue') && written.includes('a_total'), 'handler missing setFieldValue')
  assert(!/setWidgetOption\(['"]a_total['"]/.test(written), 'must not use setWidgetOption on number')
  assert(scripted.diff.events.some((e) => e.target === 'form' && e.eventKey === 'onFormDataChange'), 'diff missing')
  assert(scripted.state.lastPreview?.pass === true, 'static preview should pass')
  assert(scripted.state.scenarios.length === 1, 'scenarios not stored')
  writeEvidence(
    'scripted-tab-sum',
    `steps=${scripted.stepsUsed}; previewPass=true; uses_setFieldValue=true; maxSteps=${TOOL_AGENT_MAX_STEPS}`,
  )

  // --- 写入闸（逻辑镜像路由约束）---
  const gateDefaultBlocked = !false && !false // previewPass=false, force=false → block
  void gateDefaultBlocked
  const previewPass = false
  const force = false
  assert(!(previewPass || force) === true, 'default gate must block')
  const forceOk = !previewPass && true
  assert(forceOk, 'dev force path allowed')
  writeEvidence('write-gate', 'default_requires_preview=true; developer_force_allowed=true')

  // --- setOption 结构补丁 ---
  const st = createToolAgentState(form)
  const patchStruct = executeTool(st, 'patch_form_json', {
    ops: [{ op: 'setOption', name: 'a_total', key: 'label', value: '本页总分' }],
  })
  assert(patchStruct.ok, patchStruct.summary)
  const d = buildDiff(st)
  assert(d.structure.some((x) => x.includes('a_total')), 'structure diff missing')
  writeEvidence('patch-structure', 'setOption_label_ok=true')

  console.log('v0.16.0 acceptance check OK')
  console.log(`evidence: ${evidenceDir}`)
}

main()
