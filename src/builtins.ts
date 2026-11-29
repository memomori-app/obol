import {
  ABSENT,
  entryOf,
  formatValue,
  kindOf,
  sizeOf,
  sprint,
  sprintf,
  sprintln,
  typeName,
} from './format.ts'
import {
  htmlEscape,
  isTrue,
  jsEscape,
  urlQueryEscape,
  type FuncMap,
} from './funcs.ts'

function textOf(args: unknown[]): string {
  if (args.length === 1 && typeof args[0] === 'string') return args[0]
  return sprint(args.map((arg) => (kindOf(arg) === 'nil' ? '<no value>' : arg)))
}

function indexArg(index: unknown, cap: number): number {
  if (kindOf(index) === 'nil')
    throw new Error('cannot index slice/array with nil')
  if (kindOf(index) !== 'int')
    throw new Error(`cannot index slice/array with type ${typeName(index)}`)
  const at = Number(index)
  if (at < 0 || at > cap) throw new Error(`index out of range: ${at}`)
  return at
}

function lookup(item: object, key: unknown): unknown {
  if (!(item instanceof Map)) {
    if (kindOf(key) === 'nil')
      throw new Error('value is nil; should be of type string')
    if (typeof key !== 'string')
      throw new Error(`value has type ${typeName(key)}; should be string`)
  }
  const value = entryOf(item, key)
  return value === ABSENT ? null : value
}

function index(item: unknown, ...indexes: unknown[]): unknown {
  if (kindOf(item) === 'nil') throw new Error('index of untyped nil')
  for (const key of indexes) {
    switch (kindOf(item)) {
      case 'nil':
        throw new Error('index of nil pointer')
      case 'string':
      case 'slice': {
        const list = item as string | unknown[]
        const at = indexArg(key, list.length)
        if (at === list.length) throw new Error('index out of range')
        item = typeof list === 'string' ? list.charCodeAt(at) : list[at]
        break
      }
      case 'map':
        item = lookup(item as object, key)
        break
      default:
        throw new Error(`can't index item of type ${typeName(item)}`)
    }
  }
  return item
}

function slice(item: unknown, ...indexes: unknown[]): unknown {
  const kind = kindOf(item)
  if (kind === 'nil') throw new Error('slice of untyped nil')
  if (indexes.length > 3)
    throw new Error(`too many slice indexes: ${indexes.length}`)
  if (kind !== 'string' && kind !== 'slice')
    throw new Error(`can't slice item of type ${typeName(item)}`)
  if (kind === 'string' && indexes.length === 3)
    throw new Error('cannot 3-index slice a string')
  const list = item as string | unknown[]
  const bounds = [0, list.length, list.length]
  indexes.forEach((key, at) => {
    bounds[at] = indexArg(key, list.length)
  })
  const [from, to, cap] = bounds as [number, number, number]
  if (from > to) throw new Error(`invalid slice index: ${from} > ${to}`)
  if (indexes.length === 3 && to > cap)
    throw new Error(`invalid slice index: ${to} > ${cap}`)
  return list.slice(from, to)
}

function length(item: unknown): number {
  if (kindOf(item) === 'nil') throw new Error('len of nil pointer')
  const size = sizeOf(item)
  if (size === undefined) throw new Error(`len of type ${typeName(item)}`)
  return size
}

type Basic = 'bool' | 'number' | 'string' | 'invalid'

function basicKind(value: unknown): Basic {
  const kind = kindOf(value)
  if (kind === 'int' || kind === 'float') return 'number'
  return kind === 'bool' || kind === 'string' ? kind : 'invalid'
}

function incompatible(left: unknown, right: unknown): Error {
  return new Error(
    `incompatible types for comparison: ${typeName(left)} and ${typeName(right)}`,
  )
}

function sameValue(left: unknown, right: unknown): boolean {
  const kinds = [kindOf(left), kindOf(right)]
  if (kinds.includes('nil')) return kinds[0] === kinds[1]
  if (kinds[0] !== kinds[1])
    throw new Error(
      `non-comparable types ${formatValue(left)}: ${typeName(left)}, ${typeName(right)}: ${formatValue(right)}`,
    )
  if (kinds[1] !== 'struct')
    throw new Error(
      `non-comparable type ${formatValue(right)}: ${typeName(right)}`,
    )
  return left === right
}

function eq(first: unknown, ...rest: unknown[]): boolean {
  if (rest.length === 0) throw new Error('missing argument for comparison')
  const kind = basicKind(first)
  for (const other of rest) {
    const otherKind = basicKind(other)
    let truth: boolean
    if (kind !== otherKind) {
      if (kindOf(first) !== 'nil' && kindOf(other) !== 'nil')
        throw incompatible(first, other)
      truth = false
    } else if (kind === 'invalid') truth = sameValue(first, other)
    else truth = first == other
    if (truth) return true
  }
  return false
}

function lt(left: unknown, right: unknown): boolean {
  const kind = basicKind(left)
  const otherKind = basicKind(right)
  if (kind === 'invalid' || otherKind === 'invalid')
    throw new Error('invalid type for comparison')
  if (kind !== otherKind) throw incompatible(left, right)
  if (kind === 'bool') throw new Error('invalid type for comparison')
  return (left as number) < (right as number)
}

function le(left: unknown, right: unknown): boolean {
  return lt(left, right) || eq(left, right)
}

export const SHORT_CIRCUIT = new Set(['and', 'or'])

export const ARITY: Record<string, [least: number, variadic: boolean]> = {
  and: [1, true],
  call: [1, true],
  html: [0, true],
  index: [1, true],
  slice: [1, true],
  js: [0, true],
  len: [1, false],
  not: [1, false],
  or: [1, true],
  print: [0, true],
  printf: [1, true],
  println: [0, true],
  urlquery: [0, true],
  eq: [1, true],
  ge: [2, false],
  gt: [2, false],
  le: [2, false],
  lt: [2, false],
  ne: [2, false],
}

function unreachable(): never {
  throw new Error('unreachable')
}

export const builtins: FuncMap = {
  and: unreachable,
  call: unreachable,
  html: (...args) => htmlEscape(textOf(args)),
  index,
  slice,
  js: (...args) => jsEscape(textOf(args)),
  len: length,
  not: (value) => !isTrue(value),
  or: unreachable,
  print: (...args) => sprint(args),
  printf: (format, ...args) => {
    if (typeof format !== 'string')
      throw new Error(`expected string; found ${formatValue(format)}`)
    return sprintf(format, args)
  },
  println: (...args) => sprintln(args),
  urlquery: (...args) => urlQueryEscape(textOf(args)),
  eq,
  ge: (left, right) => !lt(left, right),
  gt: (left, right) => !le(left, right),
  le,
  lt,
  ne: (left, right) => !eq(left, right),
}
