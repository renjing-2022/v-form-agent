<template>
  <div class="ai-agent-panel ai-agent-panel--workspace">
    <div class="mode-chips">
      <button
        type="button"
        class="chip"
        :class="{ on: mode === 'auto' }"
        :disabled="loading"
        @click="mode = 'auto'"
      >自动</button>
      <button
        type="button"
        class="chip"
        :class="{ on: mode === 'tool' }"
        :disabled="loading"
        @click="mode = 'tool'"
      >Tool Agent</button>
      <button
        type="button"
        class="chip"
        :class="{ on: mode === 'generate' }"
        :disabled="loading"
        @click="mode = 'generate'"
      >整表生成</button>
      <button
        type="button"
        class="chip"
        :class="{ on: mode === 'refine' }"
        :disabled="loading"
        @click="mode = 'refine'"
      >经典交互</button>
      <label class="dev-toggle" title="预览未通过也可强警告写入">
        <input v-model="developerMode" type="checkbox" :disabled="loading" />
        开发者模式
      </label>
      <span class="mode-hint">{{ resolvedModeLabel }}</span>
    </div>

    <div class="messages-scroll">
      <div v-if="!messages.length && !clarifying" class="empty-state">
        <div class="empty-title">从一句话开始生成或改造表单</div>
        <div class="empty-cards">
          <button
            v-for="ex in emptyExamples"
            :key="ex.id"
            type="button"
            class="empty-card"
            :disabled="loading"
            @click="applyEmptyExample(ex)"
          >
            <strong>{{ ex.title }}</strong>
            <span>{{ ex.text }}</span>
          </button>
        </div>
      </div>

      <div
        v-for="(m, i) in messages"
        :key="i"
        class="msg"
        :class="m.role"
      >
        <div class="content">{{ m.content }}</div>
      </div>

      <div v-if="clarifying && activeClarification" class="stream-card clarify-card">
        <div class="card-title">需要确认后再继续</div>
        <div v-if="activePendingPlan" class="plan-box">
          <div><b>目标：</b>{{ activePendingPlan.goal }}</div>
          <div v-if="activePendingPlan.ambiguities?.length">
            <b>待澄清：</b>{{ activePendingPlan.ambiguities.join('；') }}
          </div>
          <div v-if="activePendingPlan.riskFacts?.length" class="risk-row">
            <b>风险：</b>
            <span
              v-for="(f, i) in activePendingPlan.riskFacts"
              :key="i"
              class="risk-badge"
              :data-level="f.level"
            >{{ f.level }} {{ f.message }}</span>
          </div>
          <div v-if="activePendingPlan.nextStepsAfterAnswer?.length">
            <b>下一步：</b>{{ activePendingPlan.nextStepsAfterAnswer.join(' → ') }}
          </div>
          <div v-if="activePendingPlan.plannedHandlers?.length">
            <b>计划事件：</b>
            {{ activePendingPlan.plannedHandlers.map((h) => `${h.target}.${h.eventKey}`).join('，') }}
          </div>
        </div>

        <div
          v-for="q in activeClarification.questions"
          :key="q.id"
          class="clarify-q"
        >
          <div class="q-prompt">
            {{ q.prompt }}
            <span v-if="q.riskNote" class="risk-badge" data-level="L2">{{ q.riskNote }}</span>
          </div>
          <el-radio-group
            v-if="q.type === 'single_choice' || q.type === 'confirm'"
            v-model="clarifyAnswers[q.id].single"
            :disabled="loading"
          >
            <el-radio
              v-for="opt in q.options || []"
              :key="opt.id"
              :label="opt.id"
            >
              {{ opt.label }}
              <span v-if="opt.recommended" class="rec">推荐</span>
              <span v-if="opt.riskLevel" class="risk-badge" :data-level="opt.riskLevel">{{ opt.riskLevel }}</span>
              <span v-if="opt.description" class="opt-desc">{{ opt.description }}</span>
            </el-radio>
          </el-radio-group>
          <el-checkbox-group
            v-else-if="q.type === 'multiple_choice'"
            v-model="clarifyAnswers[q.id].multi"
            :disabled="loading"
          >
            <el-checkbox
              v-for="opt in q.options || []"
              :key="opt.id"
              :label="opt.id"
            >
              {{ opt.label }}
              <span v-if="opt.recommended" class="rec">推荐</span>
            </el-checkbox>
          </el-checkbox-group>
          <el-input
            v-else
            v-model="clarifyAnswers[q.id].text"
            type="textarea"
            :rows="2"
            :disabled="loading"
            placeholder="请输入"
          />
        </div>

        <div class="card-actions">
          <el-button type="primary" :loading="loading" @click="onClarifyContinue">继续生成</el-button>
          <el-button :disabled="loading" @click="onClarifyResetAnswers">返回修改</el-button>
          <el-button :disabled="loading" @click="onClarifyCancel">取消</el-button>
        </div>
      </div>

      <div
        v-if="activeConflicts.length && lastInteraction?.status === 'generated'"
        class="stream-card conflict-card"
      >
        <div class="card-title">事件冲突（写入前须选择）</div>
        <div
          v-for="(c, i) in activeConflicts"
          :key="`${c.target}.${c.eventKey}`"
          class="conflict-item"
        >
          <div class="conflict-head">
            <b>{{ c.target }}.{{ c.eventKey }}</b>
            <span class="risk-badge" :data-level="c.mergeSafe ? 'L1' : 'L2'">
              {{ c.mergeSafe ? '可安全合并' : '仅覆盖/取消' }}
            </span>
          </div>
          <el-radio-group v-model="conflictModes[conflictKey(c)]" size="small" :disabled="loading" @change="onConflictModeChange">
            <el-radio
              v-for="m in c.suggestedModes"
              :key="m"
              :label="m"
            >{{ mergeModeLabel(m) }}</el-radio>
          </el-radio-group>
          <details class="diff-details">
            <summary>查看代码差异</summary>
            <pre class="diff-pre">=== 旧代码 ===
{{ c.existingCode }}

