import { expect, type Page } from '@playwright/test'

/** Open fullscreen AI workspace (v0.14+). Keeps `.ai-agent-panel` as chat root. */
export async function openAiPanel(page: Page) {
  const url = page.url()
  const onApp =
    (url.includes('127.0.0.1') || url.includes('localhost')) &&
    url !== 'about:blank' &&
    (await page.locator('#formWidgetCanvas').count().catch(() => 0)) > 0
  if (!onApp) {
    await page.goto('/')
  }
  await expect(page.locator('#formWidgetCanvas')).toBeVisible({ timeout: 30_000 })

  const assistantBtn = page.getByRole('button', { name: 'AI 助手', exact: true })
  await expect(assistantBtn).toBeVisible()
  await assistantBtn.click()
  await expect(page.locator('[data-testid="ai-workspace"]')).toBeVisible()
  await expect(page.locator('.ai-agent-panel')).toBeVisible()
}

export async function clickSubmit(page: Page) {
  const panel = page.locator('.ai-agent-panel')
  const send = panel.getByRole('button', { name: '发送', exact: true })
  if (await send.isVisible().catch(() => false)) {
    await send.click()
    return
  }
  const generate = panel.getByRole('button', { name: '生成表单', exact: true })
  if (await generate.isVisible().catch(() => false)) {
    await generate.click()
    return
  }
  await panel.getByRole('button', { name: '优化当前表', exact: true }).click()
}

/** Confirm write: header button; dismiss overwrite MessageBox when present. */
export async function confirmWriteToDesigner(page: Page) {
  const btn = page.getByRole('button', { name: /确认写入画布|应用到设计器/ })
  await btn.click()
  const dialogConfirm = page.getByRole('button', { name: '确认写入', exact: true })
  if (await dialogConfirm.isVisible({ timeout: 1500 }).catch(() => false)) {
    await dialogConfirm.click({ force: true })
  }
}
