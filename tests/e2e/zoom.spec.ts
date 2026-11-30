import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { example, startServe } from './serve.js'

let folder: string
let stop: (() => void) | undefined
let url: string

test.beforeEach(async () => {
  folder = await fs.mkdtemp(path.join(os.tmpdir(), 'threatify-e2e-zoom-'))
  await fs.cp(example, folder, { recursive: true })
  const server = await startServe(folder)
  url = server.url
  stop = server.stop
})

test.afterEach(async () => {
  stop?.()
  await fs.rm(folder, { recursive: true, force: true })
})

const box = async (page: Page, selector: string) => (await page.locator(selector).first().boundingBox())!
const level = async (page: Page) => Number((await page.getByTitle('Zoom level').textContent())!.replace('%', ''))

/** A client point over the diagram background: inside the viewport, not on an element, flow, boundary or the toolbar. */
async function emptyCanvasPoint(page: Page): Promise<{ x: number; y: number }> {
  const p = await page.evaluate(() => {
    const vp = document.querySelector('.diagram')!.getBoundingClientRect()
    for (let y = vp.top + 20; y < vp.bottom - 20; y += 7) {
      for (let x = vp.left + 20; x < vp.right - 20; x += 7) {
        const el = document.elementFromPoint(x, y)
        if (el?.closest('svg.tf-root') && !el.closest('[data-tf-kind]') && !el.closest('.diagram-zoom')) return { x, y }
      }
    }
    return null
  })
  expect(p).not.toBeNull()
  return p!
}

async function open(page: Page) {
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto(url)
  await expect(page.locator('[data-tf-id="orders-fn"]')).toBeVisible()
}

test('opens fitted, and zooms the diagram only', async ({ page }) => {
  await open(page)
  const vp = await box(page, '.diagram')
  const fitted = await box(page, 'svg.tf-root')
  expect(fitted.x).toBeGreaterThanOrEqual(vp.x - 1)
  expect(fitted.y).toBeGreaterThanOrEqual(vp.y - 1)
  expect(fitted.x + fitted.width).toBeLessThanOrEqual(vp.x + vp.width + 1)
  expect(fitted.y + fitted.height).toBeLessThanOrEqual(vp.y + vp.height + 1)
  // fitted means it touches the viewport padding on one axis
  expect(Math.min(vp.width - fitted.width, vp.height - fitted.height)).toBeLessThan(40)

  const side = await box(page, 'aside.side')
  const sideFont = await page.locator('aside.side').evaluate(el => getComputedStyle(el).fontSize)

  const before = await level(page)
  await page.getByRole('button', { name: 'Zoom in' }).click()
  expect(await level(page)).toBeGreaterThan(before)
  expect((await box(page, 'svg.tf-root')).width).toBeCloseTo(fitted.width * 1.25, 0)

  // ctrl + wheel zooms around the cursor
  const cx = vp.x + vp.width / 2
  const cy = vp.y + vp.height / 2
  await page.mouse.move(cx, cy)
  const a = await box(page, 'svg.tf-root')
  await page.keyboard.down('Control')
  await page.mouse.wheel(0, -200)
  await page.keyboard.up('Control')
  await expect.poll(async () => (await box(page, 'svg.tf-root')).width).toBeGreaterThan(a.width * 1.1)
  const b = await box(page, 'svg.tf-root')
  expect((cx - b.x) / b.width).toBeCloseTo((cx - a.x) / a.width, 2)
  expect((cy - b.y) / b.height).toBeCloseTo((cy - a.y) / a.height, 2)

  // the rest of the UI is untouched
  expect(await box(page, 'aside.side')).toEqual(side)
  expect(await page.locator('aside.side').evaluate(el => getComputedStyle(el).fontSize)).toBe(sideFont)
  expect(await page.evaluate(() => window.visualViewport?.scale ?? 1)).toBe(1)

  await page.getByRole('button', { name: 'Reset' }).click()
  expect(await level(page)).toBe(100)
  await page.getByRole('button', { name: 'Fit to view' }).click()
  expect(await box(page, 'svg.tf-root')).toEqual(fitted)
})

test('pans by dragging empty canvas or scrolling, and pins land where clicked when zoomed', async ({ page }) => {
  await open(page)
  await page.getByRole('button', { name: 'Zoom in' }).click()
  await page.getByRole('button', { name: 'Zoom in' }).click()

  const p = await emptyCanvasPoint(page)
  const a = await box(page, 'svg.tf-root')
  await page.mouse.move(p.x, p.y)
  await page.mouse.down()
  await page.mouse.move(p.x + 60, p.y + 40, { steps: 5 })
  await page.mouse.up()
  const b = await box(page, 'svg.tf-root')
  expect(b.x - a.x).toBeCloseTo(60, 0)
  expect(b.y - a.y).toBeCloseTo(40, 0)
  await expect(page.getByRole('heading', { name: 'Canvas thread' })).toHaveCount(0) // a pan is not a click

  await page.mouse.wheel(30, 50)
  await expect.poll(async () => (await box(page, 'svg.tf-root')).y).toBeCloseTo(b.y - 50, 0)
  expect((await box(page, 'svg.tf-root')).x).toBeCloseTo(b.x - 30, 0)

  const q = await emptyCanvasPoint(page)
  await page.mouse.click(q.x, q.y)
  await page.locator('section', { has: page.getByRole('heading', { name: 'Canvas thread' }) }).getByRole('textbox', { name: 'Reply' }).fill('Empty corner')
  await page.keyboard.press('Enter')
  const pin = await box(page, '.tf-overlay .pin circle')
  expect(pin.x + pin.width / 2).toBeCloseTo(q.x, -0.5)
  expect(pin.y + pin.height / 2).toBeCloseTo(q.y, -0.5)
})

test('dragging an element when zoomed nudges it by the dragged screen distance', async ({ page }) => {
  await open(page)
  await page.getByRole('button', { name: 'Zoom in' }).click()
  const el = page.locator('[data-tf-id="orders-fn"] .tf-node-shape')
  const a = (await el.boundingBox())!
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2)
  await page.mouse.down()
  await page.mouse.move(a.x + a.width / 2 + 30, a.y + a.height / 2 + 20, { steps: 5 })
  await page.mouse.up()
  await expect.poll(() => fs.readFile(path.join(folder, 'layout.yaml'), 'utf8').catch(() => '')).toContain('orders-fn')
  await expect.poll(async () => (await el.boundingBox())!.x - a.x).toBeCloseTo(30, 0)
  expect((await el.boundingBox())!.y - a.y).toBeCloseTo(20, 0)
})