=== 新代码 ===
{{ c.incomingCode }}</pre>
          </details>
        </div>
        <div v-if="!conflictsResolved" class="conflict-hint">请为每一项选择合并方式后再验证/写入</div>
      </div>

      <div v-if="changeSummaryLines.length && !clarifying" class="stream-card change-card">
        <div class="card-title">变更摘要</div>
        <ul>
          <li v-for="(line, i) in changeSummaryLines" :key="i">{{ line }}</li>
        </ul>
        <div class="card-actions event-actions" v-if="(lastInteraction || lastToolAgent) && !clarifying">
          <el-button
            size="small"
            :disabled="loading || !canVerifyCurrent"
            @click="onVerifyCurrent"
          >在预览中验证</el-button>
          <el-button
            v-if="!lastToolAgent"
            size="small"
            :disabled="loading || !canRepairInteraction"
            @click="onRepairInteraction"
          >自动修正（{{ repairRound }}/2）</el-button>
          <el-button
            v-if="lastToolAgent"
            size="small"
            :disabled="loading || !canContinueToolAgent"
            @click="onContinueToolAgent"
          >继续修补</el-button>
        </div>
        <div v-if="verifyDisabledReason" class="action-hint">{{ verifyDisabledReason }}</div>
        <div v-if="repairExhausted && !lastToolAgent" class="action-hint action-hint--warn">
          修正次数已用尽。请改描述后重新发送，或先手动建好目标控件再只写事件。
        </div>
        <div class="write-hint">写入请点顶栏「确认写入画布」</div>
      </div>

      <div v-if="lastToolAgent?.toolTraces?.length && !clarifying" class="stream-card trace-card">
        <details>
          <summary>工具轨迹（{{ lastToolAgent.toolTraces.length }} 步，默认折叠）</summary>
          <ul class="trace-list">
            <li v-for="(t, i) in lastToolAgent.toolTraces" :key="i">
              <b>#{{ t.step }} {{ t.tool }}</b>
              <span :data-ok="t.ok">{{ t.ok ? 'ok' : 'fail' }}</span>
              — {{ t.summary }}
            </li>
          </ul>
        </details>
      </div>

      <div v-if="toolDiffLines.length && !clarifying" class="stream-card diff-card">
        <div class="card-title">结构 / 事件 Diff</div>
        <ul>
          <li v-for="(line, i) in toolDiffLines" :key="i">{{ line }}</li>
        </ul>
      </div>

      <el-alert
        v-if="error"
        class="mt"
        type="error"
        :title="error"
        show-icon
        :closable="false"
      />

      <el-alert
        v-if="(lastInteraction || lastToolAgent) && !clarifying"
        class="mt"
        :type="interactionAlertType"
        :title="interactionAlertTitle"
        show-icon
        :closable="false"
      />

      <div v-if="failureDetailLines.length && !clarifying" class="stream-card fail-card">
        <div class="card-title">失败原因</div>
        <ul>
          <li v-for="(line, i) in failureDetailLines" :key="i">{{ line }}</li>
        </ul>
        <ul v-if="nextStepLines.length" class="next-steps">
          <li v-for="(s, i) in nextStepLines" :key="`n-${i}`">下一步：{{ s }}</li>
        </ul>
      </div>

      <div v-if="lastInteraction?.riskFacts?.length && !clarifying" class="stream-card warn-card">
        <div class="card-title">风险说明</div>
        <ul>
          <li v-for="(f, i) in lastInteraction.riskFacts" :key="i">
            <span class="risk-badge" :data-level="f.level">{{ f.level }}</span>
            {{ f.message }}
          </li>
        </ul>
      </div>

      <div v-if="handlerCodePreview && !clarifying" class="stream-card code-card">
        <div class="card-title">
          {{ hasWritableCandidate ? '候选事件代码' : '事件代码草稿（未形成可写入候选）' }}
        </div>
        <details :open="hasWritableCandidate">
          <summary>{{ hasWritableCandidate ? '展开/收起' : '仅供排查，不可验证写入' }}</summary>
          <pre>{{ handlerCodePreview }}</pre>
        </details>
      </div>

      <div v-if="lastInteraction?.scenarioNarration?.length && !clarifying" class="stream-card warn-card">
        <div class="card-title">
          {{ hasWritableCandidate ? '验证场景（请确认）' : '验证场景草稿（未形成可写入候选）' }}
        </div>
        <ul>
          <li v-for="(line, i) in lastInteraction.scenarioNarration" :key="i">{{ line }}</li>
        </ul>
      </div>

      <div
        v-if="(lastToolAgent?.verificationReport || lastInteraction?.verificationReport)?.results?.length"
        class="stream-card warn-card"
      >
        <div class="card-title">预览执行结果</div>
        <ul>
          <li
            v-for="(r, i) in (lastToolAgent?.verificationReport || lastInteraction?.verificationReport)?.results"
            :key="i"
          >
            {{ r.scenarioId }}：{{ r.ok ? '通过' : `失败 ${r.error || ''}` }}
            <span v-if="!r.ok && r.actual" class="actual-hint">实际：{{ formatActual(r.actual) }}</span>
          </li>
        </ul>
      </div>

      <div v-if="lastInteraction?.unsupported?.length" class="stream-card warn-card">
        <div class="card-title">不支持项</div>
        <ul>
          <li v-for="(u, i) in lastInteraction.unsupported" :key="i">{{ u.text }} — {{ u.reason }}</li>
        </ul>
      </div>

      <div v-if="lastResult?.warnings?.length" class="stream-card warn-card">
        <div class="card-title">警告</div>
        <ul>
          <li v-for="(w, i) in lastResult.warnings" :key="i">{{ w }}</li>
        </ul>
      </div>
    </div>

    <div class="composer">
      <el-input
        v-model="prompt"
        type="textarea"
        :rows="3"
        maxlength="2000"
        show-word-limit
        :placeholder="inputPlaceholder"
        :disabled="loading || clarifying"
        @keydown="onComposerKeydown"
      />
      <div class="composer-row">
        <div class="composer-left">
          <template v-if="effectiveMode === 'generate'">
            <input
              ref="fileInputRef"
              type="file"
              accept=".xlsx,.xls"
              class="file-input"
              @change="onFileChange"
            />
            <el-button size="small" @click="pickFile" :disabled="loading">选择 Excel</el-button>
            <span class="file-name">{{ file ? file.name : '未选择文件' }}</span>
            <el-button
              v-if="file"
              size="small"
              text
              type="danger"
              @click="clearFile"
              :disabled="loading"
            >清除</el-button>
          </template>
          <el-button
            size="small"
            text
            :disabled="loading || (!messages.length && !lastResult && !lastInteraction)"
            @click="onReset"
          >清空会话</el-button>
        </div>
        <el-button type="primary" :loading="loading" :disabled="clarifying" @click="onSubmit">
          {{ effectiveMode === 'generate' ? '生成表单' : '发送' }}
        </el-button>
      </div>
    </div>
  </div>
</template>


<script setup lang="ts">
import { computed, createVNode, getCurrentInstance, nextTick, reactive, ref, render as renderVNode, watch } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import {
  generateFormByAgent,
  refineFormByAgent,
  interactionFormByAgent,
  toolAgentFormByAgent,
  type AgentGenerateResponse,
  type AgentInteractionResponse,
  type AgentToolAgentResponse,
  type ClarificationAnswer,
  type ClarificationPayload,
  type EventConflict,
  type EventMergeMode,
  type EventResolution,
  type PendingPlanView,
} from '@/api/chat'
import { runInteractionScenariosOnPreview } from '@/utils/interactionRunner'
import { stampContainerCategories } from '@/components/form-designer/designer'

const props = defineProps<{
  getCurrentFormJson?: () => { widgetList: any[]; formConfig: Record<string, any> } | null
}>()

const emit = defineEmits<{
  (e: 'apply', formJson: AgentGenerateResponse['formJson']): void
  (e: 'AiError'): void
  (e: 'candidate-change', formJson: AgentGenerateResponse['formJson'] | null): void
  (e: 'write-state-change', payload: {
    canConfirmWrite: boolean
    status: 'empty' | 'pending' | 'applied' | 'failed'
  }): void
}>()

const appContext = getCurrentInstance()?.appContext ?? null

type ChatTurn = { role: 'user' | 'assistant'; content: string }
type AnswerDraft = { single: string; multi: string[]; text: string }

const mode = ref<'auto' | 'generate' | 'refine' | 'tool'>('tool')
const developerMode = ref(false)
const prompt = ref('')
const file = ref<File | null>(null)
const fileInputRef = ref<HTMLInputElement | null>(null)
const loading = ref(false)
const error = ref('')
const lastResult = ref<AgentGenerateResponse | null>(null)
const lastInteraction = ref<AgentInteractionResponse | null>(null)
const lastToolAgent = ref<AgentToolAgentResponse | null>(null)
const lastInteractionInstruction = ref('')
const interactionVerifiedPass = ref(false)
const repairRound = ref(0)
const autoPreviewRounds = ref(0)
const AUTO_PREVIEW_ROUNDS = 2
const attemptFingerprints = ref<string[]>([])
const codeAttempts = ref(0)
const replanAttempts = ref(0)
const messages = ref<ChatTurn[]>([])

const activeClarification = ref<ClarificationPayload | null>(null)
const activePendingPlan = ref<PendingPlanView | null>(null)
const sessionFormFingerprint = ref('')
const clarifyAnswers = reactive<Record<string, AnswerDraft>>({})
const conflictModes = reactive<Record<string, EventMergeMode>>({})
const activeConflicts = ref<EventConflict[]>([])

const clarifying = computed(
  () =>
    Boolean(activeClarification.value?.questions?.length) &&
    lastInteraction.value?.status === 'need_clarification',
)

const previewCount = computed(() => lastResult.value?.formJson?.widgetList?.length || 0)
const canApply = computed(
  () => Boolean(lastResult.value?.formJson) && !lastInteraction.value && !loading.value,
)

const conflictsResolved = computed(() => {
  if (!activeConflicts.value.length) return true
  return activeConflicts.value.every((c) => Boolean(conflictModes[conflictKey(c)]))
})

const canApplyToolAgent = computed(() => {
  if (!lastToolAgent.value?.formJsonCandidate?.widgetList?.length) return false
  if (loading.value) return false
  if (interactionVerifiedPass.value) return true
  return developerMode.value
})

const canApplyInteraction = computed(
  () =>
    Boolean(lastInteraction.value?.status === 'generated' || lastInteraction.value?.status === 'applied') &&
    interactionVerifiedPass.value &&
    conflictsResolved.value &&
    !loading.value &&
    !clarifying.value,
)

const canVerifyCurrent = computed(() => {
  if (loading.value || clarifying.value) return false
  if (lastToolAgent.value?.formJsonCandidate?.widgetList?.length) {
    return Boolean(lastToolAgent.value.scenarios?.length || lastToolAgent.value.handlers?.length)
  }
  return (
    lastInteraction.value?.status === 'generated' &&
    Boolean(lastInteraction.value?.formJsonCandidate) &&
    conflictsResolved.value
  )
})

