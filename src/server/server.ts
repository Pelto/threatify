import { createHash, randomBytes } from 'node:crypto'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import http from 'node:http'
import type { Socket } from 'node:net'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { WebSocketServer } from 'ws'
import { cookieName, createGuard } from './guard.js'
import { handleApi, send } from './routes.js'
import { clearRuntime } from './runtime.js'

export type ServerOpts = { folder: string; port?: number; webRoot?: string; idleMinutes?: number }
export type RunningServer = { url: string; port: number; key: string; close(): Promise<void> }

const CSP = "default-src 'self'; connect-src 'self' ws://127.0.0.1:* ws://localhost:*; img-src 'self' data:; style-src 'self' 'unsafe-inline'"
const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.ico': 'image/x-icon', '.map': 'application/json', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8',
}
const PLACEHOLDER = '<!doctype html><meta charset="utf-8"><title>Threatify</title><p>Threatify server is running; the web UI is not built yet.'

async function serveStatic(webRoot: string, pathname: string, res: http.ServerResponse): Promise<void> {
  const root = path.resolve(webRoot)
  let rel: string
  try {
    rel = decodeURIComponent(pathname)
  } catch {
    return send(res, 400, { error: 'bad path' })
  }
  if (rel.includes('\0')) return send(res, 400, { error: 'bad path' })
  if (rel.split(/[\\/]/).includes('..')) return send(res, 403, { error: 'forbidden' })
  const target = path.resolve(root, '.' + path.posix.normalize('/' + rel))
  if (target !== root && !target.startsWith(root + path.sep)) return send(res, 403, { error: 'forbidden' })
  const html = (body: string | Buffer) => {
    res.writeHead(200, { 'content-type': TYPES['.html']!, 'x-content-type-options': 'nosniff', 'content-security-policy': CSP }).end(body)
  }
  try {
    const st = await fsp.stat(target)
    if (st.isFile()) {
      const type = TYPES[path.extname(target).toLowerCase()] ?? 'application/octet-stream'
      const body = await fsp.readFile(target)
      if (type.startsWith('text/html')) return html(body)
      res.writeHead(200, { 'content-type': type, 'x-content-type-options': 'nosniff' }).end(body)
      return
    }
  } catch { /* fall through to SPA fallback */ }
  try {
    html(await fsp.readFile(path.join(root, 'index.html')))
  } catch {
    if (pathname === '/') html(PLACEHOLDER)
    else send(res, 404, { error: 'not found' })
  }
}

/** 40000 + (sha1(folder) mod 20000). */
export const defaultPort = (folder: string) => 40000 + (createHash('sha1').update(folder).digest().readUInt32BE(0) % 20000)

