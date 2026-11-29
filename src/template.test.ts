import { expect, test } from 'vitest'
import { ExecError, ParseError, TemplateError } from './errors.ts'
import { parse } from './parse.ts'
import { Template, type Option } from './template.ts'

function render(text: string, data?: unknown, funcs = {}): string {
  return new Template('t').funcs(funcs).parse(text).execute(data)
}

class User {
  name: string
  secret = undefined
  nickname = null
  upper = (text: string) => text.toUpperCase()

  constructor(name: string) {
    this.name = name
  }

  get initial(): string {
    return this.name[0]!
  }

  greet(greeting = 'Hello', mark = '!'): string {
    return `${greeting}, ${this.name}${mark}`
  }

  fail(): never {
    throw new RangeError('no luck')
  }
}

class Point {
  x = 1
  y = 2
}

test('a parsed template renders data', () => {
  expect(render('hi {{.name}}', { name: 'Ada' })).toBe('hi Ada')
})

test('a template renders again with other data', () => {
  const template = new Template('t').parse('{{range .}}{{.}},{{end}}')
  expect(template.execute([1, 2])).toBe('1,2,')
  expect(template.execute(['a'])).toBe('a,')
  expect(template.execute()).toBe('')
})

test('a template with no text parsed does not execute', () => {
  expect(() => new Template('blank').execute({})).toThrow(
    new ExecError(
      'template: blank: "blank" is an incomplete or empty template',
      { templateName: 'blank' },
    ),
  )
})

test('both error kinds are template errors', () => {
  expect(() => render('{{')).toThrow(ParseError)
  expect(() => render('{{')).toThrow(TemplateError)
  expect(() => render('{{index . 1}}', [])).toThrow(ExecError)
  expect(() => render('{{index . 1}}', [])).toThrow(TemplateError)
})

test('a define is found by name once parsed', () => {
  const root = new Template('root')
  expect(root.lookup('root')).toBeUndefined()
  expect(root.definedTemplates()).toBe('')
  root.parse('{{define "a"}}A{{.}}{{end}}{{define "b"}}B{{end}}body')
  expect(root.lookup('root')).toBe(root)
  expect(root.lookup('a')!.name).toBe('a')
  expect(root.lookup('missing')).toBeUndefined()
  expect(
    root
      .templates()
      .map((template) => template.name)
      .sort(),
  ).toEqual(['a', 'b', 'root'])
  expect(root.definedTemplates()).toBe(
    '; defined templates are: "a", "b", "root"',
  )
  expect(root.executeTemplate('a', 1)).toBe('A1')
  expect(root.lookup('b')!.execute()).toBe('B')
})

test('executing a name nobody defined says which template was asked', () => {
  const root = new Template('root').parse('x')
  expect(() => root.executeTemplate('nope')).toThrow(
    new TemplateError(
      'template: no template "nope" associated with template "root"',
    ),
  )
})

test('templates made with new share definitions and functions', () => {
  const root = new Template('root').funcs({ shout: (s: string) => `${s}!` })
  const header = root.new('header').parse('<h1>{{shout .}}</h1>')
  root.parse('{{template "header" .title}}')
  expect(root.execute({ title: 'Hi' })).toBe('<h1>Hi!</h1>')
  expect(header.lookup('root')).toBe(root)
  expect(header.executeTemplate('root', { title: 'Yo' })).toBe('<h1>Yo!</h1>')
})

test('a later parse redefines a template, unless its new body is empty', () => {
  const root = new Template('root').parse(
    '{{define "a"}}one{{end}}{{template "a"}}',
  )
  root.parse('{{define "a"}}two{{end}}')
  expect(root.execute()).toBe('two')
  root.parse('{{define "a"}} {{end}}')
  expect(root.execute()).toBe('two')
  root.new('a').parse('three')
  expect(root.execute()).toBe('three')
})

