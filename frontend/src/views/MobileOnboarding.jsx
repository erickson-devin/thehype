// Mobile build only, first launch: the choice useStore.boot() couldn't make on its own — keep
// everything on this device, or connect to a self-hosted openGym server instead. See
// lib/remote.js for the pairing flow this hands off to.
import { useState, useRef, useEffect } from 'react'
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { t } from '../lib/i18n.js'
import { Button } from '../components/ui.jsx'
import { askAddDeviceData } from '../sheets.jsx'
import { normalizeServerUrl, defaultServerUrl, startQrPairing } from '../lib/remote.js'
import { pairClaim } from '../lib/api.js'
import { pollClaim } from '../lib/pair-poll.js'
import { deviceLabel, formatPairCode } from '../lib/device-link.js'
import QrCanvas from '../components/QrCanvas.jsx'
import { loadCfAccess, saveCfAccess } from '../lib/cf-access.js'
import Logo from '../components/Logo.jsx'

// A plain http:// server works (#428), but whatever the app sends, the pairing code and then its
// token, crosses the network readable. Said once under the field, not in the way: on a home
// network that is often a fine trade. localhost is the phone itself and needs no warning.
export function plainHttp(raw) {
  const base = /^\s*http:\/\//i.test(String(raw || '')) ? normalizeServerUrl(raw) : null
  if (!base) return false
  const host = new URL(base).hostname
  return !/^(localhost|127\.\d+\.\d+\.\d+|\[::1\])$/i.test(host)
}


// `server`: the address the token is most likely for (the one being typed into ConnectSheet).
const openCfAccess = server => useUI.getState().openSheet(close => <CfAccessSheet close={close} server={server} />)

// A server behind Cloudflare Access (lib/cf-access.js): the service token that lets this phone
// through, entered before pairing because the pairing request has to get through as well. It is
// saved with the address of its server and only ever sent there, so the sheet asks for that
// address too and says it: a stored token shows the server it belongs to, not `server`.
export function CfAccessSheet({ close, server = '' }) {
  const [addr, setAddr] = useState(typeof server === 'string' ? server : '')
  const [clientId, setClientId] = useState('')
  const [clientSecret, setClientSecret] = useState('')
  const [had, setHad] = useState(false)
  const [busy, setBusy] = useState(false)
  const origin = normalizeServerUrl(addr)
  useEffect(() => {
    loadCfAccess().then(c => { if (c) { setClientId(c.clientId); setClientSecret(c.clientSecret); setHad(true); if (c.origin) setAddr(c.origin) } })
  }, [])
  const save = async (id, secret) => {
    if (!!id.trim() !== !!secret.trim()) { useUI.getState().toast(t('Enter both the Client ID and the Client Secret')); return }
    if (id.trim() && !origin) { useUI.getState().toast(t('Enter the address of the server this token is for')); return }
    setBusy(true)
    try {
      const saved = await saveCfAccess({ clientId: id, clientSecret: secret, server: origin })
      close()
      useUI.getState().toast(saved ? t('Saved') : t('Removed'))
    } catch (e) { useUI.getState().toast(e.message || t('Could not save')) }
    finally { setBusy(false) }
  }
  return <>
    <h3>{t('Cloudflare Access')}</h3>
    <div className="muted small" style={{ marginBottom: 14 }}>
      {t('Only if your server is behind Cloudflare Access: the service token this device sends with every request to it. Kept in this device’s secure storage.')}
    </div>
    <input className="input" placeholder={t('Server address (e.g. gym.example.com)')} value={addr} aria-label={t('Server address (e.g. gym.example.com)')}
      onChange={e => setAddr(e.target.value)} autoCapitalize="none" autoCorrect="off" inputMode="url" />
    {origin && <div className="dim small" role="note" style={{ marginTop: 8, lineHeight: 1.45, overflowWrap: 'anywhere' }}>
      {t('Sent only to {0}, never to another server.', new URL(origin).host)}
    </div>}
    <div style={{ height: 10 }} />
    <input className="input" placeholder="CF-Access-Client-Id" value={clientId}
      onChange={e => setClientId(e.target.value)} autoCapitalize="none" autoCorrect="off" spellCheck={false} />
    <div style={{ height: 10 }} />
    <input className="input" type="password" placeholder="CF-Access-Client-Secret" value={clientSecret}
      onChange={e => setClientSecret(e.target.value)} autoCapitalize="none" autoCorrect="off" spellCheck={false} autoComplete="off" />
    <div style={{ height: 12 }} />
    <Button variant="primary" onClick={() => save(clientId, clientSecret)} disabled={busy}>{t('Save')}</Button>
    {had && <>
      <div style={{ height: 10 }} />
      <Button icon="trash" onClick={() => save('', '')} disabled={busy}>{t('Remove')}</Button>
    </>}
  </>
}

