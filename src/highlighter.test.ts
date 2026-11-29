import { expect, test } from 'vitest'
import {
  highlightTemplate,
  type HighlightOptions,
  type Span,
} from './highlighter.ts'

function classes(text: string, options: HighlightOptions<Span> = {}) {
  return highlightTemplate(text, options).map((range) => [
    'className' in range ? range.className : undefined,
    text.slice(range.start, range.end),
  ])
}

test('the highlighter classes each token the way the lexer reads it', () => {
  expect(
    classes(
      '{{ range $i, $u := .users }}{{ $u.name | printf "%q" `r` nil true 1.5 (len .) }}{{ end }}',
    ),
  ).toEqual([
    ['meta', '{{'],
    ['keyword', 'range'],
    ['variable', '$i'],
    ['variable', '$u'],
    ['operator', ':='],
    ['property', '.users'],
    ['meta', '}}'],
    ['meta', '{{'],
    ['variable', '$u'],
    ['property', '.name'],
    ['operator', '|'],
    ['function', 'printf'],
    ['string', '"%q"'],
    ['string', '`r`'],
    ['literal', 'nil'],
    ['literal', 'true'],
    ['number', '1.5'],
    ['function', 'len'],
    ['variable', '.'],
    ['meta', '}}'],
    ['meta', '{{'],
    ['keyword', 'end'],
    ['meta', '}}'],
  ])
})

test('a trim marker belongs to its delimiter, whichever space Go accepts follows the dash', () => {
  expect(classes('{{-\t.x\n-}}')).toEqual([
    ['meta', '{{-\t'],
    ['property', '.x'],
    ['meta', '\n-}}'],
  ])
})

test('"{{ /*" opens an action rather than a comment, as in Go', () => {
  expect(classes('{{/* a */}} {{- /* b */ -}} {{ /* c */ }}')).toEqual([
    ['comment', '{{/* a */}}'],
    ['comment', '{{- /* b */ -}}'],
    ['meta', '{{'],
    ['function', 'c'],
    ['meta', '}}'],
  ])
})

test('after text the lexer rejects, highlighting picks up past the next right delimiter', () => {
  expect(classes('{{ 3a }}{{ "open }}{{ .y }}{{ .z')).toEqual([
    ['meta', '{{'],
    ['meta', '{{'],
    ['meta', '{{'],
    ['property', '.y'],
    ['meta', '}}'],
    ['meta', '{{'],
    ['property', '.z'],
  ])
})

test('highlightText sees actions blanked out and colors only the text between them', () => {
  let seen = ''
  const ranges = classes('<a href="{{ .url }}">\n{{ .name }}</a>', {
    highlightText: (masked) => {
      seen = masked
      return [{ start: 0, end: masked.length }]
    },
  })
  expect(seen).toBe(`<a href="${' '.repeat(10)}">\n${' '.repeat(11)}</a>`)
  expect(ranges).toEqual([
    [undefined, '<a href="'],
    ['meta', '{{'],
    ['property', '.url'],
    ['meta', '}}'],
    [undefined, '">\n'],
    ['meta', '{{'],
    ['property', '.name'],
    ['meta', '}}'],
    [undefined, '</a>'],
  ])
})

test('the highlighter reads custom delimiters', () => {
  expect(
    classes('[[ .x ]] {{ .y }}', { leftDelim: '[[', rightDelim: ']]' }),
  ).toEqual([
    ['meta', '[['],
    ['property', '.x'],
    ['meta', ']]'],
  ])
})
