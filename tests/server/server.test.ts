import { execFile } from 'node:child_process'
import fs from 'node:fs/promises'
import http from 'node:http'
import net from 'node:net'
import { spawn } from 'node:child_process'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, test } from 'vitest'
import WebSocket from 'ws'
import { loadModel, saveModel } from '../../src/model/io.js'
import { readRuntime, runtimePath, writeRuntime } from '../../src/server/runtime.js'
import { readThreads, reply } from '../../src/review/threads.js'
import { startServer } from '../../src/server/server.js'

const REPO = path.resolve(__dirname, '../..')
const CLI = path.join(REPO, 'src/cli/index.ts')
const EX = path.join(REPO, 'skills/threat-model/references/example')

let dir: string
let folder: string
let server: Awaited<ReturnType<typeof startServer>> | undefined
beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'tf-srv-'))
  folder = path.join(dir, 'm')
  await fs.mkdir(folder)
  const r = await loadModel(EX)
  if (!r.ok) throw new Error('fixture')
  await saveModel(folder, r.model)
  await fs.cp(path.join(EX, 'attachments'), path.join(folder, 'attachments'), { recursive: true })
})
afterEach(async () => {
  await server?.close()
  server = undefined
})

async function start(opts: { webRoot?: string; idleMinutes?: number } = {}) {
  server = await startServer({ folder, webRoot: path.join(dir, 'nope'), ...opts })
  return server
}
const base = () => `http://127.0.0.1:${server!.port}`
const cookie = () => `tf_key_${server!.port}=${server!.key}`
const json = (body: unknown, extra: Record<string, string> = {}) => ({
  method: 'POST',
  headers: { 'content-type': 'application/json', cookie: cookie(), ...extra },
  body: JSON.stringify(body),
})

function rawRequest(port: number, p: string, headers: Record<string, string>): Promise<number> {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path: p, headers }, res => {
      res.resume()
      resolve(res.statusCode!)
    })
    req.on('error', reject)
    req.end()
  })
}

test('auth: 403 without cookie, key exchanged for cookie via 302', async () => {
  await start()
  expect((await fetch(`${base()}/api/state`)).status).toBe(403)
  const r = await fetch(`${base()}/?key=${server!.key}`, { redirect: 'manual' })
  expect(r.status).toBe(302)
  expect(r.headers.get('location')).toBe('/')
  const sc = r.headers.get('set-cookie')!
  expect(sc).toContain(`tf_key_${server!.port}=${server!.key}`)
  expect(sc).toContain('HttpOnly')
  expect(sc).toContain('SameSite=Strict')
  expect((await fetch(`${base()}/?key=wrong`, { redirect: 'manual' })).status).toBe(403)
  expect((await fetch(`${base()}/`)).status).toBe(403)
  expect(server!.url).toBe(`${base()}/?key=${server!.key}`)
})

test('state with cookie; api is no-store', async () => {
  await start()
  const r = await fetch(`${base()}/api/state`, { headers: { cookie: cookie() } })
  expect(r.status).toBe(200)
  expect(r.headers.get('cache-control')).toBe('no-store')
  const s = await r.json()
  expect(s.current.status).toBe('awaiting-user')
  expect(s.model).not.toBeNull()
  expect(s.rounds).toBeUndefined()
})

test('rejects wrong Host and foreign Origin', async () => {
  await start()
  expect(await rawRequest(server!.port, '/api/state', { host: `evil.example:${server!.port}`, cookie: cookie() })).toBe(403)
  expect(await rawRequest(server!.port, '/api/state', { host: `localhost:${server!.port}`, cookie: cookie() })).toBe(200)
  const r = await fetch(`${base()}/api/threads`, json({ target: { type: 'stage', stage: 'model' }, text: 'x' }, { origin: 'http://evil.example' }))
  expect(r.status).toBe(403)
  const ok = await fetch(`${base()}/api/state`, { headers: { cookie: cookie() } })
  expect((await ok.json()).current.working).toBe(0)
})

test('the round routes are gone', async () => {
  await start()
  expect((await fetch(`${base()}/api/submit`, json({ type: 'comments', comments: [], triage: [] }))).status).toBe(404)
  expect((await fetch(`${base()}/api/decide`, json({ round: 1, decisions: [] }))).status).toBe(404)
})

