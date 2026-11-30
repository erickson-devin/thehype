// @vitest-environment happy-dom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PairApproveSheet, openPairApprove } from './PairApprove.jsx'
import { pickInitialFocus } from '../lib/sheet-focus.js'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const mocks = vi.hoisted(() => {
  const m = { store: {}, answers: {}, calls: [], sheets: [] }
  m.toast = vi.fn()
  m.api = vi.fn(async (path, init) => {
    const method = init?.method || 'GET'
    m.calls.push({ path, method, body: init?.body ? JSON.parse(init.body) : null })
    const a = m.answers[method + ' ' + path.split('?')[0]]
    if (a instanceof Error) throw a
    return a ?? { ok: true }
  })
  return m
})
vi.mock('../store/useStore.js', () => {
  const useStore = sel => sel ? sel(mocks.store) : mocks.store
  useStore.getState = () => mocks.store
  useStore.setState = p => Object.assign(mocks.store, p)
  return { useStore }
})
vi.mock('../store/useUI.js', () => {
  const snap = () => ({ toast: (...a) => mocks.toast(...a), openSheet: (render, o) => { mocks.sheets.push({ render, o }); return {} } })
  const useUI = sel => sel ? sel(snap()) : snap()
  useUI.getState = snap
  return { useUI }
})
vi.mock('../lib/api.js', () => ({ api: (...a) => mocks.api(...a) }))

const fail = (status, data, message) => Object.assign(new Error(message || 'HTTP ' + status), { status, data })
const mounted = []
function mount(el) {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  mounted.push({ root, host })
  act(() => root.render(el))
  return host
}
const settle = () => act(() => new Promise(r => setTimeout(r, 0)))
const button = (host, text) => [...host.querySelectorAll('button')].find(b => b.textContent === text)
const click = async (host, text) => { act(() => button(host, text).click()); await settle() }
function type(el, value) {
  act(() => {
    Object.getOwnPropertyDescriptor(el.constructor.prototype, 'value').set.call(el, value)
    el.dispatchEvent(new Event('input', { bubbles: true }))
  })
}
const open = async (props = {}) => {
  const close = vi.fn()
  const host = mount(<PairApproveSheet close={close} initialCode="K7WQ-2MZP" {...props} />)
  await settle()
  return { host, close }
}
const INFO = { label: 'Living room TV', age: 5, expiresIn: 300, sameNetwork: true, approved: false }

beforeEach(() => {
  mocks.store = { user: { id: 'u1', name: 'Ana' }, pairCode: 'K7WQ2MZP' }
  mocks.answers = { 'GET /api/pair/info': INFO }
  mocks.calls.length = 0
  mocks.sheets.length = 0
  mocks.toast.mockClear()
})
afterEach(() => { while (mounted.length) { const m = mounted.pop(); act(() => m.root.unmount()); m.host.remove() } })

