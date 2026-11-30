// The TV's side of reverse QR pairing: ask the server "has a phone approved this yet?" every few
// seconds until it has, it was declined, or the code ran out. Pure (timers and clock are
// injected) so the rules are testable: never two claims in flight, a flaky network backs off
// instead of hammering, and the deadline is the local clock's, not the server's.
//
// `claim()` resolves {status:'pending'} or {token, user}, or throws; an error's `code` tells a
// refusal ('pair-denied', 'pair-invalid') from a network failure. Returns stop().
export function pollClaim({
  claim, intervalMs, expiresInMs, now = Date.now, schedule = setTimeout, cancel = clearTimeout,
  onDone, onExpired, onDenied, maxBackoffMs = 30000
}) {
  const deadline = now() + expiresInMs
  let stopped = false
  let timer = null
  let delay = intervalMs

  const finish = fn => { stopped = true; if (timer != null) cancel(timer); timer = null; fn && fn() }
  const tick = async () => {
    timer = null
    if (stopped) return
    if (now() >= deadline) return finish(onExpired)
    let r
    try { r = await claim() } catch (e) {
      if (stopped) return
      const code = e && e.code
      if (code === 'pair-denied') return finish(() => onDenied && onDenied(e))
      if (code === 'pair-invalid') return finish(onExpired)
      delay = Math.min(Math.max(delay, 1) * 2, maxBackoffMs)
      return next()
    }
    if (stopped) return
    if (r && r.token && r.user) return finish(() => onDone && onDone(r))
    delay = intervalMs
    next()
  }
  const next = () => {
    if (stopped) return
    if (now() >= deadline) return finish(onExpired)
    timer = schedule(tick, delay)
  }
  next()
  return () => { stopped = true; if (timer != null) cancel(timer); timer = null }
}
