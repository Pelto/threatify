import { execFile, spawn, type ChildProcess } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { expect, test } from '@playwright/test'

const run = promisify(execFile)
const root = path.resolve(import.meta.dirname, '../..')
const cli = path.join(root, 'dist/cli/index.js')
const example = path.join(root, 'skills/threat-model/references/example')

let folder: string
let server: ChildProcess | undefined
let url: string

function startServe(dir: string): Promise<string> {
  return new Promise((resolve, reject) => {
    server = spawn(process.execPath, [cli, 'serve', dir, '--foreground', '--port', '0'], {
      stdio: ['ignore', 'pipe', 'inherit'],
    })
    let buf = ''
    server.stdout!.on('data', d => {
      buf += String(d)
      const line = buf.split('\n').find(l => l.startsWith('{'))
      if (line) resolve((JSON.parse(line) as { url: string }).url)
    })
    server.on('exit', code => reject(new Error(`server exited early (${code})`)))
  })
}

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
  url = await startServe(folder)
})

test.afterAll(async () => {
  server?.removeAllListeners('exit')
  server?.kill('SIGTERM')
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
})