test('a clone changes without touching the original', () => {
  const base = new Template('base')
    .option('missingkey=error')
    .funcs({ mark: () => 'base' })
    .parse('{{mark}}:{{block "body" .}}default{{end}}')
  const page = base.clone()
  page.funcs({ mark: () => 'page' }).parse('{{define "body"}}custom{{end}}')
  expect(base.execute()).toBe('base:default')
  expect(page.execute()).toBe('page:custom')
  expect(page.lookup('base')).toBe(page)
  expect(() => page.new('x').parse('{{.nope}}').execute({})).toThrow(
    'map has no entry for key "nope"',
  )
})

test('a tree parsed elsewhere joins a template', () => {
  const trees = parse('extra', 'extra {{.}}')
  const root = new Template('root').parse('{{template "extra" 1}}')
  const added = root.addParseTree('extra', trees.get('extra')!)
  expect(added.name).toBe('extra')
  expect(root.execute()).toBe('extra 1')
  expect(
    root.addParseTree('root', parse('root', 'replaced').get('root')!),
  ).toBe(root)
  expect(root.execute()).toBe('replaced')
})

test('custom delimiters apply to templates made from this one', () => {
  const root = new Template('root').delims('<%', '%>')
  root.new('part').parse('[<% . %>]')
  expect(root.parse('{{x}} <% template "part" .n %>').execute({ n: 1 })).toBe(
    '{{x}} [1]',
  )
  expect(root.delims('', '').new('plain').parse('{{.}}').execute(2)).toBe('2')
})

test('a function must exist before the text that calls it is parsed', () => {
  const template = new Template('t')
  expect(() => template.parse('{{twice 2}}')).toThrow(
    new ParseError('template: t:1: function "twice" not defined', {
      templateName: 't',
      line: 1,
      undefinedFunction: 'twice',
    }),
  )
  template.funcs({ twice: (n: number) => n * 2 }).parse('{{twice 2}}')
  expect(template.execute()).toBe('4')
  template.funcs({ twice: (n: number) => n * 20 })
  expect(template.execute()).toBe('40')
})

test('a custom function replaces a builtin of the same name', () => {
  expect(
    render('{{len "abc"}} {{printf 1}}', undefined, {
      len: () => 'mine',
      printf: (n: number) => n + 1,
    }),
  ).toBe('mine 2')
})

test('function names must be identifiers and values must be functions', () => {
  expect(() => new Template('t').funcs({ 'bad-name': () => 1 })).toThrow(
    new TemplateError('function name "bad-name" is not a valid identifier'),
  )
  expect(() => new Template('t').funcs({ '1st': () => 1 })).toThrow(
    'function name "1st" is not a valid identifier',
  )
  expect(() =>
    new Template('t').funcs({ notAFunction: 1 as unknown as () => void }),
  ).toThrow(new TemplateError('value for notAFunction not a function'))
  expect(
    render('{{_ok1}}{{日本}}', undefined, { _ok1: () => 'a', 日本: () => 'b' }),
  ).toBe('ab')
})

test('an unknown option is refused', () => {
  expect(() => new Template('t').option('missingkey=never' as Option)).toThrow(
    new TemplateError('unrecognized option: missingkey=never'),
  )
  expect(() => new Template('t').option('' as Option)).toThrow(
    'empty option string',
  )
})

test('functions named break and continue turn the keywords off', () => {
  const funcs = { break: () => 'B', continue: () => 'C' }
  expect(render('{{break}}{{continue}}', undefined, funcs)).toBe('BC')
  expect(render('{{range .}}{{break}}{{end}}', [1, 2], funcs)).toBe('BB')
})

test('a function sees undefined for a missing value and null for nil', () => {
  const seen: unknown[] = []
  const see = (...args: unknown[]) => {
    seen.push(...args)
    return ''
  }
  render(
    '{{see .missing nil .present .nothing}}',
    { present: 0, nothing: null },
    { see },
  )
  expect(seen).toEqual([undefined, null, 0, null])
})

test('a function takes whatever arguments the template gives, unchecked', () => {
  const funcs = {
    count: (...args: unknown[]) => args.length,
    first: (a: unknown) => a,
  }
  expect(
    render('{{count}} {{count 1 "a" nil}} {{first 1 2}} [{{first}}]', 0, funcs),
  ).toBe('0 3 1 [<no value>]')
})

