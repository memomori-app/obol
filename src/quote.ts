const PRINTABLE = /^[\p{L}\p{M}\p{N}\p{P}\p{S} ]$/u

const ESCAPES: Record<string, string> = {
  '\x07': '\\a',
  '\b': '\\b',
  '\f': '\\f',
  '\n': '\\n',
  '\r': '\\r',
  '\t': '\\t',
  '\v': '\\v',
}

const UNESCAPES: Record<string, number> = {
  a: 7,
  b: 8,
  f: 12,
  n: 10,
  r: 13,
  t: 9,
  v: 11,
  '\\': 92,
}

export function isPrint(char: string): boolean {
  const code = char.charCodeAt(0)
  if (char.length === 1 && code < 0x80) return code >= 0x20 && code < 0x7f
  return PRINTABLE.test(char)
}

export function isValidRune(code: number): boolean {
  return code >= 0 && code <= 0x10ffff && !(code >= 0xd800 && code < 0xe000)
}

function quoteWith(text: string, mark: string, ascii = false): string {
  let out = mark
  for (const char of text) {
    const code = char.codePointAt(0)!
    if (char === mark || char === '\\') out += `\\${char}`
    else if (isPrint(char) && (!ascii || code < 0x80)) out += char
    else if (ESCAPES[char]) out += ESCAPES[char]
    else if (code < 0x20 || code === 0x7f)
      out += `\\x${code.toString(16).padStart(2, '0')}`
    else if (code < 0x10000) out += `\\u${code.toString(16).padStart(4, '0')}`
    else out += `\\U${code.toString(16).padStart(8, '0')}`
  }
  return out + mark
}

export function quote(text: string): string {
  return quoteWith(text, '"')
}

export function quoteToASCII(text: string): string {
  return quoteWith(text, '"', true)
}

export function quoteChar(code: number): string {
  return quoteWith(String.fromCodePoint(code), "'")
}

function invalid(): never {
  throw new SyntaxError('invalid syntax')
}

interface Escaped {
  value: number
  byte: boolean
  next: number
}

function hexValue(text: string, from: number, digits: number): number {
  const hex = text.slice(from, from + digits)
  if (hex.length !== digits || !/^[0-9a-fA-F]+$/.test(hex)) invalid()
  return Number.parseInt(hex, 16)
}

function readChar(text: string, at: number, mark: string): Escaped {
  const first = text.codePointAt(at)
  if (first === undefined) invalid()
  const char = String.fromCodePoint(first)
  if (char === mark || char === '\n') invalid()
  if (char !== '\\')
    return { value: first, byte: false, next: at + char.length }
  const escape = text[at + 1]
  if (escape === undefined) invalid()
  if (escape in UNESCAPES)
    return { value: UNESCAPES[escape]!, byte: false, next: at + 2 }
  if (escape === 'x')
    return { value: hexValue(text, at + 2, 2), byte: true, next: at + 4 }
  if (escape === 'u' || escape === 'U') {
    const digits = escape === 'u' ? 4 : 8
    const value = hexValue(text, at + 2, digits)
    if (!isValidRune(value)) invalid()
    return { value, byte: false, next: at + 2 + digits }
  }
  if (escape >= '0' && escape <= '7') {
    const octal = text.slice(at + 1, at + 4)
    if (!/^[0-7]{3}$/.test(octal)) invalid()
    const value = Number.parseInt(octal, 8)
    if (value > 255) invalid()
    return { value, byte: true, next: at + 4 }
  }
  if (escape === mark)
    return { value: mark.charCodeAt(0), byte: false, next: at + 2 }
  return invalid()
}

export function unquoteChar(
  text: string,
  mark: string,
): { value: number; tail: string } {
  const { value, next } = readChar(text, 0, mark)
  return { value, tail: text.slice(next) }
}

const encoder = new TextEncoder()
const decoder = new TextDecoder()

export function unquote(literal: string): string {
  if (literal.length < 2) invalid()
  const mark = literal[0]!
  if (literal.at(-1) !== mark) invalid()
  const body = literal.slice(1, -1)
  if (mark === '`') {
    if (body.includes('`')) invalid()
    return body.replaceAll('\r', '')
  }
  if (mark !== '"') invalid()
  if (!body.includes('\\') && !body.includes('"') && !body.includes('\n'))
    return body
  const bytes: number[] = []
  for (let at = 0; at < body.length; ) {
    const { value, byte, next } = readChar(body, at, mark)
    if (byte) bytes.push(value)
    else bytes.push(...encoder.encode(String.fromCodePoint(value)))
    at = next
  }
  return decoder.decode(Uint8Array.from(bytes))
}
