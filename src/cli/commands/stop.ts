import path from 'node:path'
import type { Command } from 'commander'
import { cookieName } from '../../server/guard.js'
import { clearRuntime, keyOf, readRuntimeFile } from '../../server/runtime.js'

export function register(program: Command): void {
  program
    .command('stop <folder>')
    .description('stop the review server for a model folder')
    .action(async (folderArg: string) => {
      const folder = path.resolve(folderArg)
      const info = await readRuntimeFile(folder)
      const key = info ? keyOf(info) : null
      let stopped = false
      if (info && key) {
        try {
          const res = await fetch(`http://127.0.0.1:${info.port}/api/shutdown`, {
            method: 'POST',
            headers: { cookie: `${cookieName(info.port)}=${key}`, 'content-type': 'application/json' },
            body: '{}',
            signal: AbortSignal.timeout(3000),
          })
          await res.arrayBuffer()
          stopped = res.status === 202
        } catch { /* not reachable: nothing to stop */ }
      }
      await clearRuntime(folder)
      process.stdout.write(`${JSON.stringify({ status: stopped ? 'stopped' : 'not-running' })}\n`)
    })
}
