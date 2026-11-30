// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, waitFor } from '@testing-library/react'

const mermaid = vi.hoisted(() => ({
  initialize: vi.fn(),
  render: vi.fn(async (_id: string, _src: string) => ({ svg: '<svg data-ok></svg>' })),
}))
vi.mock('mermaid', () => ({ default: mermaid }))

import { Markdown } from '../../web/src/markdown.js'

afterEach(() => {
  cleanup()
  mermaid.render.mockClear()
})

describe('Markdown', () => {
  it('renders bold, code and lists', () => {
    const { container } = render(<Markdown text={'**bold** and `code`\n\n- one\n- two'} />)
    expect(container.querySelector('strong')?.textContent).toBe('bold')
    expect(container.querySelector('code')?.textContent).toBe('code')
    expect(container.querySelectorAll('li')).toHaveLength(2)
  })

  it('drops script, img onerror, inline handlers and javascript: links', () => {
    const text = [
      '<script>alert(1)</script>',
      '<img src=x onerror="alert(1)">',
      '<a href="https://x.test" onclick="alert(1)">raw</a>',
      '[x](javascript:alert(1))',
    ].join('\n\n')
    const { container } = render(<Markdown text={text} />)
    expect(container.querySelector('script')).toBeNull()
    expect(container.querySelector('img')).toBeNull()
    expect(container.innerHTML).not.toMatch(/onerror|onclick/)
    expect(container.querySelector('a[href^="javascript"]')).toBeNull()
  })

  it('links open in a new tab with noopener', () => {
    const { container } = render(<Markdown text="[docs](https://example.test/a)" />)
    const a = container.querySelector('a')!
    expect(a.getAttribute('target')).toBe('_blank')
    expect(a.getAttribute('rel')).toBe('noopener noreferrer')
  })

  it('mermaid block renders the svg from mermaid.render', async () => {
    const { container } = render(<Markdown text={'```mermaid\ngraph TD; A-->B\n```'} />)
    await waitFor(() => expect(container.querySelector('.mermaid-block svg[data-ok]')).not.toBeNull())
    expect(mermaid.render.mock.calls[0]![1]).toBe('graph TD; A-->B')
    expect(mermaid.initialize).toHaveBeenCalledWith(expect.objectContaining({ startOnLoad: false, securityLevel: 'strict' }))
  })

  it('mermaid parse error shows source and error', async () => {
    mermaid.render.mockRejectedValueOnce(new Error('Parse error on line 1'))
    const { container } = render(<Markdown text={'```mermaid\nnot a diagram\n```'} />)
    await waitFor(() => expect(container.querySelector('.mermaid-error')).not.toBeNull())
    expect(container.querySelector('.mermaid-error')!.textContent).toContain('Parse error on line 1')
    expect(container.querySelector('.mermaid-block pre code')!.textContent).toBe('not a diagram')
  })
})
