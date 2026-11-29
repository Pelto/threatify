import { useEffect, useState } from 'react'

const pad = (n: number) => String(n).padStart(2, '0')

/** m:ss, or h:mm:ss from an hour. */
export function formatElapsed(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  return h > 0 ? `${h}:${pad(m)}:${pad(s % 60)}` : `${m}:${pad(s % 60)}`
}

export type AgentWorkingProps = {
  label: string
  /** ISO time the agent started; shows an elapsed counter so a stalled agent is noticeable. */
  since?: string
}

/** Spinner shown in a tab while the agent prepares its content. */
export function AgentWorking({ label, since }: AgentWorkingProps) {
  const start = since ? Date.parse(since) : NaN
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (Number.isNaN(start)) return
    setNow(Date.now())
    const id = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(id)
  }, [start])
  return (
    <div className="agent-working">
      <span className="spinner" aria-hidden="true" />
      <span role="status">{label}</span>
      {!Number.isNaN(start) && <span className="elapsed">{formatElapsed(now - start)} elapsed</span>}
    </div>
  )
}
