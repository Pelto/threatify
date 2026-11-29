import type { IncomingMessage, ServerResponse } from 'node:http'
import { validateFolder } from '../model/validate.js'
import { loadModel } from '../model/io.js'
import { loadLayout, saveLayout, type LayoutState } from '../render/layoutState.js'
import { ConflictError, decide, deriveStatus, isDrafting, listRounds, readDraft, submit } from '../review/store.js'
import { z } from 'zod'

const MAX_BODY = 1024 * 1024

export function send(res: ServerResponse, status: number, body?: unknown): void {
  if (body === undefined) {
    res.writeHead(status).end()
    return
  }
  res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body))
}

class HttpError extends Error {
  constructor(readonly status: number, message: string) {
    super(message)
  }
}

async function readJson(req: IncomingMessage): Promise<unknown> {
  if (!(req.headers['content-type'] ?? '').toLowerCase().startsWith('application/json')) {
    throw new HttpError(415, 'content-type must be application/json')
  }
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    size += (chunk as Buffer).length
    if (size > MAX_BODY) throw new HttpError(413, 'body too large')
    chunks.push(chunk as Buffer)
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    throw new HttpError(400, 'invalid JSON')
  }
}

const LayoutBody = z.object({
  expanded: z.array(z.string()),
  nudges: z.record(z.string(), z.object({ dx: z.number(), dy: z.number() })),
})
const DecideBody = z.object({ round: z.number().int(), decisions: z.array(z.any()) })

async function state(folder: string) {
  const loaded = await loadModel(folder)
  const issues = await validateFolder(folder)
  const rounds = await listRounds(folder)
  const draft = (await readDraft(folder)) ?? null
  const exists = loaded.ok || !loaded.issues.some(i => i.code === 'model-missing')
  const layout: LayoutState = loaded.ok ? await loadLayout(folder, loaded.model) : { expanded: [], nudges: {} }
  return { model: loaded.ok ? loaded.model : null, issues, layout, rounds, draft, current: deriveStatus(exists, rounds, isDrafting(draft ?? undefined, rounds)) }
}

export async function handleApi(folder: string, req: IncomingMessage, res: ServerResponse, pathname: string): Promise<void> {
  res.setHeader('Cache-Control', 'no-store')
  try {
    const method = req.method
    if (pathname === '/api/state' && method === 'GET') return send(res, 200, await state(folder))
    if (pathname === '/api/submit' && method === 'POST') {
      const r = await submit(folder, (await readJson(req)) as Parameters<typeof submit>[1])
      return r.ok ? send(res, 200, { submission: r.submission }) : send(res, 422, { issues: r.issues })
    }
    if (pathname === '/api/decide' && method === 'POST') {
      const body = DecideBody.safeParse(await readJson(req))
      if (!body.success) return send(res, 422, { issues: body.error.issues.map(i => ({ level: 'error', code: 'schema', path: i.path.join('.'), message: i.message })) })
      const r = await decide(folder, body.data.round, body.data.decisions)
      return r.ok ? send(res, 200, {}) : send(res, 422, { issues: r.issues })
    }
    if (pathname === '/api/layout' && method === 'PUT') {
      const body = LayoutBody.safeParse(await readJson(req))
      if (!body.success) return send(res, 422, { issues: body.error.issues.map(i => ({ level: 'error', code: 'schema', path: i.path.join('.'), message: i.message })) })
      await saveLayout(folder, body.data)
      return send(res, 204)
    }
    send(res, 404, { error: 'not found' })
  } catch (e) {
    if (e instanceof HttpError) return send(res, e.status, { error: e.message })
    if (e instanceof ConflictError) return send(res, 409, { error: e.message })
    send(res, 500, { error: 'internal error' })
  }
}

