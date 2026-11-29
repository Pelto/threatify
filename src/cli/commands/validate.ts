import path from 'node:path'
import type { Command } from 'commander'
import { hasErrors } from '../../model/issues.js'
import { validateFolder } from '../../model/validate.js'

export function register(program: Command): void {
  program
    .command('validate <folder>')
    .description('validate a model folder')
    .option('--json', 'machine-readable output')
    .action(async (folder: string, opts: { json?: boolean }) => {
      const issues = await validateFolder(path.resolve(folder))
      if (opts.json) console.log(JSON.stringify(issues))
      else {
        for (const i of issues) console.log(`${i.level} ${i.code} ${i.path}: ${i.message}`)
        const errors = issues.filter(i => i.level === 'error').length
        const unverifiable = issues.filter(i => i.code === 'unverifiable').length
        if (unverifiable > 3) {
          console.log(
            `note: ${unverifiable} file reference(s) could not be verified because no local checkout was found. ` +
              'Record each repo\'s `path` in scope.repos (absolute, or relative to the models root), or add its path to threatify.local.yaml, then validate again.',
          )
        }
        console.log(`${errors} error(s), ${issues.length - errors} warning(s)`)
      }
      if (hasErrors(issues)) process.exitCode = 1
    })
}
