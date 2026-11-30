// D-pad navigation for TV mode (Android TV remotes send the four arrow keys and Enter).
// A WebView has no spatial navigation of its own beyond Tab order, so the arrows move focus
// to the nearest focusable control in that direction. Enter stays native: it clicks the focus.

import { focusables } from './sheet-focus.js'

const ARROWS = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' }

// Where a focused control lands on screen: centred, so the fixed top and bottom bars never cover it;
// 'nearest' across, so a chip row that scrolls sideways brings the chip into view.
export const REVEAL = { block: 'center', inline: 'nearest' }

// Controls that take Left/Right for a value and let go on Enter.
const VALUE_CONTROL = '[role=slider],[role=spinbutton]'

/**
 * Whether a text field keeps the arrow `dir` ('up' | 'down' | 'left' | 'right') for itself: moving
 * the caret or the selection. A caret already at the edge lets go so the d-pad can leave the field.
 * A field with no readable selection (number, range...) keeps Left/Right and releases Up/Down.
 */
export function keepsArrow(el, dir) {
  const tag = el?.tagName
  if (tag !== 'INPUT' && tag !== 'TEXTAREA') return false
  const horizontal = dir === 'left' || dir === 'right'
  let start = null, end = null, value = ''
  try { start = el.selectionStart; end = el.selectionEnd; value = String(el.value ?? '') } catch { start = null }
  if (typeof start !== 'number' || typeof end !== 'number') return horizontal
  if (start !== end) return true
  if (horizontal) {
    // The nearest dir attribute (the document's is set for RTL locales), else the computed style.
    const attr = el.closest?.('[dir]')?.getAttribute('dir')
    const rtl = attr === 'rtl' || attr !== 'ltr' && el.ownerDocument?.defaultView?.getComputedStyle?.(el)?.direction === 'rtl'
    return (dir === 'left') !== rtl ? start > 0 : start < value.length
  }
  if (tag !== 'TEXTAREA') return false
  return dir === 'up' ? value.slice(0, start).includes('\n') : value.slice(end).includes('\n')
}

/**
 * The candidate to focus when moving `dir` from `fromRect`: it must lie beyond the edge of
 * `fromRect` in that direction; score = gap along the axis + 2 x the perpendicular offset
 * (0 when the two overlap on that axis). Lowest score wins; null when none is in that direction.
 * `candidates` is [{ el, rect }], a rect being { left, top, right, bottom }.
 */
export function nextInDirection(fromRect, candidates, dir) {
  const horizontal = dir === 'left' || dir === 'right'
  let best = null, bestScore = Infinity
  for (const c of candidates || []) {
    const r = c.rect
    let gap
    if (dir === 'right') gap = r.left - fromRect.right
    else if (dir === 'left') gap = fromRect.left - r.right
    else if (dir === 'down') gap = r.top - fromRect.bottom
    else if (dir === 'up') gap = fromRect.top - r.bottom
    else return null
    if (gap < 0) continue   // not beyond the edge in that direction
    const lo = horizontal ? r.top : r.left, hi = horizontal ? r.bottom : r.right
    const flo = horizontal ? fromRect.top : fromRect.left, fhi = horizontal ? fromRect.bottom : fromRect.right
    const off = hi < flo ? flo - hi : lo > fhi ? lo - fhi : 0
    const score = gap + 2 * off
    if (score < bestScore) { best = c; bestScore = score }
  }
  return best
}

/**
 * Where the arrows may go: the newest sheet when one is open (focus stays inside it), else the
 * page without the sheet layer.
 */
export function currentScope(doc = document) {
  const root = doc.getElementById('modal-root')
  if (root && root.children.length) return root.children[root.children.length - 1]
  return doc.body || doc
}

const inScope = (scope, doc, el) => {
  if (scope === doc.body) { const root = doc.getElementById('modal-root'); return !(root && root.contains(el)) }
  return true
}

// TV's side rail (the tab bar) and the page beside it are two zones: Up and Down stay in the zone
// they start in, so the end of a page never drops into the rail and the rail is walked on its own.
// Left and Right cross between them.
const zoneOf = el => (el.closest?.('#tabbar') ? 'rail' : 'page')

const reveal = el => {
  el.focus({ preventScroll: true })
  el.scrollIntoView?.(REVEAL)
}

export function installSpatialNav({ doc = document, rectOf = el => el.getBoundingClientRect() } = {}) {
  const onKey = e => {
    const dir = ARROWS[e.key]
    const enter = e.key === 'Enter'
    if ((!dir && !enter) || e.defaultPrevented) return
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return
    const target = e.target
    const within = sel => !!(target && typeof target.closest === 'function' && target.closest(sel))
    if (within('[data-dpad-owner]')) return
    const scope = currentScope(doc)
    const all = focusables(scope).filter(el => inScope(scope, doc, el))
    if (enter) {
      // A value control has no use for Enter, so it lets go: on to the next control in reading order.
      const control = within(VALUE_CONTROL) ? target.closest(VALUE_CONTROL) : null
      if (!control) return
      const next = all.find(el => el !== control && !control.contains(el) && (control.compareDocumentPosition(el) & 4))
      if (!next) return
      e.preventDefault()
      reveal(next)
      return
    }
    if (keepsArrow(target, dir)) return
    if (!all.length) return
    const active = doc.activeElement
    if (!active || active === doc.body || active === doc.documentElement) {
      e.preventDefault()
      reveal(all[0])
      return
    }
    const vertical = dir === 'up' || dir === 'down'
    const zoned = vertical && doc.documentElement?.hasAttribute('data-tv')
    const zone = zoned ? zoneOf(active) : null
    const candidates = all.filter(el => el !== active && (!zoned || zoneOf(el) === zone)).map(el => ({ el, rect: rectOf(el) }))
    const found = nextInDirection(rectOf(active), candidates, dir)
    if (!found) return
    e.preventDefault()
    reveal(found.el)
  }
  doc.addEventListener('keydown', onKey)
  return () => doc.removeEventListener('keydown', onKey)
}
