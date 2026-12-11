import path from 'node:path'
import type { Command } from 'commander'
import { overview } from '../../review/overview.js'
import { currentStage, postStageEvent, readThreads, type Stage } from '../../review/threads.js'
import { asUser } from './userAction.js'

const STAGES = ['model', 'threats', 'mitigations', 'done'] as const
const ORDER: readonly Stage[] = STAGES

export function register(program: Command): void {
  program
    .command('stage <folder> <stage>')
    .description('for the user, from the terminal: move the review on one stage or back to an earlier one (model, threats, mitigations, done), like the stage buttons; queues a stage event for the agent')
    .action((folderArg: string, to: string) =>
      asUser(async () => {
        const folder = path.resolve(folderArg)
        const toStage = STAGES.find(s => s === to)
        if (!toStage) {
          console.error(`stage must be one of ${STAGES.join(', ')}`)
          return false
        }
        const from = currentStage(await readThreads(folder))
        if (toStage === from) {
          console.error(`the review is already in the ${from} stage`)
          return false
        }
        const forward = ORDER.indexOf(toStage) > ORDER.indexOf(from)
        if (forward) {
          // same rules as the page's stage button: one step at a time, and the threats gate
          if (ORDER.indexOf(toStage) !== ORDER.indexOf(from) + 1) {
            console.error(`move one stage at a time: from ${from} the next stage is ${ORDER[ORDER.indexOf(from) + 1]}`)
            return false
          }
          const o = await overview(folder)
          if (o.next && !o.next.ready) {
            console.error(`cannot move to ${toStage} yet:`)
            for (const b of o.next.blockers) console.error(`- ${b}`)
            return false
          }
          for (const w of o.next?.warnings ?? []) console.error(`warning: ${w}`)
        }
        const event = await postStageEvent(folder, toStage)
        process.stdout.write(`${JSON.stringify({ event: event.id, toStage })}\n`)
      }),
    )
}
