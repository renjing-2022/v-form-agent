import { expect, test, type Page, type TestInfo } from '@playwright/test'
import { openAiPanel, confirmWriteToDesigner } from '../helpers/aiWorkspace'

process.env.EVIDENCE_VERSION = 'v0.14.0'

async function canvasSnapshot(page: Page) {
  return page.evaluate(() => {
    const designer = (document.querySelector('#app') as any).__vue_app__._instance.proxy.$refs.vfdRef
    return JSON.stringify(designer.getFormJson())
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

test.describe('v0.14 Agent Dock E2E', () => {
  test(
    '工具栏打开 Dock；收起未写入时画布不变',
    {
      annotation: { type: 'case-id', description: 'dock-open-collapse-no-write' },
    },
    async ({ page }, testInfo) => {
      await page.goto('/')
      await expect(page.locator('#formWidgetCanvas')).toBeVisible()
      const before = await canvasSnapshot(page)

      await openAiPanel(page)
      await expect(page.locator('[data-testid="ai-workspace"]')).toBeVisible()
      await expect(page.getByRole('tab', { name: 'AI', exact: true })).toHaveCount(0)

      await page.getByRole('button', { name: '收起', exact: true }).click()
      await expect(page.locator('[data-testid="ai-workspace"]')).toHaveCount(0)
      expect(await canvasSnapshot(page)).toBe(before)

      await attachEvidence(
        page,
        testInfo,
        'toolbar AI 助手 opens dock; no AI tab; collapse without write keeps canvas JSON unchanged',
      )
    },
  )

  test(
    '窄/宽/双栏可切换；双栏出现预览区',
    {
      annotation: { type: 'case-id', description: 'dock-width-modes' },
    },
    async ({ page }, testInfo) => {
      await openAiPanel(page)
      const dock = page.locator('[data-testid="ai-workspace"]')
      await dock.getByRole('button', { name: '窄', exact: true }).click()
      await expect(dock).toHaveAttribute('data-width-mode', 'narrow')
      await dock.getByRole('button', { name: '宽', exact: true }).click()
      await expect(dock).toHaveAttribute('data-width-mode', 'wide')
      await dock.getByRole('button', { name: '双栏', exact: true }).click()
      await expect(dock).toHaveAttribute('data-width-mode', 'split')
      await expect(page.locator('.ai-preview-pane')).toBeVisible()

      await attachEvidence(page, testInfo, 'dock width modes narrow/wide/split; split shows PreviewPane')
    },
  )

  test(
    '整表生成后确认写入才更新画布；发送不写画布',
    {
      annotation: { type: 'case-id', description: 'dock-generate-confirm-write' },
    },
    async ({ page }, testInfo) => {
      test.setTimeout(120_000)
      await openAiPanel(page)
      const before = await canvasSnapshot(page)

      await page.locator('.ai-agent-panel .mode-chips').getByText('整表生成', { exact: true }).click()
      const genPath = '/api/agent/v1/generate'
      const responsePromise = page.waitForResponse(
        (r) => new URL(r.url()).pathname === genPath && r.request().method() === 'POST',
      )
      await page
        .getByPlaceholder(/生成老年人认知评估表/)
        .fill('生成老年人认知评估表，包含时间定向和人物定向')
      await page.getByRole('button', { name: '生成表单', exact: true }).click()
      expect((await responsePromise).status()).toBe(200)

      expect(await canvasSnapshot(page)).toBe(before)
      await expect(page.getByRole('button', { name: '确认写入画布' })).toBeEnabled()
      await confirmWriteToDesigner(page)

      const after = await canvasSnapshot(page)
      expect(after).not.toBe(before)
      await expect(page.locator('#formWidgetCanvas .transition-group-el')).not.toHaveCount(0)

      await attachEvidence(
        page,
        testInfo,
        'generate leaves canvas unchanged until confirm write; after confirm widgets appear',
      )
    },
  )
})
