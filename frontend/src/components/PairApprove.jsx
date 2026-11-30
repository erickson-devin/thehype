// Approving a TV that is signing in by QR code (api/pair-requests.js): the TV shows a code and a
// QR; this sheet opens from the QR's link (?pair=, App.jsx) or from Settings → Pair the mobile
// app, shows what is asking, and says yes or no. The label is whatever the requester called
// itself, so it is only ever rendered as plain text, and Approve is never what takes focus.
import { useEffect, useState } from 'react'
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { t } from '../lib/i18n.js'
import { api } from '../lib/api.js'
import { normalizePairCode, formatPairCode, PAIR_CODE_LENGTH } from '../lib/device-link.js'
import { Button } from './ui.jsx'

const post = (path, code) => api(path, { method: 'POST', body: JSON.stringify({ code }) })

export function PairApproveSheet({ close, initialCode }) {
  const user = useStore(s => s.user)
  const [code, setCode] = useState(normalizePairCode(initialCode))
  const [typed, setTyped] = useState('')
  const [phase, setPhase] = useState(initialCode ? 'loading' : 'enter')   // enter | loading | ready | done
  const [info, setInfo] = useState(null)
  const [err, setErr] = useState(null)
  const [busy, setBusy] = useState(false)

  // The code is this visit's: whichever way the sheet closes, it is not asked again.
  useEffect(() => () => { if (useStore.getState().pairCode) useStore.setState({ pairCode: null }) }, [])

  const fail = (e, loading) => {
    if (e?.status === 401) setErr(t('Sign in first, then open the link again.'))
    else if (e?.status === 400 || e?.data?.code === 'pair-invalid') { setErr(t('That code didn’t work. Check it on the TV, or get a new one there.')); setPhase('enter') }
    else setErr(e?.message || t('Try again'))
    if (loading && e?.status !== 400 && e?.data?.code !== 'pair-invalid') setPhase('error')
  }
  const load = async c => {
    setPhase('loading'); setErr(null)
    try {
      const r = await api('/api/pair/info?code=' + encodeURIComponent(c))
      setCode(c); setInfo(r); setPhase(r?.approved ? 'done' : 'ready')
    } catch (e) { fail(e, true) }
  }
  useEffect(() => { if (user && initialCode && normalizePairCode(initialCode).length === PAIR_CODE_LENGTH) load(normalizePairCode(initialCode)); else if (initialCode) setPhase('enter') }, [])

  if (!user) return <>
    <h3>{t('Sign in a device')}</h3>
    <div className="muted small" style={{ marginBottom: 14 }}>{t('Sign in first, then open the link again.')}</div>
    <Button onClick={close}>{t('Close')}</Button>
  </>

  const approve = async () => {
    if (busy) return
    setBusy(true); setErr(null)
    try { await post('/api/pair/approve', code); setPhase('done') } catch (e) { fail(e) } finally { setBusy(false) }
  }
  const deny = async () => {
    if (busy) return
    setBusy(true); setErr(null)
    try { await post('/api/pair/deny', code); close(); useUI.getState().toast(t('Declined')) } catch (e) { fail(e) } finally { setBusy(false) }
  }
  const submit = ev => {
    ev.preventDefault()
    const c = normalizePairCode(typed)
    if (c.length !== PAIR_CODE_LENGTH) { setErr(t('That code didn’t work. Check it on the TV, or get a new one there.')); return }
    load(c)
  }

  if (phase === 'error') return <>
    <h3>{t('Sign in a device')}</h3>
    <div role="alert" className="small" style={{ color: 'var(--red)', marginBottom: 14 }}>{err}</div>
    <Button onClick={close}>{t('Close')}</Button>
  </>

  if (phase === 'done') return <>
    <h3>{t('Sign in a device')}</h3>
    <div role="status" className="muted small" style={{ marginBottom: 14 }}>{t('The device is signing in now.')}</div>
    <Button onClick={close}>{t('Done')}</Button>
  </>

  if (phase === 'enter') return <form onSubmit={submit}>
    <h3>{t('Sign in a device')}</h3>
    {err && <div role="alert" className="small" style={{ color: 'var(--red)', marginBottom: 10 }}>{err}</div>}
    <input className="input" aria-label={t('Pairing code')} placeholder={t('Pairing code')} maxLength={9} autoCapitalize="characters" autoComplete="off"
      value={typed} onChange={e => setTyped(e.target.value.toUpperCase())}
      style={{ letterSpacing: '.14em', fontWeight: 600, textAlign: 'center' }} />
    <div style={{ height: 12 }} />
    <Button type="submit" variant="primary">{t('Continue')}</Button>
  </form>

  return <>
    <h3>{t('Sign in a device')}</h3>
    <div className="card" style={{ textAlign: 'center', fontSize: 30, fontWeight: 700, letterSpacing: '.16em', padding: '18px 0', marginBottom: 12 }}>{formatPairCode(code)}</div>
    {phase === 'loading' ? <div role="status" style={{ minHeight: 24 }} /> : <>
      {info?.label ? <div style={{ marginBottom: 10, fontWeight: 600 }}>{String(info.label)}</div> : null}
      <div className="muted small" style={{ marginBottom: 10 }}>{t('Approve this only if the code is on a screen in front of you. That device gets full access to {0}’s account until you sign out everywhere.', user.name)}</div>
      {info && info.sameNetwork === false && <div className="small" style={{ marginBottom: 10 }}>{t('This request came from a different network than this browser.')}</div>}
      {err && <div role="alert" className="small" style={{ color: 'var(--red)', marginBottom: 10 }}>{err}</div>}
      <Button variant="primary" onClick={approve} disabled={busy}>{t('Approve')}</Button>
      <div style={{ height: 8 }} />
      <Button onClick={deny} disabled={busy} data-autofocus>{t('Deny')}</Button>
    </>}
  </>
}

export const openPairApprove = code => useUI.getState().openSheet(close => <PairApproveSheet close={close} initialCode={code} />)
