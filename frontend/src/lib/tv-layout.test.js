// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'index.css'), 'utf8')

describe('TV ten-foot layout (index.css)', () => {
  it('centers dialogs with the translate property', () => {
    const rule = css.match(/html\[data-tv\] #modal-root \.sheet\{[^}]*\}/)[0]
    expect(rule).toContain('translate:-50% -50%')
    expect(rule).toContain('bottom:auto')
  })
  it('sits after the desktop media block', () => {
    const desktop = css.indexOf('@media (min-width:1000px){')
    expect(desktop).toBeGreaterThan(-1)
    expect(css.indexOf('TV ten-foot layout ---')).toBeGreaterThan(desktop)
    expect(css.indexOf('html[data-tv] #modal-root .sheet{')).toBeGreaterThan(desktop)
  })
  it('keeps clear of the overscan edge through --sat/--sab', () => {
    const root = css.match(/html\[data-tv\]\{[^}]*\}/)[0]
    expect(root).toMatch(/--sat:max\(27px,/)
    expect(root).toMatch(/--sab:max\(27px,/)
  })
  it('turns the tab bar into a left rail', () => {
    const rule = css.match(/html\[data-tv\] #tabbar\{[^}]*\}/)[0]
    expect(rule).toContain('flex-direction:column')
    expect(rule).not.toContain('backdrop-filter:saturate')
    expect(css).toContain('html[data-tv]:has(#tabbar){--tv-rail:152px}')
    expect(css.indexOf('html[data-tv] #tabbar{')).toBeGreaterThan(css.indexOf('@media (min-width:1000px){'))
  })
})
