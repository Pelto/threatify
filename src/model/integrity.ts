import type { Issue } from './issues.js'
import type { Model } from './schema.js'

export function checkIntegrity(model: Model): Issue[] {
  const issues: Issue[] = []
  const add = (level: Issue['level'], code: string, path: string, message: string) =>
    issues.push({ level, code, path, message })

  const collections = {
    boundaries: model.boundaries,
    elements: model.elements,
    flows: model.flows,
    principals: model.principals,
    threats: model.threats,
    mitigations: model.mitigations,
  }

  const seen = new Map<string, string>()
  for (const [col, items] of Object.entries(collections)) {
    for (const item of items) {
      const prev = seen.get(item.id)
      if (prev) add('error', 'duplicate-id', `${col}.${item.id}.id`, `id "${item.id}" is already used in ${prev}`)
      else seen.set(item.id, col)
    }
  }

  const ids = (items: { id: string }[]) => new Set(items.map(i => i.id))
  const boundaryIds = ids(model.boundaries)
  const elementIds = ids(model.elements)
  const principalIds = ids(model.principals)
  const threatIds = ids(model.threats)
  const flowIds = ids(model.flows)
  const anyIds = new Set(seen.keys())

  const ref = (set: Set<string>, value: string | undefined, path: string, what: string) => {
    if (value !== undefined && !set.has(value)) add('error', 'unknown-ref', path, `"${value}" is not a known ${what}`)
  }
  const refs = (set: Set<string>, values: string[], path: string, what: string) => {
    for (const v of values) ref(set, v, path, what)
  }

  for (const e of model.elements) {
    ref(boundaryIds, e.boundary, `elements.${e.id}.boundary`, 'boundary')
    ref(elementIds, e.parent, `elements.${e.id}.parent`, 'element')
    ref(principalIds, e.principal, `elements.${e.id}.principal`, 'principal')
  }
  for (const b of model.boundaries) ref(boundaryIds, b.parent, `boundaries.${b.id}.parent`, 'boundary')
  for (const f of model.flows) {
    ref(elementIds, f.from, `flows.${f.id}.from`, 'element')
    ref(elementIds, f.to, `flows.${f.id}.to`, 'element')
    if (f.from === f.to) add('warning', 'self-flow', `flows.${f.id}.to`, `flow ${f.id} goes from "${f.from}" to itself`)
  }
  const threatTargets = new Set([...elementIds, ...flowIds, ...boundaryIds, ...principalIds])
  for (const t of model.threats) refs(threatTargets, t.targets, `threats.${t.id}.targets`, 'element, flow, boundary or principal')
  for (const m of model.mitigations) {
    refs(threatIds, m.threats, `mitigations.${m.id}.threats`, 'threat')
    refs(anyIds, m.targets, `mitigations.${m.id}.targets`, 'entity')
  }
  refs(elementIds, model.scope.focus, 'scope.focus', 'element')

  const cycles = (items: { id: string; parent?: string }[], col: string) => {
    const parentOf = new Map(items.map(i => [i.id, i.parent]))
    for (const item of items) {
      const visited = new Set<string>()
      let cur: string | undefined = item.id
      while (cur !== undefined && parentOf.has(cur)) {
        if (visited.has(cur)) {
          if (cur === item.id) add('error', 'cycle', `${col}.${item.id}.parent`, `parent chain of "${item.id}" is cyclic`)
          break
        }
        visited.add(cur)
        cur = parentOf.get(cur)
      }
    }
  }
  cycles(model.boundaries, 'boundaries')
  cycles(model.elements, 'elements')

  const byId = new Map(model.threats.map(t => [t.id, t]))
  const mitigated = new Set<string>()
  for (const m of model.mitigations) {
    for (const tid of m.threats) {
      mitigated.add(tid)
      const t = byId.get(tid)
      if (t && t.status !== 'mitigate') {
        add('warning', 'mitigation-status', `mitigations.${m.id}.threats`, `${m.id} references ${tid}, whose status is "${t.status}" rather than "mitigate"`)
      }
    }
  }
  for (const t of model.threats) {
    if ((t.status === 'accepted' || t.status === 'not-applicable') && !t.rationale?.trim()) {
      add('error', 'missing-rationale', `threats.${t.id}.rationale`, `${t.id} is ${t.status} but has no rationale`)
    }
    if (t.status === 'mitigate' && !mitigated.has(t.id)) {
      add('warning', 'unmitigated', `threats.${t.id}.status`, `${t.id} needs mitigation but no mitigation references it`)
    }
  }
  return issues
}
