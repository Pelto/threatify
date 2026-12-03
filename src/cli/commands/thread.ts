import path from 'node:path'
import type { Command } from 'commander'
import { readThreads } from '../../review/threads.js'

export function register(program: Command): void {
  program
    .command('thread <folder> <thread>')
    .description('print a whole thread as JSON, full change ops included')
    .action(async (folderArg: string, id: string) => {
      const f = await readThreads(path.resolve(folderArg))
      const t = f.threads.find(x => x.id === id)
      if (!t) {
        console.error(`thread ${id} does not exist`)
        process.exit(1)
      }
      process.stdout.write(`${JSON.stringify({ thread: t.id, target: t.target, resolved: t.resolved, messages: t.messages })}\n`)
    })
}