test('a function that returns nothing prints as no value', () => {
  const funcs = { none: () => undefined, empty: () => null }
  expect(
    render('{{none}}|{{empty}}|{{if empty}}a{{else}}b{{end}}', 0, funcs),
  ).toBe('<no value>|<no value>|b')
})

test('a Promise stops the template, since Obol does not await', () => {
  const later = () => Promise.resolve('late')
  const message =
    'got a Promise, and Obol runs synchronously: resolve it before execute'
  expect(() => render('{{later}}', 0, { later })).toThrow(
    `error calling later: ${message}`,
  )
  expect(() => render('{{call .later}}', { later })).toThrow(
    `error calling call: ${message}`,
  )
  expect(() => render('{{.ready}}', { ready: later() })).toThrow(
    `can't print {{.ready}}: ${message}`,
  )
  expect(() =>
    render('{{fails}}', 0, { fails: () => Promise.reject(new Error('x')) }),
  ).toThrow(message)
})

test('an async function is refused when added', () => {
  expect(() => new Template('t').funcs({ load: async () => 1 })).toThrow(
    new TemplateError(
      'value for load is an async function, and Obol runs synchronously',
    ),
  )
})

test('a function that throws stops with its message, cause, template and position', () => {
  const failure = new Error('disk full')
  const page = new Template('page')
    .funcs({
      save: () => {
        throw failure
      },
    })
    .parse('one\n{{define "inner"}}{{save .}}{{end}}{{template "inner" 1}}')
  let thrown: ExecError | undefined
  try {
    page.execute()
  } catch (error) {
    thrown = error as ExecError
  }
  expect(thrown).toBeInstanceOf(ExecError)
  expect(thrown!.message).toBe(
    'template: page:2:20: executing "inner" at <save .>: error calling save: disk full',
  )
  expect(thrown!.cause).toBe(failure)
  expect(thrown!.templateName).toBe('inner')
  expect(page.lookup('inner')!.tree!.parseName).toBe('page')
  expect([thrown!.line, thrown!.column, thrown!.context]).toEqual([
    2,
    20,
    'save .',
  ])
  expect(() =>
    render('{{boom}}', 0, {
      boom: () => {
        throw 'a string'
      },
    }),
  ).toThrow('error calling boom: a string')
})

test('fields of a class instance read its properties and getters', () => {
  const data = { user: new User('Ada') }
  expect(render('{{.user.name}} {{.user.initial}}', data)).toBe('Ada A')
  expect(render('{{with .user}}{{.name}}{{end}}', data)).toBe('Ada')
  expect(render('[{{.user.secret}}]', data)).toBe('[<no value>]')
  expect(render('[{{.user.nickname}}]', data)).toBe('[<no value>]')
})

test('a field a class instance lacks is an error, whatever missingkey says', () => {
  expect(() => render('{{.user.email}}', { user: new User('Ada') })).toThrow(
    'template: t:1:7: executing "t" at <.user.email>: can\'t evaluate field email in type User',
  )
})

test('a method runs with its receiver and the arguments given', () => {
  const data = { user: new User('Ada') }
  expect(render('{{.user.greet}}', data)).toBe('Hello, Ada!')
  expect(render('{{.user.greet "Hi" "?"}}', data)).toBe('Hi, Ada?')
  expect(render('{{"?" | .user.greet "Hey"}}', data)).toBe('Hey, Ada?')
  expect(
    render('{{.when.getUTCFullYear}}', {
      when: new Date(Date.UTC(2026, 0, 1)),
    }),
  ).toBe('2026')
  expect(render('{{.list.join "-"}}', { list: ['a', 'b'] })).toBe('a-b')
})

test('a method that throws reports the method name', () => {
  expect(() => render('{{.user.fail}}', { user: new User('Ada') })).toThrow(
    'template: t:1:7: executing "t" at <.user.fail>: error calling fail: no luck',
  )
})

