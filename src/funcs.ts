import { kindOf, sizeOf } from './format.ts'
import { isPrint } from './quote.ts'

export type TemplateFunc = (...args: any[]) => unknown
export type FuncMap = Record<string, TemplateFunc>

export function isTrue(value: unknown): boolean {
  switch (kindOf(value)) {
    case 'nil':
      return false
    case 'bool':
      return value as boolean
    case 'int':
    case 'float':
      return value !== 0 && value !== 0n
    default:
      return (sizeOf(value) ?? 1) > 0
  }
}

const HTML_ESCAPES: Record<string, string> = {
  '\0': '\ufffd',
  '"': '&#34;',
  "'": '&#39;',
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
}

const JS_ESCAPES: Record<string, string> = {
  '\\': '\\\\',
  "'": "\\'",
  '"': '\\"',
  '<': '\\u003C',
  '>': '\\u003E',
  '&': '\\u0026',
  '=': '\\u003D',
}

export function htmlEscape(text: string): string {
  return text.replaceAll(/[\0"'&<>]/g, (char) => HTML_ESCAPES[char]!)
}

function jsEscapeRune(char: string): string {
  if (JS_ESCAPES[char]) return JS_ESCAPES[char]
  const code = char.codePointAt(0)!
  if ((code >= 0x20 && code < 0x80) || isPrint(char)) return char
  return `\\u${code.toString(16).toUpperCase().padStart(4, '0')}`
}

export function jsEscape(text: string): string {
  if (!/[\\'"<>&=]|[^\x20-\x7f]/.test(text)) return text
  return Array.from(text, jsEscapeRune).join('')
}

export function urlQueryEscape(text: string): string {
  return encodeURIComponent(text.replaceAll(/\p{Surrogate}/gu, '\ufffd'))
    .replaceAll('%20', '+')
    .replaceAll(
      /[!'()*]/g,
      (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
    )
}
