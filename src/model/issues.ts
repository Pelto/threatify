export type Issue = { level: 'error' | 'warning'; code: string; path: string; message: string }

export function hasErrors(issues: Issue[]): boolean {
  return issues.some(i => i.level === 'error')
}