const MAX_RENEWALS = 3

// `again`: a phone whose server stopped accepting it (components/ServerSync.jsx pairAgain) — the
// address it had is filled in when it still has one, so only the new code is left to type, and
// the sheet says that what the phone kept is merged, not replaced.
export function ConnectSheet({ close, initialUrl = '', again = false }) {
  const { connectToServer, connectWithPairing } = useStore()
  // A build's own server address (lib/remote.js) fills the field when nothing else does.
  const start = initialUrl || defaultServerUrl()
  const tv = !!useUI.getState().tv
  const [url, setUrl] = useState(start)
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  // Why the last try failed, under the fields: a toast is gone in two seconds, too soon to read
  // "the server was reached but refused the app's request" and act on it (#329).
  const [error, setError] = useState('')
  // How to sign in: 'qr' (a TV shows a code and a signed-in phone approves it) or 'code' (type
  // the one a browser shows). `qr` is null until a request is made, then { phase, req }:
  // asking -> ready -> (connecting | expired | declined). An expired code is renewed by itself
  // MAX_RENEWALS times, then asks.
  const [mode, setMode] = useState(tv ? 'qr' : 'code')
  const [qr, setQr] = useState(null)
  const ref = useRef(null)
  const codeRef = useRef(null)
  const switchRef = useRef(null)
  const retryRef = useRef(null)
  const stopRef = useRef(null)
  const gen = useRef(0)       // bumped whenever the QR flow is abandoned: a late answer is ignored
  const renewals = useRef(0)
  // Not on a TV: it races the sheet's own focus and pops the TV keyboard open.
  useEffect(() => {
    if (useUI.getState().tv) return
    const id = setTimeout(() => (start ? codeRef : ref).current?.focus(), 250)
    return () => clearTimeout(id)
  }, [])

  const cancelQr = () => { gen.current++; if (stopRef.current) stopRef.current(); stopRef.current = null }
  useEffect(() => () => cancelQr(), [])

  const failRequest = e => {
    // The server's own message for a refusal it chose to make (locked, busy); anything else
    // (an older server without the route, a bad answer) is just "could not connect".
    const own = e && (e.status === 429 || e.status === 503) && e.message
    setError(own || (e && e.status !== 404 && e.message) || t('Could not connect'))
  }
  const startQr = async () => {
    cancelQr()
    const me = gen.current
    setError('')
    setQr({ phase: 'asking' })
    let req
    try { req = await startQrPairing(url, tv ? 'Android TV' : deviceLabel()) } catch (e) {
      if (me !== gen.current) return
      setQr(null); setMode('code'); failRequest(e)
      return
    }
    if (me !== gen.current) return
    setQr({ phase: 'ready', req })
    stopRef.current = pollClaim({
      claim: () => pairClaim(req.base, req.code, req.secret),
      intervalMs: (req.interval || 5) * 1000,
      expiresInMs: (req.expiresIn || 600) * 1000,
      onDone: async body => {
        if (me !== gen.current) return
        setQr({ phase: 'connecting', req })
        try {
          await connectWithPairing(req.base, body, askAddDeviceData)
          if (me !== gen.current) return
          close()
          useUI.getState().toast(t('Signed in as {0}', body.user.name))
        } catch (e) {
          if (me !== gen.current) return
          setQr(null); setMode('code'); setError(e.message || t('Could not connect'))
        }
      },
      onExpired: () => {
        if (me !== gen.current) return
        if (renewals.current < MAX_RENEWALS) { renewals.current++; startQr() } else setQr({ phase: 'expired', req })
      },
      onDenied: () => { if (me === gen.current) setQr({ phase: 'denied', req }) }
    })
  }
  const begin = () => {
    if (!normalizeServerUrl(url)) { useUI.getState().toast(t('Enter your server address and the code')); return }
    renewals.current = 0
    startQr()
  }
  // A build that carries its server's address has nothing left to ask on a TV.
  useEffect(() => { if (mode === 'qr' && normalizeServerUrl(url)) begin() }, [])
  const toCode = () => { cancelQr(); setQr(null); setError(''); setMode('code') }
  // The d-pad can only move from a control it has started on; never an input (it raises the keyboard).
  const phase = qr && qr.phase
  useEffect(() => {
    if (!tv || mode !== 'qr') return
    if (phase === 'ready') switchRef.current?.focus()
    else if (phase === 'expired' || phase === 'denied') retryRef.current?.focus()
  }, [tv, mode, phase])

  const go = async () => {
    if (!url.trim() || !code.trim()) { useUI.getState().toast(t('Enter your server address and the code')); return }
    setBusy(true)
    setError('')
    try { await connectToServer(url.trim(), code.trim(), askAddDeviceData); close(); useUI.getState().toast(t('Connected')) }
    catch (e) { setError(e.message || t('Could not connect')) }
    finally { setBusy(false) }
  }
  const title = <h3>{again ? t('Pair again') : t('Connect to my server')}</h3>
  const cfButton = <>
    <div style={{ height: 10 }} />
    <Button icon="key" onClick={() => openCfAccess(normalizeServerUrl(url) || '')} disabled={busy || phase === 'connecting'}>{t('Cloudflare Access')}</Button>
  </>
  const errorLine = error && <div className="small" role="alert" style={{ color: 'var(--red)', marginTop: 10, lineHeight: 1.45, overflowWrap: 'anywhere' }}>{error}</div>
  const addressField = <>
    <input ref={ref} className="input" placeholder={t('Server address (e.g. gym.example.com)')} value={url}
      onChange={e => setUrl(e.target.value)} autoCapitalize="none" autoCorrect="off" inputMode="url" />
    {plainHttp(url) && <div className="dim small" role="note" style={{ marginTop: 8, lineHeight: 1.45 }}>
      {t('Plain http:// isn’t encrypted. Fine on your home network, but use https:// if your server is reachable from the internet.')}
    </div>}
  </>

  if (mode === 'qr') {
    const req = qr && qr.req
    return <>
      {title}
      {!qr && <>
        {addressField}
        {errorLine}
        <div style={{ height: 12 }} />
        <Button variant="primary" onClick={begin}>{t('Continue')}</Button>
        {cfButton}
        <div style={{ height: 10 }} />
        <Button onClick={toCode}>{t('Enter a code instead')}</Button>
      </>}
      {qr && (qr.phase === 'asking' || qr.phase === 'ready' || qr.phase === 'connecting') && <div className="pair-qr">
        {/* Two columns on a TV (index.css): the whole QR has to stay on a 960x540 screen to be scanned. */}
        {req ? <div className="pair-qr-code" style={{ textAlign: 'center' }}>
          <div style={{ display: 'inline-block', background: '#fff', padding: 10, borderRadius: 12 }}><QrCanvas value={req.url} size={220} /></div>
          <div style={{ fontSize: 28, fontWeight: 700, letterSpacing: '.14em', marginTop: 10 }}>{formatPairCode(req.code)}</div>
          <div className="dim small" style={{ marginTop: 2 }}>{new URL(req.url).host}</div>
        </div> : null}
        <div className="pair-qr-side">
          <div className="muted small" style={{ margin: '14px 0', lineHeight: 1.45 }}>
            {t('Scan this with a phone that is signed in to your Hype server and approve it there. Or enter the code under Settings → Account → Pair the mobile app.')}
          </div>
          <div className="muted small" role="status" style={{ marginBottom: 12 }}>{qr.phase === 'connecting' ? t('Connecting…') : t('Waiting for approval…')}</div>
          {errorLine}
          <Button ref={switchRef} data-autofocus onClick={toCode} disabled={qr.phase === 'connecting'}>{t('Enter a code instead')}</Button>
          {cfButton}
        </div>
      </div>}
      {qr && (qr.phase === 'expired' || qr.phase === 'denied') && <>
        <div className="muted" role="status" style={{ margin: '14px 0' }}>{qr.phase === 'denied' ? t('Declined') : t('This code has expired.')}</div>
        <Button ref={retryRef} data-autofocus variant="primary" onClick={begin}>{t('Try again')}</Button>
        <div style={{ height: 10 }} />
        <Button onClick={toCode}>{t('Enter a code instead')}</Button>
        {cfButton}
      </>}
    </>
  }

  return <>
    {title}
    <div className="muted small" style={{ marginBottom: 14 }}>
      {again
        ? t('Open Settings → Account → “Pair the mobile app” on your Hype site in a browser and enter the new code shown there. What this device kept is merged into your account.')
        : t('Open Settings → Account → “Pair the mobile app” on the Hype site you’re already signed into, then enter its address and the code shown there.')}
    </div>
    {addressField}
    <div style={{ height: 10 }} />
    <input ref={codeRef} className="input" placeholder={t('Pairing code')} maxLength={8} value={code}
      onChange={e => setCode(e.target.value.toUpperCase())} style={{ letterSpacing: '.14em', fontWeight: 600, textAlign: 'center' }} />
    {errorLine}
    <div style={{ height: 12 }} />
    <Button variant="primary" onClick={go} disabled={busy}>{busy ? t('Connecting…') : t('Connect')}</Button>
    {cfButton}
  </>
}

