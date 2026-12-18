/**
 * 真实 LLM：模拟「步数用尽后继续修补」路径，验证不再因非 JSON 直接挂死。
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { execFileSync } from 'node:child_process'
import 'dotenv/config'
import { runToolAgentLoop } from '../src/services/toolAgent/runtime.js'
import { readExistingHandlerCode } from '../src/services/interactionMerger.js'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const evidenceDir = path.join(repoRoot, 'docs', 'evidence', 'v0.16.0')

function gitShort() {
  try {
    return execFileSync('git', ['rev-parse', '--short=12', 'HEAD'], {
      cwd: repoRoot,
      encoding: 'utf8',
    }).trim()
  } catch {
    return 'unknown'
  }
}

function fixture() {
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

async function main() {
  if (!process.env.DEEPSEEK_API_KEY?.trim()) throw new Error('DEEPSEEK_API_KEY required')

  const form = fixture()
  const instruction =
    '帮我把每个tab的总分计数器加上计算逻辑，值为所在tab页所有选项题选择的选项数值相加的和'

  console.log('round1 run (maxSteps=3 故意触顶)…')
  const r1 = await runToolAgentLoop({
    instruction,
    currentFormJson: form,
    maxSteps: 3,
  })
  console.log('r1', r1.status, r1.stepsUsed, r1.error || r1.summary?.slice(0, 80))

  console.log('round2 continue (stepsUsed=0, keep traces)…')
  const r2 = await runToolAgentLoop({
    instruction: `${instruction}\n（上一轮已达步数上限，请基于当前候选继续完成）`,
    currentFormJson: form,
    formJsonCandidate: r1.formJsonCandidate || form,
    handlers: r1.handlers,
    scenarios: r1.scenarios as any,
    toolTraces: r1.toolTraces,
    stepsUsed: 0,
    maxSteps: 10,
    messages: [
      { role: 'user', content: instruction },
      { role: 'assistant', content: r1.summary || 'step budget exhausted' },
      { role: 'user', content: '没有完全算上，你检查一遍，然后完成我的目标' },
    ],
  })

  const code = readExistingHandlerCode(r2.formJsonCandidate || form, 'form', 'onFormDataChange')
  const anyHandlerCode = (r2.handlers || []).map((h) => h.code || '').join('\n')
  const hasSetField = /setFieldValue/.test(code) || /setFieldValue/.test(anyHandlerCode)
  const ok =
    (r2.status === 'generated' || r2.status === 'step_budget_exhausted') &&
    !/响应不是 JSON/.test(r2.error || r2.summary || '') &&
    hasSetField &&
    Boolean(r2.handlers?.length)

  fs.mkdirSync(evidenceDir, { recursive: true })
  const observed = [
    `r1.status=${r1.status}`,
    `r1.steps=${r1.stepsUsed}`,
    `r2.status=${r2.status}`,
    `r2.steps=${r2.stepsUsed}`,
    `r2.error=${r2.error || ''}`,
    `handler_setFieldValue=${hasSetField}`,
    `handlers=${(r2.handlers || []).map((h) => `${h.target}.${h.eventKey}`).join(',')}`,
    `ok=${ok}`,
  ].join('; ')
  fs.writeFileSync(
    path.join(evidenceDir, 'tool-agent-continue-live.txt'),
    [
      'case: tool-agent-continue-live',
      `commit: ${gitShort()}`,
      `observed: ${observed}`,
      `at: ${new Date().toISOString()}`,
      '',
      '--- r2 summary ---',
      r2.summary || '',
      '',
      '--- form.onFormDataChange ---',
      code.slice(0, 1500),
      '',
      '--- handlers ---',
      ...(r2.handlers || []).map((h) => `${h.target}.${h.eventKey}\n${(h.code || '').slice(0, 400)}\n`),
      '',
    ].join('\n'),
    'utf8',
  )
  console.log(observed)
  if (!ok) process.exit(1)
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
