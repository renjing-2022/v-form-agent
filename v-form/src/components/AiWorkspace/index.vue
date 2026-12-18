<template>
  <div
    class="ai-dock"
    data-testid="ai-workspace"
    :data-width-mode="widthMode"
  >
    <header class="ai-dock__header">
      <div class="ai-dock__title">AI 助手</div>
      <div class="ai-dock__width">
        <button
          v-for="m in widthModes"
          :key="m.id"
          type="button"
          class="wbtn"
          :class="{ on: widthMode === m.id }"
          @click="setWidthMode(m.id)"
        >{{ m.label }}</button>
      </div>
      <div class="ai-dock__actions">
        <span class="status-chip" :data-status="previewStatus">{{ statusLabel }}</span>
        <button
          type="button"
          class="btn-write"
          :disabled="!canConfirmWrite || confirming"
          @click="onConfirmWrite"
        >
          确认写入画布
        </button>
        <button type="button" class="btn-ghost" @click="onClose">收起</button>
      </div>
    </header>

    <div class="ai-dock__body" :class="{ 'is-split': widthMode === 'split' }">
      <section class="ai-dock__chat">
        <AiChat
          ref="chatRef"
          :get-current-form-json="getCurrentFormJson"
          @apply="onApplied"
          @AiError="emit('AiError')"
          @candidate-change="onCandidateChange"
          @write-state-change="onWriteStateChange"
        />
      </section>
      <PreviewPane
        v-if="widthMode === 'split'"
        :form-json="candidateFormJson"
        :status="previewStatus"
      />
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { ElMessageBox } from 'element-plus'
import AiChat from '@/components/AiChat/index.vue'
import PreviewPane from './PreviewPane.vue'

type FormJson = { widgetList: any[]; formConfig?: Record<string, any> }
type WidthMode = 'narrow' | 'wide' | 'split'

const WIDTH_PX: Record<WidthMode, number> = {
  narrow: 480,
  wide: 700,
  split: 980,
}

const props = defineProps<{
  getCurrentFormJson?: () => FormJson | null
  initialWidthMode?: WidthMode
}>()

const emit = defineEmits<{
  (e: 'close'): void
  (e: 'apply', formJson: FormJson): void
  (e: 'AiError'): void
  (e: 'width-change', widthPx: number, mode: WidthMode): void
}>()

const widthModes = [
  { id: 'narrow' as const, label: '窄' },
  { id: 'wide' as const, label: '宽' },
  { id: 'split' as const, label: '双栏' },
]

const chatRef = ref<InstanceType<typeof AiChat> | null>(null)
const candidateFormJson = ref<FormJson | null>(null)
const previewStatus = ref<'empty' | 'pending' | 'applied' | 'failed'>('empty')
const canConfirmWrite = ref(false)
const confirming = ref(false)
const widthMode = ref<WidthMode>(props.initialWidthMode || 'wide')

const statusLabel = computed(() => {
  if (previewStatus.value === 'pending') return '待写入'
  if (previewStatus.value === 'applied') return '已写入'
  if (previewStatus.value === 'failed') return '生成失败'
  return '无候选'
})

function emitWidth() {
  emit('width-change', WIDTH_PX[widthMode.value], widthMode.value)
}

function setWidthMode(mode: WidthMode) {
  widthMode.value = mode
  emitWidth()
}

onMounted(() => emitWidth())
watch(widthMode, () => emitWidth())

function getCurrentFormJson() {
  return props.getCurrentFormJson?.() ?? null
}

function onCandidateChange(payload: FormJson | null) {
  candidateFormJson.value = payload
  if (!payload?.widgetList?.length) {
    if (previewStatus.value !== 'applied') previewStatus.value = 'empty'
    return
  }
  if (previewStatus.value !== 'applied') previewStatus.value = 'pending'
}

function onWriteStateChange(payload: {
  canConfirmWrite: boolean
  status?: 'empty' | 'pending' | 'applied' | 'failed'
}) {
  canConfirmWrite.value = Boolean(payload?.canConfirmWrite)
  if (payload?.status) previewStatus.value = payload.status
}

async function onClose() {
  const pending = previewStatus.value === 'pending' && Boolean(candidateFormJson.value?.widgetList?.length)
  if (pending) {
    try {
      await ElMessageBox.confirm(
        '当前有未写入的候选表单。收起后画布保持不变，Dock 内候选会保留至下次打开前。是否收起？',
        '未写入提示',
        {
          type: 'warning',
          confirmButtonText: '收起',
          cancelButtonText: '继续编辑',
        },
      )
    } catch {
      return
    }
  }
  emit('close')
}

async function onConfirmWrite() {
  const chat = chatRef.value as any
  if (!chat || typeof chat.confirmWrite !== 'function') return
  confirming.value = true
  try {
    await chat.confirmWrite()
  } finally {
    confirming.value = false
  }
}

function onApplied(formJson: FormJson) {
  previewStatus.value = 'applied'
  canConfirmWrite.value = false
  candidateFormJson.value = formJson
  emit('apply', formJson)
}

defineExpose({
  widthMode,
  widthPx: computed(() => WIDTH_PX[widthMode.value]),
})
</script>

<style scoped lang="scss">
.ai-dock {
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  background: #f7f8fa;
  border-left: 1px solid #e5e7eb;
}

.ai-dock__header {
  min-height: 48px;
  flex-shrink: 0;
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  padding: 8px 10px;
  background: #fff;
  border-bottom: 1px solid #e5e7eb;
}

.ai-dock__title {
  font-size: 14px;
  font-weight: 700;
  color: #1f4b99;
}

.ai-dock__width {
  display: flex;
  gap: 4px;
}

.wbtn {
  border: 1px solid #e5e7eb;
  background: #fff;
  color: #6b7280;
  border-radius: 4px;
  padding: 2px 8px;
  font-size: 11px;
  cursor: pointer;
  &.on {
    background: #e8eef8;
    color: #1f4b99;
    border-color: #c5d4ef;
    font-weight: 600;
  }
}

.ai-dock__actions {
  margin-left: auto;
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.btn-ghost {
  border: 1px solid #e5e7eb;
  background: #fff;
  color: #1f2937;
  border-radius: 8px;
  padding: 5px 10px;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
}

.btn-write {
  border: 0;
  background: #0f766e;
  color: #fff;
  border-radius: 8px;
  padding: 6px 12px;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;

  &:disabled {
    opacity: 0.45;
    cursor: not-allowed;
  }
}

.status-chip {
  font-size: 11px;
  font-weight: 600;
  padding: 2px 10px;
  border-radius: 999px;
  border: 1px solid #e5e7eb;
  color: #6b7280;
  background: #f9fafb;

  &[data-status='pending'] {
    color: #1f4b99;
    background: #e8eef8;
    border-color: #c5d4ef;
  }
  &[data-status='applied'] {
    color: #0f766e;
    background: #e6f4f2;
    border-color: #cde5e2;
  }
  &[data-status='failed'] {
    color: #b91c1c;
    background: #fef2f2;
    border-color: #fecaca;
  }
}

.ai-dock__body {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;

  &.is-split {
    display: grid;
    grid-template-columns: minmax(280px, 1fr) minmax(280px, 1fr);
  }
}

.ai-dock__chat {
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  background: #fff;
  height: 100%;
}

.is-split .ai-dock__chat {
  border-right: 1px solid #e5e7eb;
}
</style>
