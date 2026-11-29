import path from 'node:path'
import type { Command } from 'commander'
import { findPending, isDrafting, listRounds, readDraft } from '../../review/store.js'

const POLL_MS = 500

export function register(program: Command): void {
  program
    .command('await-review <folder>')
    .description('block until the user submits a review round (prints JSON)')
    .option('--timeout <seconds>', 'give up after this many seconds', '540')
    .action(async (folderArg: string, opts: { timeout: string }) => {
      const folder = path.resolve(folderArg)
      const timeout = Number(opts.timeout)
      if (!Number.isFinite(timeout) || timeout < 0) {
        console.error(`invalid --timeout "${opts.timeout}"`)
        process.exit(1)
      }
      if (isDrafting(await readDraft(folder), await listRounds(folder))) {
        // the page blocks submissions while drafting, so waiting would never end
        console.error(`the draft is still open: run \`threatify progress ${folderArg} "<summary>" --done\` first`)
        process.exit(1)
      }
      const deadline = Date.now() + timeout * 1000
      for (;;) {
        const pending = await findPending(folder)
        if (pending) {
          const { submission } = pending
          const previous = (await listRounds(folder)).find(r => r.round === pending.round - 1)
          const line = JSON.stringify({
              status: 'submitted',
              round: pending.round,
              stage: submission.stage,
              type: submission.type,
              ...(submission.toStage ? { toStage: submission.toStage } : {}),
              comments: submission.comments,
              triage: submission.triage,
              ...(previous?.decisions ? { previousDecisions: previous.decisions.decisions } : {}),
          })
          process.stdout.write(`${line}\n`, () => process.exit(0))
          return
        }
        if (Date.now() >= deadline) {
          process.stdout.write('{"status":"timeout"}\n', () => process.exit(2))
          return
        }
        await new Promise(r => setTimeout(r, POLL_MS))
      }
    })
}
