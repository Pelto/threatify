import { execFile } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { expect, test } from '@playwright/test'
import { parse } from 'yaml'
import { cli, example, startServe } from './serve.js'

const run = promisify(execFile)

let folder: string
let stop: (() => void) | undefined
let url: string

const node = (...args: string[]) => run(process.execPath, [cli, ...args])

async function awaitReview(...extra: string[]): Promise<any> {
  const { stdout } = await node('await-review', folder, '--timeout', '10', ...extra)
  return JSON.parse(stdout)
}

/** `threatify reply <folder> <target> --file -` with the reply text on stdin. */
async function reply(target: string, text: string, extra: string[] = []): Promise<any> {
  const child = run(process.execPath, [cli, 'reply', folder, target, '--file', '-', ...extra])
  child.child.stdin!.end(text)
  return JSON.parse((await child).stdout)
}

const model = () => fs.readFile(path.join(folder, 'model.yaml'), 'utf8')

test.beforeAll(async () => {
  folder = await fs.mkdtemp(path.join(os.tmpdir(), 'threatify-e2e-'))
  await fs.cp(example, folder, { recursive: true })
  await node('progress', folder, 'Draft complete', '--done')
  const server = await startServe(folder)
  url = server.url
  stop = server.stop
})

test.afterAll(async () => {
  stop?.()
  await fs.rm(folder, { recursive: true, force: true })
})

test('review loop on threads: reply with markdown, mermaid and changes; stage change; explain; mitigate', async ({ page }) => {
  const problems: string[] = []
  page.on('console', m => problems.push(`${m.type()}: ${m.text()}`))
  page.on('pageerror', e => problems.push(`pageerror: ${e.message}`))

  await page.setViewportSize({ width: 1400, height: 900 })
  await page.goto(url)
  const side = page.locator('aside.side')
  const inspector = side.locator('section', { hasText: 'Inspector' })

  // 1. comment on an element
  await page.locator('[data-tf-id="orders-fn"]').click()
  await inspector.getByRole('textbox', { name: 'Reply' }).fill('Orders λ is outside the VPC')
  await page.keyboard.press('Enter')
  const first = await awaitReview()
  expect(first.status).toBe('pending')
  expect(first.threads[0].target).toEqual({ type: 'element', id: 'orders-fn' })
  expect(first.threads[0].pending[0].text).toMatch(/Orders λ is outside the VPC/)
  await expect(side.getByText('Agent is replying…')).toBeVisible()

  // 2. agent reply: markdown, mermaid, one change
  await fs.writeFile(
    path.join(folder, 'changes-1.yaml'),
    `- kind: change
  reason: Reflect the comment
  ops:
    - op: update
      entity: element
      id: orders-fn
      set:
        notable:
          vpc: not attached to the VPC
`,
  )
  await reply(
    first.threads[0].thread,
    'The **VPC** config is missing.\n\n```mermaid\nsequenceDiagram\n  A->>B: hi\n```\n',
    ['--changes', path.join(folder, 'changes-1.yaml')],
  )
  await expect(side.locator('strong', { hasText: 'VPC' }).first()).toBeVisible()
  await expect(side.locator('.thread .mermaid-block svg').first()).toBeVisible()
  await expect(side.getByRole('button', { name: 'Accept' })).toBeVisible()
  expect(problems.filter(p => p.includes('Content Security Policy')), problems.join('\n')).toEqual([])

  // 3. accept the change
  await side.getByRole('button', { name: 'Accept', exact: true }).click()
  await expect.poll(model).toContain('not attached to the VPC')
  await expect(side.getByText('Change accepted')).toBeVisible()

  // 4. stage change to threats; agent answers the event with a new threat
  await page.getByRole('button', { name: /^Model looks right → Threats/ }).click()
  const second = await awaitReview()
  expect(second.stages[0].toStage).toBe('threats')
  await fs.writeFile(
    path.join(folder, 'changes-2.yaml'),
    `- kind: change
  reason: New threat from the VPC finding
  ops:
    - op: add
      entity: threat
      value:
        id: T9
        title: Orders function reachable without network isolation
        targets:
          - orders-fn
        stride:
          - I
        narrative: The function is not attached to the VPC so it reaches the internet directly.
        evidence:
          - kind: file
            ref: acme/orders-api/infra/orders.ts:21
        likelihood: med
        impact: med
        status: open
`,
  )
  await reply(second.stages[0].event, 'Found one threat.', ['--changes', path.join(folder, 'changes-2.yaml'), '--final'])
  await expect(page.getByText('Found one threat.')).toBeVisible()
  await side.locator('section', { hasText: 'Discussion · threats' }).getByRole('button', { name: 'Accept', exact: true }).click()
  const card = page.locator('[data-threat="T9"]')
  await expect(card).toBeVisible()
  await expect(card.locator('.thread')).toBeVisible()

  // 5. explain the threat
  await card.getByRole('button', { name: 'Explain' }).click()
  const third = await awaitReview()
  const item = third.threads.find((t: any) => t.target.id === 'T9').pending[0]
  expect(item.explain).toBe(true)
  expect(item.text).toBe('How would this attack materialize?')
  await reply(third.threads.find((t: any) => t.target.id === 'T9').thread, 'It means exactly that.')

  // 6. triage: mitigate every open threat; the stage button unlocks
  const next = page.getByRole('button', { name: /^Threats triaged → Mitigations/ })
  await card.getByRole('button', { name: 'Mitigate' }).click()
  await expect.poll(async () => parse(await model()).threats.find((t: any) => t.id === 'T9').status).toBe('mitigate')
  await page.locator('[data-threat="T1"]').getByRole('button', { name: 'Mitigate' }).click()
  await expect(next).toBeEnabled()

  expect(problems.filter(p => p.includes('Content Security Policy')), problems.join('\n')).toEqual([])
  expect(problems.filter(p => p.startsWith('pageerror')), problems.join('\n')).toEqual([])
})
