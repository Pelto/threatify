import { execFileSync } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { expect, test } from 'vitest'
import { clearGitCache, gitExecCount, hasCommit, isGitWorkTree, showFile } from '../../src/model/git.js'

test('showFile and hasCommit are cached per (repo, sha, path)', async () => {
  const repo = await fs.mkdtemp(path.join(os.tmpdir(), 'tf-git-'))
  const g = (...a: string[]) => execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@e.com', ...a], { cwd: repo, encoding: 'utf8' }).trim()
  g('init', '-q')
  await fs.writeFile(path.join(repo, 'a.txt'), 'one\n')
  await fs.writeFile(path.join(repo, 'b.txt'), 'two\n')
  g('add', '.')
  g('commit', '-q', '-m', 'i')
  const sha = g('rev-parse', 'HEAD')
  clearGitCache()
  const before = gitExecCount()
  expect(await showFile(repo, sha, 'a.txt')).toBe('one\n')
  expect(await showFile(repo, sha, 'a.txt')).toBe('one\n')
  expect(await hasCommit(repo, sha)).toBe(true)
  expect(await hasCommit(repo, sha)).toBe(true)
  expect(gitExecCount() - before).toBe(2)
  expect(await showFile(repo, sha, 'b.txt')).toBe('two\n')
  expect(gitExecCount() - before).toBe(3)
  expect(await showFile(repo, sha, 'missing.txt')).toBeNull()
  expect(await showFile(repo, sha, 'missing.txt')).toBeNull()
  expect(gitExecCount() - before).toBe(4)
})

test('isGitWorkTree is memoized per path for work trees only', async () => {
  const repo = await fs.mkdtemp(path.join(os.tmpdir(), 'tf-git-'))
  clearGitCache()
  const before = gitExecCount()
  expect(await isGitWorkTree(repo)).toBe(false)
  expect(await isGitWorkTree(repo)).toBe(false)
  expect(gitExecCount() - before).toBe(2)
  execFileSync('git', ['init', '-q'], { cwd: repo })
  expect(await isGitWorkTree(repo)).toBe(true)
  expect(await isGitWorkTree(repo)).toBe(true)
  expect(gitExecCount() - before).toBe(3)
})
