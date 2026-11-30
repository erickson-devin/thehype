// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { nextInDirection, installSpatialNav, keepsArrow, REVEAL } from './spatial-nav.js'

const R = (left, top, w = 100, h = 40) => ({ left, top, right: left + w, bottom: top + h })
const cand = (id, rect) => ({ el: id, rect })
const pick = (from, cs, dir) => nextInDirection(from, cs, dir)?.el ?? null

describe('nextInDirection', () => {
  it('walks a column', () => {
    const cs = [cand('a', R(0, 0)), cand('b', R(0, 60)), cand('c', R(0, 120))]
    expect(pick(cs[0].rect, cs.slice(1), 'down')).toBe('b')
    expect(pick(cs[2].rect, cs.slice(0, 2), 'up')).toBe('b')
    expect(pick(cs[0].rect, cs.slice(1), 'up')).toBeNull()
  })
  it('walks a row', () => {
    const cs = [cand('a', R(0, 0)), cand('b', R(120, 0)), cand('c', R(240, 0))]
    expect(pick(cs[0].rect, cs.slice(1), 'right')).toBe('b')
    expect(pick(cs[2].rect, cs.slice(0, 2), 'left')).toBe('b')
    expect(pick(cs[2].rect, cs.slice(0, 2), 'right')).toBeNull()
  })
  it('walks a 3x3 grid', () => {
    const cs = []
    for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) cs.push(cand(`${r}${c}`, R(c * 120, r * 60)))
    const others = id => cs.filter(c => c.el !== id)
    const at = id => cs.find(c => c.el === id).rect
    expect(pick(at('11'), others('11'), 'up')).toBe('01')
    expect(pick(at('11'), others('11'), 'down')).toBe('21')
    expect(pick(at('11'), others('11'), 'left')).toBe('10')
    expect(pick(at('11'), others('11'), 'right')).toBe('12')
    expect(pick(at('00'), others('00'), 'down')).toBe('10')
  })
  it('prefers an overlapping candidate over a nearer diagonal', () => {
    const from = R(0, 0)
    const diagonal = cand('diag', R(150, 45))   // gap 5, far off to the side
    const straight = cand('straight', R(0, 80))
    expect(pick(from, [diagonal, straight], 'down')).toBe('straight')
  })
  it('is null when nothing lies in that direction', () => {
    expect(pick(R(0, 0), [cand('a', R(0, 0, 100, 40))], 'down')).toBeNull()
    expect(nextInDirection(R(0, 0), [], 'left')).toBeNull()
  })
})

describe('keepsArrow', () => {
  const field = (html, s, e = s) => {
    document.body.innerHTML = html
    const el = document.body.firstElementChild
    try { el.setSelectionRange(s, e) } catch { /* number inputs have no selection */ }
    return el
  }
  afterEach(() => { document.body.innerHTML = ''; document.documentElement.dir = '' })

  it('an input keeps Left/Right until the caret is collapsed at that end; Up/Down are released', () => {
    const at = n => field('<input value="abc">', n)
    expect(keepsArrow(at(0), 'left')).toBe(false)
    expect(keepsArrow(at(0), 'right')).toBe(true)
    expect(keepsArrow(at(1), 'left')).toBe(true)
    expect(keepsArrow(at(1), 'right')).toBe(true)
    expect(keepsArrow(at(3), 'right')).toBe(false)
    expect(keepsArrow(at(3), 'left')).toBe(true)
    expect(keepsArrow(at(1), 'up')).toBe(false)
    expect(keepsArrow(at(1), 'down')).toBe(false)
  })
  it('a textarea keeps Up only with a newline before the caret, Down only with one after', () => {
    const t = (v, n) => field(`<textarea>${v}</textarea>`, n)
    expect(keepsArrow(t('ab\ncd', 1), 'up')).toBe(false)
    expect(keepsArrow(t('ab\ncd', 1), 'down')).toBe(true)
    expect(keepsArrow(t('ab\ncd', 4), 'up')).toBe(true)
    expect(keepsArrow(t('ab\ncd', 4), 'down')).toBe(false)
    expect(keepsArrow(t('ab', 1), 'up')).toBe(false)
    expect(keepsArrow(t('ab', 1), 'down')).toBe(false)
    expect(keepsArrow(t('ab', 0), 'left')).toBe(false)
    expect(keepsArrow(t('ab', 1), 'left')).toBe(true)
  })
  it('mirrors Left/Right in a right-to-left document', () => {
    document.documentElement.dir = 'rtl'
    expect(keepsArrow(field('<input value="abc">', 0), 'right')).toBe(false)
    expect(keepsArrow(field('<input value="abc">', 0), 'left')).toBe(true)
    expect(keepsArrow(field('<input value="abc">', 3), 'left')).toBe(false)
  })
  it('a selection keeps every arrow of its field', () => {
    const el = field('<input value="abc">', 0, 3)
    for (const d of ['left', 'right']) expect(keepsArrow(el, d)).toBe(true)
    const t = field('<textarea>a\nb</textarea>', 0, 3)
    for (const d of ['up', 'down']) expect(keepsArrow(t, d)).toBe(true)
  })
  it('a field with no selection (number) keeps Left/Right and releases Up/Down', () => {
    const el = field('<input type="number" value="5">', 0)
    expect(keepsArrow(el, 'left')).toBe(true)
    expect(keepsArrow(el, 'right')).toBe(true)
    expect(keepsArrow(el, 'up')).toBe(false)
    expect(keepsArrow(el, 'down')).toBe(false)
  })
  it('is false for anything that is not a text field', () => {
    expect(keepsArrow(field('<button>x</button>', 0), 'left')).toBe(false)
  })
})

