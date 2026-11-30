import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { pollClaim } from './pair-poll.js'

const err = code => Object.assign(new Error(code || 'net'), { code })
const setup = claim => {
  const cb = { onDone: vi.fn(), onExpired: vi.fn(), onDenied: vi.fn() }
  const stop = pollClaim({ claim, intervalMs: 5000, expiresInMs: 60000, ...cb })
  return { cb, stop }
}
beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

describe('pollClaim', () => {
  it('polls every interval while pending, then reports the pairing once', async () => {
    const claim = vi.fn()
      .mockResolvedValueOnce({ status: 'pending' })
      .mockResolvedValueOnce({ status: 'pending' })
      .mockResolvedValueOnce({ token: 'T', user: { id: 'u' } })
    const { cb } = setup(claim)
    expect(claim).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(5000); expect(claim).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(5000); expect(claim).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(5000); expect(claim).toHaveBeenCalledTimes(3)
    expect(cb.onDone).toHaveBeenCalledWith({ token: 'T', user: { id: 'u' } })
    await vi.advanceTimersByTimeAsync(60000)
    expect(claim).toHaveBeenCalledTimes(3)
  })
  it('never has two claims in flight', async () => {
    let release
    const claim = vi.fn(() => new Promise(r => { release = r }))
    setup(claim)
    await vi.advanceTimersByTimeAsync(5000)
    await vi.advanceTimersByTimeAsync(30000)
    expect(claim).toHaveBeenCalledTimes(1)
    release({ status: 'pending' })
    await vi.advanceTimersByTimeAsync(5000)
    expect(claim).toHaveBeenCalledTimes(2)
  })
  it('a denial ends it', async () => {
    const claim = vi.fn().mockRejectedValue(err('pair-denied'))
    const { cb } = setup(claim)
    await vi.advanceTimersByTimeAsync(5000)
    expect(cb.onDenied).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(60000)
    expect(claim).toHaveBeenCalledTimes(1)
  })
  it('an unknown or expired code is expiry', async () => {
    const { cb } = setup(vi.fn().mockRejectedValue(err('pair-invalid')))
    await vi.advanceTimersByTimeAsync(5000)
    expect(cb.onExpired).toHaveBeenCalledTimes(1)
  })
  it('backs off on network errors, up to the cap, and carries on', async () => {
    const claim = vi.fn().mockRejectedValue(err())
    const cb = { onDone: vi.fn(), onExpired: vi.fn(), onDenied: vi.fn() }
    pollClaim({ claim, intervalMs: 5000, expiresInMs: 600000, maxBackoffMs: 20000, ...cb })
    await vi.advanceTimersByTimeAsync(5000); expect(claim).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(9999); expect(claim).toHaveBeenCalledTimes(1)   // next after 10 s
    await vi.advanceTimersByTimeAsync(1); expect(claim).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(20000); expect(claim).toHaveBeenCalledTimes(3)  // 20 s (cap)
    await vi.advanceTimersByTimeAsync(19999); expect(claim).toHaveBeenCalledTimes(3)
    await vi.advanceTimersByTimeAsync(1); expect(claim).toHaveBeenCalledTimes(4)      // stays at cap
    expect(cb.onExpired).not.toHaveBeenCalled()
  })
  it('recovers from an error back to the normal interval', async () => {
    const claim = vi.fn().mockRejectedValueOnce(err()).mockResolvedValue({ status: 'pending' })
    setup(claim)
    await vi.advanceTimersByTimeAsync(5000)   // fails, next in 10 s
    await vi.advanceTimersByTimeAsync(10000)  // pending
    await vi.advanceTimersByTimeAsync(5000)
    expect(claim).toHaveBeenCalledTimes(3)
  })
  it('expires at the local deadline without another call', async () => {
    const claim = vi.fn().mockResolvedValue({ status: 'pending' })
    const { cb } = setup(claim)
    await vi.advanceTimersByTimeAsync(60000)
    expect(cb.onExpired).toHaveBeenCalledTimes(1)
    const calls = claim.mock.calls.length
    await vi.advanceTimersByTimeAsync(60000)
    expect(claim).toHaveBeenCalledTimes(calls)
    expect(cb.onExpired).toHaveBeenCalledTimes(1)
  })
  it('stop() cancels the timer and ignores an in-flight result', async () => {
    let release
    const claim = vi.fn(() => new Promise(r => { release = r }))
    const { cb, stop } = setup(claim)
    await vi.advanceTimersByTimeAsync(5000)
    stop()
    release({ token: 'T', user: { id: 'u' } })
    await vi.advanceTimersByTimeAsync(60000)
    expect(cb.onDone).not.toHaveBeenCalled()
    expect(claim).toHaveBeenCalledTimes(1)
    const s2 = setup(vi.fn().mockResolvedValue({ status: 'pending' }))
    s2.stop()
    await vi.advanceTimersByTimeAsync(60000)
    expect(cb.onExpired).not.toHaveBeenCalled()
    expect(s2.cb.onExpired).not.toHaveBeenCalled()
  })
})