const canContinueToolAgent = computed(() => {
  const ta = lastToolAgent.value
  if (!ta?.formJsonCandidate?.widgetList?.length) return false
  if (loading.value || interactionVerifiedPass.value) return false
  // 步数用尽 / 失败 / 预览未过 / JSON 解析错误后均可再开一轮
  return (
    ta.status === 'step_budget_exhausted' ||
    ta.status === 'generated' ||
    ta.status === 'failed' ||
    ta.status === 'error' ||
    Boolean(ta.verificationReport || ta.previewReport)
  )
})
const canRepairInteraction = computed(
  () =>
    Boolean(lastInteraction.value?.status === 'generated') &&
    Boolean(lastInteraction.value?.verificationReport) &&
    !interactionVerifiedPass.value &&
    repairRound.value < 2 &&
    !loading.value &&
    !repairExhausted.value,
)

const repairExhausted = computed(() => {
  if (repairRound.value >= 2) return true
  const d = lastInteraction.value?.repairDecision
  if (!d) return false
  return Boolean(d.budgetExhausted || d.duplicate || d.route === 'blocked')
})

const hasWritableCandidate = computed(
  () =>
    Boolean(lastToolAgent.value?.formJsonCandidate?.widgetList?.length) ||
    (lastInteraction.value?.status === 'generated' &&
      Boolean(lastInteraction.value?.formJsonCandidate?.widgetList?.length)),
)

const verifyDisabledReason = computed(() => {
  if (clarifying.value) return ''
  if (lastToolAgent.value) {
    if (canVerifyCurrent.value) return ''
    if (!lastToolAgent.value.formJsonCandidate) return 'Tool-Agent 未形成候选'
    if (!lastToolAgent.value.scenarios?.length && !lastToolAgent.value.handlers?.length) {
      return '候选缺少场景或事件，仍可查看 diff'
    }
    return ''
  }
  if (!lastInteraction.value) return ''
  if (hasWritableCandidate.value && conflictsResolved.value) return ''
  if (lastInteraction.value.status === 'error' || lastInteraction.value.status === 'failed') {
    return '生成未形成可预览候选，请先查看失败原因或改描述重发'
  }
  if (lastInteraction.value.status === 'generated' && !lastInteraction.value.formJsonCandidate) {
    return '有事件草稿但缺少表单候选，无法预览验证'
  }
  if (!conflictsResolved.value) return '请先为事件冲突选择合并方式'
  return ''
})

const toolDiffLines = computed(() => {
  const diff = lastToolAgent.value?.diff
  if (!diff) return [] as string[]
  const lines: string[] = []
  for (const s of diff.structure || []) lines.push(`结构：${s}`)
  for (const e of diff.events || []) {
    lines.push(`事件：${e.target}.${e.eventKey} (${e.mode || 'overwrite'})`)
    if (e.before) lines.push(`旧代码：${String(e.before).slice(0, 180)}`)
    if (e.after) lines.push(`新代码：${String(e.after).slice(0, 180)}`)
  }
  return lines
})

const failureDetailLines = computed(() => {
  if (lastToolAgent.value) {
    const ta = lastToolAgent.value
    const lines: string[] = []
    if (ta.error) lines.push(ta.error)
    for (const issue of ta.issues || []) lines.push(`${issue.path}: ${issue.message}`)
    if (
      (ta.status === 'failed' || ta.status === 'error' || ta.status === 'step_budget_exhausted') &&
      !lines.length
    ) {
      lines.push(ta.summary || ta.status)
    }
    return lines
  }
  const li = lastInteraction.value
  if (!li) return [] as string[]
  const lines: string[] = []
  if (li.error) lines.push(li.error)
  for (const issue of li.issues || []) {
    lines.push(`${issue.path}: ${issue.message}`)
  }
  for (const f of li.planCritic?.findings || []) {
    lines.push(`[plan] ${f.code || ''} ${f.message}`.trim())
  }
  for (const f of li.scenarioCritic?.findings || []) {
    lines.push(`[scenario] ${f.code || ''} ${f.message}`.trim())
  }
  if (
    (li.status === 'generated' || li.status === 'applied') &&
    !li.formJsonCandidate?.widgetList?.length &&
    !lines.length
  ) {
    lines.push('响应缺少 formJsonCandidate，未形成可写入候选')
  }
  if (li.status === 'error' || li.status === 'failed' || lines.length) return lines
  return [] as string[]
})

const nextStepLines = computed(() => {
  if (lastToolAgent.value?.nextSteps?.length) return lastToolAgent.value.nextSteps
  const fromApi = lastInteraction.value?.nextSteps || lastInteraction.value?.repairDecision?.nextSteps
  if (fromApi?.length) return fromApi
  if (repairExhausted.value) {
    return ['改描述后重新发送', '或先手动建好目标控件再只写事件']
  }
  if (failureDetailLines.value.length && !hasWritableCandidate.value) {
    return ['根据失败原因改描述重发', '或回答澄清问题（若出现）']
  }
  return [] as string[]
})

const interactionAlertType = computed(() => {
  if (lastToolAgent.value) {
    const s = lastToolAgent.value.status
    if (s === 'applied') return 'success'
    if (s === 'generated' && hasWritableCandidate.value) return 'success'
    if (s === 'need_clarification' || s === 'step_budget_exhausted') return 'warning'
    if (s === 'failed' || s === 'error') return 'error'
    return 'info'
  }
  const s = lastInteraction.value?.status
  if (s === 'applied') return 'success'
  if (s === 'generated' && hasWritableCandidate.value) return 'success'
  if (s === 'generated' && !hasWritableCandidate.value) return 'error'
  if (s === 'need_clarification' || s === 'plan_expired' || s === 'cancelled') return 'warning'
  if (s === 'unsupported' || s === 'failed' || s === 'error') return 'error'
  return 'info'
})

const interactionAlertTitle = computed(() => {
  if (lastToolAgent.value) {
    const s = lastToolAgent.value
    if (s.status === 'error' || s.status === 'failed') return s.error || s.summary || s.status
    return s.summary || s.status
  }
  const s = lastInteraction.value
  if (!s) return ''
  const risk = s.riskLevel ? ` [${s.riskLevel}]` : ''
  if (s.status === 'error' || s.status === 'failed') {
    return `${s.error || s.summary || s.status}${risk}`
  }
  if (s.status === 'generated' && !s.formJsonCandidate?.widgetList?.length) {
    return `未形成可写入候选${risk}：${s.error || s.summary || '缺少 formJsonCandidate'}`
  }
  return `${s.summary || s.status}${risk}`
})

function formatActual(actual: Record<string, unknown>) {
  try {
    return JSON.stringify(actual)
  } catch {
    return String(actual)
  }
}

const handlerCodePreview = computed(() => {
  const handlers = lastToolAgent.value?.handlers || lastInteraction.value?.output?.handlers
  if (!handlers?.length) return ''
  return handlers
    .map((h) => `// ${h.target}.${h.eventKey}\n${h.code}`)
    .join('\n\n')
})

const canvasWidgetCount = computed(() => {
  const json = props.getCurrentFormJson?.()
  return Array.isArray(json?.widgetList) ? json!.widgetList.length : 0
})

const effectiveMode = computed<'generate' | 'refine' | 'tool'>(() => {
  if (mode.value === 'generate') return 'generate'
  if (mode.value === 'tool') return 'tool'
  if (mode.value === 'refine') return 'refine'
  // auto：有画布默认走 Tool-Agent；无画布整表生成
  return canvasWidgetCount.value > 0 ? 'tool' : 'generate'
})

const resolvedModeLabel = computed(() => {
  if (effectiveMode.value === 'tool') return '当前：Tool Agent（工具循环）'
  if (effectiveMode.value === 'refine') return '当前：经典交互（一次生成/修2轮）'
  return '当前：整表生成'
})

const inputPlaceholder = computed(() =>
  clarifying.value
    ? '请先完成上方澄清问题，或点「取消」'
    : effectiveMode.value === 'tool'
      ? '例如：每个 tab 内 radio 求和写入该 tab 的 number 总分'
      : effectiveMode.value === 'refine'
        ? '例如：把备注改成多行；或每个 tab 加下一页并校验；或数量×单价算金额'
        : '例如：生成老年人认知评估表，包含时间定向、人物定向等评分题',
)

const candidateFormJson = computed(() => {
  if (lastToolAgent.value?.formJsonCandidate?.widgetList) return lastToolAgent.value.formJsonCandidate
  if (lastInteraction.value?.formJsonCandidate?.widgetList) return lastInteraction.value.formJsonCandidate
  if (lastResult.value?.formJson?.widgetList) return lastResult.value.formJson
  return null
})

