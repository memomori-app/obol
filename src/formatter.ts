import { parseError } from './errors.ts'
import { sourceLexer, type Item, type ItemType } from './lex.ts'

export interface FormatOptions {
  leftDelim?: string
  rightDelim?: string
}

interface Action {
  start: number
  end: number
  trimLeft: boolean
  trimRight: boolean
  text: string
  keyword: ItemType | undefined
}

interface Token {
  item: Item
  spaced: boolean
}

const OPENERS = new Set<ItemType | undefined>([
  'if',
  'range',
  'with',
  'define',
  'block',
])
const SPACED = new Set<ItemType>(['pipe', 'declare', 'assign'])
const INDENT = '  '
const MAX_NEWLINES = 2

export function formatTemplate(
  text: string,
  { leftDelim = '', rightDelim = '' }: FormatOptions = {},
): string {
  const out = new Output()
  const openers: string[] = []
  let prev: Action | undefined
  for (const action of lexActions(text, leftDelim, rightDelim)) {
    const top = openers.at(-1)
    const body = inside(top)
    const closes = action.keyword === 'end' || action.keyword === 'else'
    out.add(
      gap(text.slice(prev?.end ?? 0, action.start), {
        head: prev?.trimRight ?? false,
        tail: action.trimLeft,
        body,
        next: closes ? top : body,
      }),
    )
    if (action.keyword === 'end') openers.pop()
    if (OPENERS.has(action.keyword)) openers.push(out.indent)
    out.add(action.text)
    prev = action
  }
  out.add(
    gap(text.slice(prev?.end ?? 0), {
      head: prev?.trimRight ?? false,
      tail: false,
      body: inside(openers.at(-1)),
      next: undefined,
    }),
  )
  return out.text
}

function inside(opener: string | undefined): string | undefined {
  return opener === undefined ? undefined : opener + INDENT
}

class Output {
  text = ''
  indent = ''
  private indented = false

  add(piece: string): void {
    this.text += piece
    const newline = piece.lastIndexOf('\n')
    if (newline >= 0) {
      this.indent = ''
      this.indented = false
    }
    if (this.indented) return
    const rest = piece.slice(newline + 1)
    const space = /^[ \t]*/.exec(rest)![0]
    this.indent += space
    this.indented = space.length < rest.length
  }
}

interface Gap {
  head: boolean
  tail: boolean
  body: string | undefined
  next: string | undefined
}

function gap(text: string, { head, tail, body, next }: Gap): string {
  const lead = /^[ \t\r\n]*/.exec(text)![0]
  if (lead === text) return head || tail ? reindent(text, next) : text
  const trail = /[ \t\r\n]*$/.exec(text)![0]
  return (
    (head ? reindent(lead, body) : lead) +
    text.slice(lead.length, text.length - trail.length) +
    (tail ? reindent(trail, next) : trail)
  )
}

function reindent(space: string, indent: string | undefined): string {
  const newlines = space.split('\n').length - 1
  if (indent === undefined || newlines === 0) return space
  const newline = space.includes('\r\n') ? '\r\n' : '\n'
  return newline.repeat(Math.min(newlines, MAX_NEWLINES)) + indent
}

function lexActions(
  text: string,
  leftDelim: string,
  rightDelim: string,
): Action[] {
  const lexer = sourceLexer(text, leftDelim, rightDelim)
  const left = lexer.leftDelim
  const right = lexer.rightDelim
  const actions: Action[] = []
  let start = 0
  let trimLeft = false
  let tokens: Token[] = []
  let spaced = false

  for (;;) {
    const item = lexer.nextItem()
    switch (item.type) {
      case 'eof':
        return actions
      case 'error':
        throw parseError(item.value, { templateName: '', line: item.line })
      case 'text':
        break
      case 'comment': {
        const bounds = lexer.commentBounds(item)
        actions.push({
          ...bounds,
          text: text.slice(bounds.start, bounds.end),
          keyword: undefined,
        })
        break
      }
      case 'leftDelim':
        start = item.pos
        trimLeft = lexer.delimBounds(item).trim
        tokens = []
        spaced = false
        break
      case 'space':
        spaced = true
        break
      case 'rightDelim': {
        const { trim: trimRight, end } = lexer.delimBounds(item)
        actions.push({
          start,
          end,
          trimLeft,
          trimRight,
          text:
            tokens.length === 0 || tokens.some(({ item }) => isStray(item))
              ? text.slice(start, end)
              : left +
                (trimLeft ? '- ' : ' ') +
                joinTokens(tokens) +
                (trimRight ? ' -' : ' ') +
                right,
          keyword: tokens[0]?.item.type,
        })
        break
      }
      default:
        tokens.push({ item, spaced })
        spaced = false
    }
  }
}

function joinTokens(tokens: Token[]): string {
  let out = tokens[0]!.item.value
  for (let at = 1; at < tokens.length; at++) {
    const { item, spaced } = tokens[at]!
    out += separator(tokens[at - 1]!.item, item, spaced) + item.value
  }
  return out
}

function separator(before: Item, after: Item, spaced: boolean): string {
  if (before.type === 'leftParen' || after.type === 'rightParen') return ''
  if (isComma(after)) return ''
  if (isComma(before)) return ' '
  if (SPACED.has(before.type) || SPACED.has(after.type)) return ' '
  return spaced ? ' ' : ''
}

function isComma(item: Item): boolean {
  return item.type === 'char' && item.value === ','
}

function isStray(item: Item): boolean {
  return item.type === 'char' && item.value !== ','
}
