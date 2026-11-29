import path from 'node:path'
import type { Command } from 'commander'
import { clearRuntime, readRuntime } from '../../server/runtime.js'

export function register(program: Command): void {
  program
    .command('stop <folder>')
    .description('stop the review server for a model folder')
    .action(async (folderArg: string) => {
      const folder = path.resolve(folderArg)
      const info = await readRuntime(folder)
      if (info) {
        try {
          process.kill(info.pid, 'SIGTERM')
        } catch { /* already gone */ }
      }
      await clearRuntime(folder)
      process.stdout.write('{"status":"stopped"}\n')
    })
}