const canConfirmWrite = computed(
  () =>
    (canApply.value || canApplyInteraction.value || canApplyToolAgent.value) &&
    !loading.value &&
    !clarifying.value,
)

const previewWriteStatus = computed<'empty' | 'pending' | 'applied' | 'failed'>(() => {
  if (lastToolAgent.value?.status === 'applied' || lastInteraction.value?.status === 'applied') {
    return 'applied'
  }
  if (candidateFormJson.value?.widgetList?.length) return 'pending'
  const st = lastToolAgent.value?.status || lastInteraction.value?.status
  if (st === 'error' || st === 'failed' || st === 'step_budget_exhausted') return 'failed'
  if (
    (lastToolAgent.value || lastInteraction.value?.status === 'generated') &&
    !candidateFormJson.value?.widgetList?.length
  ) {
    return 'failed'
  }
  return 'empty'
})

const changeSummaryLines = computed(() => {
  const lines: string[] = []
  if (lastResult.value?.summary) lines.push(lastResult.value.summary)
  if (lastToolAgent.value?.summary) {
    lines.push(lastToolAgent.value.summary)
    lines.push(`步数：${lastToolAgent.value.stepsUsed}/${lastToolAgent.value.maxSteps}`)
  }
  if (lastInteraction.value?.summary && lastInteraction.value.status !== 'need_clarification') {
    lines.push(lastInteraction.value.summary)
  }
  const handlers = lastToolAgent.value?.handlers || lastInteraction.value?.output?.handlers
  if (handlers?.length) {
    lines.push(`事件：${handlers.map((h) => `${h.target}.${h.eventKey}`).join('，')}`)
  }
  const n = candidateFormJson.value?.widgetList?.length
  if (n) lines.push(`候选控件约 ${n} 个（顶层）`)
  if (developerMode.value && lastToolAgent.value && !interactionVerifiedPass.value) {
    lines.push('开发者模式：预览未通过也可强警告写入')
  }
  return lines
})

const emptyExamples = [
  { id: 'gen', title: '整表生成', text: '生成一张采购申请单：申请人、部门、明细表格、合计金额', mode: 'generate' as const },
  { id: 'interact', title: '加交互', text: '数量×单价算金额，并校验数量必填', mode: 'refine' as const },
  { id: 'excel', title: '从 Excel', text: '请上传 Excel 后生成表单', mode: 'generate' as const },
]

function applyEmptyExample(ex: (typeof emptyExamples)[number]) {
  mode.value = ex.mode === 'generate' ? 'generate' : 'auto'
  if (ex.id === 'excel') {
    mode.value = 'generate'
    prompt.value = ''
    pickFile()
    return
  }
  prompt.value = ex.text
}

function onComposerKeydown(ev: KeyboardEvent) {
  if (ev.key !== 'Enter' || ev.shiftKey) return
  if (ev.isComposing) return
  ev.preventDefault()
  if (!loading.value && !clarifying.value) onSubmit()
}

function syncWriteState() {
  emit('candidate-change', candidateFormJson.value)
  emit('write-state-change', {
    canConfirmWrite: canConfirmWrite.value,
    status: previewWriteStatus.value,
  })
}

watch([candidateFormJson, canConfirmWrite, previewWriteStatus, loading, clarifying], () => {
  syncWriteState()
}, { immediate: true })

async function confirmWrite() {
  if (canApplyToolAgent.value) {
    await onApplyToolAgent()
    syncWriteState()
    return
  }
  if (canApplyInteraction.value) {
    await onApplyInteraction()
    syncWriteState()
    return
  }
  if (!canApply.value) return
  try {
    await ElMessageBox.confirm(
      '将以候选表单整表覆盖写入设计器。此操作会替换当前画布内容，是否继续？',
      '确认写入画布',
      { type: 'warning', confirmButtonText: '确认写入', cancelButtonText: '取消' },
    )
  } catch {
    return
  }
  onApply()
  syncWriteState()
}

defineExpose({
  confirmWrite,
  canConfirmWrite,
  candidateFormJson,
  hasUnappliedCandidate: computed(() => previewWriteStatus.value === 'pending'),
})

function conflictKey(c: { target: string; eventKey: string }) {
  return `${c.target}::${c.eventKey}`
}

function mergeModeLabel(m: EventMergeMode) {
  if (m === 'prepend') return '前置合并'
  if (m === 'append') return '后置合并'
  if (m === 'overwrite') return '覆盖'
  return '取消该项'
}

function initClarifyAnswers(payload: ClarificationPayload) {
  for (const key of Object.keys(clarifyAnswers)) delete clarifyAnswers[key]
  for (const q of payload.questions) {
    const def = q.defaultOptionIds?.[0] || q.recommendedOptionIds?.[0] || ''
    clarifyAnswers[q.id] = {
      single: q.type === 'single_choice' || q.type === 'confirm' ? def : '',
      multi: q.type === 'multiple_choice' ? [...(q.defaultOptionIds || [])] : [],
      text: '',
    }
  }
}

function initConflictModes(conflicts: EventConflict[]) {
  for (const key of Object.keys(conflictModes)) delete conflictModes[key]
  activeConflicts.value = conflicts
  for (const c of conflicts) {
    const preferred =
      c.suggestedModes.find((m) => m === 'append') ||
      c.suggestedModes.find((m) => m === 'overwrite') ||
      c.suggestedModes[0]
    if (preferred) conflictModes[conflictKey(c)] = preferred
  }
}

function buildEventResolutions(): EventResolution[] {
  return activeConflicts.value.map((c) => ({
    target: c.target,
    eventKey: c.eventKey,
    mode: conflictModes[conflictKey(c)] || 'cancel',
  }))
}

function clearClarificationState() {
  activeClarification.value = null
  activePendingPlan.value = null
  sessionFormFingerprint.value = ''
  for (const key of Object.keys(clarifyAnswers)) delete clarifyAnswers[key]
}

function applyInteractionResponse(data: AgentInteractionResponse, instruction?: string) {
  lastInteraction.value = data
  if (instruction) lastInteractionInstruction.value = instruction
  lastResult.value = null
  sessionFormFingerprint.value = data.formFingerprint || ''

  if (data.status === 'need_clarification' && data.clarification?.questions?.length) {
    activeClarification.value = data.clarification
    activePendingPlan.value = data.pendingPlan || null
    initClarifyAnswers(data.clarification)
    activeConflicts.value = []
    for (const key of Object.keys(conflictModes)) delete conflictModes[key]
    interactionVerifiedPass.value = false
    return
  }

  clearClarificationState()
  if (data.status === 'generated') {
    initConflictModes(data.eventConflicts || [])
    interactionVerifiedPass.value = false
  } else {
    activeConflicts.value = []
    for (const key of Object.keys(conflictModes)) delete conflictModes[key]
  }
}

function pickFile() {
  fileInputRef.value?.click()
}

function onFileChange(ev: Event) {
  const input = ev.target as HTMLInputElement
  file.value = input.files?.[0] || null
}

function clearFile() {
  file.value = null
  if (fileInputRef.value) fileInputRef.value.value = ''
}

function onReset() {
  messages.value = []
  lastResult.value = null
  lastInteraction.value = null
  lastToolAgent.value = null
  lastInteractionInstruction.value = ''
  interactionVerifiedPass.value = false
  repairRound.value = 0
  attemptFingerprints.value = []
  codeAttempts.value = 0
  replanAttempts.value = 0
  error.value = ''
  prompt.value = ''
  clearClarificationState()
  activeConflicts.value = []
  for (const key of Object.keys(conflictModes)) delete conflictModes[key]
  clearFile()
}

function buildClarifyAnswersPayload(): ClarificationAnswer[] {
  const qs = activeClarification.value?.questions || []
  return qs.map((q) => {
    const draft = clarifyAnswers[q.id] || { single: '', multi: [], text: '' }
    if (q.type === 'confirm') {
      const id = draft.single
      return {
        questionId: q.id,
        optionIds: id ? [id] : [],
        confirmed: id === 'yes' ? true : id === 'no' ? false : undefined,
      }
    }
    if (q.type === 'single_choice') {
      return { questionId: q.id, optionIds: draft.single ? [draft.single] : [], text: draft.text || undefined }
    }
    if (q.type === 'multiple_choice') {
      return { questionId: q.id, optionIds: [...draft.multi], text: draft.text || undefined }
    }
    return { questionId: q.id, text: draft.text }
  })
}

