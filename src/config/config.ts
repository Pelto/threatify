import fs from 'node:fs/promises'
import path from 'node:path'
import { parse } from 'yaml'
import { z } from 'zod'
import { originUrl } from '../model/git.js'
import { remoteRepoName } from '../model/permalink.js'
import type { RepoSnapshot } from '../model/schema.js'

export type Config = {
  modelsDir: string
  repos: { name: string; path?: string; remote?: string }[]
  cloud: { environment: string; provider: string; account: string; region?: string; profile?: string }[]
}

const RepoSchema = z.strictObject({ name: z.string().min(1), path: z.string().optional(), remote: z.string().optional() })
const CloudSchema = z.strictObject({
  environment: z.string().min(1),
  provider: z.string().min(1),
  account: z.string().min(1),
  region: z.string().optional(),
  profile: z.string().optional(),
})
const PartialConfigSchema = z.strictObject({
  modelsDir: z.string().min(1).optional(),
  repos: z.array(RepoSchema).optional(),
  cloud: z.array(CloudSchema).optional(),
})
type PartialConfig = z.infer<typeof PartialConfigSchema>

export const DEFAULT_MODELS_DIR = 'security/threat-models'

async function exists(p: string): Promise<boolean> {
  try {
    await fs.stat(p)
    return true
  } catch {
    return false
  }
}

/** Nearest ancestor with threatify.yaml, else nearest with .git, else `start`. */
export async function findModelsRoot(start: string): Promise<string> {
  const abs = path.resolve(start)
  for (const marker of ['threatify.yaml', '.git']) {
    let dir = abs
    for (;;) {
      if (await exists(path.join(dir, marker))) return dir
      const parent = path.dirname(dir)
      if (parent === dir) break
      dir = parent
    }
  }
  return abs
}

async function readPartial(file: string): Promise<PartialConfig> {
  let text: string
  try {
    text = await fs.readFile(file, 'utf8')
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return {}
    throw e
  }
  const raw: unknown = parse(text)
  if (raw === null || raw === undefined) return {}
  const parsed = PartialConfigSchema.safeParse(raw)
  if (!parsed.success) {
    throw new Error(`${file}: ${parsed.error.issues.map(i => `${i.path.join('.')}: ${i.message}`).join('; ')}`)
  }
  return parsed.data
}

function mergeBy<T extends object>(base: T[], over: T[], key: keyof T): T[] {
  const out = base.map(x => ({ ...x }))
  for (const o of over) {
    const i = out.findIndex(x => x[key] === o[key])
    if (i >= 0) out[i] = { ...out[i]!, ...o }
    else out.push({ ...o })
  }
  return out
}

export async function loadConfig(root: string): Promise<Config> {
  const base = await readPartial(path.join(root, 'threatify.yaml'))
  const local = await readPartial(path.join(root, 'threatify.local.yaml'))
  return {
    modelsDir: local.modelsDir ?? base.modelsDir ?? DEFAULT_MODELS_DIR,
    repos: mergeBy(base.repos ?? [], local.repos ?? [], 'name'),
    cloud: mergeBy(base.cloud ?? [], local.cloud ?? [], 'environment'),
  }
}

/** Config path wins over the snapshot path; relative paths resolve against `root`. */
export function resolveRepoPath(
  name: string,
  root: string,
  config: Config,
  snapshot?: RepoSnapshot,
): string | undefined {
  const p = config.repos.find(r => r.name === name)?.path ?? snapshot?.path
  return p === undefined ? undefined : path.resolve(root, p)
}

/**
 * Like resolveRepoPath, but when nothing is configured, falls back to the models root itself if it is the named repo:
 * its `origin` remote is `org/repo`, or (no usable remote) its directory name equals the repo part of the name.
 */
export async function resolveRepo(
  name: string,
  root: string,
  config: Config,
  snapshot?: RepoSnapshot,
): Promise<string | undefined> {
  const configured = resolveRepoPath(name, root, config, snapshot)
  if (configured !== undefined) return configured
  const remote = await originUrl(root)
  const fromRemote = remote ? remoteRepoName(remote) : undefined
  if (fromRemote !== undefined) return fromRemote === name ? root : undefined
  return path.basename(root) === name.split('/').pop() ? root : undefined
}
