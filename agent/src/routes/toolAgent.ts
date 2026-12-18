import type { FastifyInstance } from 'fastify'
import { toolAgentRequestSchema } from '../schemas/toolAgent.js'
import { runToolAgentLoop } from '../services/toolAgent/runtime.js'
import { buildDiff, createToolAgentState } from '../services/toolAgent/tools.js'
import { validateFullCanvas } from '../services/interactionApply.js'
import { checkHandlersNetworkStatic } from '../services/interactionNetworkPolicy.js'

export async function registerToolAgentRoutes(app: FastifyInstance) {
  app.post('/api/agent/v1/tool-agent', async (request, reply) => {
    try {
      const parsed = toolAgentRequestSchema.safeParse(request.body)
      if (!parsed.success) {
        return reply.code(400).send({
          status: 'error',
          summary: 'invalid request',
          applied: false,
          formJson: (request.body as any)?.currentFormJson,
          issues: parsed.error.issues.map((i) => ({
            path: i.path.join('.'),
            message: i.message,
          })),
          toolTraces: [],
          stepsUsed: 0,
          maxSteps: 15,
          warnings: [],
        })
      }

      const data = parsed.data

      if (data.action === 'apply') {
        const candidate = data.formJsonCandidate
        if (!candidate?.widgetList?.length) {
          return reply.code(422).send({
            status: 'error',
            summary: '缺少 formJsonCandidate',
            applied: false,
            formJson: data.currentFormJson,
            error: 'missing candidate',
            toolTraces: data.toolTraces || [],
            stepsUsed: data.stepsUsed || 0,
            maxSteps: data.maxSteps || 15,
            warnings: [],
          })
        }
        if (!data.userConfirmed) {
          return reply.code(422).send({
            status: 'error',
            summary: '未确认写入：请先查看 diff 并确认',
            applied: false,
            formJson: data.currentFormJson,
            formJsonCandidate: candidate,
            error: 'userConfirmed required',
            toolTraces: data.toolTraces || [],
            stepsUsed: data.stepsUsed || 0,
            maxSteps: data.maxSteps || 15,
            warnings: [],
            nextSteps: ['核对 diff 后确认写入'],
          })
        }

        const previewPass = Boolean(data.previewPass)
        const force = Boolean(data.forceWriteDespitePreview)
        if (!previewPass && !force) {
          return reply.code(422).send({
            status: 'failed',
            summary: '预览未通过，默认模式禁止写入（开发者模式可强警告写入）',
            applied: false,
            formJson: data.currentFormJson,
            formJsonCandidate: candidate,
            error: 'preview gate',
            toolTraces: data.toolTraces || [],
            stepsUsed: data.stepsUsed || 0,
            maxSteps: data.maxSteps || 15,
            warnings: [],
            nextSteps: ['先通过预览验证', '或开启开发者模式后强警告写入'],
          })
        }

        const handlers = data.handlers || []
        const net = checkHandlersNetworkStatic(handlers)
        if (!net.ok) {
          return reply.code(422).send({
            status: 'failed',
            summary: net.message,
            applied: false,
            formJson: data.currentFormJson,
            formJsonCandidate: candidate,
            error: net.message,
            toolTraces: data.toolTraces || [],
            stepsUsed: data.stepsUsed || 0,
            maxSteps: data.maxSteps || 15,
            warnings: [],
          })
        }
        const canvasErrors = validateFullCanvas(candidate, data.currentFormJson)
        if (canvasErrors.length) {
          return reply.code(422).send({
            status: 'failed',
            summary: canvasErrors.slice(0, 3).join('; '),
            applied: false,
            formJson: data.currentFormJson,
            formJsonCandidate: candidate,
            error: 'canvas invalid',
            toolTraces: data.toolTraces || [],
            stepsUsed: data.stepsUsed || 0,
            maxSteps: data.maxSteps || 15,
            warnings: [],
          })
        }

        const state = createToolAgentState(
          data.currentFormJson,
          candidate,
          handlers,
          data.scenarios,
        )
        const warnings = [...(force && !previewPass ? ['force-write-despite-preview'] : [])]

        return {
          status: 'applied',
          summary: force && !previewPass ? '已强警告写入画布（预览未通过）' : '已写入画布',
          warnings,
          formJson: candidate,
          formJsonCandidate: candidate,
          applied: true,
          handlers,
          scenarios: data.scenarios,
          toolTraces: data.toolTraces || [],
          stepsUsed: data.stepsUsed || 0,
          maxSteps: data.maxSteps || 15,
          diff: buildDiff(state),
          previewReport: data.verificationReport,
        }
      }

      if (data.action === 'run' || data.action === 'continue') {
        const instruction =
          data.instruction ||
          (data.action === 'continue' ? '根据预览错误继续修复候选' : '')
        if (!instruction) {
          return reply.code(400).send({
            status: 'error',
            summary: 'instruction required',
            applied: false,
            formJson: data.currentFormJson,
            toolTraces: [],
            stepsUsed: 0,
            maxSteps: 15,
            warnings: [],
          })
        }

        const maxSteps = data.maxSteps || 15
        // continue：步数已满时重新开一轮预算，避免立刻再次 exhausted
        let stepsUsed = data.stepsUsed || 0
        if (data.action === 'continue' && stepsUsed >= maxSteps) {
          stepsUsed = 0
        }

        const result = await runToolAgentLoop({
          instruction:
            data.action === 'continue' && (data.stepsUsed || 0) >= maxSteps
              ? `${instruction}\n（上一轮已达步数上限，请基于当前候选继续完成，不要重复无进展的工具调用。）`
              : instruction,
          currentFormJson: data.currentFormJson,
          formJsonCandidate: data.formJsonCandidate,
          messages: data.messages,
          handlers: data.handlers,
          scenarios: data.scenarios,
          toolTraces: data.toolTraces,
          stepsUsed,
          maxSteps,
          verificationReport: data.verificationReport,
        })
        return result
      }

      return reply.code(400).send({
        status: 'error',
        summary: `unknown action`,
        applied: false,
        formJson: data.currentFormJson,
        toolTraces: [],
        stepsUsed: 0,
        maxSteps: 15,
        warnings: [],
      })
    } catch (err) {
      request.log.error(err)
      return reply.code(500).send({
        status: 'error',
        summary: err instanceof Error ? err.message : String(err),
        applied: false,
        error: err instanceof Error ? err.message : String(err),
        toolTraces: [],
        stepsUsed: 0,
        maxSteps: 15,
        warnings: [],
      })
    }
  })
}
