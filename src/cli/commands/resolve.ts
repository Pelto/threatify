import path from 'node:path'
import type { Command } from 'commander'
import { setResolved } from '../../review/threads.js'
import { asUser } from './userAction.js'

export function register(program: Command): void {
  program
    .command('resolve <folder> <threads...>')
    .description('for the user, from the terminal: resolve threads (th-N ...), or reopen them with --reopen')
    .option('--reopen', 'reopen instead of resolve')
    .action((folderArg: string, ids: string[], opts: { reopen?: boolean }) =>
      asUser(async () => {
        for (const id of ids) {
          const t = await setResolved(path.resolve(folderArg), id, !opts.reopen)
          process.stdout.write(`${JSON.stringify({ thread: t.id, resolved: t.resolved })}\n`)
        }
      }),
    )
}
