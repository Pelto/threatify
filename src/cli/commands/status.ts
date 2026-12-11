import path from 'node:path'
import type { Command } from 'commander'
import { overview } from '../../review/overview.js'

export function register(program: Command): void {
  program
    .command('status <folder>')
    .description('print what the page shows as JSON: stage, threats and their status, mitigations, every undecided change, threads waiting for the user, and what blocks the next stage')
    .action(async (folderArg: string) => {
      process.stdout.write(`${JSON.stringify(await overview(path.resolve(folderArg)))}\n`)
    })
}
