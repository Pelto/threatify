import fs from 'node:fs/promises'
import path from 'node:path'
import type { Command } from 'commander'
import { stringify } from 'yaml'
import { DEFAULT_MODELS_DIR } from '../../config/config.js'

const IGNORE = 'threatify.local.yaml'

export function register(program: Command): void {
  program
    .command('init')
    .description('write threatify.yaml in the current directory')
    .option('--models-dir <dir>', 'where model folders live', DEFAULT_MODELS_DIR)
    .option('--json', 'machine-readable output')
    .action(async (opts: { modelsDir: string; json?: boolean }) => {
      const file = path.join(process.cwd(), 'threatify.yaml')
      try {
        await fs.writeFile(file, stringify({ modelsDir: opts.modelsDir, repos: [], cloud: [] }), { flag: 'wx' })
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e
        console.error(`${file} already exists`)
        process.exitCode = 1
        return
      }
      const gi = path.join(process.cwd(), '.gitignore')
      let text = ''
      try {
        text = await fs.readFile(gi, 'utf8')
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e
      }
      if (!text.split(/\r?\n/).some(l => l.trim() === IGNORE)) {
        await fs.writeFile(gi, `${text}${text && !text.endsWith('\n') ? '\n' : ''}${IGNORE}\n`)
      }
      console.log(opts.json ? JSON.stringify({ config: file }) : file)
    })
}
