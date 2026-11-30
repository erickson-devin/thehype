// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import { pickPageFocus } from './tv-focus.js'

const root = html => {
  const d = document.createElement('div'); d.innerHTML = html; document.body.appendChild(d)
  for (const el of d.querySelectorAll('*')) el.getClientRects = () => [{}]
  return d
}

describe('pickPageFocus', () => {
  it('prefers [data-autofocus]', () => {
    expect(pickPageFocus(root('<button id="a">A</button><button id="b" data-autofocus>B</button>')).id).toBe('b')
  })
  it('ignores a [data-autofocus] that is disabled', () => {
    expect(pickPageFocus(root('<button id="a">A</button><button id="b" data-autofocus disabled>B</button>')).id).toBe('a')
  })
  it('takes the first button, link or role=button', () => {
    expect(pickPageFocus(root('<h1>x</h1><a href="#x" id="a">A</a><button id="b">B</button>')).id).toBe('a')
    expect(pickPageFocus(root('<div role="button" tabindex="0" id="a">A</div>')).id).toBe('a')
  })
  it('skips inputs, selects and textareas', () => {
    const r = root('<input id="i"><select id="s"></select><textarea id="t"></textarea><button id="b">B</button>')
    expect(pickPageFocus(r).id).toBe('b')
    expect(pickPageFocus(root('<input id="i"><textarea></textarea>'))).toBeNull()
  })
  it('skips the tab bar', () => {
    const r = root('<nav id="tabbar"><button id="t">Tab</button></nav><button id="b">B</button>')
    expect(pickPageFocus(r).id).toBe('b')
    expect(pickPageFocus(root('<nav id="tabbar"><button>Tab</button></nav>'))).toBeNull()
  })
  it('is null when nothing can be focused', () => {
    expect(pickPageFocus(root('<p>text</p>'))).toBeNull()
    expect(pickPageFocus(null)).toBeNull()
  })
  it('skips a [data-back] link when another target exists', () => {
    const r = root('<button id="back" data-back>Back</button><h1>x</h1><button id="b">B</button>')
    expect(pickPageFocus(r).id).toBe('b')
  })
  it('returns the [data-back] link when it is alone', () => {
    expect(pickPageFocus(root('<button id="back" data-back>Back</button>')).id).toBe('back')
  })
  it('lets [data-autofocus] win over the rest', () => {
    const r = root('<button id="back" data-back data-autofocus>Back</button><button id="b">B</button>')
    expect(pickPageFocus(r).id).toBe('back')
  })
})
