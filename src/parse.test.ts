import { expect, test } from 'vitest'
import { ParseError } from './errors.ts'
import type { NumberNode } from './node.ts'
import { isEmptyTree, parse, Tree } from './parse.ts'

const funcs = { contains: true }

function printed(text: string, left = '', right = ''): string {
  return String(
    parse('test', text, { leftDelim: left, rightDelim: right, funcs }).get(
      'test',
    )!.root,
  )
}

function numberOf(text: string): NumberNode {
  const tree = parse('test', `{{${text}}}`).get('test')!
  const action = tree.root!.nodes[0] as {
    pipe: { cmds: { args: unknown[] }[] }
  }
  return action.pipe.cmds[0]!.args[0] as NumberNode
}

test.each([
  ['', ''],
  ['{{/*\n\n\n*/}}', ''],
  [' \t\n', ' \t\n'],
  ['some text', 'some text'],
  ['{{}}', undefined],
  ['{{.X}}', '{{.X}}'],
  ['{{printf}}', '{{printf}}'],
  ['{{$}}', '{{$}}'],
  ['{{with $x := 3}}{{$x 23}}{{end}}', '{{with $x := 3}}{{$x 23}}{{end}}'],
  ['{{$.I}}', '{{$.I}}'],
  ['{{.X.Y.Z}}', '{{.X.Y.Z}}'],
  ['{{printf `%d` 23}}', '{{printf `%d` 23}}'],
  ['{{.X|.Y}}', '{{.X | .Y}}'],
  ['{{$x := .X|.Y}}', '{{$x := .X | .Y}}'],
  ['{{range $x, $y := 3}}{{end}}', '{{range $x, $y := 3}}{{end}}'],
  ['{{.X (1 2 3)}}', '{{.X (1 2 3)}}'],
  ['{{.X (.Y).Z}}', '{{.X (.Y).Z}}'],
  ['{{(.Y .Z).Field}}', '{{(.Y .Z).Field}}'],
  ['{{if .X}}hello{{end}}', '{{if .X}}hello{{end}}'],
  ['{{if .X}}true{{else}}false{{end}}', '{{if .X}}true{{else}}false{{end}}'],
  [
    '{{if .X}}true{{else if .Y}}false{{end}}',
    '{{if .X}}true{{else}}{{if .Y}}false{{end}}{{end}}',
  ],
  [
    '+{{if .X}}X{{else if .Y}}Y{{else if .Z}}Z{{end}}+',
    '+{{if .X}}X{{else}}{{if .Y}}Y{{else}}{{if .Z}}Z{{end}}{{end}}{{end}}+',
  ],
  ['{{range .X}}hello{{end}}', '{{range .X}}hello{{end}}'],
  ['{{range .X.Y.Z}}hello{{end}}', '{{range .X.Y.Z}}hello{{end}}'],
  [
    '{{range .X}}hello{{range .Y}}goodbye{{end}}{{end}}',
    '{{range .X}}hello{{range .Y}}goodbye{{end}}{{end}}',
  ],
  [
    '{{range .X}}true{{else}}false{{end}}',
    '{{range .X}}true{{else}}false{{end}}',
  ],
  [
    '{{range .X|.M}}true{{else}}false{{end}}',
    '{{range .X | .M}}true{{else}}false{{end}}',
  ],
  [
    "{{range .SI 1 -3.2 true false 'a' nil}}{{end}}",
    "{{range .SI 1 -3.2 true false 'a' nil}}{{end}}",
  ],
  ['{{range $x := .SI}}{{.}}{{end}}', '{{range $x := .SI}}{{.}}{{end}}'],
  [
    '{{range $x, $y := .SI}}{{.}}{{end}}',
    '{{range $x, $y := .SI}}{{.}}{{end}}',
  ],
  ['{{range .SI}}{{.}}{{break}}{{end}}', '{{range .SI}}{{.}}{{break}}{{end}}'],
  [
    '{{range .SI}}{{.}}{{continue}}{{end}}',
    '{{range .SI}}{{.}}{{continue}}{{end}}',
  ],
  ['{{range 3}}x{{end}}', '{{range 3}}x{{end}}'],
  ['{{template `x`}}', '{{template "x"}}'],
  ['{{template `x` .Y}}', '{{template "x" .Y}}'],
  ['{{with .X}}hello{{end}}', '{{with .X}}hello{{end}}'],
  [
    '{{with .X}}hello{{else}}goodbye{{end}}',
    '{{with .X}}hello{{else}}goodbye{{end}}',
  ],
  [
    '{{with .X}}hello{{else with .Y}}goodbye{{end}}',
    '{{with .X}}hello{{else}}{{with .Y}}goodbye{{end}}{{end}}',
  ],
  ['x \r\n\t{{- 3}}', 'x{{3}}'],
  ['{{3 -}}\n\n\ty', '{{3}}y'],
  ['x \r\n\t{{- 3 -}}\n\n\ty', 'x{{3}}y'],
  ['x\n{{-  3   -}}\ny', 'x{{3}}y'],
  ['x \r\n\t{{- /* hi */}}', 'x'],
  ['{{/* hi */ -}}\n\n\ty', 'y'],
  ['x \r\n\t{{- /* */ -}}\n\n\ty', 'xy'],
  ['{{block "foo" .}}hello{{end}}', '{{template "foo" .}}'],
  [
    '{{.X.Y | printf "%s" | contains "x"}}',
    '{{.X.Y | printf "%s" | contains "x"}}',
  ],
  ['{{$x := 1}}{{$x = 2}}', '{{$x := 1}}{{$x = 2}}'],
  ['{{define "a"}}A{{end}}top', 'top'],
  ['{{printf "%d" ( printf "%d" 3 ) }}', '{{printf "%d" (printf "%d" 3)}}'],
])('%j prints back as %j', (input, want) => {
  if (want === undefined) expect(() => printed(input)).toThrow(ParseError)
  else expect(printed(input)).toBe(want)
})

