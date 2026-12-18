/**
 * 按用户真实诉求跑一遍自然语言：
 * 每个 tab 内选择题选项值相加，写入该 tab 的总分计数器。
 */
import 'dotenv/config'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { getDefaultFormConfig } from '../src/knowledge/widgetWhitelist.js'
import { buildWidgetFromCatalogDefaults } from '../src/knowledge/widgetDefaults.js'
import { generateInteraction } from '../src/services/interactionGenerator.js'
import { rewriteOutputTargetsByWidgetId } from '../src/services/interactionValidate.js'
import { buildInteractionCandidate } from '../src/services/interactionApply.js'
import { applyInteractionOutput } from '../src/services/interactionMerger.js'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const outDir = path.join(repoRoot, 'docs', 'evidence', 'v0.15.0')

function field(
  type: string,
  id: string,
  name: string,
  label: string,
  optionOverrides: Record<string, unknown> = {},
) {
  return buildWidgetFromCatalogDefaults(type, { id, name, label, optionOverrides })
}

function tabPane(id: string, name: string, label: string, widgetList: Record<string, unknown>[], active = false) {
  return buildWidgetFromCatalogDefaults('tab-pane', {
    id,
    name,
    label,
    optionOverrides: { active },
    widgetList,
  })
}

function radio(id: string, name: string, label: string, items: Array<{ label: string; value: number }>) {
  return field('radio', id, name, label, { optionItems: items })
}

/** 模拟用户画布：tab 容器 name=scoreTabs；pane id 故意用 tab32 风格；每页有选择题 + static-text 总分 */
function buildUserLikeForm() {
  const opts = [
    { label: '0分：否', value: 0 },
    { label: '2分：轻度', value: 2 },
    { label: '4分：中度', value: 4 },
  ]
  const tab = buildWidgetFromCatalogDefaults('tab', {
    id: 'tabmain',
    name: 'scoreTabs',
    label: '评估',
    tabs: [
      tabPane(
        'tab32',
        'pane_cognition',
        '认知评估',
        [
          radio('r1', 'q_cog_1', '定向力', opts),
          radio('r2', 'q_cog_2', '记忆力', opts),
          field('static-text', 'st1', 'totalScore1', '认知合计', { textContent: '合计: 0' }),
        ],
        true,
      ),
      tabPane('tab33', 'pane_sense', '感知与沟通', [
        radio('r3', 'q_sense_1', '听', opts),
        radio('r4', 'q_sense_2', '说', opts),
        field('static-text', 'st2', 'totalScore2', '感知合计', { textContent: '合计: 0' }),
      ]),
      tabPane('tab34', 'pane_emotion', '异常情绪行为', [
        radio('r5', 'q_emo_1', '情绪', opts),
        radio('r6', 'q_emo_2', '行为', opts),
        field('static-text', 'st3', 'totalScore3', '情绪合计', { textContent: '合计: 0' }),
      ]),
    ],
  })
  return { widgetList: [tab], formConfig: getDefaultFormConfig() }
}

const instruction =
  '监听 form.onFormDataChange：pane_cognition 内全部 radio 选项值求和，setWidgetOption(\'textContent\', \'合计: N\') 更新 totalScore1；pane_sense→totalScore2；pane_emotion→totalScore3。控件已存在且为 static-text，禁止新建，禁止 setValue/setFieldValue。'

