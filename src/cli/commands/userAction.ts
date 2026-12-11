import { ConflictError } from '../../review/store.js'
import { NotFoundError } from '../../review/threads.js'

/**
 * Shared by the commands that act for the user (decide, triage, resolve, stage). The agent runs them only on the
 * user's own instruction in the terminal; they call the same functions as the page, so the page shows the result live.
 */
export async function asUser(fn: () => Promise<boolean | void>): Promise<void> {
  try {
    if ((await fn()) === false) process.exitCode = 1
  } catch (e) {
    if (e instanceof ConflictError || e instanceof NotFoundError) {
      console.error(e.message)
      process.exitCode = 1
      return
    }
    throw e
  }
}
