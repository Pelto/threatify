// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { loadModel } from '../../src/model/io.js'
import { Inspector } from '../../web/src/components/Inspector.js'

afterEach(cleanup)

async function example() {
  const r = await loadModel('skills/threat-model/references/example')
  if (!r.ok) throw new Error('fixture')
  return r.model
}

describe('Inspector', () => {
  it('shows principal and a labelled evidence line for an element', async () => {
    const model = await example()
    const { container } = render(<Inspector model={model} selection={{ kind: 'element', id: 'orders-fn' }} />)
    expect(container.textContent).toContain('orders-rw')
    const ev = container.querySelector('[data-evidence="code"]')
    expect(ev?.textContent).toContain('acme/orders-api/src/orders/handler.ts:1-80')
  })

  it('marks broad permissions', async () => {
    const model = await example()
    const { container } = render(<Inspector model={model} selection={{ kind: 'element', id: 'orders-fn' }} />)
    expect(container.textContent).toContain('⚠')
  })

  it('lists crossed boundaries for a flow', async () => {
    const model = await example()
    const { container } = render(<Inspector model={model} selection={{ kind: 'flow', id: 'f1' }} />)
    const crossed = container.querySelector('[data-testid="crossed"]')!.textContent!
    expect(crossed).toContain('internet')
    expect(crossed).toContain('aws-prod')
    expect(container.textContent).toContain('HTTPS')
    expect(container.textContent).toContain('pii')
  })

  it('shows a hint without a selection', async () => {
    const model = await example()
    render(<Inspector model={model} selection={null} />)
    expect(screen.getByText(/select/i)).toBeTruthy()
  })
})
