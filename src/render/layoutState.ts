import fs from 'node:fs/promises'
import path from 'node:path'
import { parse, stringify } from 'yaml'
import { z } from 'zod'
import type { Model } from '../model/schema.js'

export type LayoutState = { expanded: string[]; nudges: Record<string, { dx: number; dy: number }> }

const LayoutSchema = z.object({
  expanded: z.array(z.string()).default([]),
  nudges: z.record(z.string(), z.object({ dx: z.number(), dy: z.number() })).default({}),
})

const RANK = { system: 0, container: 1, component: 2 } as const
const LAYOUT_FILE = 'layout.yaml'

export function defaultLayoutState(model: Model): LayoutState {
  const parents = new Set(model.elements.map(e => e.parent).filter((p): p is string => !!p))
  const level = RANK[model.scope.level]
  const expanded = model.elements.filter(e => parents.has(e.id) && RANK[e.c4] < level).map(e => e.id)
  return { expanded, nudges: {} }
}

export async function loadLayout(folder: string, model: Model): Promise<LayoutState> {
  try {
    const text = await fs.readFile(path.join(folder, LAYOUT_FILE), 'utf8')
    const parsed = LayoutSchema.safeParse(parse(text))
    if (!parsed.success) return defaultLayoutState(model)
    const groups = new Set(model.elements.map(e => e.parent).filter((p): p is string => !!p))
    const known = new Set(model.elements.map(e => e.id))
    return {
      expanded: parsed.data.expanded.filter(id => groups.has(id)),
      nudges: Object.fromEntries(Object.entries(parsed.data.nudges).filter(([id]) => known.has(id))),
    }
  } catch {
    return defaultLayoutState(model)
  }
}

export async function saveLayout(folder: string, state: LayoutState): Promise<void> {
  await fs.writeFile(path.join(folder, LAYOUT_FILE), stringify(state, { lineWidth: 0 }))
}
