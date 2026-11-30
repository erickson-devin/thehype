// @vitest-environment happy-dom
// Reverse QR pairing from the device that shows the code (api/pair-requests.js): anonymous calls
// straight to the server being paired, with its Cloudflare Access token and no Authorization.
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('@capacitor/core', () => ({
  Capacitor: { getPlatform: () => 'android', isNativePlatform: () => true },
  CapacitorHttp: { request: () => Promise.reject(new Error('unreachable')) },
  registerPlugin: () => ({}),
}))

const { pairRequest, pairClaim, setAccessHeaders, setRemoteAuth } = await import('./api.js')

const BASE = 'https://gym.example.com'
afterEach(() => { vi.unstubAllGlobals(); setAccessHeaders({}, ''); setRemoteAuth('', null) })
const json = (body, status) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
const stub = (body, status) => { const f = vi.fn(async () => json(body, status)); vi.stubGlobal('fetch', f); return f }

describe('pairRequest', () => {
  it('posts to the paired base with the Access headers and no Authorization', async () => {
    setAccessHeaders({ 'CF-Access-Client-Id': 'id', 'CF-Access-Client-Secret': 's' }, BASE)
    setRemoteAuth('https://other.example.com', 'SECRET-TOKEN')
    const f = stub({ code: 'ABCD2345', secret: 'x', url: BASE + '/?pair=ABCD2345', expiresIn: 600, interval: 5 }, 200)
    const r = await pairRequest(BASE, 'Android TV')
    expect(r.code).toBe('ABCD2345')
    const [url, init] = f.mock.calls[0]
    expect(url).toBe(BASE + '/api/pair/request')
    expect(init.method).toBe('POST')
    expect(JSON.parse(init.body)).toEqual({ name: 'Android TV' })
    expect(init.headers['CF-Access-Client-Id']).toBe('id')
    expect(init.headers.Authorization).toBeUndefined()
  })
  it('sends no Access headers to another server', async () => {
    setAccessHeaders({ 'CF-Access-Client-Id': 'id' }, 'https://else.example.com')
    const f = stub({ code: 'A', secret: 'x', url: 'u' }, 200)
    await pairRequest(BASE)
    expect(f.mock.calls[0][1].headers['CF-Access-Client-Id']).toBeUndefined()
  })
  it('an older server (404) is an error with its status', async () => {
    stub({ error: 'not found' }, 404)
    await expect(pairRequest(BASE, 'x')).rejects.toMatchObject({ status: 404 })
  })
  it('surfaces the server code on 429 and 503', async () => {
    stub({ error: 'slow down', code: 'locked' }, 429)
    await expect(pairRequest(BASE)).rejects.toMatchObject({ status: 429, code: 'locked', message: 'slow down' })
    stub({ error: 'busy', code: 'busy' }, 503)
    await expect(pairRequest(BASE)).rejects.toMatchObject({ status: 503, code: 'busy' })
  })
  it('an answer without a code is a bad response', async () => {
    stub({ hello: 1 }, 200)
    await expect(pairRequest(BASE)).rejects.toMatchObject({ code: 'bad-response' })
  })
})

describe('pairClaim', () => {
  it('sends code and secret, with Access headers and no Authorization', async () => {
    setAccessHeaders({ 'CF-Access-Client-Id': 'id' }, BASE)
    const f = stub({ status: 'pending' }, 202)
    expect(await pairClaim(BASE, 'ABCD2345', 'sec')).toEqual({ status: 'pending' })
    const [url, init] = f.mock.calls[0]
    expect(url).toBe(BASE + '/api/pair/claim')
    expect(JSON.parse(init.body)).toEqual({ code: 'ABCD2345', secret: 'sec' })
    expect(init.headers['CF-Access-Client-Id']).toBe('id')
    expect(init.headers.Authorization).toBeUndefined()
  })
  it('resolves the token and user on 200', async () => {
    stub({ token: 'T', user: { id: 'u', name: 'andi', admin: false } }, 200)
    expect(await pairClaim(BASE, 'A', 's')).toMatchObject({ token: 'T', user: { id: 'u' } })
  })
  it('a 200 without a token or user is a bad response', async () => {
    stub({ token: 'T' }, 200)
    await expect(pairClaim(BASE, 'A', 's')).rejects.toMatchObject({ code: 'bad-response' })
    stub({}, 200)
    await expect(pairClaim(BASE, 'A', 's')).rejects.toMatchObject({ code: 'bad-response' })
  })
  it.each(['pair-denied', 'pair-invalid'])('surfaces %s from a 400', async code => {
    stub({ error: 'x', code }, 400)
    await expect(pairClaim(BASE, 'A', 's')).rejects.toMatchObject({ status: 400, code })
  })
  it('no answer at all is an unreachable error', async () => {
    vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new TypeError('Failed to fetch'))))
    await expect(pairClaim(BASE, 'A', 's', { probeMs: 20 })).rejects.toMatchObject({ code: 'unreachable' })
  })
})
