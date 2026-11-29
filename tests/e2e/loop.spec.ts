import { execFile } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { expect, test } from '@playwright/test'
import { cli, example, startServe } from './serve.js'

const run = promisify(execFile)

let folder: string
let stop: (() => void) | undefined
let url: string

async function awaitReview(): Promise<{ code: number; out: any }> {
  try {
    const { stdout } = await run(process.execPath, [cli, 'await-review', folder, '--timeout', '10'])
    return { code: 0, out: JSON.parse(stdout) }
  } catch (e: any) {
    return { code: e.code, out: e.stdout ? JSON.parse(e.stdout) : undefined }
  }
}

test.beforeAll(async () => {
  folder = await fs.mkdtemp(path.join(os.tmpdir(), 'threatify-e2e-'))
  await fs.cp(example, folder, { recursive: true })
  const server = await startServe(folder)
  url = server.url
  stop = server.stop
})

test.afterAll(async () => {
  stop?.()
  await fs.rm(folder, { recursive: true, force: true })
})

test('review loop: comment, proposal, decisions, stage change', async ({ page }) => {
  await page.goto(url)

  await page.locator('[data-tf-id="orders-fn"]').click()
  await page.getByRole('button', { name: 'Add comment on orders-fn' }).click()
  await page.getByRole('textbox').fill('Orders λ is outside the VPC')
  await page.keyboard.press('Enter')
  await page.getByRole('button', { name: /^Send to agent/ }).click()

  const first = await awaitReview()
  expect(first.code).toBe(0)
  expect(first.out.round).toBe(1)
  expect(first.out.comments).toEqual([
    expect.objectContaining({ target: { type: 'element', id: 'orders-fn' }, text: 'Orders λ is outside the VPC' }),
  ])

  const dir = path.join(folder, 'review/round-01')
  await fs.mkdir(dir, { recursive: true })
  await fs.writeFile(
    path.join(dir, 'proposal.yaml'),
    `round: 1
message: Two items
items:
  - id: c1
    kind: change
    reason: Reflect the comment
    ops:
      - op: update
        entity: element
        id: orders-fn
        set:
          notable:
            vpc: not attached to the VPC
  - id: p1
    kind: pushback
    reason: The function is in the VPC
    message: The function has VPC config attached
    evidence:
      - kind: verified
        method: aws-cli
        description: Checked the function VPC config
        at: 2026-11-29T10:00:00Z
    ops: []
`,
  )

  await expect(page.getByText('Proposal ready — review it')).toBeVisible()
  await page.getByRole('button', { name: 'Accept all changes' }).click()
  await page.getByRole('button', { name: 'Agree' }).click()
  await page.getByRole('button', { name: 'Submit decisions' }).click()

  await expect(page.getByText('Waiting for you')).toBeVisible()
  await expect.poll(() => fs.readFile(path.join(folder, 'model.yaml'), 'utf8')).toContain('not attached to the VPC')
  await expect.poll(() => fs.stat(path.join(dir, 'decisions.json')).then(() => true, () => false)).toBe(true)

  await page.getByRole('button', { name: 'Model looks right → Threats' }).click()
  const second = await awaitReview()
  expect(second.code).toBe(0)
  expect(second.out).toMatchObject({ type: 'stage-change', toStage: 'threats' })

  // while the agent sweeps for threats the Threats tab says so, with an elapsed counter
  const side = page.locator('.side')
  await expect(side.getByRole('status')).toHaveText('Agent is identifying threats…')
  await expect(side.getByText(/^\d+:\d\d elapsed$/)).toBeVisible()
  await expect(page.locator('.stagebar .status')).toHaveText('Agent is identifying threats…')

  await fs.mkdir(path.join(folder, 'review/round-02'), { recursive: true })
  await fs.writeFile(path.join(folder, 'review/round-02/proposal.yaml'), 'round: 2\nmessage: No new threats\nitems: []\n')
  await expect(page.getByText('Proposal ready — review it')).toBeVisible()
  await expect(side.getByRole('status')).toHaveCount(0)
})
