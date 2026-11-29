import { expect, test } from 'vitest'
import { Lexer, type Item } from './lex.ts'

function lexed(
  input: string,
  left = '',
  right = '',
  options: Partial<Lexer['options']> = {},
): string[] {
  const lexer = new Lexer(input, left, right)
  Object.assign(lexer.options, options)
  const items: string[] = []
  for (;;) {
    const item: Item = lexer.nextItem()
    items.push(item.type === 'eof' ? 'eof' : `${item.type}:${item.value}`)
    if (item.type === 'eof' || item.type === 'error') return items
  }
}

test('empty input is only an end of file', () => {
  expect(lexed('')).toEqual(['eof'])
})

test('text outside an action stays whole', () => {
  expect(lexed('now is the time')).toEqual(['text:now is the time', 'eof'])
})

test('a comment vanishes unless the parser asks for it', () => {
  expect(lexed('hello-{{/* this is a comment */}}-world')).toEqual([
    'text:hello-',
    'text:-world',
    'eof',
  ])
  expect(
    lexed('hello-{{/* this is a comment */}}-world', '', '', {
      emitComment: true,
    }),
  ).toEqual([
    'text:hello-',
    'comment:/* this is a comment */',
    'text:-world',
    'eof',
  ])
})

test('punctuation lexes as single characters', () => {
  expect(lexed('{{,@% }}')).toEqual([
    'leftDelim:{{',
    'char:,',
    'char:@',
    'char:%',
    'space: ',
    'rightDelim:}}',
    'eof',
  ])
})

test('parentheses nest', () => {
  expect(lexed('{{((3))}}')).toEqual([
    'leftDelim:{{',
    'leftParen:(',
    'leftParen:(',
    'number:3',
    'rightParen:)',
    'rightParen:)',
    'rightDelim:}}',
    'eof',
  ])
})

test('quoted and raw strings keep their quotes', () => {
  expect(lexed('{{"abc \\n\\t\\" "}}')[1]).toBe('string:"abc \\n\\t\\" "')
  expect(lexed('{{`abc\n\t" `}}')[1]).toBe('rawString:`abc\n\t" `')
})

test('numbers cover every Go base, floats and imaginary parts', () => {
  expect(
    lexed(
      '{{1 02 0x14 0X14 -7.2i 1e3 1E3 +1.2e-4 4.2i 1+2i 1_2 0x1.e_fp4 0X1.E_FP4}}',
    )
      .filter((item) => !item.startsWith('space'))
      .slice(1, -2),
  ).toEqual([
    'number:1',
    'number:02',
    'number:0x14',
    'number:0X14',
    'number:-7.2i',
    'number:1e3',
    'number:1E3',
    'number:+1.2e-4',
    'number:4.2i',
    'complex:1+2i',
    'number:1_2',
    'number:0x1.e_fp4',
    'number:0X1.E_FP4',
  ])
})

test('character constants lex with their escapes', () => {
  expect(
    lexed(`{{'a' '\\n' '\\'' '\\\\' '\\u00FF' '\\xFF' '本'}}`)
      .filter((item) => item.startsWith('charConstant'))
      .map((item) => item.slice('charConstant:'.length)),
  ).toEqual(["'a'", "'\\n'", "'\\''", "'\\\\'", "'\\u00FF'", "'\\xFF'", "'本'"])
})

test('true, false and nil are not identifiers', () => {
  expect(
    lexed('{{true false nil}}').filter((i) => !i.startsWith('space')),
  ).toEqual([
    'leftDelim:{{',
    'bool:true',
    'bool:false',
    'nil:nil',
    'rightDelim:}}',
    'eof',
  ])
})

test('dots lex as the cursor, a field or the start of a number', () => {
  expect(lexed('{{.}}')[1]).toBe('dot:.')
  expect(
    lexed('{{.x . .2 .x.y.z}}')
      .filter((i) => !i.startsWith('space'))
      .slice(1, -2),
  ).toEqual([
    'field:.x',
    'dot:.',
    'number:.2',
    'field:.x',
    'field:.y',
    'field:.z',
  ])
})

test('keywords lex as themselves', () => {
  expect(
    lexed('{{range if else end with}}')
      .filter((i) => !i.startsWith('space'))
      .slice(1, -2),
  ).toEqual(['range:range', 'if:if', 'else:else', 'end:end', 'with:with'])
})

