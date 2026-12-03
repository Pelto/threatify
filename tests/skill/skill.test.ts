import { execFile } from 'node:child_process'
import fs from 'node:fs/promises'
import path from 'node:path'
import { expect, test } from 'vitest'
import { parse } from 'yaml'
import type { ZodObject } from 'zod'
import { ElementSchema, FlowSchema, ThreatSchema } from '../../src/model/schema.js'
import { ChangeItemSchema } from '../../src/proposal/schema.js'

const REPO = path.resolve(__dirname, '../..')
const SKILL_DIR = path.join(REPO, 'skills/threat-model')
const read = (p: string) => fs.readFile(path.join(SKILL_DIR, p), 'utf8')

test('SKILL.md front matter parses with name threat-model', async () => {
  const text = await read('SKILL.md')
  const m = /^---\n([\s\S]*?)\n---\n/.exec(text)
  expect(m).not.toBeNull()
  const fm = parse(m![1]!) as { name: string; description: string }
  expect(fm.name).toBe('threat-model')
  expect(fm.description.length).toBeGreaterThan(20)
})

test('every references/ path mentioned in SKILL.md exists', async () => {
  const text = await read('SKILL.md')
  const paths = new Set(text.match(/references\/[A-Za-z0-9_./-]+[A-Za-z0-9_/]/g) ?? [])
  expect(paths.size).toBeGreaterThan(0)
  for (const p of paths) await expect(fs.stat(path.join(SKILL_DIR, p)), p).resolves.toBeTruthy()
})

/** Parse `## <heading>` sections, each with a Markdown table whose first column holds `field` names. */
function tableFields(md: string, heading: string): string[] {
  const start = md.indexOf(`\n## ${heading}\n`)
  expect(start, `section ${heading}`).toBeGreaterThanOrEqual(0)
  const rest = md.slice(start + 1)
  const end = rest.indexOf('\n## ', 3)
  const section = end < 0 ? rest : rest.slice(0, end)
  return section
    .split('\n')
    .filter(l => l.startsWith('|'))
    .slice(2) // header + separator
    .map(l => /^\|\s*`([^`]+)`/.exec(l)?.[1])
    .filter((x): x is string => Boolean(x))
}

test.each([
  ['Element', ElementSchema],
  ['Flow', FlowSchema],
  ['Threat', ThreatSchema],
] as [string, ZodObject][])('schema.md %s table matches the zod schema', async (heading, schema) => {
  const fields = tableFields(await read('references/schema.md'), heading)
  expect([...fields].sort()).toEqual(Object.keys(schema.shape).sort())
})

test('SKILL.md documents reply and not proposal.yaml', async () => {
  const text = await read('SKILL.md')
  expect(text).toContain('threatify reply')
  expect(text).toContain('--final')
  expect(text).toContain('await-review <folder> --new')
  expect(text).not.toContain('proposal.yaml')
  expect(text).not.toContain('round-NN')
})

test('every CLI command is documented in SKILL.md and README.md', async () => {
  const dir = path.join(REPO, 'src/cli/commands')
  const names: string[] = []
  for (const f of await fs.readdir(dir)) {
    const m = /\.command\('([a-z-]+)/.exec(await fs.readFile(path.join(dir, f), 'utf8'))
    if (m) names.push(m[1]!)
  }
  expect(names.length).toBeGreaterThan(5)
  const skill = await read('SKILL.md')
  const readme = await fs.readFile(path.join(REPO, 'README.md'), 'utf8')
  for (const n of names) {
    expect(skill, `SKILL.md: threatify ${n}`).toContain(`| \`threatify ${n}`)
    expect(readme, `README.md: threatify ${n}`).toContain(`| \`threatify ${n}`)
  }
})

test('SKILL.md documents every pending item type await-review emits', async () => {
  const file = await fs.readFile(path.join(REPO, 'src/review/threads.ts'), 'utf8')
  const src = file.slice(file.indexOf('export type PendingThread'), file.indexOf('export type PendingStage'))
  const types = [...new Set([...src.matchAll(/\{ type: '([a-z]+)';/g)].map(m => m[1]!))]
  expect(types).toEqual(expect.arrayContaining(['message', 'stale', 'triage', 'rejected']))
  const skill = await read('SKILL.md')
  const schema = await read('references/schema.md')
  for (const t of types) {
    expect(skill, `SKILL.md: ${t}`).toContain(`- \`${t}\`:`)
    expect(schema, `schema.md: ${t}`).toContain(`"type": "${t}"`)
  }
})

test('schema.md change example parses with ChangeItemSchema', async () => {
  const md = await read('references/schema.md')
  const start = md.indexOf('\n## Replies and changes\n')
  expect(start).toBeGreaterThanOrEqual(0)
  const m = /```yaml\n([\s\S]*?)\n```/.exec(md.slice(start))
  expect(m).not.toBeNull()
  const items = parse(m![1]!) as unknown[]
  expect(Array.isArray(items)).toBe(true)
  expect(items.length).toBeGreaterThan(0)
  for (const item of items) expect(ChangeItemSchema.safeParse(item).success, JSON.stringify(item)).toBe(true)
})

test('bin/threatify validate on the example exits 0', async () => {
  const bin = path.join(REPO, 'bin/threatify')
  const code = await new Promise<number>(resolve => {
    execFile(bin, ['validate', path.join(SKILL_DIR, 'references/example')], (e) => {
      resolve(e ? ((e as { code?: number }).code ?? 1) : 0)
    })
  })
  expect(code).toBe(0)
}, 600_000)
