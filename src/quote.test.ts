import { expect, test } from 'vitest'
import { quote, unquote, unquoteChar } from './quote.ts'

test.each([
  ['plain', '"plain"'],
  ['say "hi"', '"say \\"hi\\""'],
  ['back\\slash', '"back\\\\slash"'],
  ['a\nb\tc\r', '"a\\nb\\tc\\r"'],
  ['\x07\b\f\v', '"\\a\\b\\f\\v"'],
  ['\x00\x7f', '"\\x00\\x7f"'],
  ['日本語 ☺', '"日本語 ☺"'],
  ['\u200b', '"\\u200b"'],
  ['\u{e0001}', '"\\U000e0001"'],
])('quote(%j) is the Go literal %s', (input, want) => {
  expect(quote(input)).toBe(want)
})

test.each([
  ['"plain"', 'plain'],
  ['"a\\nb\\t\\"c\\""', 'a\nb\t"c"'],
  ['"\\a\\b\\f\\v\\\\"', '\x07\b\f\v\\'],
  ['"\\x41\\102\\u0043\\U00000044"', 'ABCD'],
  ['"\\xe6\\x97\\xa5"', '日'],
  ['"\\u65e5\\U0001F600"', '日😀'],
  ['`raw \\n "text"`', 'raw \\n "text"'],
  ['`drops\r\ncarriage returns`', 'drops\ncarriage returns'],
])('unquote(%s) is %j', (input, want) => {
  expect(unquote(input)).toBe(want)
})

test.each([
  ['"\\q"'],
  ['"\\x4"'],
  ['"\\400"'],
  ['"\\ud800"'],
  ['"\\U00110000"'],
  ['"it\'s \\\' wrong"'],
  ['"unterminated'],
  ['"two"lines"'],
  ['plain'],
  [''],
])('unquote(%s) is invalid syntax', (input) => {
  expect(() => unquote(input)).toThrow('invalid syntax')
})

test('a character constant decodes to its code point and the rest', () => {
  expect(unquoteChar("a'", "'")).toEqual({ value: 97, tail: "'" })
  expect(unquoteChar("\\n'", "'")).toEqual({ value: 10, tail: "'" })
  expect(unquoteChar("\\''", "'")).toEqual({ value: 39, tail: "'" })
  expect(unquoteChar("😀'", "'")).toEqual({ value: 0x1f600, tail: "'" })
  expect(unquoteChar("\\xFF'", "'")).toEqual({ value: 255, tail: "'" })
  expect(() => unquoteChar('\\"', "'")).toThrow('invalid syntax')
})
