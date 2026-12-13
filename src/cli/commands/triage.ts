import path from 'node:path'
import type { Command } from 'commander'
import { triage } from '../../review/threads.js'
import { asUser } from './userAction.js'

const STATUSES = ['mitigate', 'accepted', 'not-applicable'] as const

export function register(program: Command): void {
  program
    .command('triage <folder> <threat> <status>')
    .description('for the user, from the terminal: set a threat to mitigate, accepted or not-applicable, exactly as on the page')
    .option('--rationale <text>', "the user's reason; required for accepted and not-applicable")
    .action((folderArg: string, threat: string, status: string, opts: { rationale?: string }) =>
      asUser(async () => {
        const s = STATUSES.find(x => x === status)
        if (!s) {
          console.error(`status must be one of ${STATUSES.join(', ')}`)
          return false
        }
        const r = await triage(path.resolve(folderArg), { threat, status: s, ...(opts.rationale ? { rationale: opts.rationale } : {}), via: 'terminal' })
        if (!r.ok) {
          for (const i of r.issues) console.error(`${i.level} ${i.code} ${i.path}: ${i.message}`)
          return false
        }
        process.stdout.write(`${JSON.stringify({ threat, status: s })}\n`)
      }),
    )
}
