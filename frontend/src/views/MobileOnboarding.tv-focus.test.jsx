// @vitest-environment happy-dom
// TV: the connect sheet must not auto-focus its address input (it races the sheet's own focus and
// raises the TV keyboard). Phones keep the focus.
import React, { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import { useUI } from '../store/useUI.js'
import { _setLangState } from '../lib/i18n-core.js'
import { ConnectSheet } from './MobileOnboarding.jsx'

let root, host
beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  vi.useFakeTimers()
  vi.stubEnv('VITE_DEFAULT_SERVER', '')   // a build's own address would start a QR request here
  _setLangState('en', null, null, null)
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})
afterEach(() => { act(() => root.unmount()); host.remove(); useUI.setState({ tv: false }); vi.useRealTimers(); vi.unstubAllEnvs() })

const open = () => {
  act(() => root.render(<ConnectSheet close={() => {}} />))
  act(() => { vi.advanceTimersByTime(400) })
}

describe('ConnectSheet focus', () => {
  it('focuses an input on a phone', () => {
    useUI.setState({ tv: false })
    open()
    expect(document.activeElement.tagName).toBe('INPUT')
  })
  it('leaves focus alone on a TV', () => {
    useUI.setState({ tv: true })
    open()
    expect(document.activeElement).toBe(document.body)
  })
})