async function onClarifyContinue() {
  const plan = activePendingPlan.value
  const clarification = activeClarification.value
  if (!plan || !clarification) return
  const current = props.getCurrentFormJson?.()
  if (!current) return

  for (const q of clarification.questions) {
    if (!q.required) continue
    const draft = clarifyAnswers[q.id]
    if (q.type === 'text' && !draft?.text?.trim()) {
      error.value = `请回答：${q.prompt}`
      return
    }
    if ((q.type === 'single_choice' || q.type === 'confirm') && !draft?.single) {
      error.value = `请选择：${q.prompt}`
      return
    }
    if (q.type === 'multiple_choice' && !(draft?.multi?.length)) {
      error.value = `请选择：${q.prompt}`
      return
    }
  }

  loading.value = true
  error.value = ''
  try {
    const data = await interactionFormByAgent({
      action: 'clarify',
      currentFormJson: current,
      pendingPlanId: plan.id,
      formFingerprint: sessionFormFingerprint.value || plan.formFingerprint,
      answers: buildClarifyAnswersPayload(),
      messages: messages.value.slice(-20),
    })
    messages.value.push({ role: 'user', content: '（已提交澄清答案）' })
    messages.value.push({ role: 'assistant', content: data.summary || data.status })
    applyInteractionResponse(data)

    if (data.status === 'plan_expired') {
      ElMessage.warning('画布或计划已变化，请重新描述')
      clearClarificationState()
    } else if (data.status === 'cancelled') {
      ElMessage.info('已取消，画布未变更')
      clearClarificationState()
    } else if (data.status === 'need_clarification') {
      ElMessage.info('仍需进一步确认')
    } else if (data.status === 'generated') {
      ElMessage.success('已生成交互方案，请处理冲突（如有）并验证')
    } else if (data.status === 'unsupported') {
      ElMessage.warning('高风险动作已拒绝')
    }
  } catch (e: any) {
    error.value = e?.message || '提交澄清失败'
    emit('AiError')
  } finally {
    loading.value = false
  }
}

function onClarifyResetAnswers() {
  if (activeClarification.value) initClarifyAnswers(activeClarification.value)
  error.value = ''
}

function onClarifyCancel() {
  clearClarificationState()
  if (lastInteraction.value) {
    lastInteraction.value = {
      ...lastInteraction.value,
      status: 'cancelled',
      summary: '已取消澄清，画布未变更',
    }
  }
  ElMessage.info('已取消，画布未变更')
}

async function onConflictModeChange() {
  interactionVerifiedPass.value = false
  if (!lastInteraction.value?.output) return
  const current = props.getCurrentFormJson?.()
  if (!current || !conflictsResolved.value) return
  // 切换合并模式后重建候选
  loading.value = true
  try {
    const data = await interactionFormByAgent({
      action: 'preview',
      currentFormJson: current,
      output: lastInteraction.value.output,
      eventResolutions: buildEventResolutions(),
    })
    if (data.formJsonCandidate) {
      lastInteraction.value = {
        ...lastInteraction.value,
        formJsonCandidate: data.formJsonCandidate,
        eventConflicts: data.eventConflicts || lastInteraction.value.eventConflicts,
        warnings: data.warnings,
        summary: lastInteraction.value.summary,
        status: 'generated',
        verificationReport: undefined,
      }
    }
  } catch (e: any) {
    error.value = e?.message || '重建预览失败'
  } finally {
    loading.value = false
  }
}

async function onSubmit() {
  error.value = ''
  const text = prompt.value.trim()
  if (effectiveMode.value === 'generate') {
    if (!file.value && !text) {
      error.value = '请输入需求描述，或上传 Excel'
      return
    }
    await runGenerate(text)
    return
  }
  if (!text) {
    error.value = '请输入指令'
    return
  }
  if (effectiveMode.value === 'tool') {
    if (looksLikeStructureOnly(text)) {
      await runRefine(text)
      return
    }
    await runToolAgent(text)
    return
  }
  await runInteraction(text)
}

function looksLikeStructureOnly(text: string) {
  if (/点击|校验|显示|隐藏|求和|计算|联动|事件|失焦|禁用|启用|挂载|清空|写入|更新|onchange|公式|总分|金额/.test(text)) {
    return false
  }
  return /改成|改为|改标签|加一个|新增|删除|多行|单行|选项|布局|列宽|标题/.test(text)
}

async function onVerifyCurrent() {
  if (lastToolAgent.value) {
    await onVerifyToolAgent()
    return
  }
  await onVerifyInteraction()
}

async function runToolAgent(text: string) {
  const current = props.getCurrentFormJson?.()
  if (!current?.widgetList?.length) {
    error.value = '当前画布无表单，请先生成/拖拽控件，或切换到「整表生成」'
    return
  }
  loading.value = true
  clearClarificationState()
  lastInteraction.value = null
  lastToolAgent.value = null
  interactionVerifiedPass.value = false
  autoPreviewRounds.value = 0
  activeConflicts.value = []
  try {
    const history = messages.value.slice(-20)
    const data = await toolAgentFormByAgent({
      action: 'run',
      instruction: text,
      currentFormJson: current,
      messages: history,
    })
    lastToolAgent.value = data
    lastInteractionInstruction.value = text
    lastResult.value = null
    messages.value.push({ role: 'user', content: text })
    const q =
      Array.isArray(data.questions) && data.questions.length
        ? `\n追问：\n- ${data.questions.join('\n- ')}`
        : ''
    messages.value.push({
      role: 'assistant',
      content: `${data.summary || data.status}${q}\n（核对 diff → 预览验证 → 确认写入）`,
    })
    prompt.value = ''
    if (data.status === 'need_clarification') {
      ElMessage.info('需要澄清，请改描述后重试或补充细节')
    } else if (data.status === 'generated' || data.status === 'step_budget_exhausted') {
      ElMessage.info(data.status === 'step_budget_exhausted' ? '步数用尽，先做真实预览' : '候选已生成，正在做真实预览')
      await autoPreviewLoop()
    } else {
      ElMessage.warning(data.error || data.summary || 'Tool-Agent 未完成')
    }
  } catch (e: any) {
    error.value = e?.message || 'Tool-Agent 失败'
    emit('AiError')
  } finally {
    loading.value = false
  }
}

async function onContinueToolAgent() {
  if (!lastToolAgent.value?.formJsonCandidate) return
  const current = props.getCurrentFormJson?.()
  if (!current) return
  loading.value = true
  try {
    const prev = lastToolAgent.value
    const budgetExhausted =
      prev.status === 'step_budget_exhausted' ||
      (prev.stepsUsed || 0) >= (prev.maxSteps || 15)
    const data = await toolAgentFormByAgent({
      action: 'continue',
      instruction:
        lastInteractionInstruction.value ||
        (prev.verificationReport && !prev.verificationReport.pass
          ? '根据预览错误继续修复候选'
          : '继续完成用户目标，补全未完成的事件与场景'),
      currentFormJson: current,
      formJsonCandidate: prev.formJsonCandidate,
      handlers: prev.handlers,
      scenarios: prev.scenarios,
      // 保留轨迹供模型参考，但步数预算重新从 0 起算
      toolTraces: prev.toolTraces,
      stepsUsed: budgetExhausted ? 0 : prev.stepsUsed || 0,
      maxSteps: prev.maxSteps || 15,
      verificationReport: prev.verificationReport || prev.previewReport,
      messages: messages.value.slice(-20),
    })
    lastToolAgent.value = {
      ...prev,
      ...data,
      formJsonCandidate: data.formJsonCandidate || prev.formJsonCandidate,
      handlers: data.handlers?.length ? data.handlers : prev.handlers,
      scenarios: data.scenarios?.length ? data.scenarios : prev.scenarios,
      // 累计展示：本轮 traces 接在历史后（服务端已含历史+新步时可直接用）
      toolTraces: data.toolTraces?.length ? data.toolTraces : prev.toolTraces,
      verificationReport: undefined,
    }
    interactionVerifiedPass.value = false
    messages.value.push({
      role: 'assistant',
      content:
        (budgetExhausted ? '已重新分配步数预算并继续修补。' : '') +
        (data.summary || '已继续修补'),
    })
    ElMessage.info('已继续修补，请重新预览验证')
  } catch (e: any) {
    error.value = e?.message || '继续修补失败'
    emit('AiError')
  } finally {
    loading.value = false
  }
}

function coercePreviewAct(step: any): Record<string, unknown> | null {
  if (!step || typeof step !== 'object') return null
  if ('input' in step || 'select' in step || 'click' in step || 'clear' in step || 'switchTab' in step || 'mount' in step) {
    return step
  }
  const type = String(step.type || '').toLowerCase()
  const field = String(step.field || step.target || '')
  if ((type === 'click' || type === 'button') && field) return { click: field }
  if (type === 'input' && field) return { input: field, value: step.value }
  if ((type === 'select' || type === 'change') && field) return { select: field, value: step.value }
  if (type === 'switchtab' || type === 'tab') return { switchTab: step.value ?? step.field }
  if (type === 'clear' && field) return { clear: field }
  if (type === 'mount') return { mount: true }
  return null
}