test('content-type and size checks', async () => {
  await start()
  const post = (init: RequestInit) => fetch(`${base()}/api/threads`, { method: 'POST', ...init })
  expect((await post({ headers: { cookie: cookie() }, body: '{}' })).status).toBe(415)
  expect((await post({ headers: { cookie: cookie(), 'content-type': 'application/json' }, body: '{nope' })).status).toBe(400)
  expect((await post({ headers: { cookie: cookie(), 'content-type': 'application/json' }, body: 'x'.repeat(1_100_000) })).status).toBe(413)
})

test('layout PUT persists and state reflects it', async () => {
  await start()
  const layout = { expanded: [], nudges: {} }
  const r = await fetch(`${base()}/api/layout`, { ...json(layout), method: 'PUT' })
  expect(r.status).toBe(204)
  await fs.access(path.join(folder, 'layout.yaml'))
})

test('broken model.yaml gives model null, never 500; restoring recovers', async () => {
  await start()
  const good = await fs.readFile(path.join(folder, 'model.yaml'), 'utf8')
  await fs.writeFile(path.join(folder, 'model.yaml'), 'elements: [')
  const r = await fetch(`${base()}/api/state`, { headers: { cookie: cookie() } })
  expect(r.status).toBe(200)
  const s = await r.json()
  expect(s.model).toBeNull()
  expect(s.layout).toEqual({ expanded: [], nudges: {} })
  expect(s.issues.some((i: { code: string }) => i.code === 'yaml-syntax')).toBe(true)
  await fs.writeFile(path.join(folder, 'model.yaml'), good)
  const s2 = await (await fetch(`${base()}/api/state`, { headers: { cookie: cookie() } })).json()
  expect(s2.model).not.toBeNull()
})

test('static: placeholder, traversal rejected, SPA fallback, headers', async () => {
  const web = path.join(dir, 'web')
  await start()
  const ph = await fetch(`${base()}/`, { headers: { cookie: cookie() } })
  expect(ph.status).toBe(200)
  expect(ph.headers.get('content-security-policy')).toContain("default-src 'self'")
  expect(ph.headers.get('x-content-type-options')).toBe('nosniff')
  await server!.close()
  await fs.mkdir(web)
  await fs.writeFile(path.join(web, 'index.html'), '<h1>idx</h1>')
  await fs.writeFile(path.join(web, 'a.js'), 'x')
  await fs.writeFile(path.join(dir, 'secret.txt'), 'secret')
  await start({ webRoot: web })
  const h = { cookie: cookie() }
  expect(await (await fetch(`${base()}/some/route`, { headers: h })).text()).toBe('<h1>idx</h1>')
  expect((await fetch(`${base()}/a.js`, { headers: h })).headers.get('content-type')).toContain('javascript')
  expect(await rawRequest(server!.port, '/..%2fsecret.txt', { host: `127.0.0.1:${server!.port}`, cookie: cookie() })).not.toBe(200)
  // the URL parser collapses /%2e%2e/ before routing; it must still never leak files outside webRoot
  expect(await (await fetch(`${base()}/%2e%2e/secret.txt`, { headers: h })).text()).not.toContain('secret')
  expect((await fetch(`${base()}/api/nope`, { headers: h })).status).toBe(404)
})

function openWs(headers: Record<string, string>): Promise<WebSocket> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${server!.port}/ws`, { headers })
    ws.on('open', () => resolve(ws))
    ws.on('unexpected-response', (_q, res) => reject(new Error(String(res.statusCode))))
    ws.on('error', reject)
  })
}

test('websocket: auth required, origin checked, changed event on file write', async () => {
  await start()
  await expect(openWs({})).rejects.toThrow('403')
  await expect(openWs({ cookie: cookie(), origin: 'http://evil.example' })).rejects.toThrow('403')
  const ws = await openWs({ cookie: cookie() })
  const got = new Promise<string>(resolve => ws.on('message', d => resolve(String(d))))
  await fs.writeFile(path.join(folder, 'touch.txt'), 'x')
  expect(JSON.parse(await Promise.race([got, new Promise<string>((_, rej) => setTimeout(() => rej(new Error('timeout')), 1000))]))).toEqual({ type: 'changed' })
  ws.close()
})

test('idle timeout closes the server', async () => {
  await start({ idleMinutes: 0.0005 })
  const port = server!.port
  await new Promise(r => setTimeout(r, 400))
  await expect(fetch(`http://127.0.0.1:${port}/api/state`)).rejects.toThrow()
}, 10_000)


