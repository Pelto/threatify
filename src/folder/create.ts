import fs from 'node:fs/promises'
import path from 'node:path'

export function slugify(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
}

export async function createModelFolder(modelsDir: string, slug: string, date: string): Promise<string> {
  const clean = slugify(slug)
  if (!clean) throw new Error(`slug "${slug}" has no usable characters`)
  await fs.mkdir(modelsDir, { recursive: true })
  for (let n = 1; ; n++) {
    const folder = path.join(modelsDir, `${date}-${clean}${n === 1 ? '' : `-${n}`}`)
    try {
      await fs.mkdir(folder) // atomic: fails with EEXIST on collision
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'EEXIST') continue
      throw e
    }
    for (const sub of ['review', 'attachments']) {
      await fs.mkdir(path.join(folder, sub))
      await fs.writeFile(path.join(folder, sub, '.gitkeep'), '')
    }
    // runtime files the agent loop and the review lock create inside review/
    await fs.writeFile(path.join(folder, 'review', '.gitignore'), '.listening\n.lock\n.*.tmp\n')
    return folder
  }
}
