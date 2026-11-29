import { randomUUID } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import type { Command } from 'commander'
import { loadModel } from '../../model/io.js'
import { hasErrors } from '../../model/issues.js'
import { validateFolder } from '../../model/validate.js'
import { buildVisibleGraph } from '../../render/graph.js'
import { layoutDiagram } from '../../render/layout.js'
import { loadLayout } from '../../render/layoutState.js'
import { renderReadme } from '../../render/readme.js'
import { renderSvg, threatBadges } from '../../render/svg.js'
import { listRounds } from '../../review/store.js'

async function writeAtomic(file: string, text: string): Promise<void> {
  const tmp = path.join(path.dirname(file), `.${path.basename(file)}.${randomUUID()}.tmp`)
  await fs.writeFile(tmp, text)
  await fs.rename(tmp, file)
}

export function register(program: Command): void {
  program
    .command('render <folder>')
    .description('write diagram.svg and README.md')
    .option('--json', 'machine-readable output')
    .action(async (folderArg: string, opts: { json?: boolean }) => {
      const folder = path.resolve(folderArg)
      const issues = await validateFolder(folder, { includeProposal: false })
      if (hasErrors(issues)) {
        for (const i of issues.filter(x => x.level === 'error')) console.error(`error ${i.code} ${i.path}: ${i.message}`)
        process.exitCode = 1
        return
      }
      const loaded = await loadModel(folder)
      if (!loaded.ok) throw new Error('model failed to load after validation')
      const { model } = loaded
      const state = await loadLayout(folder, model)
      const graph = buildVisibleGraph(model, state)
      const diagram = await layoutDiagram(graph, state)
      await writeAtomic(path.join(folder, 'diagram.svg'), renderSvg(diagram, { badges: threatBadges(model, graph) }))
      await writeAtomic(path.join(folder, 'README.md'), renderReadme(model, await listRounds(folder), { diagramFile: 'diagram.svg' }))
      const files = ['diagram.svg', 'README.md'].map(f => path.join(folder, f))
      console.log(opts.json ? JSON.stringify({ files }) : files.join('\n'))
    })
}
