import { useEffect, useMemo, useRef, type ReactElement } from 'react'
import { Marked } from 'marked'
import DOMPurify from 'dompurify'

const marked = new Marked({
  renderer: {
    html: () => '',
    code({ text, lang }) {
      if ((lang ?? '').trim().split(/\s+/)[0] === 'mermaid') {
        return `<div class="mermaid-block" data-src="${encodeURIComponent(text)}"></div>`
      }
      return false
    },
  },
})

DOMPurify.addHook('afterSanitizeAttributes', node => {
  if (node.tagName === 'A') {
    node.setAttribute('target', '_blank')
    node.setAttribute('rel', 'noopener noreferrer')
  }
})

function toHtml(text: string): string {
  const raw = marked.parse(text, { async: false, gfm: true, breaks: true })
  return DOMPurify.sanitize(raw, { ADD_ATTR: ['target'] })
}

type MermaidApi = typeof import('mermaid').default
let mermaidPromise: Promise<MermaidApi> | undefined
let diagramCount = 0

function loadMermaid(): Promise<MermaidApi> {
  mermaidPromise ??= import('mermaid').then(m => {
    const mermaid = m.default
    mermaid.initialize({
      startOnLoad: false,
      securityLevel: 'strict',
      theme: window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'default',
    })
    return mermaid
  })
  return mermaidPromise
}

async function renderDiagram(el: HTMLElement, src: string, isCurrent: () => boolean): Promise<void> {
  const id = `mermaid-${++diagramCount}`
  try {
    const mermaid = await loadMermaid()
    const { svg } = await mermaid.render(id, src)
    if (isCurrent()) el.innerHTML = svg
  } catch (e) {
    document.getElementById(id)?.remove()
    document.getElementById(`d${id}`)?.remove()
    if (!isCurrent()) return
    const pre = document.createElement('pre')
    const code = document.createElement('code')
    code.textContent = src
    pre.appendChild(code)
    const err = document.createElement('p')
    err.className = 'mermaid-error'
    err.textContent = e instanceof Error ? e.message : String(e)
    el.replaceChildren(pre, err)
  }
}

export function Markdown({ text }: { text: string }): ReactElement {
  const html = useMemo(() => toHtml(text), [text])
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    let current = true
    const blocks = ref.current?.querySelectorAll<HTMLElement>('.mermaid-block[data-src]') ?? []
    for (const el of blocks) void renderDiagram(el, decodeURIComponent(el.dataset.src ?? ''), () => current)
    return () => {
      current = false
    }
  }, [html])

  return <div className="md" ref={ref} dangerouslySetInnerHTML={{ __html: html }} />
}
