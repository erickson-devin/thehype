// Where focus lands when a TV screen opens with nothing focused: the d-pad cannot reach a control
// it has not started from, and OK on nothing does nothing. Pure, so it is tested without a DOM app.
import { focusables } from './sheet-focus.js'

const PRESS = 'button, a[href], [role=button]'

/**
 * `[data-autofocus]` if it is there and focusable; else the first button, link or role=button
 * that is not a `[data-back]` link (that one only when nothing else is there).
 * Never an input, select or textarea (focusing one raises the TV keyboard) and never the tab bar.
 */
export function pickPageFocus(root) {
  if (!root || typeof root.querySelector !== 'function') return null
  const all = focusables(root).filter(el => !el.closest('#tabbar'))
  const auto = root.querySelector('[data-autofocus]')
  if (auto && all.includes(auto)) return auto
  // A back link is the first control on a sub-page: start on the first row instead. Remote Back
  // still goes back, so the link stays reachable and is the fallback when it is all there is.
  const presses = all.filter(el => el.matches(PRESS))
  return presses.find(el => !el.closest('[data-back]')) || presses[0] || null
}
