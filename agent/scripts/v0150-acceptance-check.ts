/**
 * v0.15.0：自然语言交互可靠性 — 确定性验收（无需 LLM）
 */
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { interactionOutputSchema } from '../src/schemas/interactionOutput.js'
import { validateInteractionOutput } from '../src/services/interactionValidate.js'
import { classifyInteractionFailure } from '../src/services/failureClassify.js'
import { routeRepairAttempt } from '../src/services/repairRouter.js'
import { runPlanCritic, buildPlanCriticInput } from '../src/services/planCritic.js'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const evidenceDir = path.join(repoRoot, 'docs', 'evidence', 'v0.15.0')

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

function formWithStatic() {
  return {
    widgetList: [
      {
        type: 'static-text',
        id: 'st1',
        options: { name: 'total_cognition', textContent: '总分: 0' },
      },
      {
        type: 'radio',
        id: 'r1',
        options: {
          name: 'q1',
          optionItems: [
            { label: '0', value: 0 },
            { label: '2', value: 2 },
          ],
        },
      },
    ],
    formConfig: {},
  }
}

function main() {
  // --- static-text 禁止仅 value 断言 ---
  const badOut = interactionOutputSchema.parse({
    intent: 'interaction',
    summary: 'sum',
    structure: [],
    handlers: [
      {
        id: 'h1',
        target: 'form',
        eventKey: 'onFormDataChange',
        code: "this.setWidgetOption('total_cognition','textContent','总分: 2')",
        explain: 'sum',
      },
    ],
    scenarios: [
      {
        id: 's1',
        handlerRefs: ['h1'],
        title: 'sum',
        arrange: { values: { q1: 2 } },
        act: [{ input: 'q1', value: 2 }],
        assert: [{ field: 'total_cognition', value: 2 }, { noError: true }],
      },
    ],
  })
  const issues = validateInteractionOutput(badOut, formWithStatic())
  assert(
    issues.some((i) => /禁止仅用|\{field,value\}|text/.test(i.message)),
    `expected static-text value assert issue, got: ${JSON.stringify(issues)}`,
  )
  const plan = runPlanCritic(
    buildPlanCriticInput({
      instruction: '每个 tab 加总分',
      formJson: formWithStatic() as any,
      output: badOut,
      staticIssues: issues,
    }),
  )
  assert(!plan.pass, 'plan critic should fail on static-text value assert')
  assert(plan.findings.some((f) => f.code.startsWith('structure_')), 'structure finding expected')
  writeEvidence(
    'static-text-value-assert-blocked',
    `validate+planCritic blocked value-only assert; findings=${plan.findings.map((f) => f.code).join(',')}`,
  )

  // --- text assert OK ---
  const goodOut = interactionOutputSchema.parse({
    ...badOut,
    scenarios: [
      {
        id: 's1',
        handlerRefs: ['h1'],
        title: 'sum',
        arrange: { values: { q1: 2 } },
        act: [{ input: 'q1', value: 2 }],
        assert: [{ field: 'total_cognition', text: '总分: 2' }, { noError: true }],
      },
    ],
  })
  const goodIssues = validateInteractionOutput(goodOut, formWithStatic())
  assert(
    !goodIssues.some((i) => /禁止仅用/.test(i.message)),
    `text assert should pass validate: ${JSON.stringify(goodIssues)}`,
  )
  writeEvidence('static-text-text-assert-ok', 'field+text assert accepted for static-text')

  // --- failureClassify: textContent / getWidgetRef → structure ---
  const cls = classifyInteractionFailure({
    verificationReport: {
      runner: 'designer-preview',
      pass: false,
      results: [
        {
          scenarioId: 's1',
          ok: false,
          error: 'getWidgetRef returned null; textContent mismatch',
        },
      ],
    },
    output: goodOut,
  })
  assert(cls.class === 'structure', `expected structure, got ${cls.class}`)
  assert(cls.route === 'replan', `expected replan, got ${cls.route}`)
  writeEvidence(
    'failure-classify-textcontent-structure',
    `class=${cls.class} route=${cls.route} reasons=${cls.reasons.slice(0, 2).join('|')}`,
  )

  // --- repair router nextSteps when blocked ---
  const routed = routeRepairAttempt({
    formJson: formWithStatic() as any,
    output: goodOut,
    verificationReport: {
      runner: 'designer-preview',
      pass: false,
      results: [{ scenarioId: 's1', ok: false, error: 'unknown field total_x' }],
    },
  })
  assert(routed.decision.nextSteps && routed.decision.nextSteps.length > 0, 'nextSteps required')
  assert(
    routed.decision.route === 'replan' || !routed.allowProceed,
    `structure failure should not blindly repair_code; route=${routed.decision.route} allow=${routed.allowProceed}`,
  )
  writeEvidence(
    'repair-nextsteps-on-structure',
    `route=${routed.decision.route} allowProceed=${routed.allowProceed} nextSteps=${routed.decision.nextSteps?.join(';')}`,
  )

  // --- P0 UI markers present ---
  const aiChat = fs.readFileSync(
    path.join(repoRoot, 'v-form/src/components/AiChat/index.vue'),
    'utf8',
  )
  assert(aiChat.includes('失败原因'), 'AiChat missing 失败原因 card')
  assert(aiChat.includes('生成失败') || aiChat.includes("status === 'failed'"), 'failed status handling')
  assert(aiChat.includes('修正次数已用尽'), 'repair exhausted hint')
  assert(aiChat.includes('未形成可写入候选'), 'non-writable draft label')
  const dock = fs.readFileSync(
    path.join(repoRoot, 'v-form/src/components/AiWorkspace/index.vue'),
    'utf8',
  )
  assert(dock.includes('生成失败'), 'AiWorkspace missing 生成失败 label')
  writeEvidence('p0-fail-ux-markers', 'AiChat/AiWorkspace contain failure UX markers')

  console.log('v0150-acceptance-check OK')
}

main()
