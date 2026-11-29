import { createHash } from 'node:crypto'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

export type RuntimeInfo = { pid: number; port: number; url: string }

export function runtimePath(folder: string): string {
  const hash = createHash('sha1').update(path.resolve(folder)).digest('hex')
  return path.join(os.tmpdir(), 'threatify', `${hash}.json`)
}

export async function readRuntime(folder: string): Promise<RuntimeInfo | null> {
  let info: RuntimeInfo
  try {
    info = JSON.parse(await fs.readFile(runtimePath(folder), 'utf8')) as RuntimeInfo
  } catch {
    return null
  }
  if (!Number.isInteger(info.pid)) return null
  try {
    process.kill(info.pid, 0)
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'EPERM') return null
  }
  return info
}

export async function writeRuntime(folder: string, info: RuntimeInfo): Promise<void> {
  const file = runtimePath(folder)
  await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 })
  await fs.writeFile(file, JSON.stringify(info), { mode: 0o600 })
}

export async function clearRuntime(folder: string): Promise<void> {
  await fs.rm(runtimePath(folder), { force: true })
}