function rawSocket(port: number, payload: string): Promise<string> {
  return new Promise(resolve => {
    const sock = net.connect(port, '127.0.0.1', () => sock.write(payload))
    let data = ''
    sock.on('data', d => { data += d })
    sock.on('close', () => resolve(data))
    sock.on('error', () => resolve(data))
    setTimeout(() => { sock.destroy() }, 2000)
  })
}
const alive = async () => (await fetch(`${base()}/api/state`, { headers: { cookie: cookie() } })).status === 200

test('malformed targets: 400 and the server survives', async () => {
  await start()
  const host = `127.0.0.1:${server!.port}`
  for (const target of ['//', '//api/state', '/%']) {
    const out = await rawSocket(server!.port, `GET ${target} HTTP/1.1\r\nHost: ${host}\r\nCookie: ${cookie()}\r\nConnection: close\r\n\r\n`)
    if (target === '/%') expect(out).not.toContain('"model"')
    else expect(out.startsWith('HTTP/1.1 400')).toBe(true)
    expect(await alive()).toBe(true)
  }
  const up = await rawSocket(server!.port, `GET // HTTP/1.1\r\nHost: ${host}\r\nCookie: ${cookie()}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\r\n`)
  expect(up).not.toContain('101')
  expect(await alive()).toBe(true)
  const garbage = await rawSocket(server!.port, 'NOT HTTP AT ALL\r\n\r\n')
  expect(garbage).not.toContain('200')
  expect(await alive()).toBe(true)
})

test('HEAD/OPTIONS without cookie 403; Origin null and empty Host 403; case/double slash are not the API', async () => {
  await start()
  for (const method of ['HEAD', 'OPTIONS']) {
    const r = await fetch(`${base()}/api/state`, { method })
    expect(r.status).toBe(403)
  }
  const host = `127.0.0.1:${server!.port}`
  expect(await fetch(`${base()}/api/threads`, json({}, { origin: 'null' })).then(r => r.status)).toBe(403)
  const empty = await rawSocket(server!.port, `GET /api/state HTTP/1.1\r\nHost:\r\nCookie: ${cookie()}\r\nConnection: close\r\n\r\n`)
  expect(empty.startsWith('HTTP/1.1 403')).toBe(true)
  for (const p of ['/API/state', '//api/state']) {
    const out = await rawSocket(server!.port, `GET ${p} HTTP/1.1\r\nHost: ${host}\r\nCookie: ${cookie()}\r\nConnection: close\r\n\r\n`)
    expect(out).not.toContain('"model"')
    expect(out).not.toContain('200 OK\r\ncontent-type: application/json')
  }
})

test('redirect keeps other query params and collapses leading slashes', async () => {
  await start()
  const r = await fetch(`${base()}/x?a=1&key=${server!.key}`, { redirect: 'manual' })
  expect(r.status).toBe(302)
  expect(r.headers.get('location')).toBe('/x?a=1')
})