test('a getter that throws is a template error too', () => {
  class Lazy {
    get value(): never {
      throw new Error('not loaded')
    }
  }
  expect(() => render('{{.value}}', new Lazy())).toThrow(
    new ExecError(
      'template: t:1:2: executing "t" at <.value>: error calling value: not loaded',
      {
        templateName: 't',
        line: 1,
        column: 2,
        context: '.value',
        cause: new Error('not loaded'),
      },
    ),
  )
})

test('names from Object.prototype work as functions and options stay strict', () => {
  expect(
    render('{{constructor}}{{toString}}', undefined, {
      constructor: () => 'c',
      toString: () => 's',
    }),
  ).toBe('cs')
  expect(() => new Template('t').parse('{{valueOf}}')).toThrow(
    'function "valueOf" not defined',
  )
  expect(() => new Template('t').option('constructor' as Option)).toThrow(
    'unrecognized option: constructor',
  )
})

test('a function stored in a property is a value, run only by call', () => {
  const data = {
    user: new User('Ada'),
    add: (a: number, b: number) => a + b,
    tools: { twice: (n: number) => n * 2 },
  }
  expect(render('{{call .add 1 2}} {{call .tools.twice 4}}', data)).toBe('3 8')
  expect(render('{{call .user.upper "x"}} {{.add | call | print}}', data)).toBe(
    'X NaN',
  )
  expect(render('{{3 | call .tools.twice}}', data)).toBe('6')
  expect(() => render('{{.add 1 2}}', data)).toThrow(
    'add is not a method but has arguments',
  )
  expect(() => render('{{.user.upper "x"}}', data)).toThrow(
    'upper has arguments but cannot be invoked as function',
  )
  expect(() => render('{{.add}}', data)).toThrow(
    'template: t:1:2: executing "t" at <{{.add}}>: can\'t print {{.add}} of type func',
  )
})

test('call refuses nil and values that are not functions', () => {
  expect(() => render('{{call .missing}}', {})).toThrow(
    'template: t:1:2: executing "t" at <call .missing>: error calling call: call of nil',
  )
  expect(() => render('{{call .n 1}}', { n: 5 })).toThrow(
    'error calling call: non-function .n of type int',
  )
  expect(() => render('{{call}}')).toThrow(
    'wrong number of args for call: want at least 1 got 0',
  )
  expect(() =>
    render('{{call .f}}', {
      f: () => {
        throw new Error('inner')
      },
    }),
  ).toThrow('error calling call: inner')
})

test('prototype internals stay out of reach', () => {
  const data = { user: new User('Ada'), list: [1], fn: () => 1, plain: {} }
  for (const path of [
    '.user.constructor',
    '.user.__proto__',
    '.list.constructor',
    '.fn.constructor',
    '.fn.call',
    '.fn.name',
  ])
    expect(() => render(`{{${path}}}`, data)).toThrow("can't evaluate field")
  expect(
    render(
      '{{.plain.constructor}}{{.plain.toString}}{{.plain.__proto__}}',
      data,
    ),
  ).toBe('<no value><no value><no value>')
  expect(() =>
    new Template('t')
      .option('missingkey=error')
      .parse('{{.plain.toString}}')
      .execute(data),
  ).toThrow('map has no entry for key "toString"')
})

test('an undefined value reads as missing; a null one stops a longer chain', () => {
  expect(render('{{.a}}|{{.a.b.c}}', { a: undefined })).toBe(
    '<no value>|<no value>',
  )
  expect(render('{{.a}}', { a: null })).toBe('<no value>')
  expect(() => render('{{.a.b}}', { a: null })).toThrow(
    'template: t:1:4: executing "t" at <.a.b>: nil pointer evaluating null.b',
  )
  expect(render('{{.a}}', null)).toBe('<no value>')
})

