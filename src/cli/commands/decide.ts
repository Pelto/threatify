import path from 'node:path'
import type { Command } from 'commander'
import { decideChange } from '../../review/threads.js'
import { asUser } from './userAction.js'

export function register(program: Command): void {
  program
    .command('decide <folder> <changes...>')
    .description('for the user, from the terminal: accept, reject or override proposed changes (ch-N ...), exactly as on the page')
    .option('--accept', 'accept (for a pushback: agree)')
    .option('--reject', 'reject; add --reason so the agent can revise')
    .option('--override', 'override a pushback; needs --reason')
    .option('--reason <text>', 'why (sent to the agent on reject; required for override)')
    .action((folderArg: string, ids: string[], opts: { accept?: boolean; reject?: boolean; override?: boolean; reason?: string }) =>
      asUser(async () => {
        const picked = (['accept', 'reject', 'override'] as const).filter(d => opts[d])
        if (picked.length !== 1) {
          console.error('give exactly one of --accept, --reject, --override')
          return false
        }
        const decision = picked[0]!
        if (decision === 'override' && !opts.reason?.trim()) {
          console.error('--override needs --reason')
          return false
        }
        const folder = path.resolve(folderArg)
        let failed = false
        for (const id of ids) {
          const r = await decideChange(folder, id, { decision, ...(opts.reason ? { reason: opts.reason } : {}), via: 'terminal' })
          if (r.ok) process.stdout.write(`${JSON.stringify({ change: id, decision })}\n`)
          else {
            failed = true
            process.stdout.write(`${JSON.stringify({ change: id, stale: true, error: r.issues[0]?.message ?? 'change no longer applies' })}\n`)
          }
        }
        return !failed
      }),
    )
}
