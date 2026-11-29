import { randomBytes } from 'node:crypto'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import http from 'node:http'
import type { Socket } from 'node:net'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { WebSocketServer } from 'ws'
import { COOKIE, createGuard } from './guard.js'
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

export async function startServer(opts: ServerOpts): Promise<RunningServer> {
  const folder = path.resolve(opts.folder)
  const webRoot = opts.webRoot ?? path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../web')
  const idleMs = (opts.idleMinutes ?? 240) * 60_000
  const key = randomBytes(32).toString('hex')
  let lastActivity = Date.now()
  let guard!: ReturnType<typeof createGuard>

  const wss = new WebSocketServer({ noServer: true })
  const sockets = new Set<Socket>()

  const server = http.createServer(async (req, res) => {
    lastActivity = Date.now()
    if (!guard.hostOk(req) || !guard.originOk(req, false)) return send(res, 403, { error: 'forbidden' })
    const url = new URL(req.url ?? '/', 'http://localhost')
    const queryKey = url.searchParams.get('key')
    if (queryKey !== null) {
      if (!guard.keyOk(queryKey)) return send(res, 403, { error: 'forbidden' })
      url.searchParams.delete('key')
      res.writeHead(302, {
        'set-cookie': `${COOKIE}=${key}; HttpOnly; SameSite=Strict; Path=/`,
        location: url.pathname + url.search,
      }).end()
      return
    }
    if (!guard.hasCookie(req)) return send(res, 403, { error: 'forbidden' })
    if (url.pathname.startsWith('/api/') || url.pathname === '/api') return handleApi(folder, req, res, url.pathname)
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, { error: 'method not allowed' })
    await serveStatic(webRoot, url.pathname, res)
  })
  server.on('connection', s => {
    sockets.add(s)
    s.on('close', () => sockets.delete(s))
  })
  server.on('upgrade', (req, socket, head) => {
    lastActivity = Date.now()
    const reject = () => socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n')
    const pathname = new URL(req.url ?? '/', 'http://localhost').pathname
    if (pathname !== '/ws' || !guard.hostOk(req) || !guard.originOk(req, true) || !guard.hasCookie(req)) return reject()
    wss.handleUpgrade(req, socket, head, ws => {
      lastActivity = Date.now()
      ws.on('message', () => { lastActivity = Date.now() })
    })
  })

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(opts.port ?? 0, '127.0.0.1', resolve)
  })
  const port = (server.address() as { port: number }).port
  guard = createGuard(port, key)

  let debounce: NodeJS.Timeout | undefined
  const watcher = fs.watch(folder, { recursive: true }, (_evt, name) => {
    const f = (name ?? '').toString().split(path.sep).join('/')
    if (f === 'review/.lock' || f.endsWith('.tmp')) return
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
    if (Date.now() - lastActivity >= idleMs) void close().then(() => clearRuntime(folder))
  }, Math.min(60_000, Math.max(50, idleMs / 2)))
  idleTimer.unref()

  return { url: `http://127.0.0.1:${port}/?key=${key}`, port, key, close }
}
