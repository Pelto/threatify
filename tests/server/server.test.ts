import { execFile } from 'node:child_process'
import fs from 'node:fs/promises'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, test } from 'vitest'
import WebSocket from 'ws'
import { loadModel, saveModel } from '../../src/model/io.js'
import { readRuntime } from '../../src/server/runtime.js'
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
const cookie = () => `tf_key=${server!.key}`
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
  expect(sc).toContain(`tf_key=${server!.key}`)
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
  expect(Array.isArray(s.rounds)).toBe(true)
})

test('rejects wrong Host and foreign Origin', async () => {
  await start()
  expect(await rawRequest(server!.port, '/api/state', { host: `evil.example:${server!.port}`, cookie: cookie() })).toBe(403)
  expect(await rawRequest(server!.port, '/api/state', { host: `localhost:${server!.port}`, cookie: cookie() })).toBe(200)
  const r = await fetch(`${base()}/api/submit`, json({ type: 'comments', comments: [], triage: [] }, { origin: 'http://evil.example' }))
  expect(r.status).toBe(403)
  const ok = await fetch(`${base()}/api/state`, { headers: { cookie: cookie() } })
  expect((await ok.json()).current.round).toBe(0)
})

test('submit 200 then 409; bad body 422; content-type and size checks', async () => {
  await start()
  const body = { type: 'comments', comments: [{ id: 'c1', target: { type: 'canvas' }, text: 'hi' }], triage: [] }
  const a = await fetch(`${base()}/api/submit`, json(body))
  expect(a.status).toBe(200)
  expect((await a.json()).submission.round).toBe(1)
  expect((await fetch(`${base()}/api/submit`, json(body))).status).toBe(409)
  const bad = await fetch(`${base()}/api/decide`, json({ round: 1, decisions: [] }))
  expect([409, 422]).toContain(bad.status)
  expect((await fetch(`${base()}/api/submit`, { method: 'POST', headers: { cookie: cookie() }, body: '{}' })).status).toBe(415)
  expect((await fetch(`${base()}/api/submit`, { method: 'POST', headers: { cookie: cookie(), 'content-type': 'application/json' }, body: '{nope' })).status).toBe(400)
  expect((await fetch(`${base()}/api/submit`, { method: 'POST', headers: { cookie: cookie(), 'content-type': 'application/json' }, body: 'x'.repeat(1_100_000) })).status).toBe(413)
})

test('submit with invalid schema gives 422 issues', async () => {
  await start()
  const r = await fetch(`${base()}/api/submit`, json({ type: 'comments', comments: [{ id: 'c', target: { type: 'element', id: 'nope' }, text: 't' }], triage: [] }))
  expect(r.status).toBe(422)
  expect((await r.json()).issues.length).toBeGreaterThan(0)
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
    expect(JSON.parse((await cli('stop', folder)).stdout)).toEqual({ status: 'stopped' })
  } finally {
    try { process.kill(info.pid, 'SIGKILL') } catch { /* already gone */ }
  }
}, 40_000)