export async function startServer(opts: ServerOpts): Promise<RunningServer> {
  const folder = path.resolve(opts.folder)
  const webRoot = opts.webRoot ?? path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../web')
  const idleMs = (opts.idleMinutes ?? 240) * 60_000
  const key = randomBytes(32).toString('hex')
  let lastActivity = Date.now()
  let guard!: ReturnType<typeof createGuard>

  const wss = new WebSocketServer({ noServer: true })
  const sockets = new Set<Socket>()

  /** Origin-form targets only; anything else (e.g. "//", absolute or authority forms) is rejected. */
  const parseTarget = (raw: string | undefined): URL | null => {
    if (!raw || !raw.startsWith('/') || raw.startsWith('//') || raw.startsWith('/\\')) return null
    try {
      return new URL(raw, 'http://localhost')
    } catch {
      return null
    }
  }

  const handle = async (req: http.IncomingMessage, res: http.ServerResponse): Promise<void> => {
    if (!guard.hostOk(req) || !guard.originOk(req, false)) return send(res, 403, { error: 'forbidden' })
    const url = parseTarget(req.url)
    if (!url) return send(res, 400, { error: 'bad request' })
    const queryKey = url.searchParams.get('key')
    if (queryKey !== null) {
      if (!guard.keyOk(queryKey)) return send(res, 403, { error: 'forbidden' })
      lastActivity = Date.now()
      url.searchParams.delete('key')
      res.writeHead(302, {
        'set-cookie': `${cookieName(port)}=${key}; HttpOnly; SameSite=Strict; Path=/`,
        location: url.pathname.replace(/^\/+/, '/') + url.search,
      }).end()
      return
    }
    if (!guard.hasCookie(req)) return send(res, 403, { error: 'forbidden' })
    lastActivity = Date.now()
    if (url.pathname === '/api/ping' && req.method === 'GET') {
      res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end('{"ok":true}')
      return
    }
    if (url.pathname === '/api/shutdown') {
      if (req.method !== 'POST') return send(res, 405, { error: 'method not allowed' })
      if (!(req.headers['content-type'] ?? '').toLowerCase().startsWith('application/json')) return send(res, 415, { error: 'content-type must be application/json' })
      await clearRuntime(folder)
      res.writeHead(202, { 'content-type': 'application/json', 'cache-control': 'no-store', connection: 'close' }).end('{"status":"stopping"}')
      res.on('finish', () => { setImmediate(() => void close()) })
      return
    }
    if (url.pathname.startsWith('/api/') || url.pathname === '/api') return handleApi(folder, req, res, url.pathname)
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, { error: 'method not allowed' })
    await serveStatic(webRoot, url.pathname, res)
  }

  const server = http.createServer((req, res) => {
    handle(req, res).catch(() => {
      if (!res.headersSent) send(res, 500, { error: 'internal error' })
      else res.destroy()
    })
  })
  server.on('clientError', (_err, sock) => { sock.destroy() })
  server.on('connection', s => {
    sockets.add(s)
    s.on('close', () => sockets.delete(s))
    s.on('error', () => s.destroy())
  })
  server.on('upgrade', (req, socket, head) => {
    socket.on('error', () => socket.destroy())
    try {
      const reject = () => socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n')
      const url = parseTarget(req.url)
      if (!url) return void socket.destroy()
      if (url.pathname !== '/ws' || !guard.hostOk(req) || !guard.originOk(req, true) || !guard.hasCookie(req)) return reject()
      lastActivity = Date.now()
      wss.handleUpgrade(req, socket, head, ws => {
        lastActivity = Date.now()
        ws.on('error', () => ws.terminate())
        ws.on('message', () => { lastActivity = Date.now() })
      })
    } catch {
      socket.destroy()
    }
  })

  const listen = (port: number) =>
    new Promise<void>((resolve, reject) => {
      server.once('error', reject)
      server.listen(port, '127.0.0.1', () => {
        server.off('error', reject)
        resolve()
      })
    })
  if (opts.port !== undefined) await listen(opts.port)
  else {
    // a deterministic port keeps the origin (and so localStorage drafts) stable across restarts
    try {
      await listen(defaultPort(folder))
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EADDRINUSE') throw e
      await listen(0)
    }
  }
  const port = (server.address() as { port: number }).port
  guard = createGuard(port, key)

  let debounce: NodeJS.Timeout | undefined
  const watcher = fs.watch(folder, { recursive: true }, (_evt, name) => {
    const f = (name ?? '').toString().split(path.sep).join('/')
    if (f === 'review/.lock' || f === 'review/.listening' || f.endsWith('.tmp')) return
    clearTimeout(debounce)
    debounce = setTimeout(() => {
      for (const c of wss.clients) if (c.readyState === c.OPEN) c.send(JSON.stringify({ type: 'changed' }))
    }, 150)
  })
  watcher.on('error', () => { /* folder removed; nothing to watch */ })

  let closing: Promise<void> | undefined
  const close = (): Promise<void> => (closing ??= (async () => {
    clearInterval(idleTimer)
    clearTimeout(debounce)
    watcher.close()
    for (const c of wss.clients) c.terminate()
    wss.close()
    for (const s of sockets) s.destroy()
    await new Promise<void>(r => server.close(() => r()))
  })())

  const idleTimer = setInterval(() => {
    if (wss.clients.size > 0) return // an open page counts as activity
    if (Date.now() - lastActivity >= idleMs) void close().then(() => clearRuntime(folder))
  }, Math.min(60_000, Math.max(50, idleMs / 2)))
  idleTimer.unref()

  return { url: `http://127.0.0.1:${port}/?key=${key}`, port, key, close }
}