function coercePreviewAssert(item: any): Record<string, unknown> | null {
  if (!item || typeof item !== 'object') return null
  if (item.value === 'today' || item.text === 'today') return null
  const type = String(item.type || '')
  if (type === 'tabIndex' || type === 'activeTab') return { activeTab: item.value ?? item.activeTab }
  if (type === 'message' || type === 'noMessage') return null
  if ('field' in item && ('value' in item || 'text' in item || 'hidden' in item || 'disabled' in item || 'required' in item)) {
    return item
  }
  if ('activeTab' in item) return item
  return null
}

async function autoPreviewLoop() {
  const status = lastToolAgent.value?.status
  if (status !== 'generated' && status !== 'step_budget_exhausted') return
  await onVerifyToolAgent()
  while (!interactionVerifiedPass.value && autoPreviewRounds.value < AUTO_PREVIEW_ROUNDS) {
    if (!lastToolAgent.value?.formJsonCandidate?.widgetList?.length) break
    autoPreviewRounds.value += 1
    await onContinueToolAgent()
    await onVerifyToolAgent()
  }
}

function normalizeToolScenarios(
  scenarios: NonNullable<AgentToolAgentResponse['scenarios']> | undefined,
): NonNullable<AgentInteractionResponse['output']>['scenarios'] {
  const out: NonNullable<AgentInteractionResponse['output']>['scenarios'] = []
  for (const raw of scenarios || []) {
    const sc = raw as any
    if (!sc || typeof sc !== 'object') continue
    const id = String(sc.id || sc.name || `sc_${out.length + 1}`)
    const title = String(sc.title || sc.name || id)
    const assert = (Array.isArray(sc.assert) ? sc.assert : [])
      .map(coercePreviewAssert)
      .filter(Boolean)
    if (!assert.length) continue
    const rawActs = Array.isArray(sc.act) ? sc.act : Array.isArray(sc.steps) ? sc.steps : sc.act ? [sc.act] : []
    const act = rawActs
      .map((st: any) => {
        if (st?.setFieldValue?.field != null) {
          return { input: String(st.setFieldValue.field), value: st.setFieldValue.value }
        }
        if (st?.select?.field != null) {
          return { select: String(st.select.field), value: st.select.value }
        }
        return coercePreviewAct(st)
      })
      .filter(Boolean)
    const values =
      sc.arrange?.values ||
      Object.fromEntries(
        (act as any[])
          .filter((a) => a && (a.input || a.select))
          .map((a) => [a.input || a.select, a.value]),
      )
    out.push({
      id,
      title,
      handlerRefs: Array.isArray(sc.handlerRefs) && sc.handlerRefs.length ? sc.handlerRefs : ['form'],
      arrange: { values },
      act: act as any,
      assert: assert as any,
    })
  }
  return out
}

async function onVerifyToolAgent() {
  if (!lastToolAgent.value?.formJsonCandidate) return
  loading.value = true
  try {
    const scenarios = normalizeToolScenarios(lastToolAgent.value.scenarios)
    if (!scenarios.length) {
      interactionVerifiedPass.value = false
      lastToolAgent.value = {
        ...lastToolAgent.value,
        verificationReport: {
          runner: 'designer-preview',
          results: [{ scenarioId: 'missing', ok: false, error: '没有可执行的验证场景' }],
          pass: false,
          errors: ['没有可执行的验证场景'],
        },
        summary: `${lastToolAgent.value.summary}（没有可执行场景，禁止写入）`,
      }
      ElMessage.warning('没有可执行的验证场景，不能写入')
      return
    }
    const report = await mountPreviewAndRun({
      formJson: lastToolAgent.value.formJsonCandidate,
      scenarios,
      handlers: lastToolAgent.value.handlers,
    })
    lastToolAgent.value = {
      ...lastToolAgent.value,
      scenarios: scenarios as any,
      verificationReport: report,
      summary: report.pass
        ? `${lastToolAgent.value.summary}（预览验证通过）`
        : `${lastToolAgent.value.summary}（预览验证未通过）`,
    }
    interactionVerifiedPass.value = report.pass
    if (report.pass) {
      ElMessage.success('预览验证通过，可确认写入画布')
    } else {
      ElMessage.warning('预览未通过，可点「继续修补」或开启开发者模式强警告写入')
    }
  } catch (e: any) {
    interactionVerifiedPass.value = false
    error.value = e?.message || '预览验证失败'
    emit('AiError')
  } finally {
    loading.value = false
  }
}

async function onApplyToolAgent() {
  if (!lastToolAgent.value?.formJsonCandidate) return
  const previewPass = Boolean(interactionVerifiedPass.value)
  if (!previewPass && !developerMode.value) {
    error.value = '预览未通过，默认禁止写入；可开启开发者模式后强警告写入'
    return
  }
  const current = props.getCurrentFormJson?.()
  if (!current) return
  try {
    await ElMessageBox.confirm(
      previewPass
        ? '将把 Tool-Agent 候选写入设计器画布。是否继续？'
        : '预览未通过。开发者模式将强警告写入，可能破坏表单行为。是否仍要写入？',
      previewPass ? '确认写入画布' : '强警告写入',
      {
        type: previewPass ? 'warning' : 'error',
        confirmButtonText: previewPass ? '确认写入' : '仍要写入',
        cancelButtonText: '取消',
      },
    )
  } catch {
    return
  }
  loading.value = true
  try {
    const data = await toolAgentFormByAgent({
      action: 'apply',
      currentFormJson: current,
      formJsonCandidate: lastToolAgent.value.formJsonCandidate,
      handlers: lastToolAgent.value.handlers,
      scenarios: lastToolAgent.value.scenarios,
      toolTraces: lastToolAgent.value.toolTraces,
      stepsUsed: lastToolAgent.value.stepsUsed,
      userConfirmed: true,
      previewPass,
      forceWriteDespitePreview: !previewPass && developerMode.value,
      verificationReport: lastToolAgent.value.verificationReport,
    })
    lastToolAgent.value = { ...lastToolAgent.value, ...data }
    if (data.status === 'applied' && data.applied && data.formJson) {
      emit('apply', data.formJson)
      ElMessage.success(data.summary || '已写入画布')
      interactionVerifiedPass.value = false
    } else {
      ElMessage.warning(data.summary || '写入被拒绝')
    }
  } catch (e: any) {
    error.value = e?.message || '写入失败'
    emit('AiError')
  } finally {
    loading.value = false
  }
}

async function runInteraction(text: string) {
  const current = props.getCurrentFormJson?.()
  if (!current?.widgetList?.length) {
    error.value = '当前画布无表单，请先生成/拖拽控件，或切换到「整表生成」'
    return
  }
  loading.value = true
  clearClarificationState()
  lastInteraction.value = null
  lastToolAgent.value = null
  interactionVerifiedPass.value = false
  repairRound.value = 0
  attemptFingerprints.value = []
  codeAttempts.value = 0
  replanAttempts.value = 0
  activeConflicts.value = []
  try {
    const history = messages.value.slice(-20)
    const data = await interactionFormByAgent({
      action: 'generate',
      instruction: text,
      currentFormJson: current,
      messages: history,
    })

    if (data.status === 'route_refine') {
      messages.value.push({ role: 'user', content: text })
      messages.value.push({ role: 'assistant', content: '判定为纯结构优化，改走 /refine…' })
      prompt.value = ''
      loading.value = false
      await runRefine(text)
      return
    }

    applyInteractionResponse(data, text)
    messages.value.push({ role: 'user', content: text })
    const q =
      Array.isArray(data.questions) && data.questions.length
        ? `\n追问：\n- ${data.questions.join('\n- ')}`
        : ''
    const nextHint =
      data.status === 'generated'
        ? '\n（请核对场景 →「在预览中验证」→「确认写入画布」）'
        : data.status === 'need_clarification'
          ? '\n（请在下方澄清面板作答）'
          : ''
    messages.value.push({
      role: 'assistant',
      content: `${data.summary || data.status}${q}${nextHint}`,
    })
    prompt.value = ''
    if (data.status === 'need_clarification') {
      ElMessage.info('请完成澄清后再继续')
    } else if (data.status === 'unsupported') {
      ElMessage.warning('需求超出纯前端范围或被风险策略拒绝，未写入')
    } else if (data.status === 'generated') {
      ElMessage.success(
        activeConflicts.value.length
          ? '已生成方案，请先处理事件冲突再验证'
          : '已生成交互方案，请验证后写入',
      )
    } else if (data.status === 'error') {
      ElMessage.error(data.error || data.summary || '交互生成失败')
    }
  } catch (e: any) {
    error.value = e?.message || '交互生成失败'
    emit('AiError')
  } finally {
    loading.value = false
  }
}

