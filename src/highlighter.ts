import { KEYWORD_TYPES, sourceLexer, type ItemType } from './lex.ts'

export type HighlightClass =
  | 'comment'
  | 'function'
  | 'keyword'
  | 'literal'
  | 'meta'
  | 'number'
  | 'operator'
  | 'property'
  | 'string'
  | 'variable'

export interface Span {
  start: number
  end: number
}

export interface Highlight extends Span {
  className: HighlightClass
}

export interface HighlightOptions<T extends Span> {
  leftDelim?: string
  rightDelim?: string
  highlightText?: (masked: string) => ReadonlyArray<T>
}

const CLASSES: Partial<Record<ItemType, HighlightClass>> = {
  identifier: 'function',
  field: 'property',
  variable: 'variable',
  dot: 'variable',
  string: 'string',
  rawString: 'string',
  charConstant: 'string',
  number: 'number',
  complex: 'number',
  bool: 'literal',
  nil: 'literal',
  pipe: 'operator',
  declare: 'operator',
  assign: 'operator',
}

export function highlightTemplate<T extends Span = never>(
  text: string,
  { leftDelim = '', rightDelim = '', highlightText }: HighlightOptions<T> = {},
): Array<Highlight | T> {
  const actions: Highlight[] = []
  const texts: Span[] = []
  let from = 0
  while (from < text.length)
    from = lexFrom(text, leftDelim, rightDelim, from, actions, texts)
  const markup = highlightText
    ? within(highlightText(mask(text, texts)), texts)
    : []
  return [...markup, ...actions].sort((a, b) => a.start - b.start)
}

function lexFrom(
  text: string,
  leftDelim: string,
  rightDelim: string,
  from: number,
  actions: Highlight[],
  texts: Span[],
): number {
  const lexer = sourceLexer(text, leftDelim, rightDelim, from)
  for (;;) {
    const item = lexer.nextItem()
    switch (item.type) {
      case 'eof':
        return text.length
      case 'error': {
        const close = text.indexOf(lexer.rightDelim, item.pos)
        return close < 0 ? text.length : close + lexer.rightDelim.length
      }
      case 'text':
        texts.push({ start: item.pos, end: item.pos + item.value.length })
        break
      case 'comment':
        actions.push({ className: 'comment', ...lexer.commentBounds(item) })
        break
      case 'leftDelim':
      case 'rightDelim': {
        const { start, end } = lexer.delimBounds(item)
        actions.push({ className: 'meta', start, end })
        break
      }
      default: {
        const className = classOf(item.type)
        if (className)
          actions.push({
            className,
            start: item.pos,
            end: item.pos + item.value.length,
          })
      }
    }
  }
}

function classOf(type: ItemType): HighlightClass | undefined {
  return CLASSES[type] ?? (KEYWORD_TYPES.has(type) ? 'keyword' : undefined)
}

function mask(text: string, texts: ReadonlyArray<Span>): string {
  let masked = ''
  let cursor = 0
  for (const { start, end } of texts) {
    masked += blank(text.slice(cursor, start)) + text.slice(start, end)
    cursor = end
  }
  return masked + blank(text.slice(cursor))
}

function blank(text: string): string {
  return text.replace(/[^\n]/g, ' ')
}

function within<T extends Span>(
  ranges: ReadonlyArray<T>,
  texts: ReadonlyArray<Span>,
): T[] {
  const pieces: T[] = []
  let first = 0
  for (const range of ranges) {
    while (first < texts.length && texts[first]!.end <= range.start) first++
    for (let at = first; at < texts.length; at++) {
      const piece = texts[at]!
      if (piece.start >= range.end) break
      const start = Math.max(range.start, piece.start)
      const end = Math.min(range.end, piece.end)
      if (start < end) pieces.push({ ...range, start, end })
    }
  }
  return pieces
}
