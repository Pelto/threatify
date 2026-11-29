import { spawn, type ChildProcess } from 'node:child_process'
import path from 'node:path'

export const root = path.resolve(import.meta.dirname, '../..')
export const cli = path.join(root, 'dist/cli/index.js')
export const example = path.join(root, 'skills/threat-model/references/example')

/** Start `threatify serve` on a free port; resolves with its URL and a stop function. */
export function startServe(dir: string): Promise<{ url: string; stop: () => void }> {
  return new Promise((resolve, reject) => {
    const server: ChildProcess = spawn(process.execPath, [cli, 'serve', dir, '--foreground', '--port', '0'], {
      stdio: ['ignore', 'pipe', 'inherit'],
    })
    const stop = () => {
      server.removeAllListeners('exit')
      server.kill('SIGTERM')
    }
    let buf = ''
    server.stdout!.on('data', d => {
      buf += String(d)
      const line = buf.split('\n').find(l => l.startsWith('{'))
      if (line) resolve({ url: (JSON.parse(line) as { url: string }).url, stop })
    })
    server.on('exit', code => reject(new Error(`server exited early (${code})`)))
  })
}
