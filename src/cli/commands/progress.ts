import path from 'node:path'
import type { Command } from 'commander'
import { looksLikeSecret } from '../../model/evidence.js'
import { validateFolder } from '../../model/validate.js'
import { ConflictError, recordProgress } from '../../review/store.js'

const MAX_MESSAGE = 300

export function register(program: Command): void {
  program
    .command('progress <folder> <message>')
    .description('log a drafting finding to the review page (prints JSON)')
    .option('--ids <ids>', 'comma-separated model ids the finding added or touched; the page highlights them')
    .option('--done', 'the first draft is complete: validate it and open it for review')
    .action(async (folderArg: string, message: string, opts: { ids?: string; done?: boolean }) => {
      const folder = path.resolve(folderArg)
      const text = message.trim()
      const fail = (msg: string) => {
        console.error(msg)
        process.exitCode = 1
      }
      if (!text) return fail('message must not be empty')
      if (text.length > MAX_MESSAGE) return fail(`message is ${text.length} characters; keep it under ${MAX_MESSAGE}`)
      if (looksLikeSecret(text)) return fail('message looks like it contains a secret; replace it with «redacted»')
      const ids = (opts.ids ?? '').split(',').map(s => s.trim()).filter(Boolean)
      if (opts.done) {
        const errors = (await validateFolder(folder)).filter(i => i.level === 'error')
        if (errors.length > 0) {
          for (const i of errors) console.error(`error ${i.code} ${i.path}: ${i.message}`)
          return fail(`draft not marked done: ${errors.length} error(s) in the model`)
        }
      }
      try {
        const draft = await recordProgress(folder, { message: text, ids, done: opts.done ?? false })
        process.stdout.write(`${JSON.stringify({ status: draft.done ? 'done' : 'drafting', entries: draft.entries.length })}\n`)
      } catch (e) {
        if (e instanceof ConflictError) return fail(e.message)
        throw e
      }
    })
}