test('a Map reads like an object, in the order its keys went in', () => {
  const map = new Map<unknown, unknown>([
    ['zebra', 1],
    ['apple', 2],
    [7, 'seven'],
  ])
  expect(render('{{.zebra}} {{.missing}} {{len .}}', map)).toBe(
    '1 <no value> 3',
  )
  expect(render('{{range $k, $v := .}}{{$k}}={{$v}} {{end}}', map)).toBe(
    'zebra=1 apple=2 7=seven ',
  )
  expect(render('{{index . 7}} {{index . "apple"}} [{{index . 8}}]', map)).toBe(
    'seven 2 [<no value>]',
  )
  expect(render('{{.}}', map)).toBe('map[zebra:1 apple:2 7:seven]')
  expect(
    render(
      '{{if .}}full{{end}}{{if .e}}x{{else}}empty{{end}}',
      new Map([['e', new Map()]]),
    ),
  ).toBe('fullempty')
})

test('an object ranges and prints in property order, where Go sorts keys', () => {
  const data = { zebra: 1, apple: 2 }
  expect(render('{{range $k, $v := .}}{{$k}}={{$v}} {{end}}', data)).toBe(
    'zebra=1 apple=2 ',
  )
  expect(render('{{.}}', data)).toBe('map[zebra:1 apple:2]')
})

test('a Set or generator ranges one value at a time', () => {
  function* count() {
    yield 1
    yield 2
  }
  expect(render('{{range .}}{{.}},{{end}}{{.}}', new Set(['a', 'b']))).toBe(
    'a,b,[a b]',
  )
  expect(render('{{range $v := .}}{{$v}},{{end}}', count())).toBe('1,2,')
  expect(render('{{range .}}x{{else}}none{{end}}', new Set())).toBe('none')
  expect(render('{{if .}}some{{else}}none{{end}} {{len .}}', new Set())).toBe(
    'none 0',
  )
  expect(render('{{len .}}', new Set([1, 2]))).toBe('2')
  expect(() => render('{{range $i, $v := .}}{{end}}', new Set([1]))).toThrow(
    "can't use [1] to iterate over more than one variable",
  )
  expect(() => render('{{range .}}{{end}}', new Point())).toThrow(
    "range can't iterate over {1 2}",
  )
})

test('a typed array acts as a list', () => {
  const bytes = new Uint8Array([10, 20, 30])
  expect(
    render(
      '{{range $i, $b := .}}{{$i}}:{{$b}} {{end}}{{len .}} {{index . 1}} {{slice . 1}} {{.}}',
      bytes,
    ),
  ).toBe('0:10 1:20 2:30 3 20 [20 30] [10 20 30]')
})

test('strings count UTF-16 units, where Go counts bytes', () => {
  expect(render('{{len .}} {{index . 1}} {{slice . 1 3}}', 'héllo')).toBe(
    '5 233 él',
  )
})

test('JavaScript has one number type, so an integral float is an integer', () => {
  expect(
    render('{{1e6}} {{1.0}} {{eq 1 1.0}} {{printf "%.2f|%d" 5 5.0}}'),
  ).toBe('1000000 1 true 5.00|5')
  expect(render('{{index . 1.0}} {{range 2.0}}{{.}}{{end}}', ['a', 'b'])).toBe(
    'b 01',
  )
})

test('numbers that are not safe integers print as Go prints floats', () => {
  const data = {
    sum: 0.1 + 0.2,
    huge: 1e21,
    tiny: 1e-7,
    nan: NaN,
    inf: Infinity,
    neg: -Infinity,
    zero: -0,
  }
  expect(
    render(
      '{{.sum}} {{.huge}} {{.tiny}} {{.nan}} {{.inf}} {{.neg}} {{.zero}}',
      data,
    ),
  ).toBe('0.30000000000000004 1e+21 1e-07 NaN +Inf -Inf 0')
  expect(render('{{if .nan}}T{{end}}{{if .zero}}T{{else}}F{{end}}', data)).toBe(
    'TF',
  )
})

test('a bigint is an integer', () => {
  const data = { big: 12345678901234567890n, one: 1n, none: 0n }
  expect(
    render(
      '{{.big}} {{printf "%d %x %T" .big .one .one}} {{eq .one 1}} {{lt .one 2}} {{if .none}}T{{else}}F{{end}}',
      data,
    ),
  ).toBe('12345678901234567890 12345678901234567890 1 int true true F')
})