async function mountPreviewAndRun(opts?: {
  formJson?: AgentGenerateResponse['formJson']
  scenarios?: NonNullable<AgentInteractionResponse['output']>['scenarios']
  handlers?: NonNullable<AgentInteractionResponse['output']>['handlers']
}) {
  const formJson =
    opts?.formJson ||
    lastToolAgent.value?.formJsonCandidate ||
    lastInteraction.value?.formJsonCandidate
  const scenarios =
    opts?.scenarios ||
    lastToolAgent.value?.scenarios ||
    lastInteraction.value?.output?.scenarios
  const handlers =
    opts?.handlers ||
    lastToolAgent.value?.handlers ||
    lastInteraction.value?.output?.handlers
  if (!formJson || !scenarios?.length) {
    throw new Error('缺少候选表单或验证场景')
  }
  const previewFormJson = JSON.parse(JSON.stringify(formJson))
  stampContainerCategories(previewFormJson.widgetList)
  const VFormRender = (await import('@/components/form-render/index')).default
  const host = document.createElement('div')
  host.style.cssText =
    'position:fixed;left:-9999px;top:0;width:800px;height:600px;opacity:0;pointer-events:none;'
  document.body.appendChild(host)
  try {
    const vnode = createVNode(VFormRender, {
      formJson: previewFormJson,
      previewState: true,
    })
    vnode.appContext = appContext
    renderVNode(vnode, host)
    await nextTick()
    await new Promise((r) => setTimeout(r, 350))
    const formRef: any = vnode.component?.proxy
    if (!formRef) throw new Error('预览 VFormRender 未就绪')

    const report = await runInteractionScenariosOnPreview({
      formRef,
      formJson,
      scenarios: scenarios as any,
      handlers,
      runner: 'designer-preview',
    })
    return report
  } finally {
    try {
      renderVNode(null, host)
    } catch {
      /* ignore */
    }
    host.remove()
  }
}

async function onVerifyInteraction() {
  if (!lastInteraction.value?.formJsonCandidate) return
  if (!conflictsResolved.value) {
    error.value = '请先为事件冲突选择合并方式'
    return
  }
  loading.value = true
  try {
    // 确保候选与当前决议一致
    if (activeConflicts.value.length) {
      const current = props.getCurrentFormJson?.()
      if (current && lastInteraction.value.output) {
        const preview = await interactionFormByAgent({
          action: 'preview',
          currentFormJson: current,
          output: lastInteraction.value.output,
          eventResolutions: buildEventResolutions(),
        })
        if (preview.formJsonCandidate) {
          lastInteraction.value = {
            ...lastInteraction.value,
            formJsonCandidate: preview.formJsonCandidate,
          }
        }
      }
    }
    const report = await mountPreviewAndRun()
    lastInteraction.value = {
      ...lastInteraction.value,
      verificationReport: report,
      summary: report.pass
        ? `${lastInteraction.value.summary}（预览验证通过）`
        : `${lastInteraction.value.summary}（预览验证未通过）`,
    }
    interactionVerifiedPass.value = report.pass
    if (report.pass) {
      ElMessage.success('预览验证通过，可确认写入画布')
    } else {
      ElMessage.warning('预览验证未通过，可点「自动修正」或改描述重试')
    }
  } catch (e: any) {
    interactionVerifiedPass.value = false
    error.value = e?.message || '预览验证失败'
    emit('AiError')
  } finally {
    loading.value = false
  }
}

async function onRepairInteraction() {
  if (!lastInteraction.value?.output || !lastInteraction.value.verificationReport) return
  if (repairRound.value >= 2) {
    ElMessage.warning('修正次数已用尽')
    return
  }
  const current = props.getCurrentFormJson?.()
  if (!current) return
  loading.value = true
  try {
    const nextRound = repairRound.value + 1
    const data = await interactionFormByAgent({
      action: 'repair',
      instruction: lastInteractionInstruction.value || 'repair',
      currentFormJson: current,
      output: lastInteraction.value.output,
      verificationReport: lastInteraction.value.verificationReport,
      round: nextRound,
      expectedScenarioFingerprint: lastInteraction.value.scenarioFingerprint,
      attemptFingerprints: attemptFingerprints.value,
      codeAttempts: codeAttempts.value,
      replanAttempts: replanAttempts.value,
    })
    if (data.attemptFingerprints) {
      attemptFingerprints.value = data.attemptFingerprints
    }
    if (data.repairDecision?.ledger) {
      codeAttempts.value = data.repairDecision.ledger.codeAttempts
      replanAttempts.value = data.repairDecision.ledger.replanAttempts
    }
    const decision = data.repairDecision
    if (decision && decision.route !== 'repair_code') {
      lastInteraction.value = { ...lastInteraction.value, ...data, status: data.status }
      if (decision.route === 'replan') {
        ElMessage.warning(data.summary || '结构问题需重新描述/规划，未消耗无效代码修正')
      } else if (decision.route === 'clarify') {
        ElMessage.info(data.summary || '需要澄清后再继续')
      } else if (decision.route === 'reject') {
        ElMessage.warning(data.summary || '策略拒绝，不再自动修正')
      } else if (decision.class === 'infrastructure') {
        ElMessage.warning(data.summary || '预览基础设施阻塞，不计入业务修正次数')
      } else {
        ElMessage.warning(data.summary || '修正已阻断')
      }
      // infrastructure / 非 code 路由不增加业务 repairRound（round 仅对 code 路径前进）
      if (decision.consumeBusinessBudget) {
        repairRound.value = nextRound
      }
      return
    }
    repairRound.value = nextRound
    if (data.status === 'tamper') {
      ElMessage.error('修正试图改动验证场景，已拒绝')
      return
    }
    if (data.status !== 'generated' || !data.output) {
      ElMessage.warning(data.summary || '修正失败')
      lastInteraction.value = { ...lastInteraction.value, ...data, status: data.status }
      return
    }
    applyInteractionResponse({ ...data, formJson: current, applied: false })
    ElMessage.info(`第 ${nextRound} 轮修正已返回，正在重新验证…`)
    loading.value = false
    await onVerifyInteraction()
  } catch (e: any) {
    error.value = e?.message || '自动修正失败'
    emit('AiError')
    loading.value = false
  }
}

async function onApplyInteraction() {
  if (!lastInteraction.value?.output || !interactionVerifiedPass.value || !lastInteraction.value.verificationReport) {
    return
  }
  if (!conflictsResolved.value) {
    error.value = '请先为事件冲突选择合并方式'
    return
  }
  const current = props.getCurrentFormJson?.()
  if (!current) return
  loading.value = true
  try {
    const resolutions = buildEventResolutions()
    const data = await interactionFormByAgent({
      action: 'apply',
      instruction: lastInteractionInstruction.value || 'apply',
      currentFormJson: current,
      output: lastInteraction.value.output,
      verificationReport: lastInteraction.value.verificationReport,
      userConfirmed: true,
      eventResolutions: resolutions.length ? resolutions : undefined,
      confirmOverwrite: resolutions.length ? undefined : true,
    })
    lastInteraction.value = { ...lastInteraction.value, ...data }
    if (data.status === 'applied' && data.applied && data.formJson) {
      emit('apply', data.formJson)
      ElMessage.success('交互已写入画布')
      interactionVerifiedPass.value = false
      activeConflicts.value = []
    } else {
      ElMessage.warning(data.summary || '写入被拒绝')
    }
  } catch (e: any) {
    error.value = e?.message || '写入交互失败'
    emit('AiError')
  } finally {
    loading.value = false
  }
}

async function runGenerate(text: string) {
  loading.value = true
  try {
    const data = await generateFormByAgent({
      mode: file.value ? 'excel' : 'text',
      prompt: text,
      file: file.value,
    })
    if (!data?.formJson?.widgetList) {
      throw new Error('返回结果缺少 formJson')
    }
    lastResult.value = data
    lastInteraction.value = null
    clearClarificationState()
    if (text) {
      messages.value.push({ role: 'user', content: text })
      messages.value.push({ role: 'assistant', content: data.summary })
    }
    ElMessage.success('生成成功，请确认后应用到设计器')
  } catch (e: any) {
    error.value = e?.message || '生成失败'
    emit('AiError')
  } finally {
    loading.value = false
  }
}