test('shutdown: needs cookie and json, replies 202, then server is gone and runtime cleared', async () => {
  await start()
  await writeRuntime(folder, { pid: process.pid, port: server!.port, url: server!.url })
  expect((await fetch(`${base()}/api/shutdown`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).status).toBe(403)
  expect((await fetch(`${base()}/api/shutdown`, json({}, { origin: 'http://evil.example' }))).status).toBe(403)
  expect((await fetch(`${base()}/api/shutdown`, { method: 'POST', headers: { cookie: cookie() } })).status).toBe(415)
  expect((await fetch(`${base()}/api/shutdown`, json({}))).status).toBe(202)
  await new Promise(r => setTimeout(r, 300))
  await expect(fetch(`${base()}/api/state`)).rejects.toThrow()
  await expect(fs.access(runtimePath(folder))).rejects.toThrow()
})

test('idle timeout clears the runtime file', async () => {
  await start({ idleMinutes: 0.0005 })
  await writeRuntime(folder, { pid: process.pid, port: server!.port, url: server!.url })
  await fs.access(runtimePath(folder))
  await new Promise(r => setTimeout(r, 500))
  await expect(fs.access(runtimePath(folder))).rejects.toThrow()
}, 10_000)

test('runtime dir is private to the user', async () => {
  await writeRuntime(folder, { pid: 1, port: 1, url: 'http://127.0.0.1:1/?key=x' })
  const d = path.dirname(runtimePath(folder))
  const st = await fs.lstat(d)
  expect(st.isDirectory()).toBe(true)
  expect(st.mode & 0o777).toBe(0o700)
  expect((await fs.stat(runtimePath(folder))).mode & 0o777).toBe(0o600)
  expect(d).not.toBe(path.join(os.tmpdir(), 'threatify'))
  await fs.rm(runtimePath(folder), { force: true })
})

function cli(...args: string[]): Promise<{ code: number; stdout: string }> {
  return new Promise(resolve => {
    execFile('npx', ['tsx', CLI, ...args], { cwd: dir }, (e, stdout) => resolve({ code: e ? 1 : 0, stdout }))
  })
}

test('CLI serve detached, idempotent, stop', async () => {
  const a = await cli('serve', folder)
  expect(a.code).toBe(0)
  const info = JSON.parse(a.stdout)
  try {
    expect(info.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/\?key=[0-9a-f]{64}$/)
    const b = JSON.parse((await cli('serve', folder)).stdout)
    expect(b.pid).toBe(info.pid)
    expect((await readRuntime(folder))?.pid).toBe(info.pid)
    const s = await cli('stop', folder)
    expect(JSON.parse(s.stdout)).toEqual({ status: 'stopped' })
    expect(await readRuntime(folder)).toBeNull()
    for (let i = 0; i < 30; i++) { try { process.kill(info.pid, 0) } catch { break }; await new Promise(r => setTimeout(r, 100)) }
    expect(() => process.kill(info.pid, 0)).toThrow()
    expect(JSON.parse((await cli('stop', folder)).stdout)).toEqual({ status: 'not-running' })
  } finally {
    try { process.kill(info.pid, 'SIGKILL') } catch { /* already gone */ }
  }
}, 40_000)


test('CLI stop never signals a bystander pid when the server is not running', async () => {
  const sleeper = spawn('sleep', ['60'], { stdio: 'ignore' })
  try {
    await writeRuntime(folder, { pid: sleeper.pid!, port: 1, url: 'http://127.0.0.1:1/?key=abc' })
    expect(JSON.parse((await cli('stop', folder)).stdout)).toEqual({ status: 'not-running' })
    expect(() => process.kill(sleeper.pid!, 0)).not.toThrow()
    await expect(fs.access(runtimePath(folder))).rejects.toThrow()
  } finally {
    sleeper.kill('SIGKILL')
  }
}, 20_000)

test('CLI concurrent serve gives one server', async () => {
  const [a, b] = await Promise.all([cli('serve', folder), cli('serve', folder)])
  try {
    expect(a.code).toBe(0)
    expect(b.code).toBe(0)
    expect(JSON.parse(a.stdout).pid).toBe(JSON.parse(b.stdout).pid)
    await expect(fs.access(runtimePath(folder).replace(/\.json$/, '.lock'))).rejects.toThrow()
  } finally {
    await cli('stop', folder)
  }
}, 40_000)

test('CLI serve fails fast when the child cannot start', async () => {
  const blocker = net.createServer()
  await new Promise<void>(r => blocker.listen(0, '127.0.0.1', r))
  const port = (blocker.address() as net.AddressInfo).port
  try {
    const t = Date.now()
    const r = await cli('serve', folder, '--port', String(port))
    expect(r.code).toBe(1)
    expect(Date.now() - t).toBeLessThan(9000)
  } finally {
    blocker.close()
  }
}, 20_000)

test('uses the same default port for the same folder across restarts', async () => {
  const a = await startServer({ folder, webRoot: path.join(dir, 'nope') })
  const port = a.port
  await a.close()
  server = await startServer({ folder, webRoot: path.join(dir, 'nope') })
  expect(server.port).toBe(port)
})

test('ping: cheap, authenticated, and the cookie name is per port', async () => {
  await start()
  expect((await fetch(`${base()}/api/ping`)).status).toBe(403)
  expect((await fetch(`${base()}/api/ping`, { headers: { cookie: `tf_key=${server!.key}` } })).status).toBe(403)
  const r = await fetch(`${base()}/api/ping`, { headers: { cookie: cookie() } })
  expect(r.status).toBe(200)
  expect(await r.json()).toEqual({ ok: true })
})

test('idle shutdown is skipped while a websocket client is connected', async () => {
  await start({ idleMinutes: 0.0005 })
  const ws = await openWs({ cookie: cookie() })
  await new Promise(r => setTimeout(r, 600))
  expect((await fetch(`${base()}/api/ping`, { headers: { cookie: cookie() } })).status).toBe(200)
  ws.close()
  await new Promise(r => setTimeout(r, 600))
  await expect(fetch(`${base()}/api/ping`)).rejects.toThrow()
}, 10_000)

const el = { type: 'element', id: 'orders-fn' }
const post = (p: string, body: unknown = {}) => fetch(`${base()}${p}`, json(body))
const writeDraft = async (done: boolean) => {
  await fs.mkdir(path.join(folder, 'review'), { recursive: true })
  await fs.writeFile(path.join(folder, 'review/draft.json'), JSON.stringify({ startedAt: '2026-01-01T00:00:00Z', done, entries: [] }))
}
const getState = async () => (await fetch(`${base()}/api/state`, { headers: { cookie: cookie() } })).json()

test('state carries threads, review status and listeningAt', async () => {
  await start()
  let s = await getState()
  expect(s.threads).toEqual({ threads: [], events: [] })
  expect(s.listeningAt).toBeNull()
  expect(s.current).toMatchObject({ stage: 'model', status: 'awaiting-user', working: 0 })
  await post('/api/threads', { target: el, text: 'why?' })
  await fs.writeFile(path.join(folder, 'review/.listening'), '')
  s = await getState()
  expect(s.current).toMatchObject({ status: 'agent-working', working: 1 })
  expect(Date.now() - Date.parse(s.listeningAt)).toBeLessThan(10_000)
})

test('canvas threads accept an anchor and near context and refuse malformed ones', async () => {
  await start()
  const target = {
    type: 'canvas', x: 40, y: 50,
    anchor: { type: 'flow', id: 'f1', dx: 3, dy: 4 },
    near: { elements: ['orders-fn'], flows: ['f1'] },
  }
  const r = await post('/api/threads', { target, text: 'here' })
  expect(r.status).toBe(200)
  expect((await r.json()).thread.target).toEqual(target)
  expect((await post('/api/threads', { target: { type: 'canvas', x: 1, y: 2 }, text: 'old shape' })).status).toBe(200)
  expect((await post('/api/threads', { target: { ...target, anchor: { type: 'stage', id: 'x', dx: 0, dy: 0 } }, text: 'x' })).status).toBe(422)
  expect((await post('/api/threads', { target: { ...target, near: { elements: ['a', 'b', 'c', 'd'], flows: [] } }, text: 'x' })).status).toBe(422)
  expect((await post('/api/threads', { target: { ...target, near: { elements: [''], flows: [] } }, text: 'x' })).status).toBe(422)
})

test('threads: post, append, resolve, reopen; 422 bad body, 404 unknown, 409 on threat resolve', async () => {
  await start()
  const a = await post('/api/threads', { target: el, text: 'one' })
  expect(a.status).toBe(200)
  const { thread, message } = await a.json()
  expect(thread.id).toBe('th-1')
  expect(message.text).toBe('one')
  const b = await post('/api/threads/th-1/messages', { text: 'two' })
  expect(b.status).toBe(200)
  expect((await b.json()).thread.messages).toHaveLength(2)
  expect((await (await post('/api/threads/th-1/resolve')).json()).thread.resolved).toBe(true)
  expect((await (await post('/api/threads/th-1/reopen')).json()).thread.resolved).toBe(false)
  expect((await post('/api/threads', { target: { type: 'nope' }, text: 'x' })).status).toBe(422)
  expect((await post('/api/threads', { target: el })).status).toBe(422)
  expect((await post('/api/threads/th-1/messages', {})).status).toBe(422)
  expect((await post('/api/threads', { target: el, text: '  ' })).status).toBe(409)
  expect((await post('/api/threads/th-9/messages', { text: 'x' })).status).toBe(404)
  expect((await post('/api/threads/th-9/resolve')).status).toBe(404)
  await post('/api/threads', { target: { type: 'threat', id: 'T1' }, text: 'q' })
  expect((await post('/api/threads/th-2/resolve')).status).toBe(409)
  expect((await post('/api/threads/th-2/reopen')).status).toBe(409)
})

test('threads: explain is the fixed question', async () => {
  await start()
  const r = await post('/api/threads', { target: { type: 'threat', id: 'T1' }, text: 'How would this attack materialize?', explain: true })
  expect(r.status).toBe(200)
  expect((await r.json()).message.explain).toBe(true)
})

test('change decide: reject with a reason stores it and queues a notify event', async () => {
  await start()
  await post('/api/threads', { target: el, text: 'q' })
  await reply(folder, 'th-1', { text: 'a', changes: [{ kind: 'change', reason: 'r', ops: [{ op: 'update', entity: 'element', id: 'orders-fn', set: { boundary: 'vpc' } }] }] })
  expect((await post('/api/changes/ch-1/decide', { decision: 'reject', reason: 'too broad' })).status).toBe(200)
  const msgs = (await readThreads(folder)).threads[0]!.messages
  expect(msgs[1]!.changes![0]!.decision).toMatchObject({ decision: 'reject', reason: 'too broad' })
  expect(msgs[2]).toMatchObject({ text: 'Change rejected: too broad', notify: true, rejects: 'ch-1' })
})

test('change decide: accept applies, 404 unknown, 409 twice, 422 on stale', async () => {
  await start()
  await post('/api/threads', { target: el, text: 'q' })
  const move = (id: string) => ({ kind: 'change' as const, reason: 'r', ops: [{ op: 'update' as const, entity: 'element' as const, id, set: { boundary: 'vpc' } }] })
  await reply(folder, 'th-1', { text: 'a', changes: [move('orders-fn')] })
  expect((await post('/api/changes/ch-9/decide', { decision: 'accept' })).status).toBe(404)
  expect((await post('/api/changes/ch-1/decide', { decision: 'maybe' })).status).toBe(422)
  expect((await post('/api/changes/ch-1/decide', { decision: 'accept' })).status).toBe(200)
  const m = await loadModel(folder)
  expect(m.ok && m.model.elements.find(e => e.id === 'orders-fn')!.boundary).toBe('vpc')
  expect((await post('/api/changes/ch-1/decide', { decision: 'reject' })).status).toBe(409)
  await reply(folder, 'th-1', { text: 'b', changes: [move('orders-fn')] })
  await fs.writeFile(path.join(folder, 'model.yaml'), (await fs.readFile(path.join(folder, 'model.yaml'), 'utf8')).replace(/^( *)- id: orders-fn\n/m, '$1- id: orders-fn-renamed\n'))
  const stale = await post('/api/changes/ch-2/decide', { decision: 'accept' })
  expect(stale.status).toBe(422)
  expect(await stale.json()).toMatchObject({ stale: true })
})

test('triage: sets status; 422 without rationale, 404 unknown threat', async () => {
  await start()
  expect((await post('/api/triage', { threat: 'T1', status: 'accepted' })).status).toBe(422)
  expect((await post('/api/triage', { threat: 'T1', status: 'bogus' })).status).toBe(422)
  expect((await post('/api/triage', { threat: 'T99', status: 'mitigate' })).status).toBe(404)
  expect((await post('/api/triage', { threat: 'T1', status: 'accepted', rationale: 'ok' })).status).toBe(200)
  const s = await getState()
  expect(s.model.threats.find((t: { id: string }) => t.id === 'T1')).toMatchObject({ status: 'accepted', rationale: 'ok' })
})

test('stage: posts an event; 422 bad stage; 409 once done', async () => {
  await start()
  expect((await post('/api/stage', { toStage: 'nope' })).status).toBe(422)
  const r = await post('/api/stage', { toStage: 'threats' })
  expect(r.status).toBe(200)
  expect((await r.json()).event).toMatchObject({ id: 'e-1', toStage: 'threats' })
  expect((await getState()).current).toMatchObject({ stage: 'threats', pendingStage: { toStage: 'threats' } })
  await post('/api/stage', { toStage: 'done' })
  expect((await post('/api/stage', { toStage: 'threats' })).status).toBe(409)
  expect((await post('/api/threads', { target: el, text: 'x' })).status).toBe(409)
})

test('every user route is 409 while drafting', async () => {
  await writeDraft(false)
  await start()
  expect((await getState()).current.status).toBe('drafting')
  expect((await post('/api/threads', { target: el, text: 'x' })).status).toBe(409)
  expect((await post('/api/threads/th-1/messages', { text: 'x' })).status).toBe(409)
  expect((await post('/api/threads/th-1/resolve')).status).toBe(409)
  expect((await post('/api/changes/ch-1/decide', { decision: 'accept' })).status).toBe(409)
  expect((await post('/api/triage', { threat: 'T1', status: 'mitigate' })).status).toBe(409)
  expect((await post('/api/stage', { toStage: 'threats' })).status).toBe(409)
})

test('touching review/.listening sends no websocket changed event', async () => {
  await fs.mkdir(path.join(folder, 'review'), { recursive: true })
  await start()
  const ws = await openWs({ cookie: cookie() })
  let got = false
  ws.on('message', () => { got = true })
  await fs.writeFile(path.join(folder, 'review/.listening'), '')
  const t = new Date()
  await fs.utimes(path.join(folder, 'review/.listening'), t, t)
  await new Promise(r => setTimeout(r, 300))
  expect(got).toBe(false)
  ws.close()
})