test('text prints back without quotes, so a tree round trips', () => {
  const source =
    'a{{if .X}}b{{else}}c{{end}}{{range $i, $e := .L}}{{$e}}{{end}}'
  expect(printed(source)).toBe(source)
  expect(printed(printed(source))).toBe(source)
})

test('custom delimiters parse the same tree', () => {
  expect(printed('<<.X>> {{.Y}}', '<<', '>>')).toBe('{{.X}} {{.Y}}')
})

test('comments stay in the tree when asked for', () => {
  const tree = new Tree('test')
  tree.mode.comments = true
  tree.parse('{{/* one */}}x{{- /* two */ -}} y', '', '', new Map())
  expect(String(tree.root)).toBe('{{/* one */}}x{{/* two */}}y')
})

test('an unknown function parses when the check is off', () => {
  expect(() => parse('test', '{{missing 1}}')).toThrow(
    'template: test:1: function "missing" not defined',
  )
  const tree = new Tree('test')
  tree.mode.skipFuncCheck = true
  tree.parse('{{missing 1}}', '', '', new Map())
  expect(String(tree.root)).toBe('{{missing 1}}')
})

test('define and block add their own trees', () => {
  const trees = parse(
    'main',
    '{{define "a"}}A{{.}}{{end}}{{block "b" .X}}B{{end}}rest',
  )
  expect([...trees.keys()].sort()).toEqual(['a', 'b', 'main'])
  expect(String(trees.get('a')!.root)).toBe('A{{.}}')
  expect(String(trees.get('b')!.root)).toBe('B')
  expect(String(trees.get('main')!.root)).toBe('{{template "b" .X}}rest')
  expect(trees.get('a')!.parseName).toBe('main')
})

test('a copied tree prints the same and shares no nodes', () => {
  const tree = parse(
    'test',
    'a{{if .X}}{{range $i, $e := .L}}{{$e | printf "%v" 1.5 \'x\' true nil}}{{break}}{{else}}none{{end}}{{else}}{{with (.Y).Z}}{{template "t" $}}{{end}}{{end}}',
  ).get('test')!
  const copy = tree.copy()
  expect(String(copy.root)).toBe(String(tree.root))
  expect(copy.root).not.toBe(tree.root)
  expect(copy.root!.nodes[1]).not.toBe(tree.root!.nodes[1])
})

