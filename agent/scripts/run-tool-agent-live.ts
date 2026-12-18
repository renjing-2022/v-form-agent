/**
 * 真实 LLM：Tool-Agent 对 tab radio→number 总分跑一轮，写出证据。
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
  if (!process.env.DEEPSEEK_API_KEY?.trim()) {
    throw new Error('DEEPSEEK_API_KEY required for live run')
  }
  const instruction =
    '每个标签页里的单选题分值求和，写入该页的「总分」数字框（number，用 setFieldValue）；表单数据变化时自动更新。不要用 static-text。'
  console.log('running tool-agent loop…')
  const started = Date.now()
  const result = await runToolAgentLoop({
    instruction,
    currentFormJson: fixture(),
    maxSteps: 12,
  })
  const elapsedMs = Date.now() - started
  const code = readExistingHandlerCode(
    result.formJsonCandidate || fixture(),
    'form',
    'onFormDataChange',
  )
  const usesSetField =
    /setFieldValue\s*\(\s*['"]a_total['"]/.test(code) ||
    /setFieldValue\s*\(\s*['"]b_total['"]/.test(code)
  const ok =
    (result.status === 'generated' || result.status === 'step_budget_exhausted') &&
    Boolean(result.formJsonCandidate) &&
    Boolean(code.trim()) &&
    usesSetField

  fs.mkdirSync(evidenceDir, { recursive: true })
  const observed = [
    `status=${result.status}`,
    `stepsUsed=${result.stepsUsed}/${result.maxSteps}`,
    `elapsedMs=${elapsedMs}`,
    `traces=${result.toolTraces?.length || 0}`,
    `diffEvents=${result.diff?.events?.length || 0}`,
    `hasCandidate=${Boolean(result.formJsonCandidate)}`,
    `handlerHasOnFormDataChange=${Boolean(code.trim())}`,
    `uses_setFieldValue=${usesSetField}`,
    `summary=${(result.summary || '').slice(0, 200)}`,
  ].join('; ')

  fs.writeFileSync(
    path.join(evidenceDir, 'tool-agent-live-tab-sum.txt'),
    [
      'case: tool-agent-live-tab-sum',
      `commit: ${gitShort()}`,
      `observed: ${observed}`,
      `ok: ${ok}`,
      `at: ${new Date().toISOString()}`,
      '',
      '--- handler preview ---',
      code.slice(0, 2000),
      '',
      '--- traces ---',
      ...(result.toolTraces || []).map(
        (t) => `#${t.step} ${t.tool} ok=${t.ok} ${t.summary}`,
      ),
      '',
    ].join('\n'),
    'utf8',
  )

  fs.writeFileSync(
    path.join(evidenceDir, 'tool-agent-live-candidate.json'),
    JSON.stringify(
      {
        status: result.status,
        summary: result.summary,
        stepsUsed: result.stepsUsed,
        handlers: result.handlers,
        scenarios: result.scenarios,
        formJsonCandidate: result.formJsonCandidate,
        diff: result.diff,
      },
      null,
      2,
    ),
    'utf8',
  )

  console.log(observed)
  console.log('ok=', ok)
  if (!ok) process.exit(1)
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
