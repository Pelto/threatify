import { spawn } from 'node:child_process'
import path from 'node:path'
import type { Command } from 'commander'
import { acquireLock, clearRuntime, lockHeld, readRuntime, writeRuntime } from '../../server/runtime.js'
import { startServer } from '../../server/server.js'

const WAIT_MS = 10_000

function print(info: { url: string; port: number; pid: number }): void {
  process.stdout.write(`${JSON.stringify({ url: info.url, port: info.port, pid: info.pid })}\n`)
}

export function register(program: Command): void {
  program
    .command('serve <folder>')
    .description('start the review server for a model folder (prints JSON)')
    .option('--port <n>', 'port to listen on (default: deterministic per folder)')
    .option('--foreground', 'run in this process instead of detaching')
    .action(async (folderArg: string, opts: { port?: string; foreground?: boolean }) => {
      const folder = path.resolve(folderArg)
      const existing = await readRuntime(folder)
      if (existing) return print(existing)
      if (opts.foreground) {
        const server = await startServer({ folder, ...(opts.port ? { port: Number(opts.port) } : {}) })
        await writeRuntime(folder, { pid: process.pid, port: server.port, url: server.url })
        const shutdown = () => void server.close().then(() => clearRuntime(folder)).then(() => process.exit(0))
        process.on('SIGTERM', shutdown)
        process.on('SIGINT', shutdown)
        print({ url: server.url, port: server.port, pid: process.pid })
        return
      }
      const release = await acquireLock(folder)
      if (!release) {
        // another serve is spawning: wait for its runtime file
        const deadline = Date.now() + WAIT_MS
        while (Date.now() < deadline) {
          const info = await readRuntime(folder)
          if (info) {
            print(info)
            process.exit(0)
          }
          if (!(await lockHeld(folder))) break
          await new Promise(r => setTimeout(r, 100))
        }
        const last = await readRuntime(folder)
        if (last) {
          print(last)
          process.exit(0)
        }
        console.error('server did not start (another serve was starting it and failed)')
        process.exit(1)
      }
      try {
        const again = await readRuntime(folder)
        if (again) {
          await release()
          print(again)
          process.exit(0)
        }
        const child = spawn(
          process.execPath,
          [...process.execArgv, process.argv[1]!, 'serve', folder, '--foreground', ...(opts.port ? ['--port', opts.port] : [])],
          { detached: true, stdio: 'ignore' },
        )
        let exitCode: number | null | undefined
        child.on('exit', code => { exitCode = code })
        child.on('error', () => { exitCode = -1 })
        const deadline = Date.now() + WAIT_MS
        while (Date.now() < deadline) {
          const info = await readRuntime(folder)
          if (info) {
            child.unref()
            await release()
            print(info)
            process.exit(0)
          }
          if (exitCode !== undefined) {
            await release()
            console.error(`server process exited before it started (code ${exitCode})`)
            process.exit(1)
          }
          await new Promise(r => setTimeout(r, 100))
        }
        child.unref()
        await release()
        console.error('server did not start within 10 s')
        process.exit(1)
      } catch (e) {
        await release()
        throw e
      }
    })
}