describe('installSpatialNav', () => {
  let off
  afterEach(() => { off?.(); document.body.innerHTML = '' })
  const rects = {}
  const rectOf = el => rects[el.id]
  const mount = html => {
    document.body.innerHTML = html
    for (const el of document.querySelectorAll('[id]')) el.scrollIntoView = vi.fn()
    // happy-dom has no layout: make everything count as visible
    for (const el of document.querySelectorAll('*')) el.getClientRects = () => [{}]
  }
  const press = (key, target = document.activeElement || document.body) => {
    const ev = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
    target.dispatchEvent(ev)
    return ev
  }

  it('moves focus to the neighbour in that direction', () => {
    mount('<button id="a">A</button><button id="b">B</button>')
    Object.assign(rects, { a: R(0, 0), b: R(0, 100) })
    off = installSpatialNav({ rectOf })
    document.getElementById('a').focus()
    const ev = press('ArrowDown')
    expect(document.activeElement.id).toBe('b')
    expect(ev.defaultPrevented).toBe(true)
  })

  it('focuses the first control when nothing has focus', () => {
    mount('<button id="a">A</button><button id="b">B</button>')
    Object.assign(rects, { a: R(0, 0), b: R(0, 100) })
    off = installSpatialNav({ rectOf })
    document.body.focus()
    press('ArrowRight', document.body)
    expect(document.activeElement.id).toBe('a')
  })

  it('leaves [data-dpad-owner] alone', () => {
    mount('<div id="o" data-dpad-owner tabindex="0"></div><button id="b">B</button>')
    Object.assign(rects, { o: R(0, 0), b: R(0, 100) })
    off = installSpatialNav({ rectOf })
    document.getElementById('o').focus()
    const ev = press('ArrowDown')
    expect(ev.defaultPrevented).toBe(false)
    expect(document.activeElement.id).toBe('o')
  })

  it('does not prevent the default when nothing lies that way', () => {
    mount('<button id="a">A</button><button id="b">B</button>')
    Object.assign(rects, { a: R(0, 0), b: R(0, 100) })
    off = installSpatialNav({ rectOf })
    document.getElementById('a').focus()
    const ev = press('ArrowUp')
    expect(ev.defaultPrevented).toBe(false)
    expect(document.activeElement.id).toBe('a')
  })

  it('keeps the caret keys in a field until the caret reaches an edge', () => {
    mount('<input id="i" value="ab"><textarea id="t"></textarea><button id="b">B</button>')
    Object.assign(rects, { i: R(0, 0), t: R(0, 60), b: R(200, 0) })
    off = installSpatialNav({ rectOf })
    const i = document.getElementById('i')
    i.focus(); i.setSelectionRange(1, 1)
    expect(press('ArrowRight').defaultPrevented).toBe(false)   // caret mid-text: the field's
    i.setSelectionRange(2, 2)
    expect(press('ArrowRight').defaultPrevented).toBe(true)    // at the end: spatial nav leaves
    expect(document.activeElement.id).toBe('b')
    const t = document.getElementById('t')
    t.focus()
    expect(press('ArrowUp').defaultPrevented).toBe(true)       // single empty line: nothing above
  })

  it('focuses without scrolling, then reveals centred, on both paths', () => {
    mount('<button id="a">A</button><button id="b">B</button>')
    Object.assign(rects, { a: R(0, 0), b: R(0, 100) })
    const a = document.getElementById('a'), b = document.getElementById('b')
    const fa = vi.spyOn(a, 'focus'), fb = vi.spyOn(b, 'focus')
    off = installSpatialNav({ rectOf })
    document.body.focus()
    press('ArrowRight', document.body)
    expect(fa).toHaveBeenCalledWith({ preventScroll: true })
    expect(a.scrollIntoView).toHaveBeenCalledWith(REVEAL)
    press('ArrowDown')
    expect(fb).toHaveBeenCalledWith({ preventScroll: true })
    expect(b.scrollIntoView).toHaveBeenCalledWith(REVEAL)
    expect(REVEAL).toEqual({ block: 'center', inline: 'nearest' })
  })

  it('Enter on a slider or spinbutton moves on to the next control; on a button it is untouched', () => {
    mount('<div id="s" role="slider" tabindex="0"></div><div id="n" role="spinbutton" tabindex="0"></div><button id="b">B</button>')
    off = installSpatialNav({ rectOf })
    document.getElementById('s').focus()
    let ev = press('Enter')
    expect(ev.defaultPrevented).toBe(true)
    expect(document.activeElement.id).toBe('n')
    expect(document.getElementById('n').scrollIntoView).toHaveBeenCalledWith(REVEAL)
    ev = press('Enter')
    expect(ev.defaultPrevented).toBe(true)
    expect(document.activeElement.id).toBe('b')
    ev = press('Enter')
    expect(ev.defaultPrevented).toBe(false)
    expect(document.activeElement.id).toBe('b')
  })

  it('Enter on the last value control, or one marked data-dpad-owner, does nothing', () => {
    mount('<div id="s" role="slider" tabindex="0"></div>')
    off = installSpatialNav({ rectOf })
    document.getElementById('s').focus()
    expect(press('Enter').defaultPrevented).toBe(false)
    off(); off = null
    mount('<div id="o" role="slider" tabindex="0" data-dpad-owner></div><button id="b">B</button>')
    off = installSpatialNav({ rectOf })
    document.getElementById('o').focus()
    expect(press('Enter').defaultPrevented).toBe(false)
    expect(document.activeElement.id).toBe('o')
  })

  it('stays inside the top sheet when #modal-root has one', () => {
    mount('<button id="page">P</button><div id="modal-root"><div id="s1"><button id="x">X</button><button id="y">Y</button></div></div>')
    Object.assign(rects, { page: R(0, 0), x: R(0, 100), y: R(0, 200) })
    off = installSpatialNav({ rectOf })
    document.getElementById('x').focus()
    press('ArrowUp')
    expect(document.activeElement.id).toBe('x')   // the page button above is out of scope
    press('ArrowDown')
    expect(document.activeElement.id).toBe('y')
  })

  it('stays out of #modal-root when no sheet is open', () => {
    mount('<button id="a">A</button><div id="modal-root"></div><button id="b">B</button>')
    Object.assign(rects, { a: R(0, 0), b: R(0, 100) })
    off = installSpatialNav({ rectOf })
    document.getElementById('a').focus()
    press('ArrowDown')
    expect(document.activeElement.id).toBe('b')
  })

  it('detaches with the remover', () => {
    mount('<button id="a">A</button><button id="b">B</button>')
    Object.assign(rects, { a: R(0, 0), b: R(0, 100) })
    off = installSpatialNav({ rectOf })
    off(); off = null
    document.getElementById('a').focus()
    press('ArrowDown')
    expect(document.activeElement.id).toBe('a')
  })

  describe('TV rail zones', () => {
    const railHtml = '<nav id="tabbar"><button id="r1">1</button><button id="r2">2</button></nav>'
      + '<button id="p1">P1</button><button id="p2">P2</button>'
    const setup = () => {
      document.documentElement.setAttribute('data-tv', '')
      mount(railHtml)
      Object.assign(rects, { r1: R(0, 100, 100), r2: R(0, 200, 100), p1: R(200, 100), p2: R(200, 200) })
      off = installSpatialNav({ rectOf })
    }
    afterEach(() => document.documentElement.removeAttribute('data-tv'))

    it('Up and Down in the rail never leave it', () => {
      setup()
      document.getElementById('r2').focus()
      press('ArrowDown')
      expect(document.activeElement.id).toBe('r2')
      press('ArrowUp')
      expect(document.activeElement.id).toBe('r1')
      press('ArrowUp')
      expect(document.activeElement.id).toBe('r1')
    })
    it('Up and Down on the page never enter the rail', () => {
      setup()
      rects.r1 = R(0, 300, 400)   // directly below the page rows, overlapping them
      document.getElementById('p2').focus()
      const ev = press('ArrowDown')
      expect(document.activeElement.id).toBe('p2')
      expect(ev.defaultPrevented).toBe(false)
    })
    it('Left from the page enters the rail and Right returns', () => {
      setup()
      document.getElementById('p2').focus()
      press('ArrowLeft')
      expect(document.activeElement.id).toBe('r2')
      press('ArrowRight')
      expect(document.activeElement.id).toBe('p2')
    })
    it('does not zone without TV mode', () => {
      setup()
      document.documentElement.removeAttribute('data-tv')
      rects.r1 = R(200, 300)
      document.getElementById('p2').focus()
      press('ArrowDown')
      expect(document.activeElement.id).toBe('r1')
    })
  })
})
