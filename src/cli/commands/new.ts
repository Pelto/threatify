import path from 'node:path'
import type { Command } from 'commander'
import { findModelsRoot, loadConfig } from '../../config/config.js'
import { createModelFolder } from '../../folder/create.js'

function today(): string {
  const d = new Date()
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

export function register(program: Command): void {
  program
    .command('new <slug>')
    .description('create a new dated model folder')
    .option('--date <date>', 'YYYY-MM-DD (default: today)')
    .option('--json', 'machine-readable output')
    .action(async (slug: string, opts: { date?: string; json?: boolean }) => {
      const date = opts.date ?? today()
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10) !== date) {
        console.error(`invalid --date "${date}", expected YYYY-MM-DD`)
        process.exitCode = 1
        return
      }
      const root = await findModelsRoot(process.cwd())
      const config = await loadConfig(root)
      try {
        const folder = await createModelFolder(path.resolve(root, config.modelsDir), slug, date)
        console.log(opts.json ? JSON.stringify({ folder }) : folder)
      } catch (e) {
        console.error((e as Error).message)
        process.exitCode = 1
      }
    })
}