test('break and continue are keywords only when the parser allows them', () => {
  expect(lexed('{{break}}')[1]).toBe('identifier:break')
  expect(lexed('{{break}}', '', '', { breakOK: true })[1]).toBe('break:break')
  expect(lexed('{{continue}}', '', '', { continueOK: true })[1]).toBe(
    'continue:continue',
  )
})

test('variables lex with their dollar sign', () => {
  expect(
    lexed('{{$c := printf $ $hello $23 $ $var.Field .Method}}')
      .filter((i) => !i.startsWith('space'))
      .slice(1, -2),
  ).toEqual([
    'variable:$c',
    'declare::=',
    'identifier:printf',
    'variable:$',
    'variable:$hello',
    'variable:$23',
    'variable:$',
    'variable:$var',
    'field:.Field',
    'field:.Method',
  ])
})

test('pipelines and assignments lex their operators', () => {
  expect(
    lexed('intro {{echo hi 1.2 |noargs|args 1 "hi"}} outro').filter(
      (i) => !i.startsWith('space'),
    ),
  ).toEqual([
    'text:intro ',
    'leftDelim:{{',
    'identifier:echo',
    'identifier:hi',
    'number:1.2',
    'pipe:|',
    'identifier:noargs',
    'pipe:|',
    'identifier:args',
    'number:1',
    'string:"hi"',
    'rightDelim:}}',
    'text: outro',
    'eof',
  ])
  expect(lexed('{{$v = 3}}')[3]).toBe('assign:=')
})

test('trim markers eat the white space beside an action', () => {
  expect(lexed('hello- {{- 3 -}} -world')).toEqual([
    'text:hello-',
    'leftDelim:{{',
    'number:3',
    'rightDelim:}}',
    'text:-world',
    'eof',
  ])
  expect(lexed('hello- {{- /* hello */ -}} -world')).toEqual([
    'text:hello-',
    'text:-world',
    'eof',
  ])
})

test('a dash without a space is a negative number, not a trim marker', () => {
  expect(lexed('{{-3}}')).toEqual([
    'leftDelim:{{',
    'number:-3',
    'rightDelim:}}',
    'eof',
  ])
})

test('custom delimiters replace the braces', () => {
  expect(lexed('$$.$$', '$$', '$$')).toEqual([
    'leftDelim:$$',
    'dot:.',
    'rightDelim:$$',
    'eof',
  ])
  expect(lexed('{{.}} <<.x>>', '<<', '>>')).toEqual([
    'text:{{.}} ',
    'leftDelim:<<',
    'field:.x',
    'rightDelim:>>',
    'eof',
  ])
})

test('items carry the line they start on', () => {
  const lexer = new Lexer('one\n{{2}}\n\n{{\n"four"}}', '', '')
  const lines: [string, number][] = []
  for (;;) {
    const item = lexer.nextItem()
    if (item.type === 'eof') break
    lines.push([item.value, item.line])
  }
  expect(lines).toEqual([
    ['one\n', 1],
    ['{{', 2],
    ['2', 2],
    ['}}', 2],
    ['\n\n', 2],
    ['{{', 4],
    ['\n', 4],
    ['"four"', 5],
    ['}}', 5],
  ])
})

test.each([
  ['#{{\x01}}', 'unrecognized character in action: U+0001'],
  ['{{', 'unclosed action'],
  ['{{range', 'unclosed action'],
  ['{{"\n"}}', 'unterminated quoted string'],
  ['{{`xx}}', 'unterminated raw quoted string'],
  ["{{'\n}}", 'unterminated character constant'],
  ['{{3k}}', 'bad number syntax: "3k"'],
  ['{{(3}}', 'unclosed left paren'],
  ['{{3)}}', 'unexpected right paren'],
  ['{{a#}}', "bad character U+0023 '#'"],
  ['{{ }}', 'unrecognized character in action: U+00A0'],
  ['{{\u0085}}', 'unrecognized character in action: U+0085'],
  ['{{a }}', 'bad character U+00A0'],
  ['{{: }}', 'expected :='],
  ['hello-{{/* this is a comment }}-world', 'unclosed comment'],
  ['hello-{{/*/}}-world', 'unclosed comment'],
  ['hello-{{/* */ }}-world', 'comment ends before closing delimiter'],
])('%j stops with the error %j', (input, message) => {
  expect(lexed(input).at(-1)).toBe(`error:${message}`)
})