async function main() {
  const form = buildUserLikeForm()
  fs.mkdirSync(outDir, { recursive: true })

  // 单元：id→name 改写
  const fake = {
    intent: 'interaction' as const,
    summary: 'test',
    structure: [],
    handlers: [
      {
        id: 'h-tab',
        target: 'tab32',
        eventKey: 'onTabClick',
        code: 'return',
        explain: 'bad id target',
      },
      {
        id: 'h-form',
        target: 'form',
        eventKey: 'onFormDataChange',
        code: "this.setWidgetOption('totalScore1','textContent','总分: 1')",
        explain: 'sum',
      },
    ],
    scenarios: [
      {
        id: 's1',
        handlerRefs: ['h-form'],
        title: 't',
        arrange: {},
        act: [{ switchTab: 'tab32' }],
        assert: [{ field: 'totalScore1', text: '总分: 1' }, { noError: true }],
      },
    ],
    unsupported: [],
  }
  const rewritten = rewriteOutputTargetsByWidgetId(fake as any, form)
  const tabTarget = rewritten.handlers.find((h) => h.id === 'h-tab')?.target
  const switchTo = (rewritten.scenarios[0].act?.[0] as any)?.switchTab
  console.log('rewrite tab32 handler →', tabTarget)
  console.log('rewrite switchTab tab32 →', switchTo)
  if (tabTarget !== 'scoreTabs') throw new Error(`expected scoreTabs, got ${tabTarget}`)
  if (switchTo !== 'pane_cognition') throw new Error(`expected pane_cognition, got ${switchTo}`)

  console.log('DEEPSEEK_API_KEY=', process.env.DEEPSEEK_API_KEY ? 'set' : 'missing')
  console.log('AGENT_ALLOW_MOCK=', process.env.AGENT_ALLOW_MOCK || '(unset)')

  const gen = await generateInteraction({
    instruction,
    currentFormJson: form as any,
  })

  const summary = {
    status: gen.status,
    error: gen.error,
    issues: gen.issues?.slice(0, 8),
    riskLevel: gen.riskLevel,
    hasCandidate: Boolean(gen.formJsonCandidate?.widgetList?.length),
    structureOps: (gen.output.structure || []).map((o: any) => `${o.op}:${o.type || ''}:${o.name || o.tempRef || ''}`),
    handlers: (gen.output.handlers || []).map((h) => `${h.target}.${h.eventKey}`),
    scenarios: (gen.output.scenarios || []).map((s) => s.id),
    questions: gen.questions || gen.output.questions,
    clarification: gen.clarification?.questions?.map((q) => q.prompt),
    summary: gen.output.summary?.slice(0, 300),
  }
  console.log(JSON.stringify(summary, null, 2))

  let mergeOk = false
  let mergeError = ''
  if (gen.status === 'generated' && gen.output) {
    const preview = buildInteractionCandidate(form as any, gen.output)
    mergeOk = preview.ok
    mergeError = preview.ok ? '' : preview.error
    if (preview.ok) {
      const applied = applyInteractionOutput(form as any, preview.outputResolved, {
        previewForceOverwrite: true,
      })
      console.log('apply ok=', applied.ok, applied.ok ? '' : (applied as any).error)
    }
  }

  const code = (gen.output.handlers || []).map((h) => `// ${h.target}.${h.eventKey}\n${h.code}`).join('\n\n')
  const report = [
    `instruction: ${instruction}`,
    `status: ${gen.status}`,
    `hasCandidate: ${summary.hasCandidate}`,
    `handlers: ${summary.handlers?.join(', ')}`,
    `structure: ${summary.structureOps?.join(', ')}`,
    `error: ${gen.error || ''}`,
    `issues: ${JSON.stringify(gen.issues || [])}`,
    `mergeOk: ${mergeOk}`,
    `mergeError: ${mergeError}`,
    `clarification: ${JSON.stringify(summary.clarification || [])}`,
    `rewriteCheck: tab32→${tabTarget}, switchTab→${switchTo}`,
    `at: ${new Date().toISOString()}`,
    '',
    '--- handler code ---',
    code || '(none)',
    '',
  ].join('\n')
  fs.writeFileSync(path.join(outDir, 'run-tab-sum-nl.txt'), report, 'utf8')
  if (code) fs.writeFileSync(path.join(outDir, 'run-tab-sum-nl-code.js'), code, 'utf8')
  console.log('wrote', path.join(outDir, 'run-tab-sum-nl.txt'))

  if (gen.status !== 'generated' || !gen.formJsonCandidate) {
    process.exitCode = 2
    console.error('NL run did not produce writable candidate')
  } else {
    console.log('NL run produced candidate OK')
  }
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
