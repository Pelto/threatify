import fs from 'node:fs/promises'
import path from 'node:path'
import type { Command } from 'commander'
import { compactHistory, currentStage, markPickedUp, pendingItems, readThreads } from '../../review/threads.js'
import { isDrafting, readDraft, reviewDir } from '../../review/store.js'

const POLL_MS = 500
const TOUCH_MS = 5000

/** Creates `review/.listening` if missing and bumps its mtime: the page reads it to show whether the agent is waiting. */
async function touchListening(folder: string): Promise<void> {
  const file = path.join(reviewDir(folder), '.listening')
  await fs.mkdir(path.dirname(file), { recursive: true })
  try {
    const now = new Date()
    await fs.utimes(file, now, now)
  } catch {
    await fs.writeFile(file, '')
  }
}

export function register(program: Command): void {
  program
    .command('await-review <folder>')
    .description('block until the user has something for the agent: messages, triage, stage changes (prints JSON)')
    .option('--timeout <seconds>', 'give up after this many seconds', '540')
    .option('--new', 'skip items already picked up by an earlier await-review')
    .action(async (folderArg: string, opts: { timeout: string; new?: boolean }) => {
      const folder = path.resolve(folderArg)
      const timeout = Number(opts.timeout)
      if (!Number.isFinite(timeout) || timeout < 0) {
        console.error(`invalid --timeout "${opts.timeout}"`)
        process.exit(1)
      }
      if (isDrafting(await readDraft(folder))) {
        // the page blocks messages while drafting, so waiting would never end
        console.error(`the draft is still open: run \`threatify progress ${folderArg} "<summary>" --done\` first`)
        process.exit(1)
      }
      const deadline = Date.now() + timeout * 1000
      let touched = 0
      for (;;) {
        if (Date.now() - touched >= TOUCH_MS) {
          await touchListening(folder).catch(() => undefined)
          touched = Date.now()
        }
        const f = await readThreads(folder)
        const pending = pendingItems(f, { newOnly: opts.new === true })
        if (pending.threads.length > 0 || pending.stages.length > 0) {
          const line = JSON.stringify({ status: 'pending', stage: currentStage(f), threads: pending.threads.map(t => compactHistory(t)), stages: pending.stages })
          // Print first, mark after: if the write fails or we are killed, the items stay unmarked and a later `--new` call still delivers them.
          process.stdout.write(`${line}\n`, async err => {
            if (!err) await markPickedUp(folder, pending).catch(() => undefined) // plain await-review re-delivers unmarked items anyway
            process.exit(err ? 1 : 0)
          })
          return
        }
        if (Date.now() >= deadline) {
          const none = timeout === 0
          process.stdout.write(none ? '{"status":"none"}\n' : '{"status":"timeout"}\n', () => process.exit(none ? 0 : 2))
          return
        }
        await new Promise(r => setTimeout(r, POLL_MS))
      }
    })
}
