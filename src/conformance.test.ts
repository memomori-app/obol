import { readFileSync } from 'node:fs'
import { expect, test } from 'vitest'
import { ExecError, ParseError } from './errors.ts'
import { formatTemplate } from './formatter.ts'
import { parse } from './parse.ts'
import { Template, type Option } from './template.ts'

interface Case {
  template: string
  data?: unknown
  options?: Option[]
  delims?: [string, string]
  templates?: Record<string, string>
  output?: string
  parseError?: string
  execError?: string
}

interface Suite {
  data: unknown
  cases: Case[]
}

const golden: Suite = JSON.parse(
  readFileSync(new URL('../conformance/golden.json', import.meta.url), 'utf8'),
)

const source: Suite = JSON.parse(
  readFileSync(new URL('../conformance/cases.json', import.meta.url), 'utf8'),
)

const funcs = {
  upper: (text: string) => text.toUpperCase(),
  add: (a: number, b: number) => a + b,
  repeat: (text: string, count: number) => text.repeat(count),
  list: (...items: unknown[]) => items,
  fail: (message: string) => {
    throw new Error(message)
  },
}

function render(c: Case): string {
  const root = new Template('test').funcs(funcs).option(...(c.options ?? []))
  if (c.delims) root.delims(...c.delims)
  for (const name of Object.keys(c.templates ?? {}).sort())
    root.new(name).parse(c.templates![name]!)
  root.parse(c.template)
  return root.execute('data' in c ? c.data : golden.data)
}

function thrownBy(c: Case): unknown {
  try {
    render(c)
  } catch (error) {
    return error
  }
  return undefined
}

function whereOf(message: string): string {
  const at = message.indexOf('>: ')
  return at < 0 ? message : message.slice(0, at + 3)
}

function labelOf(c: Case, at: number): string {
  const extras = [
    'data' in c ? `data ${JSON.stringify(c.data)}` : '',
    c.options?.join(' ') ?? '',
    c.delims?.join(' ') ?? '',
    c.templates ? `with ${Object.keys(c.templates).join(', ')}` : '',
  ].filter(Boolean)
  return [`#${at}`, JSON.stringify(c.template), ...extras].join(' ')
}

const cases = golden.cases.map((c, at) => [labelOf(c, at), c] as const)

test.each(cases.filter(([, c]) => c.output !== undefined))(
  'renders what Go renders: %s',
  (_, c) => {
    expect(render(c)).toBe(c.output)
  },
)

test.each(cases.filter(([, c]) => c.parseError !== undefined))(
  'fails to parse with the message Go gives: %s',
  (_, c) => {
    const thrown = thrownBy(c)
    expect(thrown).toBeInstanceOf(ParseError)
    expect((thrown as ParseError).message).toBe(c.parseError)
  },
)

test.each(cases.filter(([, c]) => c.execError !== undefined))(
  'fails to execute where Go fails: %s',
  (_, c) => {
    const thrown = thrownBy(c)
    expect(thrown).toBeInstanceOf(ExecError)
    expect(whereOf((thrown as ExecError).message)).toBe(whereOf(c.execError!))
  },
)

function delimsOf(c: Case): { leftDelim?: string; rightDelim?: string } {
  return { leftDelim: c.delims?.[0], rightDelim: c.delims?.[1] }
}

function formatted(c: Case): Case {
  const pretty = (text: string) => formatTemplate(text, delimsOf(c))
  return {
    ...c,
    template: pretty(c.template),
    templates:
      c.templates &&
      Object.fromEntries(
        Object.entries(c.templates).map(([name, text]) => [name, pretty(text)]),
      ),
  }
}

function treesOf(c: Case): Record<string, string> {
  const trees = parse('test', c.template, { ...delimsOf(c), funcs })
  return Object.fromEntries(
    [...trees].map(([name, tree]) => [name, String(tree.root)]),
  )
}

test.each(cases.filter(([, c]) => c.output !== undefined))(
  'formatting changes neither the tree nor the output: %s',
  (_, c) => {
    const pretty = formatted(c)
    expect(render(pretty)).toBe(c.output)
    expect(treesOf(pretty)).toEqual(treesOf(c))
    expect(formatted(pretty)).toEqual(pretty)
  },
)

test.each(cases.filter(([, c]) => c.parseError !== undefined))(
  'formatting never repairs a template Go rejects: %s',
  (_, c) => {
    let pretty: Case
    try {
      pretty = formatted(c)
    } catch (error) {
      expect(error).toBeInstanceOf(ParseError)
      return
    }
    expect(thrownBy(pretty)).toBeInstanceOf(ParseError)
  },
)

test('the golden file records every case, so run `pnpm conformance` after editing cases', () => {
  const recorded = golden.cases.map((c) => {
    const input = { ...c }
    delete input.output
    delete input.parseError
    delete input.execError
    return input
  })
  expect(recorded).toEqual(source.cases)
  expect(golden.data).toEqual(source.data)
})
