import { createHash } from 'node:crypto'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { cookieName } from './guard.js'

export type RuntimeInfo = { pid: number; port: number; url: string }

const LOCK_STALE_MS = 15_000
const PING_TIMEOUT_MS = 1500

function hashOf(folder: string): string {
  return createHash('sha1').update(path.resolve(folder)).digest('hex')
}

export function runtimeDir(): string {
  return path.join(os.tmpdir(), `threatify-${process.getuid?.() ?? 'user'}`)
}

export function runtimePath(folder: string): string {
  return path.join(runtimeDir(), `${hashOf(folder)}.json`)
}

function lockPath(folder: string): string {
  return path.join(runtimeDir(), `${hashOf(folder)}.lock`)
}

/** Creates the per-user runtime dir if needed and verifies it is a private real directory we own. */
async function ensureRuntimeDir(): Promise<string> {
  const dir = runtimeDir()
  try {
    await fs.mkdir(dir, { mode: 0o700 })
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e
  }
  const st = await fs.lstat(dir)
  if (!st.isDirectory() || st.isSymbolicLink()) throw new Error(`unsafe runtime dir ${dir}: not a real directory`)
  const uid = process.getuid?.()
  if (uid !== undefined && st.uid !== uid) throw new Error(`unsafe runtime dir ${dir}: owned by another user`)
  if ((st.mode & 0o777) !== 0o700) await fs.chmod(dir, 0o700)
  if (((await fs.lstat(dir)).mode & 0o777) !== 0o700) throw new Error(`unsafe runtime dir ${dir}: cannot restrict permissions`)
  return dir
}

/** The runtime file as written, without checking that anything is listening. */
export async function readRuntimeFile(folder: string): Promise<RuntimeInfo | null> {
  try {
    await ensureRuntimeDir()
    const info = JSON.parse(await fs.readFile(runtimePath(folder), 'utf8')) as RuntimeInfo
    if (!Number.isInteger(info.pid) || !Number.isInteger(info.port) || typeof info.url !== 'string') return null
    return info
  } catch {
    return null
  }
}

export function keyOf(info: RuntimeInfo): string | null {
  try {
    return new URL(info.url).searchParams.get('key')
  } catch {
    return null
  }
}

/** Returns the runtime info only if an authenticated ping of the recorded server succeeds. */
export async function readRuntime(folder: string): Promise<RuntimeInfo | null> {
  const info = await readRuntimeFile(folder)
  const key = info ? keyOf(info) : null
  if (!info || !key) return null
  try {
    const res = await fetch(`http://127.0.0.1:${info.port}/api/ping`, {
      headers: { cookie: `${cookieName(info.port)}=${key}` },
      signal: AbortSignal.timeout(PING_TIMEOUT_MS),
    })
    await res.arrayBuffer()
    return res.status === 200 ? info : null
  } catch {
    return null
  }
}

export async function writeRuntime(folder: string, info: RuntimeInfo): Promise<void> {
  const dir = await ensureRuntimeDir()
  const file = runtimePath(folder)
  const tmp = path.join(dir, `${path.basename(file)}.${process.pid}.${Date.now()}.tmp`)
  const fh = await fs.open(tmp, 'wx', 0o600)
  try {
    await fh.writeFile(JSON.stringify(info))
  } finally {
    await fh.close()
  }
  await fs.rename(tmp, file)
}

export async function clearRuntime(folder: string): Promise<void> {
  await fs.rm(runtimePath(folder), { force: true })
}

/** Exclusive spawn lock. Returns a release function, or null if someone else holds a fresh lock. */
export async function acquireLock(folder: string): Promise<(() => Promise<void>) | null> {
  await ensureRuntimeDir()
  const file = lockPath(folder)
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const fh = await fs.open(file, 'wx', 0o600)
      await fh.close()
      return () => fs.rm(file, { force: true })
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e
      try {
        if (Date.now() - (await fs.stat(file)).mtimeMs > LOCK_STALE_MS) await fs.rm(file, { force: true })
        else return null
      } catch { /* lock vanished; retry */ }
    }
  }
  return null
}

export async function lockHeld(folder: string): Promise<boolean> {
  try {
    await fs.access(lockPath(folder))
    return true
  } catch {
    return false
  }
}