test('objects print through their own toString, errors through their message', () => {
  class Money {
    cents = 250
    toString() {
      return `$${this.cents / 100}`
    }
  }
  const data = {
    price: new Money(),
    failure: new TypeError('bad input'),
    when: new Date(0),
    point: new Point(),
    symbol: Symbol('tag'),
  }
  expect(
    render('{{.price}} {{printf "%s|%8s|%q" .price .price .price}}', data),
  ).toBe('$2.5 $2.5|    $2.5|"$2.5"')
  expect(
    render(
      '{{printf "%x|%+v|%d|%5d|%z|%t|%d" .price .price .price .price .price .price .list}}',
      { ...data, list: [data.price, 1] },
    ),
  ).toBe('24322e35|$2.5|{250}|{  250}|{%!z(int=250)}|{%!t(int=250)}|[{250} 1]')
  expect(render('{{.failure}}', data)).toBe('bad input')
  expect(render('{{.when}}', data)).toBe(String(new Date(0)))
  expect(
    render('{{.point}} {{printf "%+v %v %T" .point .point .point}}', data),
  ).toBe('{1 2} {x:1 y:2} {1 2} Point')
  expect(render('{{.symbol}}', data)).toBe('Symbol(tag)')
  expect(render('{{print .f}} {{printf "%T" .f}}', { f: () => 1 })).toBe(
    '<func> func',
  )
})

test('class instances compare by identity; lists and objects do not compare', () => {
  const point = new Point()
  const data = { a: point, b: point, c: new Point() }
  expect(
    render('{{eq .a .b}} {{eq .a .c}} {{ne .a .c}} {{eq .a nil}}', data),
  ).toBe('true false true false')
  expect(() => render('{{eq .a 1}}', data)).toThrow(
    'incompatible types for comparison: Point and int',
  )
  expect(() => render('{{eq .a .l}}', { a: point, l: [] })).toThrow(
    'non-comparable types {1 2}: Point, []interface {}: []',
  )
})

test('a class instance is true even with no fields', () => {
  class Empty {}
  expect(render('{{if .}}T{{else}}F{{end}}', new Empty())).toBe('T')
  expect(render('{{if .}}T{{else}}F{{end}}', () => 0)).toBe('T')
})

test('templates recurse 250 deep and no further', () => {
  const countdown = new Template('t').funcs({ less: (n: number) => n - 1 })
  countdown.parse(
    '{{define "down"}}{{if .}}{{template "down" (less .)}}{{else}}done{{end}}{{end}}{{template "down" .}}',
  )
  expect(countdown.execute(249)).toBe('done')
  expect(() => countdown.execute(250)).toThrow(
    'exceeded maximum template depth (250)',
  )
})

test('recursion that exhausts the call stack first is still a template error', () => {
  const heavy = `${'{{with 1}}'.repeat(80)}{{template "down" (less $)}}${'{{end}}'.repeat(80)}`
  const countdown = new Template('t').funcs({ less: (n: number) => n - 1 })
  countdown.parse(
    `{{define "down"}}{{if .}}${heavy}{{else}}done{{end}}{{end}}{{template "down" .}}`,
  )
  expect(countdown.execute(5)).toBe('done')
  expect(() => countdown.execute(249)).toThrow(
    new ExecError(
      'template: t:1:836: executing "down" at <{{template "down" (less $)}}>: exceeded maximum template depth: the call stack ran out',
      {
        templateName: 'down',
        line: 1,
        column: 836,
        context: '{{template "down" (less $)}}',
        cause: expect.any(RangeError),
      },
    ),
  )
})

test('output written before an error is dropped', () => {
  const template = new Template('t').parse('written {{.a.b}}')
  expect(() => template.execute({ a: 1 })).toThrow(ExecError)
  expect(template.execute({ a: { b: 'ok' } })).toBe('written ok')
})
