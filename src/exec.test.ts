import { expect, test } from 'vitest'
import { Template } from './template.ts'

// A template compiles once and keeps its closures: these pin what has to stay
// live between runs rather than be fixed at the first one.

test('a template can execute itself from inside its own execution', () => {
  const template = new Template('t')
  template
    .funcs({ inner: (n: number) => (n > 0 ? template.execute(n - 1) : '.') })
    .parse('[{{ . }}{{ inner . }}]')
  expect(template.execute(3)).toBe('[3[2[1[0.]]]]')
})

test('missingkey set after a run applies to the next run', () => {
  const template = new Template('t').parse('{{ .gone.x }}')
  expect(template.execute({})).toBe('<no value>')
  template.option('missingkey=zero')
  expect(() => template.execute({})).toThrow(
    'template: t:1:8: executing "t" at <.gone.x>: nil pointer evaluating null.x',
  )
  template.option('missingkey=error')
  expect(() => template.execute({})).toThrow(
    'template: t:1:8: executing "t" at <.gone.x>: map has no entry for key "gone"',
  )
})

test('a template defined after a run is found by the next run', () => {
  const template = new Template('t').parse('{{ template "later" . }}')
  expect(() => template.execute(1)).toThrow('template "later" not defined')
  template.parse('{{ define "later" }}late {{ . }}{{ end }}')
  expect(template.execute(1)).toBe('late 1')
})

test('break and continue cross if and with, and leave only their own range', () => {
  const text = [
    '{{ range $i, $row := . }}',
    '{{ $seen := 0 }}',
    '{{ range $row }}',
    '{{ with . }}{{ if eq . 3 }}{{ break }}{{ end }}{{ end }}',
    '{{ if eq . 1 }}{{ continue }}{{ end }}',
    '{{ $seen = . }}{{ . }}',
    '{{ end }}',
    '|{{ $i }}:{{ $seen }}|',
    '{{ if eq $i 1 }}{{ break }}{{ end }}',
    '{{ end }}',
  ].join('')
  const rows = [
    [0, 1, 2, 3, 4],
    [5, 1, 3, 6],
    [7, 8],
  ]
  expect(new Template('t').parse(text).execute(rows)).toBe('02|0:2|5|1:5|')
})

test('range else runs when nothing iterates, and after a break it does not', () => {
  const text =
    '{{ range . }}{{ if . }}{{ break }}{{ end }}x{{ else }}empty{{ end }}'
  const template = new Template('t').parse(text)
  expect(template.execute([])).toBe('empty')
  expect(template.execute([0, 1, 0])).toBe('x')
  expect(template.execute([1])).toBe('')
  expect(template.execute(0)).toBe('empty')
  expect(template.execute(2)).toBe('x')
})

test('one parse runs the same against data of every shape', () => {
  const template = new Template('t').parse('{{ .a }}|{{ .a.b }}')
  class Box {
    a = { b: 'boxed' }
  }
  expect(template.execute({ a: { b: 1 } })).toBe('map[b:1]|1')
  expect(template.execute(new Map([['a', new Map([['b', 2]])]]))).toBe(
    'map[b:2]|2',
  )
  expect(template.execute(new Box())).toBe('map[b:boxed]|boxed')
  expect(template.execute(Object.create(null))).toBe('<no value>|<no value>')
  expect(() => template.execute({ a: 'text' })).toThrow(
    "can't evaluate field b in type string",
  )
})

test('a tree runs as it was at its first run, and a changed copy runs changed', () => {
  const page = new Template('page').parse('Hello {{ . }}!')
  expect(page.execute('Ann')).toBe('Hello Ann!')
  page.tree!.root!.nodes.pop()
  expect(page.execute('Ann')).toBe('Hello Ann!')
  const tree = page.lookup('page')!.tree!.copy()
  tree.root!.nodes.pop()
  page.addParseTree('page', tree)
  expect(page.execute('Ann')).toBe('Hello ')
})
