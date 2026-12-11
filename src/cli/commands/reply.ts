import fs from 'node:fs/promises'
import path from 'node:path'
import type { Command } from 'commander'
import { parse } from 'yaml'
import type { ChangeItem } from '../../proposal/schema.js'
import { ConflictError, touchListening } from '../../review/store.js'
import { NotFoundError, reply } from '../../review/threads.js'

async function readStdin(): Promise<string> {
  const chunks: Buffer[] = []
  for await (const c of process.stdin) chunks.push(c as Buffer)
  return Buffer.concat(chunks).toString('utf8')
}

export function register(program: Command): void {
  program
    .command('reply <folder> <id>')
    .description('answer a thread (th-N), a stage event (e-N) or an item/stage (element:<id>, flow:<id>, boundary:<id>, threat:<id>, mitigation:<id>, stage[:<name>]; opens its thread if needed) with markdown, optionally proposing changes (prints JSON)')
    .requiredOption('--file <path>', 'markdown reply text; "-" reads stdin')
    .option('--changes <file>', 'YAML list of change items to propose')
    .option('--final', 'with e-N: this reply answers the stage event')
    .action(async (folderArg: string, id: string, opts: { file: string; changes?: string; final?: boolean }) => {
      const folder = path.resolve(folderArg)
      const fail = (msg: string) => {
        console.error(msg)
        process.exitCode = 1
      }
      let text: string
      let changes: ChangeItem[] | undefined
      try {
        text = opts.file === '-' ? await readStdin() : await fs.readFile(opts.file, 'utf8')
        if (opts.changes) {
          const parsed: unknown = parse(await fs.readFile(opts.changes, 'utf8'))
          if (!Array.isArray(parsed)) return fail('--changes must be a YAML list of change items')
          changes = parsed as ChangeItem[]
        }
      } catch (e) {
        return fail(e instanceof Error ? e.message : String(e))
      }
      try {
        const r = await reply(folder, id, { text, ...(changes ? { changes } : {}), ...(opts.final ? { final: true } : {}) })
        if ('ok' in r) {
          for (const i of r.issues) console.error(`${i.level} ${i.code} ${i.path}: ${i.message}`)
          return fail(`reply not posted: ${r.issues.filter(i => i.level === 'error').length} error(s)`)
        }
        await touchListening(folder).catch(() => undefined) // heartbeat: the agent is working between await-review calls
        for (const i of r.warnings ?? []) console.error(`${i.level} ${i.code} ${i.path}: ${i.message}`)
        process.stdout.write(`${JSON.stringify({ thread: r.thread, message: r.message, ...(r.changes ? { changes: r.changes } : {}) })}\n`)
      } catch (e) {
        if (e instanceof ConflictError || e instanceof NotFoundError) return fail(e.message)
        throw e
      }
    })
}
