import {
  isPrint,
  isValidRune,
  quote,
  quoteChar,
  quoteToASCII,
} from './quote.ts'

export type Kind =
  | 'nil'
  | 'bool'
  | 'int'
  | 'float'
  | 'string'
  | 'slice'
  | 'map'
  | 'func'
  | 'struct'

interface Spec {
  plus: boolean
  plusV: boolean
  minus: boolean
  sharp: boolean
  sharpV: boolean
  space: boolean
  zero: boolean
  width: number | undefined
  precision: number | undefined
}

const PLAIN: Spec = {
  plus: false,
  plusV: false,
  minus: false,
  sharp: false,
  sharpV: false,
  space: false,
  zero: false,
  width: undefined,
  precision: undefined,
}

const METHOD_VERBS = 'vsqxX'
const TOO_LARGE = 1e6
const EXACT_DIGITS = 1100

const encoder = new TextEncoder()

const BASES: Record<string, number> = { b: 2, o: 8, O: 8, x: 16, X: 16 }

export const ABSENT = Symbol('absent')

function isPlainObject(value: object): boolean {
  const proto = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

export function kindOf(value: unknown): Kind {
  if (value === null || value === undefined) return 'nil'
  switch (typeof value) {
    case 'boolean':
      return 'bool'
    case 'number':
      return Number.isSafeInteger(value) ? 'int' : 'float'
    case 'bigint':
      return 'int'
    case 'string':
      return 'string'
    case 'function':
      return 'func'
    case 'object':
      if (Array.isArray(value)) return 'slice'
      if (ArrayBuffer.isView(value) && !(value instanceof DataView))
        return 'slice'
      if (value instanceof Map || isPlainObject(value)) return 'map'
  }
  return 'struct'
}

export function typeName(value: unknown): string {
  const kind = kindOf(value)
  switch (kind) {
    case 'nil':
      return '<nil>'
    case 'float':
      return 'float64'
    case 'slice':
      return '[]interface {}'
    case 'map':
      return 'map[string]interface {}'
    case 'struct':
      return typeof value === 'object'
        ? (value!.constructor?.name ?? 'object')
        : typeof value
    default:
      return kind
  }
}

export function entriesOf(value: object): [unknown, unknown][] {
  return value instanceof Map ? [...value] : Object.entries(value)
}

export function entryOf(map: object, key: unknown): unknown {
  if (map instanceof Map) return map.has(key) ? map.get(key) : ABSENT
  const name = key as PropertyKey
  return Object.hasOwn(map, name)
    ? (map as Record<PropertyKey, unknown>)[name]
    : ABSENT
}

export function sizeOf(value: unknown): number | undefined {
  switch (kindOf(value)) {
    case 'string':
    case 'slice':
      return (value as ArrayLike<unknown>).length
    case 'map':
      return value instanceof Map
        ? value.size
        : Object.keys(value as object).length
    case 'struct':
      return value instanceof Set ? value.size : undefined
    default:
      return undefined
  }
}

function signOf(negative: boolean, spec: Spec): string {
  return negative ? '-' : spec.plus ? '+' : spec.space ? ' ' : ''
}

function pad(text: string, spec: Spec, zero = spec.zero): string {
  if (spec.width === undefined) return text
  const missing = spec.width - [...text].length
  if (missing <= 0) return text
  if (spec.minus) return text + ' '.repeat(missing)
  return (zero ? '0' : ' ').repeat(missing) + text
}

function decompose(value: number): { mantissa: bigint; exponent: number } {
  const view = new DataView(new ArrayBuffer(8))
  view.setFloat64(0, value)
  const bits = view.getBigUint64(0)
  const biased = Number((bits >> 52n) & 0x7ffn)
  const fraction = bits & ((1n << 52n) - 1n)
  return biased === 0
    ? { mantissa: fraction, exponent: -1074 }
    : { mantissa: fraction | (1n << 52n), exponent: biased - 1075 }
}

function scaled(value: number, scale: number): bigint {
  const { mantissa, exponent } = decompose(value)
  let numerator = mantissa
  let denominator = 1n
  if (exponent >= 0) numerator <<= BigInt(exponent)
  else denominator <<= BigInt(-exponent)
  if (scale >= 0) numerator *= 10n ** BigInt(scale)
  else denominator *= 10n ** BigInt(-scale)
  const quotient = numerator / denominator
  const twice = (numerator % denominator) * 2n
  const up =
    twice > denominator || (twice === denominator && quotient % 2n === 1n)
  return up ? quotient + 1n : quotient
}

interface Digits {
  digits: string
  point: number
}

function shortest(value: number): Digits {
  const [mantissa = '', exponent = '0'] = value.toExponential().split('e')
  return { digits: mantissa.replace('.', ''), point: Number(exponent) + 1 }
}

function rounded(value: number, count: number): Digits {
  if (value === 0) return { digits: '0'.repeat(count), point: 1 }
  if (count > EXACT_DIGITS) {
    const { digits, point } = rounded(value, EXACT_DIGITS)
    return { digits: digits.padEnd(count, '0'), point }
  }
  let point = shortest(value).point
  for (;;) {
    const digits = String(scaled(value, count - point))
    if (digits.length > count) point++
    else if (digits.length < count) point--
    else return { digits, point }
  }
}

function exponential({ digits, point }: Digits, decimals: number): string {
  const fraction = digits.slice(1, 1 + decimals).padEnd(decimals, '0')
  const exponent = digits.replaceAll('0', '') === '' ? 0 : point - 1
  const size = String(Math.abs(exponent)).padStart(2, '0')
  const head = fraction ? `${digits[0]}.${fraction}` : digits[0]!
  return `${head}e${exponent < 0 ? '-' : '+'}${size}`
}

function fixed({ digits, point }: Digits, decimals: number): string {
  const whole = point > 0 ? digits.slice(0, point).padEnd(point, '0') : '0'
  if (decimals <= 0) return whole
  const lead = point < 0 ? '0'.repeat(Math.min(-point, decimals)) : ''
  const rest = digits.slice(Math.max(point, 0))
  return `${whole}.${(lead + rest).slice(0, decimals).padEnd(decimals, '0')}`
}

function general(value: number, precision: number | undefined): string {
  let digs: Digits
  let threshold: number
  if (precision === undefined) {
    digs = shortest(value)
    threshold = 6
  } else {
    const count = precision === 0 ? 1 : precision
    digs = rounded(value, count)
    threshold = count
  }
  const trimmed = digs.digits.replace(/0+$/, '') || '0'
  const exponent = value === 0 ? 0 : digs.point - 1
  if (
    precision !== undefined &&
    threshold > trimmed.length &&
    trimmed.length >= digs.point
  )
    threshold = trimmed.length
  const shown = { digits: trimmed, point: value === 0 ? 1 : digs.point }
  if (exponent < -4 || exponent >= threshold)
    return exponential(shown, trimmed.length - 1)
  return fixed(shown, Math.max(trimmed.length - shown.point, 0))
}

// toFixed rounds the exact binary value as Go does, but breaks a tie upward
// where Go breaks it to even. value * 10^d = k * 5^d / 2 for k = value *
// 2^(d+1), which doubling computes exactly, and as 5^d is odd that lands
// halfway between two integers just when k is an odd integer.
function isTie(value: number, decimals: number): boolean {
  const k = value * 2 ** (decimals + 1)
  return Number.isInteger(k) && k % 2 === 1
}

function floatBody(
  value: number,
  verb: string,
  precision: number | undefined,
): string {
  switch (verb) {
    case 'e':
    case 'E': {
      const decimals = precision ?? 6
      return exponential(rounded(value, decimals + 1), decimals)
    }
    case 'f':
    case 'F': {
      const decimals = precision ?? 6
      if (decimals <= 100 && value < 1e21 && !isTie(value, decimals))
        return value.toFixed(decimals)
      const exact = Math.min(decimals, EXACT_DIGITS)
      const digits =
        String(scaled(value, exact)).padStart(exact + 1, '0') +
        '0'.repeat(decimals - exact)
      return fixed({ digits, point: digits.length - decimals }, decimals)
    }
    default:
      return general(value, precision)
  }
}

function formatFloat(value: number, verb: string, spec: Spec): string {
  const negative = value < 0 || Object.is(value, -0)
  const special = !Number.isFinite(value)
  let sign = signOf(negative, spec)
  let body: string
  if (Number.isNaN(value)) {
    body = 'NaN'
    sign = signOf(false, spec)
  } else if (special) {
    body = 'Inf'
    sign ||= '+'
  } else body = floatBody(Math.abs(value), verb, spec.precision)
  if (verb === 'E' || verb === 'G') body = body.toUpperCase()
  if (spec.zero && !spec.minus && !special && spec.width !== undefined)
    return sign + body.padStart(spec.width - sign.length, '0')
  return pad(sign + body, spec, false)
}

function formatInteger(
  value: number | bigint,
  verb: string,
  spec: Spec,
): string {
  const big = typeof value === 'bigint' ? value : undefined
  const negative = big === undefined ? value < 0 : big < 0n
  const base = BASES[verb] ?? 10
  let digits =
    big === undefined
      ? Math.abs(value as number).toString(base)
      : (negative ? -big : big).toString(base)
  if (verb === 'X') digits = digits.toUpperCase()
  const signed = negative || spec.plus || spec.space
  let least = 0
  if (spec.precision !== undefined) {
    least = spec.precision
    if (least === 0 && (big ?? value) == 0) return pad('', spec, false)
  } else if (spec.zero && !spec.minus && spec.width !== undefined)
    least = spec.width - (signed ? 1 : 0)
  digits = digits.padStart(least, '0')
  if (verb === 'O') digits = `0o${digits}`
  else if (spec.sharp) {
    if (base === 16) digits = (verb === 'X' ? '0X' : '0x') + digits
    else if (base === 8 && !digits.startsWith('0')) digits = `0${digits}`
    else if (base === 2) digits = `0b${digits}`
  }
  return pad(signOf(negative, spec) + digits, spec, false)
}

function runeOf(value: number | bigint): string {
  const code = Number(value)
  return isValidRune(code) ? String.fromCodePoint(code) : '\ufffd'
}

function formatUnicode(value: number | bigint, spec: Spec): string {
  const hex = BigInt(value)
    .toString(16)
    .toUpperCase()
    .padStart(Math.max(spec.precision ?? 4, 4), '0')
  const char = runeOf(value)
  const shown = spec.sharp && isPrint(char) ? ` '${char}'` : ''
  return pad(`U+${hex}${shown}`, spec)
}

function canBackquote(text: string): boolean {
  return Array.from(text, (char) => char.codePointAt(0)!).every(
    (code) =>
      (code >= 0x20 || code === 9) &&
      code !== 0x60 &&
      code !== 0x7f &&
      code !== 0xfeff,
  )
}

function hexOf(text: string, verb: string, spec: Spec): string {
  const prefix = spec.sharp ? (verb === 'X' ? '0X' : '0x') : ''
  const bytes = [...encoder.encode(text)].map((byte) => {
    const hex = byte.toString(16).padStart(2, '0')
    return verb === 'X' ? hex.toUpperCase() : hex
  })
  if (spec.space) return bytes.map((hex) => prefix + hex).join(' ')
  return bytes.length ? prefix + bytes.join('') : ''
}

function formatString(
  text: string,
  verb: string,
  spec: Spec,
): string | undefined {
  const cut =
    spec.precision === undefined
      ? text
      : [...text].slice(0, spec.precision).join('')
  switch (verb) {
    case 'v':
    case 's':
      return pad(cut, spec)
    case 'q': {
      if (spec.sharp && canBackquote(cut)) return pad(`\`${cut}\``, spec)
      return pad(spec.plus ? quoteToASCII(cut) : quote(cut), spec)
    }
    case 'x':
    case 'X':
      return pad(hexOf(cut, verb, spec), spec)
  }
  return undefined
}

function badVerb(verb: string, value: unknown, spec: Spec): string {
  if (value === null || value === undefined) return `%!${verb}(<nil>)`
  return `%!${verb}(${typeName(value)}=${formatArg(value, spec, 'v')})`
}

function textOf(value: object): string | undefined {
  if (value instanceof Error) return value.message
  const custom =
    typeof value.toString === 'function' &&
    value.toString !== Object.prototype.toString
  return custom ? String(value) : undefined
}

function goSyntax(value: unknown, top: boolean): string {
  switch (kindOf(value)) {
    case 'nil':
      return top ? '<nil>' : 'interface {}(nil)'
    case 'string':
      return quote(value as string)
    case 'slice':
      return `[]interface {}{${[...(value as unknown[])].map((item) => goSyntax(item, false)).join(', ')}}`
    case 'map':
      return `map[string]interface {}{${entriesOf(value as object)
        .map(
          ([key, item]) => `${goSyntax(key, false)}:${goSyntax(item, false)}`,
        )
        .join(', ')}}`
    default:
      return formatArg(value, PLAIN, 'v')
  }
}

function formatArg(
  value: unknown,
  spec: Spec,
  verb: string,
  depth = 0,
): string {
  if (verb === 'T') return formatString(typeName(value), 's', spec)!
  if (verb === 'v' && spec.sharpV)
    return pad(goSyntax(value, depth === 0), spec)
  const each = (item: unknown) => formatArg(item, spec, verb, depth + 1)
  switch (kindOf(value)) {
    case 'nil':
      return verb === 'v' || depth > 0
        ? pad('<nil>', spec)
        : badVerb(verb, value, spec)
    case 'bool':
      return verb === 'v' || verb === 't'
        ? pad(String(value), spec)
        : badVerb(verb, value, spec)
    case 'int':
      return formatNumber(value as number | bigint, spec, verb)
    case 'float':
      return 'veEfFgG'.includes(verb)
        ? formatFloat(value as number, verb === 'v' ? 'g' : verb, spec)
        : badVerb(verb, value, spec)
    case 'string':
      return (
        formatString(value as string, verb, spec) ?? badVerb(verb, value, spec)
      )
    case 'slice':
      return `[${[...(value as unknown[])].map(each).join(' ')}]`
    case 'map':
      return `map[${entriesOf(value as object)
        .map(([key, item]) => `${each(key)}:${each(item)}`)
        .join(' ')}]`
    case 'func':
      return verb === 'v' ? pad('<func>', spec) : badVerb(verb, value, spec)
    case 'struct': {
      if (typeof value !== 'object') return pad(String(value), spec)
      if (value instanceof Set) return `[${[...value].map(each).join(' ')}]`
      const text = METHOD_VERBS.includes(verb) ? textOf(value!) : undefined
      if (text !== undefined) return formatString(text, verb, spec)!
      const fields = Object.entries(value!).map(([name, item]) =>
        spec.plusV && verb === 'v' ? `${name}:${each(item)}` : each(item),
      )
      return `{${fields.join(' ')}}`
    }
  }
}

function formatNumber(
  value: number | bigint,
  spec: Spec,
  verb: string,
): string {
  switch (verb) {
    case 'v':
      return formatInteger(value, 'd', spec)
    case 'd':
    case 'b':
    case 'o':
    case 'O':
    case 'x':
    case 'X':
      return formatInteger(value, verb, spec)
    case 'c':
      return pad(runeOf(value), spec)
    case 'q':
      return pad(quoteChar(runeOf(value).codePointAt(0)!), spec)
    case 'U':
      return formatUnicode(value, spec)
    case 'e':
    case 'E':
    case 'f':
    case 'F':
    case 'g':
    case 'G':
      return formatFloat(Number(value), verb, spec)
  }
  return badVerb(verb, value, spec)
}

export function formatValue(value: unknown): string {
  if (typeof value === 'string') return value
  if (typeof value === 'number' && Number.isSafeInteger(value))
    return String(value)
  return formatArg(value, PLAIN, 'v')
}

export function sprint(args: unknown[]): string {
  let out = ''
  let previousString = false
  args.forEach((arg, at) => {
    const isString = typeof arg === 'string'
    if (at > 0 && !isString && !previousString) out += ' '
    out += formatValue(arg)
    previousString = isString
  })
  return out
}

export function sprintln(args: unknown[]): string {
  return `${args.map(formatValue).join(' ')}\n`
}

function tooLarge(value: number): boolean {
  return value > TOO_LARGE || value < -TOO_LARGE
}

function parseNumber(
  format: string,
  from: number,
  to: number,
): [value: number | undefined, next: number] {
  let value: number | undefined
  let at = from
  for (; at < to && format[at]! >= '0' && format[at]! <= '9'; at++) {
    if (value !== undefined && tooLarge(value)) return [undefined, to]
    value = (value ?? 0) * 10 + Number(format[at])
  }
  return [value, at]
}

function parseArgNumber(
  format: string,
  from: number,
): [index: number | undefined, next: number] {
  if (format.length - from < 3) return [undefined, from + 1]
  const close = format.indexOf(']', from + 1)
  if (close < 0) return [undefined, from + 1]
  const [value, next] = parseNumber(format, from + 1, close)
  if (value === undefined || next !== close) return [undefined, close + 1]
  return [value - 1, close + 1]
}

function forVerb(spec: Spec, verb: string): Spec {
  if (verb !== 'v') return spec
  return {
    ...spec,
    plus: false,
    plusV: spec.plus,
    sharp: false,
    sharpV: spec.sharp,
  }
}

export function sprintf(format: string, args: unknown[]): string {
  let out = ''
  let argNum = 0
  let reordered = false
  let goodArgNum = true
  const end = format.length

  const argNumber = (at: number): [next: number, found: boolean] => {
    if (format[at] !== '[') return [at, false]
    reordered = true
    const [index, next] = parseArgNumber(format, at)
    if (index !== undefined && index >= 0 && index < args.length) {
      argNum = index
      return [next, true]
    }
    goodArgNum = false
    return [next, index !== undefined]
  }

  const intArg = (): number | undefined => {
    if (argNum >= args.length) return undefined
    const value = args[argNum++]
    const usable =
      typeof value === 'number' &&
      Number.isSafeInteger(value) &&
      !tooLarge(value)
    return usable ? value : undefined
  }

  for (let at = 0; at < end; ) {
    goodArgNum = true
    const from = at
    while (at < end && format[at] !== '%') at++
    out += format.slice(from, at)
    if (at >= end) break
    at++
    const spec: Spec = { ...PLAIN }
    for (; at < end; at++) {
      const flag = format[at]
      if (flag === '#') spec.sharp = true
      else if (flag === '0') spec.zero = true
      else if (flag === '+') spec.plus = true
      else if (flag === '-') spec.minus = true
      else if (flag === ' ') spec.space = true
      else break
    }
    let afterIndex: boolean
    ;[at, afterIndex] = argNumber(at)
    if (format[at] === '*') {
      at++
      const width = intArg()
      if (width === undefined) out += '%!(BADWIDTH)'
      else if (width < 0) {
        spec.width = -width
        spec.minus = true
        spec.zero = false
      } else spec.width = width
      afterIndex = false
    } else {
      ;[spec.width, at] = parseNumber(format, at, end)
      if (afterIndex && spec.width !== undefined) goodArgNum = false
    }
    if (at + 1 < end && format[at] === '.') {
      at++
      if (afterIndex) goodArgNum = false
      ;[at, afterIndex] = argNumber(at)
      if (format[at] === '*') {
        at++
        const precision = intArg()
        if (precision === undefined || precision < 0) out += '%!(BADPREC)'
        else spec.precision = precision
        afterIndex = false
      } else {
        const [precision, next] = parseNumber(format, at, end)
        spec.precision = precision ?? 0
        at = next
      }
    }
    if (!afterIndex) at = argNumber(at)[0]
    if (at >= end) {
      out += '%!(NOVERB)'
      break
    }
    const verb = String.fromCodePoint(format.codePointAt(at)!)
    at += verb.length
    if (verb === '%') out += '%'
    else if (!goodArgNum) out += `%!${verb}(BADINDEX)`
    else if (argNum >= args.length) out += `%!${verb}(MISSING)`
    else out += formatArg(args[argNum++], forVerb(spec, verb), verb)
  }
  if (!reordered && argNum < args.length) {
    const extra = args
      .slice(argNum)
      .map((arg) =>
        kindOf(arg) === 'nil'
          ? '<nil>'
          : `${typeName(arg)}=${formatValue(arg)}`,
      )
    out += `%!(EXTRA ${extra.join(', ')})`
  }
  return out
}