test.each([
  ['0', 0, true],
  ['-0', 0, true],
  ['73', 73, true],
  ['7_3', 73, true],
  ['0b10_010_01', 73, true],
  ['0B10_010_01', 73, true],
  ['073', 59, true],
  ['0o73', 59, true],
  ['0O73', 59, true],
  ['0x73', 115, true],
  ['0X73', 115, true],
  ['0x7_3', 115, true],
  ['-73', -73, true],
  ['+73', 73, true],
  ['100', 100, true],
  ['1e9', 1e9, true],
  ['-1e9', -1e9, true],
  ['-1.2', -1.2, false],
  ['1e19', 1e19, true],
  ['1e1_9', 1e19, true],
  ['1E19', 1e19, true],
  ['-1e19', -1e19, true],
  ['0x_1p4', 16, true],
  ['0X_1P4', 16, true],
  ['0x_1p-4', 1 / 16, false],
  ['.5', 0.5, false],
  ['4.', 4, true],
  ["'a'", 97, true],
  ["'\\n'", 10, true],
  ["'\\\\'", 92, true],
  ["'\\''", 39, true],
  ["'\\xFF'", 255, true],
  ["'パ'", 0x30d1, true],
  ["'\\u30d1'", 0x30d1, true],
  ["'\\U000030d1'", 0x30d1, true],
])('the number %s is %d', (text, value, isInt) => {
  const number = numberOf(text)
  expect(number.value).toBe(value)
  expect(number.isInt).toBe(isInt)
  expect(String(number)).toBe(text)
})

test.each([
  ['+-2', 'bad number syntax: "+-2"'],
  ['0x123.', 'illegal number syntax: "0x123."'],
  ['1e.', 'illegal number syntax: "1e"'],
  ["'x", 'unterminated character constant'],
  ["'xx'", "malformed character constant: 'xx'"],
  [
    "'433937734937734969526500969526500'",
    "malformed character constant: '433937734937734969526500969526500'",
  ],
  ['0xi.', 'illegal number syntax: "0xi"'],
  ['1+2.', 'bad number syntax: "1+2."'],
  ["'x'+2", 'unexpected "+2" in operand'],
  ['1+2i', 'complex number 1+2i is not supported'],
  ['4i', 'complex number 4i is not supported'],
  ['1__0', 'illegal number syntax: "1__0"'],
  ['0x', 'illegal number syntax: "0x"'],
  ['1_', 'illegal number syntax: "1_"'],
  ['08', 'integer overflow: "08"'],
  ['99999999999999999999', 'integer overflow: "99999999999999999999"'],
])('the number %s fails with %j', (text, message) => {
  expect(() => numberOf(text)).toThrow(`template: test:1: ${message}`)
})

test.each([
  ['{{$x}}', 'template: test:1: undefined variable "$x"'],
  [
    '{{with $x := 4}}{{end}}{{$x}}',
    'template: test:1: undefined variable "$x"',
  ],
  ['{{template $v}}', 'template: test:1: unexpected "$v" in template clause'],
  ['{{with $x.Y := 4}}{{end}}', 'template: test:1: undefined variable "$x"'],
  ['{{printf 3, 4}}', 'template: test:1: unexpected "," in operand'],
  [
    '{{with $v, $u := 3}}{{end}}',
    'template: test:1: too many declarations in with',
  ],
  [
    '{{range $u, $v, $w := 3}}{{end}}',
    'template: test:1: too many declarations in range',
  ],
  ['{{printf (printf .).}}', 'template: test:1: unexpected <.> in operand'],
  ['{{range .X}}', 'template: test:1: unexpected EOF'],
  ['{{range $x 3}}{{end}}', 'template: test:1: undefined variable "$x"'],
  [
    '{{if .X}}a{{else if .Y}}b{{end}}{{end}}',
    'template: test:1: unexpected {{end}}',
  ],
  [
    '{{range .}}{{end}} {{break}}',
    'template: test:1: {{break}} outside {{range}}',
  ],
  [
    '{{range .}}{{else}}{{break}}{{end}}',
    'template: test:1: {{break}} outside {{range}}',
  ],
  ['{{continue}}', 'template: test:1: {{continue}} outside {{range}}'],
  [
    '{{range .}}{{break 20}}{{end}}',
    'template: test:1: unexpected "20" in {{break}}',
  ],
  [
    '{{12|false}}',
    'template: test:1: non executable command in pipeline stage 2',
  ],
  ['{{.|nil}}', 'template: test:1: non executable command in pipeline stage 2'],
  [
    '{{"x"|"y"}}',
    'template: test:1: non executable command in pipeline stage 2',
  ],
  [
    '{{1 | printf | .}}',
    'template: test:1: non executable command in pipeline stage 3',
  ],
  ['{{.X | ()}}', 'template: test:1: missing value for parenthesized pipeline'],
  ['{{}}', 'template: test:1: missing value for command'],
  ['{{if}}{{end}}', 'template: test:1: missing value for if'],
  ['{{nil.X}}', 'template: test:1: unexpected . after term "nil"'],
  ['{{3.X}}', 'template: test:1: bad number syntax: "3.X"'],
  ['{{"s".X}}', 'template: test:1: unexpected . after term "\\"s\\""'],
  ['{{..X}}', 'template: test:1: unexpected . after term "."'],
  ['{{true.X}}', 'template: test:1: unexpected . after term "true"'],
  [
    '{{define "a"}}a{{end}}{{define "a"}}b{{end}}',
    'template: test:1: template: multiple definition of template "a"',
  ],
  ['{{define "a"}}{{end}}{{define "a"}}b{{end}}', undefined],
  [
    '{{define "a"}}a{{else}}b{{end}}',
    'template: test:1: unexpected {{else}} in define clause',
  ],
  ['{{define a}}{{end}}', 'template: test:1: unexpected "a" in define clause'],
  [
    '{{block "x" .}}a{{else}}b{{end}}',
    'template: test:1: unexpected {{else}} in block clause',
  ],
  ['{{template "\\q"}}', 'template: test:1: invalid syntax'],
  ['{{else}}', 'template: test:1: unexpected {{else}}'],
  ['{{end}}', 'template: test:1: unexpected {{end}}'],
  ['{{range .}}{{end', 'template: test:1: unclosed action'],
  ['{{range $k,}}{{end}}', 'template: test:1: missing value for range'],
  [
    '{{range $k, .}}{{end}}',
    'template: test:1: range can only initialize variables',
  ],
  [
    '{{range $k, 123 := .}}{{end}}',
    'template: test:1: range can only initialize variables',
  ],
  [
    '{{range $k, $v, $w := .}}{{end}}',
    'template: test:1: too many declarations in range',
  ],
  ['{{a b}}', 'template: test:1: function "a" not defined'],
  ['{{$a := 5}}{{$a 5}}', undefined],
  [
    '{{if .X}}a{{else with .Y}}b{{end}}',
    'template: test:1: unexpected <with> in input',
  ],
])('%j: %j', (input, message) => {
  const run = () => parse('test', input, { funcs })
  if (message === undefined) expect(run).not.toThrow()
  else
    expect(run).toThrow(
      expect.objectContaining({ name: 'ParseError', message }),
    )
})

