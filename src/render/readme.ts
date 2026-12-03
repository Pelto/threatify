import { stringify } from 'yaml'
import { parseFileRef } from '../model/fileref.js'
import { permalink } from '../model/permalink.js'
import type { Evidence, Model, Threat } from '../model/schema.js'
import type { ThreadsFile } from '../review/threads.js'
import { boundariesCrossed } from './graph.js'
import { stripControl } from './sanitize.js'

/** Escapes characters that could inject HTML or break inline Markdown text. */
function esc(s: string): string {
  return stripControl(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

/** Escapes text for a single-line Markdown table cell. */
function cell(s: string | undefined): string {
  if (s === undefined) return ''
  return esc(s).replace(/\|/g, '\\|').replace(/\r?\n/g, '<br>')
}

const oneLine = (s: string): string =>
  esc(s).replace(/\[/g, '\\[').replace(/\]/g, '\\]').replace(/\s*\r?\n\s*/g, ' ')

/** Renders multi-line free text as a blockquote so line-start Markdown cannot alter the document structure. */
const quote = (s: string): string =>
  esc(s.trim()).split(/\r?\n/).map(l => (l ? `> ${l}` : '>')).join('\n')

/** Inline code span that cannot be closed early by backticks or newlines inside the text. */
function code(s: string): string {
  const t = stripControl(s).replace(/\s*\n\s*/g, ' ')
  const longest = Math.max(0, ...(t.match(/`+/g) ?? []).map(m => m.length))
  const f = '`'.repeat(longest + 1)
  return longest > 0 || t.startsWith(' ') || t.endsWith(' ') ? `${f} ${t} ${f}` : `${f}${t}${f}`
}

function table(header: string[], rows: string[][]): string {
  if (!rows.length) return 'None.'
  const lines = [`| ${header.join(' | ')} |`, `| ${header.map(() => '---').join(' | ')} |`]
  for (const r of rows) lines.push(`| ${r.join(' | ')} |`)
  return lines.join('\n')
}

function fence(body: string, lang: string): string {
  const longest = Math.max(0, ...(body.match(/`+/g) ?? []).map(m => m.length))
  const f = '`'.repeat(Math.max(3, longest + 1))
  return `${f}${lang}\n${body}\n${f}`
}

function evidenceLine(model: Model, e: Evidence): string {
  switch (e.kind) {
    case 'file': {
      const ref = parseFileRef(e.ref)
      if (!ref) return `\`code\` ${esc(e.ref)}`
      const repo = model.scope.repos.find(r => r.name === ref.repo)
      const safePath = ref.path.split('/').map(encodeURIComponent).join('/')
      let link = repo ? permalink(repo.remote, repo.commit, safePath, ref.start, ref.end) : null
      if (link && /[\s<>]/.test(link)) link = null
      const text = esc(e.ref).replace(/\[/g, '\\[').replace(/\]/g, '\\]')
      const dirty = repo?.dirty.includes(ref.path) ? ' (uncommitted)' : ''
      return `\`code\` ${link ? `[${text}](<${link}>)` : esc(e.ref)}${dirty}`
    }
    case 'resource':
      return `\`resource\` ${code(e.id)}`
    case 'verified':
      return `\`verified\` ${oneLine(e.method)}: ${oneLine(e.description)}${e.command ? ` ${code(e.command)}` : ''}`
    case 'asserted':
      return `\`asserted\` ${oneLine(e.reason)}`
  }
}

function evidenceBlock(model: Model, list: Evidence[]): string[] {
  return ['Evidence:', '', ...list.map(e => `- ${evidenceLine(model, e)}`)]
}

const STATUS_GROUPS: [Threat['status'], string][] = [
  ['open', 'Open'],
  ['mitigate', 'Mitigate'],
  ['accepted', 'Accepted'],
  ['not-applicable', 'Not applicable'],
  ['mitigated', 'Mitigated'],
]

function renderThreat(model: Model, t: Threat): string {
  const out = [`#### ${t.id} · ${oneLine(t.title)}`, '', quote(t.narrative), '']
  out.push(`STRIDE: ${t.stride.join(', ')}`, '')
  out.push(`Likelihood: ${t.likelihood} · Impact: ${t.impact} · Targets: ${t.targets.map(esc).join(', ')}`, '')
  if (t.rationale) out.push(`Rationale: ${oneLine(t.rationale)}`, '')
  if (t.existingControls.length) {
    out.push('Existing controls:', '')
    for (const c of t.existingControls) {
      out.push(`- ${oneLine(c.description)}`)
      for (const e of c.evidence) out.push(`  - ${evidenceLine(model, e)}`)
    }
    out.push('')
  }
  out.push(...evidenceBlock(model, t.evidence))
  return out.join('\n')
}

/** Lines for accepted changes, overridden pushbacks and upheld pushbacks, labelled by thread target. */
export function corrections(threads: ThreadsFile): string[] {
  const lines: string[] = []
  for (const t of threads.threads) {
    const target = t.target
    const label = target.type === 'canvas'
      ? (target.anchor ? `canvas near ${target.anchor.id}` : 'canvas')
      : target.type === 'stage' ? target.stage : target.id
    for (const m of t.messages) {
      for (const c of m.changes ?? []) {
        const d = c.decision
        if (!d) continue
        if (c.kind === 'change' && d.decision === 'accept') {
          lines.push(`${oneLine(label)}: ${oneLine(c.reason)}`)
        } else if (c.kind === 'pushback' && d.decision === 'override') {
          lines.push(`${oneLine(label)} (override): ${oneLine(c.reason)}${d.reason ? ` — user: ${oneLine(d.reason)}` : ''}`)
        } else if (c.kind === 'pushback' && d.decision === 'accept') {
          lines.push(`${oneLine(label)} (agent pushback upheld): ${oneLine(c.message ?? c.reason)}`)
        }
      }
    }
  }
  return lines
}

export function renderReadme(model: Model, threads: ThreadsFile, opts: { diagramFile: string }): string {
  const counts: Record<string, number> = {}
  for (const [s] of STATUS_GROUPS) counts[s] = model.threats.filter(t => t.status === s).length
  const front = stringify({
    title: model.title,
    date: model.scope.date,
    environment: model.scope.environment,
    repos: model.scope.repos.map(r => `${r.name}@${r.commit.slice(0, 12)}`),
    request: model.scope.request,
    threats: counts,
  })

  const sections: string[] = [`---\n${front}---`]
  sections.push(`# ${oneLine(model.title)}`, quote(model.scope.interpretation), `![diagram](${opts.diagramFile})`)

  const boundaryOf = new Map(model.elements.map(e => [e.id, e.boundary]))
  sections.push(
    '## Elements',
    table(
      ['id', 'name', 'kind', 'tech', 'boundary', 'principal', 'auth checkpoint'],
      model.elements.map(e => [
        cell(e.id), cell(e.name), e.kind, cell(e.tech), cell(e.boundary), cell(e.principal),
        e.authCheckpoint ? '✓' : '',
      ]),
    ),
    '## Flows',
    table(
      ['id', 'from', 'to', 'label', 'protocol', 'authn', 'classification', 'crosses'],
      model.flows.map(f => {
        const a = boundaryOf.get(f.from)
        const b = boundaryOf.get(f.to)
        const crossed = a !== undefined && b !== undefined ? boundariesCrossed(model, a, b) : []
        return [
          cell(f.id), cell(f.from), cell(f.to), cell(f.label), cell(f.protocol), cell(f.authn),
          cell(f.data?.classification), cell(crossed.join(', ')),
        ]
      }),
    ),
    '## Boundaries',
    table(
      ['id', 'name', 'kind', 'parent', 'provider/native'],
      model.boundaries.map(b => [
        cell(b.id), cell(b.name), b.kind, cell(b.parent),
        cell([b.provider, b.native].filter(Boolean).join(' / ')),
      ]),
    ),
  )

  sections.push('## Principals')
  if (!model.principals.length) sections.push('None.')
  for (const p of model.principals) {
    const out = [`### ${esc(p.name ?? p.id)} (${esc(p.id)})`, '', `Kind: ${esc(p.kind)}${p.provider ? ` · Provider: ${esc(p.provider)}` : ''}`, '']
    out.push('Trust:', '', ...(p.trust.length ? p.trust.map(t => `- ${esc(t)}`) : ['- None']), '')
    out.push('Permissions:', '')
    if (!p.permissions.length) out.push('- None')
    for (const g of p.permissions) {
      const note = g.note ? ` — ${oneLine(g.note)}` : ''
      out.push(`- ${g.broad ? '⚠ ' : ''}${g.actions.map(code).join(', ')} on ${g.resources.map(code).join(', ')}${note}`)
    }
    sections.push(out.join('\n'))
  }

  sections.push('## Threats')
  if (!model.threats.length) sections.push('None.')
  for (const [status, heading] of STATUS_GROUPS) {
    const ts = model.threats.filter(t => t.status === status)
    if (!ts.length) continue
    sections.push(`### ${heading}`, ...ts.map(t => renderThreat(model, t)))
  }

  sections.push('## Mitigations')
  if (!model.mitigations.length) sections.push('None.')
  for (const m of model.mitigations) {
    const targets = m.targets.length ? ` — targets ${m.targets.map(esc).join(', ')}` : ''
    sections.push(
      `- [ ] **${m.id} · ${oneLine(m.title)}** (${m.priority}) — addresses ${m.threats.join(', ')}${targets} — ${oneLine(m.description)}` +
        `${m.owner ? ` — owner: ${oneLine(m.owner)}` : ''}\n\n${fence(m.change, 'change').split('\n').map(l => `  ${l}`).join('\n')}`,
    )
  }

  sections.push('## Corrections made during review')
  const cs = corrections(threads)
  sections.push(cs.length ? cs.map(c => `- ${c}`).join('\n') : 'None.')

  return sections.join('\n\n') + '\n'
}
