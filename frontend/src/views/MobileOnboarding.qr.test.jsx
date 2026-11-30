// @vitest-environment happy-dom
// Reverse QR pairing on the connect sheet (docs/dev/ANDROID_TV_PHASE2.md §7): a TV shows a code
// and a QR, a signed-in phone approves it, the TV collects the token. A server that does not
// have the route falls back to typing the code.
import React, { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRoot } from 'react-dom/client'

const h = vi.hoisted(() => ({ pairRequest: vi.fn(), pairClaim: vi.fn() }))
vi.mock('../lib/api.js', async importOriginal => ({ ...(await importOriginal()), pairRequest: h.pairRequest, pairClaim: h.pairClaim }))
vi.mock('../components/QrCanvas.jsx', () => ({ default: ({ value }) => <canvas data-testid="qr" data-value={value} /> }))

const { useStore } = await import('../store/useStore.js')
const { useUI } = await import('../store/useUI.js')
const { _setLangState } = await import('../lib/i18n-core.js')
const { ConnectSheet } = await import('./MobileOnboarding.jsx')

const BASE = 'https://gym.example.com'
const REQ = { code: 'ABCD2345', secret: 'sec', url: BASE + '/?pair=ABCD2345', expiresIn: 600, interval: 5 }
let root, host, connectWithPairing, close
const btn = label => [...host.querySelectorAll('button')].find(b => b.textContent.trim() === label)
const tick = ms => act(async () => { await vi.advanceTimersByTimeAsync(ms) })
const open = async props => { await act(async () => { root.render(<ConnectSheet close={close} initialUrl={BASE} {...props} />) }) }

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  vi.useFakeTimers()
  vi.stubEnv('VITE_DEFAULT_SERVER', '')   // a developer's .env.local must not decide these
  _setLangState('en', null, null, null)
  h.pairRequest.mockReset().mockResolvedValue(REQ)
  h.pairClaim.mockReset().mockResolvedValue({ status: 'pending' })
  connectWithPairing = vi.fn().mockResolvedValue(undefined)
  close = vi.fn()
  useStore.setState({ connectWithPairing, connectToServer: vi.fn() })
  useUI.setState({ tv: true, sheets: [], toastMsg: '' })
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})
afterEach(() => { act(() => root.unmount()); host.remove(); useUI.setState({ tv: false }); vi.useRealTimers(); vi.unstubAllEnvs() })

describe('ConnectSheet QR mode on a TV', () => {
  it('requests a code at once with a default server and shows it formatted', async () => {
    await open()
    expect(h.pairRequest).toHaveBeenCalledWith(BASE, 'Android TV')
    expect(host.textContent).toContain('ABCD-2345')
    expect(host.textContent).toContain('gym.example.com')
    expect(host.querySelector('[data-testid=qr]').dataset.value).toBe(REQ.url)
    expect(host.querySelector('[role=status]').textContent).toBe('Waiting for approval…')
    expect(host.querySelector('input')).toBeNull()
  })

  it('without an address it asks for one first, then requests on Continue', async () => {
    await open({ initialUrl: '' })
    expect(h.pairRequest).not.toHaveBeenCalled()
    const input = host.querySelector('input')
    act(() => {
      Object.getOwnPropertyDescriptor(input.constructor.prototype, 'value').set.call(input, 'gym.example.com')
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await act(async () => { btn('Continue').click() })
    expect(h.pairRequest).toHaveBeenCalledWith(BASE, 'Android TV')
  })

  it('focuses "Enter a code instead", never an input', async () => {
    await open()
    expect(document.activeElement).toBe(btn('Enter a code instead'))
    expect(document.activeElement.tagName).toBe('BUTTON')
  })

  it('signs in when the phone approves: connectWithPairing, close, toast', async () => {
    h.pairClaim.mockResolvedValueOnce({ status: 'pending' }).mockResolvedValueOnce({ token: 'T', user: { id: 'u', name: 'andi', admin: false } })
    await open()
    await tick(5000)
    expect(connectWithPairing).not.toHaveBeenCalled()
    await tick(5000)
    expect(h.pairClaim).toHaveBeenCalledWith(BASE, 'ABCD2345', 'sec')
    expect(connectWithPairing).toHaveBeenCalledWith(BASE, { token: 'T', user: { id: 'u', name: 'andi', admin: false } }, expect.any(Function))
    expect(close).toHaveBeenCalled()
    expect(useUI.getState().toastMsg).toBe('Signed in as andi')
  })

  it('"Enter a code instead" shows the typed form and stops polling', async () => {
    await open()
    await tick(5000)
    expect(h.pairClaim).toHaveBeenCalledTimes(1)
    await act(async () => { btn('Enter a code instead').click() })
    expect(host.querySelectorAll('input')).toHaveLength(2)
    expect(btn('Connect')).toBeTruthy()
    await tick(60000)
    expect(h.pairClaim).toHaveBeenCalledTimes(1)
  })

  it('stops polling when the sheet goes away', async () => {
    await open()
    await tick(5000)
    act(() => root.unmount())
    await tick(60000)
    expect(h.pairClaim).toHaveBeenCalledTimes(1)
    root = createRoot(host)
  })

  it('an older server (404) falls back to the typed form with an error', async () => {
    h.pairRequest.mockRejectedValue(Object.assign(new Error('HTTP 404'), { status: 404 }))
    await open()
    expect(host.querySelectorAll('input')).toHaveLength(2)
    expect(host.querySelector('[role=alert]').textContent).toBe('Could not connect')
    expect(h.pairClaim).not.toHaveBeenCalled()
  })

  it('shows the server’s own message when it is locked or busy', async () => {
    h.pairRequest.mockRejectedValue(Object.assign(new Error('too many pending requests, try again in a minute'), { status: 503, code: 'busy' }))
    await open()
    expect(host.querySelector('[role=alert]').textContent).toBe('too many pending requests, try again in a minute')
  })

  it('a decline shows Declined and Try again, which asks for a new code', async () => {
    h.pairClaim.mockRejectedValueOnce(Object.assign(new Error('no'), { status: 400, code: 'pair-denied' }))
    await open()
    await tick(5000)
    expect(host.textContent).toContain('Declined')
    expect(document.activeElement).toBe(btn('Try again'))
    await act(async () => { btn('Try again').click() })
    expect(h.pairRequest).toHaveBeenCalledTimes(2)
    expect(host.textContent).toContain('ABCD-2345')
  })

  it('an expired code is renewed by itself three times, then asks', async () => {
    h.pairClaim.mockRejectedValue(Object.assign(new Error('x'), { status: 400, code: 'pair-invalid' }))
    await open()
    for (let i = 0; i < 4; i++) await tick(5000)
    expect(h.pairRequest).toHaveBeenCalledTimes(4)   // the first, then three renewals
    expect(host.textContent).toContain('This code has expired.')
    expect(btn('Try again')).toBeTruthy()
  })
})

describe('ConnectSheet on a phone', () => {
  it('keeps the typed form and requests nothing', async () => {
    useUI.setState({ tv: false })
    await open()
    expect(host.querySelectorAll('input')).toHaveLength(2)
    expect(h.pairRequest).not.toHaveBeenCalled()
  })
})
