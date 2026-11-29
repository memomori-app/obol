import { expect, test } from 'vitest'
import { ParseError } from './errors.ts'
import { formatTemplate } from './formatter.ts'
import { Template } from './template.ts'

test('the formatter pads actions and spaces pipes, declarations and commas', () => {
  expect(
    formatTemplate(
      '{{range $i,$u:=.users}}{{$u.name|printf "%q"}}{{( len  .x )}}{{end}}',
    ),
  ).toBe(
    '{{ range $i, $u := .users }}{{ $u.name | printf "%q" }}{{ (len .x) }}{{ end }}',
  )
})

test('the formatter keeps a missing space between operands, since a space separates arguments', () => {
  expect(formatTemplate('{{(.x).y}} {{(.x) .y}} {{.a.b}}')).toBe(
    '{{ (.x).y }} {{ (.x) .y }} {{ .a.b }}',
  )
})

test('the formatter indents blocks only through whitespace a trim marker removes', () => {
  const source = [
    '{{- range .items -}}',
    '        {{- if .ok }}',
    '    <b>{{ .name }}</b>',
    '      {{- end }}',
    '{{- end }}',
  ].join('\n')
  const pretty = formatTemplate(source)
  expect(pretty).toBe(
    [
      '{{- range .items -}}',
      '  {{- if .ok }}',
      '    <b>{{ .name }}</b>',
      '  {{- end }}',
      '{{- end }}',
    ].join('\n'),
  )
  const data = {
    items: [
      { ok: true, name: 'a' },
      { ok: false, name: 'b' },
    ],
  }
  expect(new Template('t').parse(pretty).execute(data)).toBe(
    new Template('t').parse(source).execute(data),
  )
})

test('the formatter leaves untrimmed text alone, even when its indentation looks wrong', () => {
  const source = '{{ if . }}\n        text\n{{ end }}'
  expect(formatTemplate(source)).toBe(source)
})

test('only the four spaces Go trims count as whitespace a trim marker removes', () => {
  expect(formatTemplate('{{ if . }}\u00a0\n {{- end }}')).toBe(
    '{{ if . }}\u00a0\n{{- end }}',
  )
})

test('a comment keeps its spacing, since Go reads "{{ /*" as an action', () => {
  const source = '{{/* a  b */}} {{- /*c*/ -}}'
  expect(formatTemplate(source)).toBe(source)
})

test('an action Go cannot parse stays as written, so formatting never turns it into a comment', () => {
  const source = 'x {{-  /* c */  -}} y'
  expect(formatTemplate(source)).toBe(source)
})

test('the formatter reads custom delimiters', () => {
  expect(
    formatTemplate('[[.name|upper]] {{.x}}', {
      leftDelim: '[[',
      rightDelim: ']]',
    }),
  ).toBe('[[ .name | upper ]] {{.x}}')
})

test('text the lexer rejects throws a ParseError with its line', () => {
  expect(() => formatTemplate('a\n{{.x')).toThrow(
    new ParseError('template: :2: unclosed action', {
      templateName: '',
      line: 2,
    }),
  )
})
