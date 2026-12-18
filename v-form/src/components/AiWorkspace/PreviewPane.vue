<template>
  <aside class="ai-preview-pane">
    <div class="preview-head">
      <span class="preview-title">实时预览</span>
      <span class="status-chip" :data-status="status">{{ statusLabel }}</span>
    </div>
    <div class="preview-body">
      <div v-if="!formJson?.widgetList?.length" class="preview-empty">
        发送需求后，这里显示候选表单预览。确认写入前不会改动设计器画布。
      </div>
      <div v-else class="preview-canvas">
        <VFormRender
          :key="renderKey"
          :form-json="formJson"
          :preview-state="true"
        />
      </div>
    </div>
  </aside>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import VFormRender from '@/components/form-render/index'

const props = defineProps<{
  formJson: { widgetList: any[]; formConfig?: Record<string, any> } | null
  status: 'empty' | 'pending' | 'applied' | 'failed'
}>()

const statusLabel = computed(() => {
  if (props.status === 'pending') return '待写入'
  if (props.status === 'applied') return '已写入'
  if (props.status === 'failed') return '生成失败'
  return '无候选'
})

const renderKey = computed(() => {
  const list = props.formJson?.widgetList
  return list ? `preview-${list.length}-${JSON.stringify(list).length}` : 'empty'
})
</script>

<style scoped lang="scss">
.ai-preview-pane {
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  background: #fff;
  border-left: 1px solid #e5e7eb;
}

.preview-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 12px 16px;
  border-bottom: 1px solid #e5e7eb;
}

.preview-title {
  font-size: 13px;
  font-weight: 700;
  color: #1f2937;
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

.preview-body {
  flex: 1;
  min-height: 0;
  overflow: auto;
  background:
    linear-gradient(#eef2f7 1px, transparent 1px) 0 0 / 20px 20px,
    linear-gradient(90deg, #eef2f7 1px, transparent 1px) 0 0 / 20px 20px,
    #f7f8fa;
  padding: 16px;
}

.preview-empty {
  max-width: 360px;
  margin: 48px auto;
  text-align: center;
  color: #6b7280;
  font-size: 13px;
  line-height: 1.6;
}

.preview-canvas {
  max-width: 720px;
  margin: 0 auto;
  background: #fff;
  border: 1px solid #e5e7eb;
  border-radius: 10px;
  padding: 16px;
}
</style>
