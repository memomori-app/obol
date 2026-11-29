import { expect, test } from 'vitest'
import { htmlEscape, isTrue, jsEscape, urlQueryEscape } from './funcs.ts'

test.each([
  [undefined, false],
  [null, false],
  [false, false],
  [true, true],
  [0, false],
  [-0, false],
  [0n, false],
  [1n, true],
  [0.1, true],
  [NaN, true],
  ['', false],
  [' ', true],
  [[], false],
  [[0], true],
  [new Uint8Array(0), false],
  [{}, false],
  [{ a: undefined }, true],
  [Object.create(null), false],
  [new Map(), false],
  [new Map([[1, 1]]), true],
  [new Set(), false],
  [new Set([0]), true],
  [new Date(0), true],
  [() => false, true],
])('isTrue(%o) is %s', (value, truth) => {
  expect(isTrue(value)).toBe(truth)
})

test('htmlEscape escapes the five HTML characters and NUL', () => {
  expect(htmlEscape(`<a href="x">T&J's\0</a>`)).toBe(
    '&lt;a href=&#34;x&#34;&gt;T&amp;J&#39;s\ufffd&lt;/a&gt;',
  )
  expect(htmlEscape('plain é')).toBe('plain é')
})

test('jsEscape makes text safe inside a script string', () => {
  expect(jsEscape(`'"\\<>&=\n\u2028é😀`)).toBe(
    `\\'\\"\\\\\\u003C\\u003E\\u0026\\u003D\\u000A\\u2028é😀`,
  )
})

test('urlQueryEscape encodes as a form value, spaces as plus', () => {
  expect(urlQueryEscape("a b&c=d/é?~!*'()-_.")).toBe(
    'a+b%26c%3Dd%2F%C3%A9%3F~%21%2A%27%28%29-_.',
  )
  expect(urlQueryEscape('\ud800')).toBe('%EF%BF%BD')
})
