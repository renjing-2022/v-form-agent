import { expect, test, type Page, type TestInfo } from '@playwright/test'
import { openAiPanel, confirmWriteToDesigner } from '../helpers/aiWorkspace'

process.env.EVIDENCE_VERSION = 'v0.16.0'

function tabSumFixture() {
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

async function seedDesigner(page: Page, formJson: { widgetList: unknown[]; formConfig: Record<string, unknown> }) {
  const ok = await page.evaluate((fj) => {
    const app = document.querySelector('#app') as any
    const designer = app?.__vue_app__?._instance?.proxy?.$refs?.vfdRef
    if (!designer || typeof designer.setFormJson !== 'function') return false
    designer.setFormJson(fj)
    return true
  }, formJson)
  expect(ok).toBe(true)
}

async function canvasJson(page: Page) {
  return page.evaluate(() => {
    const designer = (document.querySelector('#app') as any).__vue_app__._instance.proxy.$refs.vfdRef
    return designer.getFormJson()
  })
}

async function attachEvidence(page: Page, testInfo: TestInfo, observed: string) {
  await testInfo.attach('observed', {
    body: Buffer.from(observed, 'utf8'),
    contentType: 'text/plain',
  })
  await testInfo.attach('deliveryguard-screenshot', {
    body: await page.screenshot({ fullPage: true }),
    contentType: 'image/png',
  })
}

test.describe('v0.16 Tool-Agent E2E', () => {
  test(
    'Dock 默认 Tool Agent：轨迹/diff 可见；预览未过默认不可写；开发者模式可强警告',
    {
      annotation: { type: 'case-id', description: 'tool-agent-dock-ui-gate' },
    },
    async ({ page }, testInfo) => {
      await page.goto('/')
      await expect(page.locator('#formWidgetCanvas')).toBeVisible()
      await seedDesigner(page, tabSumFixture())
      await openAiPanel(page)

      const panel = page.locator('.ai-agent-panel')
      await expect(panel.getByRole('button', { name: 'Tool Agent', exact: true })).toBeVisible()
      await panel.getByRole('button', { name: 'Tool Agent', exact: true }).click()
      await expect(panel.locator('.mode-hint')).toContainText('Tool Agent')
      await expect(panel.locator('.dev-toggle')).toContainText('开发者模式')

      // 无候选时写入按钮应禁用
      await expect(page.getByRole('button', { name: '确认写入画布' })).toBeDisabled()

      await attachEvidence(
        page,
        testInfo,
        'tool-agent chip+devMode visible; confirm write disabled without candidate',
      )
    },
  )

  test(
    '真实 Tool-Agent：tab radio 求和写 number 并确认写入',
    {
      annotation: { type: 'case-id', description: 'tool-agent-live-tab-sum-e2e' },
    },
    async ({ page }, testInfo) => {
      test.setTimeout(900_000)
      test.skip(!process.env.LIVE_TOOL_AGENT, 'set LIVE_TOOL_AGENT=1 for real LLM browser run')

      await page.goto('/')
      await seedDesigner(page, tabSumFixture())
      const before = JSON.stringify(await canvasJson(page))
      await openAiPanel(page)

      const panel = page.locator('.ai-agent-panel')
      await panel.getByRole('button', { name: 'Tool Agent', exact: true }).click()

      const toolPath = '/api/agent/v1/tool-agent'
      const responsePromise = page.waitForResponse(
        (r) => new URL(r.url()).pathname === toolPath && r.request().method() === 'POST',
        { timeout: 800_000 },
      )

      await panel
        .getByPlaceholder(/每个 tab 内 radio/)
        .fill(
          '每个标签页里的单选题分值求和，写入该页的「总分」数字框（number，用 setFieldValue）；表单数据变化时自动更新。',
        )
      await panel.getByRole('button', { name: '发送', exact: true }).click()
      const res = await responsePromise
      expect(res.status()).toBe(200)
      const body = await res.json()
      expect(['generated', 'step_budget_exhausted']).toContain(body.status)
      expect(body.formJsonCandidate).toBeTruthy()
      expect(Array.isArray(body.toolTraces)).toBeTruthy()

      await expect(panel.locator('.trace-card')).toBeVisible({ timeout: 15_000 })
      await expect(panel.locator('.diff-card')).toBeVisible()

      // 画布仍未写入
      expect(JSON.stringify(await canvasJson(page))).toBe(before)

      const verifyBtn = panel.getByRole('button', { name: '在预览中验证', exact: true })
      if (await verifyBtn.isEnabled()) {
        await verifyBtn.click()
        await expect(panel.getByText(/预览验证/)).toBeVisible({ timeout: 120_000 })
      }

      const writeBtn = page.getByRole('button', { name: '确认写入画布' })
      if (await writeBtn.isDisabled()) {
        await panel.locator('.dev-toggle input').check()
        await expect(writeBtn).toBeEnabled({ timeout: 5_000 })
      }
      await confirmWriteToDesigner(page)

      const after = await canvasJson(page)
      expect(JSON.stringify(after)).not.toBe(before)
      const cfg = JSON.stringify(after.formConfig || {})
      expect(cfg.includes('onFormDataChange') || cfg.includes('setFieldValue')).toBeTruthy()

      await attachEvidence(
        page,
        testInfo,
        `live tool-agent status=${body.status}; steps=${body.stepsUsed}; traces=${body.toolTraces.length}; wrote_canvas=true`,
      )
    },
  )
})