export default function MobileOnboarding() {
  const { chooseLocalMode } = useStore()
  const head = <>
    <Logo />
    <h1 style={{ fontSize: 34, fontWeight: 700, letterSpacing: '-.028em', margin: '10px 0 4px' }}>The Hype</h1>
  </>
  // On a TV typing is slow: connecting to the server is the way in, and the local mode is the aside.
  const tv = useUI(s => !!s.tv)
  const localBtn = primary => <Button variant={primary ? 'primary' : undefined} icon="lock" onClick={() => chooseLocalMode()}>{t('Use on this device')}</Button>
  const connectBtn = primary => <Button variant={primary ? 'primary' : undefined} icon="cloud" data-autofocus onClick={() => useUI.getState().openSheet(close => <ConnectSheet close={close} />)}>{t('Connect to my server')}</Button>
  const wrap = { display: 'flex', flexDirection: 'column', justifyContent: 'center', minHeight: '78vh', textAlign: 'center' }
  return (
    <div className="narrow" style={wrap}>
      {head}
      <div className="muted" style={{ marginBottom: 34 }}>{t('How do you want to use The Hype?')}</div>
      {tv ? <>{connectBtn(true)}<div style={{ height: 10 }} />{localBtn(false)}</> : <>{localBtn(true)}<div style={{ height: 10 }} />{connectBtn(false)}</>}
      <div className="dim small" style={{ marginTop: 26, lineHeight: 1.5 }}>
        {t('Local keeps everything on this device. Connecting syncs to your own Hype server instead. You can switch later in Settings.')}
      </div>
      <div style={{ height: 18 }} />
      <Button icon="gear" onClick={() => openCfAccess()}>{t('Connection settings')}</Button>
    </div>
  )
}