describe('PairApproveSheet', () => {
  it('asks the server about the normalised code and shows the code, label and warning with the user’s name', async () => {
    const { host } = await open()
    expect(mocks.calls[0]).toMatchObject({ path: '/api/pair/info?code=K7WQ2MZP', method: 'GET' })
    expect(host.textContent).toContain('Sign in a device')
    expect(host.textContent).toContain('K7WQ-2MZP')
    expect(host.textContent).toContain('Living room TV')
    expect(host.textContent).toContain('Approve this only if the code is on a screen in front of you. That device gets full access to Ana’s account until you sign out everywhere.')
    expect(host.textContent).not.toContain('different network')
  })

  it('renders a hostile label as plain text', async () => {
    mocks.answers['GET /api/pair/info'] = { ...INFO, label: '<img src=x onerror=alert(1)>' }
    const { host } = await open()
    expect(host.querySelector('img')).toBeNull()
    expect(host.textContent).toContain('<img src=x onerror=alert(1)>')
  })

  it('warns when the request came from another network', async () => {
    mocks.answers['GET /api/pair/info'] = { ...INFO, sameNetwork: false }
    const { host } = await open()
    expect(host.textContent).toContain('This request came from a different network than this browser.')
  })

  it('Approve posts the code and shows the done state', async () => {
    const { host, close } = await open()
    await click(host, 'Approve')
    expect(mocks.calls.at(-1)).toEqual({ path: '/api/pair/approve', method: 'POST', body: { code: 'K7WQ2MZP' } })
    expect(host.querySelector('[role="status"]').textContent).toBe('The device is signing in now.')
    await click(host, 'Done')
    expect(close).toHaveBeenCalled()
  })

  it('Deny posts, closes and says Declined', async () => {
    const { host, close } = await open()
    await click(host, 'Deny')
    expect(mocks.calls.at(-1)).toEqual({ path: '/api/pair/deny', method: 'POST', body: { code: 'K7WQ2MZP' } })
    expect(close).toHaveBeenCalled()
    expect(mocks.toast).toHaveBeenCalledWith('Declined')
  })

  it('shows the done state straight away for a request that is already approved', async () => {
    mocks.answers['GET /api/pair/info'] = { ...INFO, approved: true }
    const { host } = await open()
    expect(host.querySelector('[role="status"]').textContent).toBe('The device is signing in now.')
    expect(button(host, 'Approve')).toBeUndefined()
  })

  it('a 400 says the code did not work and offers an input to retry', async () => {
    mocks.answers['GET /api/pair/info'] = fail(400, { code: 'pair-invalid' })
    const { host } = await open()
    expect(host.querySelector('[role="alert"]').textContent).toBe('That code didn’t work. Check it on the TV, or get a new one there.')
    expect(host.querySelector('input[aria-label="Pairing code"]')).not.toBeNull()
    expect(button(host, 'Approve')).toBeUndefined()
  })

  it('a 429 shows the server’s message', async () => {
    mocks.answers['GET /api/pair/info'] = fail(429, { code: 'locked' }, 'Too many attempts. Try again in 60 seconds.')
    const { host } = await open()
    expect(host.querySelector('[role="alert"]').textContent).toBe('Too many attempts. Try again in 60 seconds.')
  })

  it('a 401 says to sign in first', async () => {
    mocks.answers['GET /api/pair/info'] = fail(401, {})
    const { host } = await open()
    expect(host.querySelector('[role="alert"]').textContent).toBe('Sign in first, then open the link again.')
  })

  it('a refused Approve keeps the sheet open with the reason', async () => {
    const { host } = await open()
    mocks.answers['POST /api/pair/approve'] = fail(429, { code: 'locked' }, 'Slow down')
    await click(host, 'Approve')
    expect(host.querySelector('[role="alert"]').textContent).toBe('Slow down')
    expect(button(host, 'Approve')).toBeDefined()
  })

  it('without a code, takes one typed in any case or grouping and looks it up normalised', async () => {
    const { host } = await open({ initialCode: undefined })
    expect(mocks.calls).toHaveLength(0)
    const input = host.querySelector('input[placeholder="Pairing code"]')
    expect(input.maxLength).toBe(9)
    type(input, 'k7wq-2mzp')
    expect(input.value).toBe('K7WQ-2MZP')
    await click(host, 'Continue')
    expect(mocks.calls[0].path).toBe('/api/pair/info?code=K7WQ2MZP')
    expect(host.textContent).toContain('Living room TV')
  })

  it('a code that is too short is refused without asking the server', async () => {
    const { host } = await open({ initialCode: undefined })
    type(host.querySelector('input'), 'K7W')
    await click(host, 'Continue')
    expect(mocks.calls).toHaveLength(0)
    expect(host.querySelector('[role="alert"]')).not.toBeNull()
  })

  it('a guest is told to sign in first and nothing is asked', async () => {
    mocks.store = { user: null, pairCode: 'K7WQ2MZP' }
    const { host, close } = await open()
    expect(mocks.calls).toHaveLength(0)
    expect(host.textContent).toContain('Sign in first, then open the link again.')
    expect(button(host, 'Approve')).toBeUndefined()
    await click(host, 'Close')
    expect(close).toHaveBeenCalled()
  })

  it('never puts focus on Approve: the sheet’s first pick is Deny', async () => {
    const { host } = await open()
    const picked = pickInitialFocus(host)
    expect(picked).toBe(button(host, 'Deny'))
    expect(picked).not.toBe(button(host, 'Approve'))
    expect(document.activeElement).not.toBe(button(host, 'Approve'))
  })

  it('clears the held code when the sheet goes away', async () => {
    await open()
    while (mounted.length) { const m = mounted.pop(); act(() => m.root.unmount()); m.host.remove() }
    expect(mocks.store.pairCode).toBeNull()
  })

  it('openPairApprove opens a sheet through the ui store', () => {
    openPairApprove('K7WQ2MZP')
    expect(mocks.sheets).toHaveLength(1)
  })
})