async function runRefine(text: string) {
  const current = props.getCurrentFormJson?.()
  if (!current?.widgetList?.length) {
    error.value = '当前画布无表单，请先生成/拖拽控件，或切换到「整表生成」'
    return
  }
  loading.value = true
  lastInteraction.value = null
  clearClarificationState()
  try {
    const history = messages.value.slice(-20)
    const data = await refineFormByAgent({
      instruction: text,
      currentFormJson: current,
      messages: history,
    })
    if (!data?.formJson?.widgetList) {
      throw new Error('返回结果缺少 formJson')
    }
    lastResult.value = data
    const last = messages.value[messages.value.length - 1]
    if (!(last?.role === 'user' && last.content === text)) {
      messages.value.push({ role: 'user', content: text })
    }
    messages.value.push({ role: 'assistant', content: data.summary })
    prompt.value = ''
    const hasWarnings = Array.isArray(data.warnings) && data.warnings.length > 0
    const applied = data.applied !== false && !String(data.summary || '').startsWith('未写入画布变更')
    if (!applied) {
      ElMessage.warning(data.summary || '优化未产生可应用变更')
    } else if (hasWarnings) {
      ElMessage.warning('部分调整已写入，请查看说明与警告后再确认应用')
    } else {
      ElMessage.success('优化成功，请确认后整表覆盖应用到设计器')
    }
  } catch (e: any) {
    error.value = e?.message || '优化失败'
    emit('AiError')
  } finally {
    loading.value = false
  }
}

function onApply() {
  if (!lastResult.value?.formJson) return
  emit('apply', lastResult.value.formJson)
}

watch(
  () => lastInteraction.value?.eventConflicts,
  (conflicts) => {
    if (conflicts?.length && lastInteraction.value?.status === 'generated') {
      initConflictModes(conflicts)
    }
  },
)
</script>

<style scoped lang="scss">
.ai-agent-panel--workspace {
  --ai-accent: #1f4b99;
  --ai-write: #0f766e;
  --ai-border: #e5e7eb;
  --ai-bg: #f7f8fa;
  height: 100%;
  min-height: 0;
  display: flex;
  flex-direction: column;
  padding: 0;
  background: #fff;
}

.mode-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  align-items: center;
  padding: 10px 12px 8px;
  border-bottom: 1px solid var(--ai-border);
}

.chip {
  border: 1px solid var(--ai-border);
  background: #fff;
  color: #6b7280;
  border-radius: 999px;
  padding: 4px 10px;
  font-size: 12px;
  cursor: pointer;
  &.on {
    background: #e8eef8;
    border-color: #c5d4ef;
    color: var(--ai-accent);
    font-weight: 600;
  }
  &:disabled { opacity: 0.5; cursor: not-allowed; }
}

.dev-toggle {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 12px;
  color: #6b7280;
  margin-left: 4px;
  input {
    margin: 0;
  }
}

.trace-card,
.diff-card {
  margin: 8px 12px;
  padding: 10px 12px;
  border: 1px solid var(--ai-border);
  border-radius: 8px;
  background: #fafafa;
  font-size: 12px;
}

.trace-list {
  margin: 8px 0 0;
  padding-left: 18px;
  max-height: 220px;
  overflow: auto;
  li span[data-ok='false'] {
    color: #b91c1c;
  }
  li span[data-ok='true'] {
    color: #0f766e;
  }
}

.mode-hint {
  font-size: 12px;
  color: #909399;
  margin-left: 4px;
}

.messages-scroll {
  flex: 1;
  min-height: 0;
  overflow: auto;
  padding: 12px;
  background: var(--ai-bg);
}

.empty-state {
  padding: 12px 4px 20px;
}
.empty-title {
  font-size: 13px;
  font-weight: 600;
  color: #1f2937;
  margin-bottom: 10px;
}
.empty-cards {
  display: grid;
  gap: 8px;
}
.empty-card {
  text-align: left;
  border: 1px solid var(--ai-border);
  background: #fff;
  border-radius: 10px;
  padding: 10px 12px;
  cursor: pointer;
  display: grid;
  gap: 4px;
  strong { font-size: 13px; color: var(--ai-accent); }
  span { font-size: 12px; color: #6b7280; line-height: 1.45; }
}

.msg {
  margin-bottom: 8px;
  display: flex;
  .content {
    max-width: 92%;
    border-radius: 10px;
    padding: 8px 10px;
    font-size: 12px;
    line-height: 1.5;
    white-space: pre-wrap;
  }
  &.user {
    justify-content: flex-end;
    .content { background: var(--ai-accent); color: #fff; }
  }
  &.assistant {
    justify-content: flex-start;
    .content { background: #f3f4f6; color: #1f2937; }
  }
}

.stream-card {
  border-radius: 10px;
  padding: 10px;
  margin-bottom: 10px;
  font-size: 12px;
  color: #374151;
  border: 1px solid var(--ai-border);
  background: #fff;
  .card-title {
    font-weight: 700;
    margin-bottom: 8px;
    color: #1f2937;
  }
  ul {
    margin: 0;
    padding-left: 18px;
  }
  pre {
    margin: 0;
    white-space: pre-wrap;
    word-break: break-all;
    max-height: 200px;
    overflow: auto;
    font-size: 11px;
    background: #fafafa;
    padding: 6px;
    border-radius: 6px;
  }
}

.clarify-card {
  background: #fffbeb;
  border-color: #fde68a;
}
.conflict-card {
  background: #f0f7ff;
  border-color: #91caff;
}
.change-card {
  background: #e6f4f2;
  border-color: #cde5e2;
}
.warn-card, .code-card {
  background: #fff;
}
.fail-card {
  background: #fef2f2;
  border-color: #fecaca;
  color: #7f1d1d;
}
.fail-card .next-steps {
  margin-top: 8px;
  color: #9a3412;
}
.action-hint {
  margin-top: 6px;
  font-size: 12px;
  color: #6b7280;
  line-height: 1.5;
}
.action-hint--warn {
  color: #b45309;
}
.code-card details {
  margin-top: 6px;
}
.code-card summary {
  cursor: pointer;
  font-size: 12px;
  color: #6b7280;
}
.actual-hint {
  display: block;
  margin-top: 2px;
  font-size: 11px;
  color: #9a3412;
  word-break: break-all;
}

.card-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 10px;
}
.write-hint {
  margin-top: 8px;
  color: #0f766e;
  font-size: 12px;
}

.plan-box {
  margin-bottom: 10px;
  padding: 8px;
  background: #fff;
  border-radius: 6px;
  line-height: 1.6;
}
.clarify-q {
  margin-bottom: 12px;
  .q-prompt {
    font-weight: 600;
    margin-bottom: 6px;
    color: #303133;
  }
  .opt-desc {
    color: #909399;
    margin-left: 4px;
    font-weight: 400;
  }
  .rec {
    color: #67c23a;
    margin-left: 4px;
    font-size: 11px;
  }
}
.risk-row {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  align-items: center;
}
.risk-badge {
  display: inline-block;
  font-size: 11px;
  padding: 0 6px;
  border-radius: 3px;
  margin-left: 4px;
  background: #f0f0f0;
  color: #606266;
  &[data-level='L1'] { background: #e6f4ff; color: #1677ff; }
  &[data-level='L2'] { background: #fff7e6; color: #d46b08; }
  &[data-level='L3'] { background: #fff1f0; color: #cf1322; }
}
.conflict-item {
  margin-bottom: 10px;
  padding-bottom: 8px;
  border-bottom: 1px dashed #d9d9d9;
  &:last-child { border-bottom: none; }
}
.conflict-head { margin-bottom: 6px; }
.conflict-hint { color: #d46b08; margin-top: 4px; }
.diff-details {
  margin-top: 6px;
  summary { cursor: pointer; color: #1677ff; }
}
.diff-pre {
  max-height: 160px;
  background: #fafafa;
  padding: 6px;
  border-radius: 4px;
}

.composer {
  border-top: 1px solid var(--ai-border);
  padding: 10px 12px 12px;
  background: #fff;
}
.composer-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
  margin-top: 8px;
  flex-wrap: wrap;
}
.composer-left {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  min-width: 0;
}
.file-input { display: none; }
.file-name {
  font-size: 12px;
  color: #888;
  max-width: 140px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.mt { margin-top: 10px; }

:deep(.el-button--primary) {
  --el-button-bg-color: #1f4b99;
  --el-button-border-color: #1f4b99;
  --el-button-hover-bg-color: #163a78;
  --el-button-hover-border-color: #163a78;
}
</style>

