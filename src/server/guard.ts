import { timingSafeEqual } from 'node:crypto'
import type { IncomingMessage } from 'node:http'

/** One cookie name per port, so servers on different ports of 127.0.0.1 do not overwrite each other's key. */
export const cookieName = (port: number): string => `tf_key_${port}`

export function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a)
  const y = Buffer.from(b)
  return x.length === y.length && timingSafeEqual(x, y)
}

export function cookieValue(req: IncomingMessage, name: string): string | undefined {
  for (const part of (req.headers.cookie ?? '').split(';')) {
    const i = part.indexOf('=')
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim()
  }
  return undefined
}

export function createGuard(port: number, key: string) {
  const hosts = new Set([`127.0.0.1:${port}`, `localhost:${port}`])
  const origins = new Set([`http://127.0.0.1:${port}`, `http://localhost:${port}`])
  return {
    hostOk: (req: IncomingMessage) => hosts.has(req.headers.host ?? ''),
    /** Origin is required to match whenever present on non-GET or upgrade requests. */
    originOk(req: IncomingMessage, upgrade: boolean): boolean {
      const origin = req.headers.origin
      if (origin === undefined) return true
      if (req.method === 'GET' && !upgrade) return true
      return origins.has(origin)
    },
    hasCookie: (req: IncomingMessage) => safeEqual(cookieValue(req, cookieName(port)) ?? '', key),
    keyOk: (candidate: string | null) => candidate !== null && safeEqual(candidate, key),
  }
}
