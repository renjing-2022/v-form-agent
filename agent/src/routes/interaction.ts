import type { FastifyInstance } from 'fastify'
import { interactionRequestSchema } from '../schemas/interactionOutput.js'
import { generateInteraction } from '../services/interactionGenerator.js'
import { planInteractionApply } from '../services/interactionApply.js'
import { buildInteractionCandidate } from '../services/interactionApply.js'
import { repairInteraction, MAX_REPAIR_ROUNDS } from '../services/interactionRepair.js'
import { scenarioFingerprint } from '../services/interactionMerger.js'
import { narrateScenarios } from '../services/scenarioNarrator.js'
import { clarifyInteraction } from '../services/interactionClarify.js'
import { computeFormFingerprint } from '../services/formFingerprint.js'
import {
  commitRepairAttempt,
  routeRepairAttempt,
  summarizeRepairDecision,
} from '../services/repairRouter.js'

export async function registerInteractionRoutes(app: FastifyInstance) {
  app.post('/api/agent/v1/interaction', async (request, reply) => {
    try {
      const parsed = interactionRequestSchema.safeParse(request.body)
      if (!parsed.success) {
        return reply.code(400).send({
          message: '请求参数无效',
          issues: parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
        })
      }

      const data = parsed.data

      if (data.action === 'generate') {
        if (!Array.isArray(data.currentFormJson.widgetList) || data.currentFormJson.widgetList.length === 0) {
          return reply.code(400).send({ message: '当前表单为空，请先生成或拖拽控件后再描述交互' })
        }
        const result = await generateInteraction({
          instruction: data.instruction,
          currentFormJson: data.currentFormJson,
          messages: data.messages,
        })
        if (result.status === 'error' && result.error?.includes('DEEPSEEK_API_KEY')) {
          return reply.code(503).send({
            status: 'error',
            summary: result.error,
            applied: false,
            formJson: data.currentFormJson,
            output: result.output,
            formFingerprint: computeFormFingerprint(data.currentFormJson),
          })
        }
        return reply.code(200).send({
          status: result.status,
          summary: result.output.summary || result.error || '',
          warnings: result.mergeWarnings || [],
          applied: false,
          formJson: data.currentFormJson,
          formJsonCandidate: result.formJsonCandidate,
          output: result.output,
          scenarioNarration: result.scenarioNarration || narrateScenarios(result.output.scenarios),
          scenarioFingerprint: result.scenarioFingerprint,
          usedMock: result.usedMock,
          rewriteCount: result.rewriteCount,
          issues: result.issues,
          error: result.error,
          questions: result.questions || result.output.questions,
          unsupported: result.output.unsupported,
          clarification: result.clarification,
          pendingPlan: result.pendingPlan,
          riskLevel: result.riskLevel,
          riskFacts: result.riskFacts,
          formFingerprint: result.formFingerprint || computeFormFingerprint(data.currentFormJson),
          eventConflicts: result.eventConflicts,
          eventMergeClarification: result.eventMergeClarification,
          overwriteRollbacks: result.overwriteRollbacks,
          provenance: result.provenance,
          planCritic: result.planCritic,
          scenarioCritic: result.scenarioCritic,
        })
      }

      if (data.action === 'clarify') {
        const result = await clarifyInteraction({
          pendingPlanId: data.pendingPlanId,
          formFingerprint: data.formFingerprint,
          currentFormJson: data.currentFormJson,
          answers: data.answers,
          messages: data.messages,
        })
        return reply.code(result.httpStatus).send({
          status: result.status,
          summary: result.summary,
          applied: false,
          formJson: result.formJson,
          formJsonCandidate: result.formJsonCandidate,
          output: result.output,
          questions: result.questions || result.output.questions,
          clarification: result.clarification,
          pendingPlan: result.pendingPlan,
          riskLevel: result.riskLevel,
          riskFacts: result.riskFacts,
          formFingerprint: result.formFingerprint,
          eventConflicts: result.eventConflicts,
          error: result.error,
          usedMock: result.usedMock,
          unsupported: result.output.unsupported,
        })
      }

      if (data.action === 'repair') {
        if (data.round > MAX_REPAIR_ROUNDS) {
          return reply.code(200).send({
            status: 'failed',
            summary: `修正轮次已用尽（最多 ${MAX_REPAIR_ROUNDS}）`,
            applied: false,
            formJson: data.currentFormJson,
            output: data.output,
            round: data.round,
            nextSteps: [
              '修正次数已用尽',
              '请改描述后重新发送',
              '或先手动建好目标控件，再只描述事件逻辑',
            ],
          })
        }

        const routed = routeRepairAttempt({
          formJson: data.currentFormJson,
          output: data.output,
          verificationReport: data.verificationReport,
          attemptFingerprints: data.attemptFingerprints,
          codeAttempts: data.codeAttempts,
          replanAttempts: data.replanAttempts,
        })
        const decisionSummary = summarizeRepairDecision(routed.decision)

        if (!routed.allowProceed) {
          const status =
            routed.decision.route === 'clarify'
              ? 'need_clarification'
              : routed.decision.route === 'reject'
                ? 'unsupported'
                : routed.decision.route === 'replan'
                  ? 'failed'
                  : 'failed'
          return reply.code(200).send({
            status,
            summary: decisionSummary,
            applied: false,
            formJson: data.currentFormJson,
            output: data.output,
            round: data.round,
            repairDecision: routed.decision,
            nextSteps: routed.decision.nextSteps,
            attemptFingerprints: routed.decision.ledger.seenAttemptFingerprints,
            formFingerprint: computeFormFingerprint(data.currentFormJson),
          })
        }

        const expected =
          data.expectedScenarioFingerprint || scenarioFingerprint(data.output.scenarios)
        const result = await repairInteraction({
          instruction: data.instruction,
          currentFormJson: data.currentFormJson,
          previous: data.output,
          verificationReport: data.verificationReport,
          round: data.round,
        })
        if (!result.ok && result.status === 'tamper') {
          return reply.code(422).send({
            status: 'tamper',
            summary: result.error,
            applied: false,
            formJson: data.currentFormJson,
            output: data.output,
            round: data.round,
            expectedScenarioFingerprint: expected,
            repairDecision: routed.decision,
            attemptFingerprints: routed.decision.ledger.seenAttemptFingerprints,
          })
        }
        if (!result.ok) {
          const code = result.status === 'error' && result.error.includes('DEEPSEEK') ? 503 : 200
          return reply.code(code).send({
            status: result.status,
            summary: result.error,
            applied: false,
            formJson: data.currentFormJson,
            output: result.output,
            round: data.round,
            repairDecision: routed.decision,
            attemptFingerprints: routed.decision.ledger.seenAttemptFingerprints,
          })
        }
        const preview = buildInteractionCandidate(data.currentFormJson, result.output)
        const out = preview.ok ? preview.outputResolved : result.output
        const committed = commitRepairAttempt(routed.ledger, routed.decision)
        const decision = {
          ...routed.decision,
          ledger: {
            codeAttempts: committed.codeAttempts,
            replanAttempts: committed.replanAttempts,
            totalAttempts: committed.totalAttempts,
            seenAttemptFingerprints: committed.seenAttemptFingerprints,
          },
        }
        return reply.code(200).send({
          status: 'generated',
          summary: out.summary,
          applied: false,
          formJson: data.currentFormJson,
          formJsonCandidate: preview.ok ? preview.formJsonCandidate : undefined,
          output: out,
          scenarioNarration: narrateScenarios(out.scenarios),
          scenarioFingerprint: scenarioFingerprint(out.scenarios),
          round: result.round,
          usedMock: result.usedMock,
          mergeError: preview.ok ? undefined : preview.error,
          eventConflicts: preview.ok ? preview.eventConflicts : undefined,
          eventMergeClarification: preview.ok ? preview.eventMergeClarification : undefined,
          overwriteRollbacks: preview.ok ? preview.overwriteRollbacks : undefined,
          formFingerprint: computeFormFingerprint(data.currentFormJson),
          repairDecision: decision,
          attemptFingerprints: committed.seenAttemptFingerprints,
        })
      }

      if (data.action === 'preview') {
        const preview = buildInteractionCandidate(data.currentFormJson, data.output, {
          eventResolutions: data.eventResolutions,
          confirmOverwrite: data.confirmOverwrite,
        })
        if (!preview.ok) {
          return reply.code(422).send({
            status: 'draft',
            summary: preview.error,
            applied: false,
            formJson: data.currentFormJson,
            output: data.output,
            formFingerprint: computeFormFingerprint(data.currentFormJson),
          })
        }
        return reply.code(200).send({
          status: 'generated',
          summary: '已按合并决议重建预览候选',
          applied: false,
          formJson: data.currentFormJson,
          formJsonCandidate: preview.formJsonCandidate,
          output: preview.outputResolved,
          scenarioNarration: preview.scenarioNarration,
          scenarioFingerprint: preview.scenarioFingerprint,
          warnings: preview.warnings,
          eventConflicts: preview.eventConflicts,
          eventMergeClarification: preview.eventMergeClarification,
          overwriteRollbacks: preview.overwriteRollbacks,
          provenance: preview.provenance,
          formFingerprint: computeFormFingerprint(data.currentFormJson),
        })
      }

      // apply
      const { response, httpStatus } = planInteractionApply({
        currentFormJson: data.currentFormJson,
        output: data.output,
        verificationReport: data.verificationReport,
        userConfirmed: data.userConfirmed,
        confirmOverwrite: data.confirmOverwrite,
        eventResolutions: data.eventResolutions,
        transactionFingerprint: data.transactionFingerprint,
      })
      return reply.code(httpStatus).send({
        ...response,
        formFingerprint: computeFormFingerprint(data.currentFormJson),
      })
    } catch (err) {
      request.log.error(err)
      return reply.code(500).send({
        message: err instanceof Error ? err.message : '交互接口失败',
      })
    }
  })
}