test('a multiline action names the line where it started', () => {
  expect(() => parse('test', '{{\n"x"\n')).toThrow(
    'template: test:3: unclosed action started at test:1',
  )
  expect(() => parse('test', 'a\nb\n{{printf\n`raw')).toThrow(
    'template: test:4: unterminated raw quoted string in action started at test:3',
  )
  expect(() => parse('test', 'one\n{{printf 1\n(}}')).toThrow(
    'template: test:3: unclosed left paren in action started at test:2',
  )
})

test('parentheses nest only so deep', () => {
  expect(() =>
    parse('test', `{{${'('.repeat(1001)}1${')'.repeat(1001)}}}`),
  ).toThrow('template: test:1: max expression depth exceeded')
  expect(() =>
    parse('test', `{{${'('.repeat(900)}1${')'.repeat(900)}}}`),
  ).not.toThrow()
})

test('a tree that failed inside a range still rejects a break outside one', () => {
  const tree = new Tree('test')
  expect(() =>
    tree.parse('{{range .}}{{missing}}{{end}}', '', '', new Map()),
  ).toThrow('function "missing" not defined')
  expect(() => tree.parse('{{break}}', '', '', new Map())).toThrow(
    'template: test:1: {{break}} outside {{range}}',
  )
})

test('an error context is the line, column and source of a node', () => {
  const tree = parse('ctx', 'one\n  {{.X.Y}}{{range .L}}{{end}}').get('ctx')!
  expect(tree.errorContext(tree.root!.nodes[1]!)).toEqual({
    location: 'ctx:2:4',
    context: '{{.X.Y}}',
    line: 2,
    column: 4,
  })
  expect(tree.errorContext(tree.root!.nodes[2]!)).toEqual({
    location: 'ctx:2:18',
    context: '{{range .L}}{{end}}',
    line: 2,
    column: 18,
  })
})

test('only white space and comments make an empty tree', () => {
  const rootOf = (text: string) => {
    const tree = new Tree('test')
    tree.mode.comments = true
    return tree.parse(text, '', '', new Map()).root
  }
  expect(isEmptyTree(undefined)).toBe(true)
  expect(isEmptyTree(rootOf(' \n\t{{/* note */}} '))).toBe(true)
  expect(isEmptyTree(rootOf('x'))).toBe(false)
  expect(isEmptyTree(rootOf('{{.}}'))).toBe(false)
  expect(isEmptyTree(rootOf('{{define "a"}}x{{end}}'))).toBe(true)
})
