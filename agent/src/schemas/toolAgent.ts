import { z } from 'zod'
import { chatTurnSchema, formJsonSchema } from './refinePlan.js'
import { interactionHandlerSchema, interactionScenarioSchema } from './interactionOutput.js'

export const TOOL_AGENT_MAX_STEPS = 15

export const toolAgentActionSchema = z.enum(['run', 'continue', 'apply'])

export const toolTraceSchema = z.object({
  step: z.number().int().nonnegative(),
  tool: z.string(),
  args: z.record(z.unknown()).default({}),
  ok: z.boolean(),
  summary: z.string().max(4000),
  /** 截断后的结果摘要，避免灌爆上下文 */
  resultPreview: z.string().max(8000).optional(),
})

export const toolAgentDiffSchema = z.object({
  structure: z.array(z.string()).default([]),
  events: z.array(
    z.object({
      target: z.string(),
      eventKey: z.string(),
      before: z.string().optional(),
      after: z.string().optional(),
      mode: z.string().optional(),
    }),
  ).default([]),
})

export const toolAgentVerificationReportSchema = z
  .object({
    runner: z.string().optional(),
    results: z.array(z.record(z.unknown())).optional(),
    pass: z.boolean().optional(),
    /** 静态冒烟不得当作客户端运行时通过 */
    runtimeVerified: z.boolean().optional(),
    networkHits: z.array(z.string()).optional(),
    errors: z.array(z.string()).optional(),
  })
  .passthrough()

export const toolAgentRequestSchema = z.object({
  action: toolAgentActionSchema,
  instruction: z.string().min(1).max(8000).optional(),
  currentFormJson: formJsonSchema,
  formJsonCandidate: formJsonSchema.optional(),
  messages: z.array(chatTurnSchema).max(40).default([]),
  handlers: z.array(interactionHandlerSchema).optional(),
  /** 客户端回传场景可能不完整；apply/continue 不因场景 schema 阻断 */
  scenarios: z.array(z.any()).optional(),
  toolTraces: z.array(toolTraceSchema).max(40).optional(),
  stepsUsed: z.number().int().nonnegative().max(60).optional(),
  verificationReport: toolAgentVerificationReportSchema.optional(),
  maxSteps: z.number().int().positive().max(TOOL_AGENT_MAX_STEPS).optional(),
  userConfirmed: z.boolean().optional(),
  /** 开发者模式：预览未过仍允许写入（服务端仍要求 userConfirmed） */
  forceWriteDespitePreview: z.boolean().optional(),
  previewPass: z.boolean().optional(),
})

export type ToolAgentRequest = z.infer<typeof toolAgentRequestSchema>
export type ToolTrace = z.infer<typeof toolTraceSchema>
export type ToolAgentDiff = z.infer<typeof toolAgentDiffSchema>
export type ToolAgentVerificationReport = z.infer<typeof toolAgentVerificationReportSchema>

export const toolAgentResponseSchema = z.object({
  status: z.enum([
    'generated',
    'need_clarification',
    'applied',
    'failed',
    'error',
    'step_budget_exhausted',
  ]),
  summary: z.string(),
  warnings: z.array(z.string()).default([]),
  questions: z.array(z.string()).optional(),
  formJson: formJsonSchema,
  formJsonCandidate: formJsonSchema.optional(),
  applied: z.boolean(),
  handlers: z.array(interactionHandlerSchema).optional(),
  scenarios: z.array(interactionScenarioSchema).optional(),
  toolTraces: z.array(toolTraceSchema).default([]),
  stepsUsed: z.number().int().nonnegative(),
  maxSteps: z.number().int().positive(),
  diff: toolAgentDiffSchema.optional(),
  previewReport: toolAgentVerificationReportSchema.optional(),
  nextSteps: z.array(z.string()).optional(),
  error: z.string().optional(),
  usedMock: z.boolean().optional(),
})

export type ToolAgentResponse = z.infer<typeof toolAgentResponseSchema>
