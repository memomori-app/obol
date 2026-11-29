import { sprintf } from './format.ts'
import { quote } from './quote.ts'

export type ItemType =
  | 'error'
  | 'bool'
  | 'char'
  | 'charConstant'
  | 'comment'
  | 'complex'
  | 'assign'
  | 'declare'
  | 'eof'
  | 'field'
  | 'identifier'
  | 'leftDelim'
  | 'leftParen'
  | 'number'
  | 'pipe'
  | 'rawString'
  | 'rightDelim'
  | 'rightParen'
  | 'space'
  | 'string'
  | 'text'
  | 'variable'
  | Keyword

type Keyword =
  | 'block'
  | 'break'
  | 'continue'
  | 'dot'
  | 'define'
  | 'else'
  | 'end'
  | 'if'
  | 'nil'
  | 'range'
  | 'template'
  | 'with'

export interface Item {
  type: ItemType
  pos: number
  value: string
  line: number
}

const KEYWORDS = new Map<string, Keyword>([
  ['.', 'dot'],
  ['block', 'block'],
  ['break', 'break'],
  ['continue', 'continue'],
  ['define', 'define'],
  ['else', 'else'],
  ['end', 'end'],
  ['if', 'if'],
  ['range', 'range'],
  ['nil', 'nil'],
  ['template', 'template'],
  ['with', 'with'],
])

export const KEYWORD_TYPES = new Set<ItemType>(KEYWORDS.values())

export function describeItem(item: Item): string {
  if (item.type === 'eof') return 'EOF'
  if (item.type === 'error') return item.value
  if (KEYWORD_TYPES.has(item.type)) return `<${item.value}>`
  if (item.value.length > 10)
    return `${quote([...item.value].slice(0, 10).join(''))}...`
  return quote(item.value)
}

const EOF = -1
const LEFT_DELIM = '{{'
const RIGHT_DELIM = '}}'
const LEFT_COMMENT = '/*'
const RIGHT_COMMENT = '*/'
const TRIM_MARKER_LENGTH = 2
const ALPHANUMERIC = /^[\p{L}\p{Nd}_]$/u
const DECIMAL = '0123456789_'
const HEX = '0123456789abcdefABCDEF_'

type State = ((lexer: Lexer) => State) | null

function isSpace(rune: number): boolean {
  return rune === 32 || rune === 9 || rune === 13 || rune === 10
}

function isAlphaNumeric(rune: number): boolean {
  return rune !== EOF && ALPHANUMERIC.test(String.fromCodePoint(rune))
}

function countNewlines(text: string, from: number, to: number): number {
  let count = 0
  for (let at = from; at < to; at++) if (text.charCodeAt(at) === 10) count++
  return count
}

export function sourceLexer(
  text: string,
  leftDelim: string,
  rightDelim: string,
  from = 0,
): Lexer {
  const lexer = new Lexer(text, leftDelim, rightDelim)
  lexer.options = { emitComment: true, breakOK: true, continueOK: true }
  lexer.pos = from
  lexer.start = from
  lexer.line = 1 + countNewlines(text, 0, from)
  lexer.startLine = lexer.line
  return lexer
}

export class Lexer {
  input: string
  leftDelim: string
  rightDelim: string
  pos = 0
  start = 0
  atEOF = false
  parenDepth = 0
  line = 1
  startLine = 1
  item: Item = { type: 'eof', pos: 0, value: 'EOF', line: 1 }
  insideAction = false
  options = { emitComment: false, breakOK: false, continueOK: false }

  constructor(input: string, leftDelim: string, rightDelim: string) {
    this.input = input
    this.leftDelim = leftDelim || LEFT_DELIM
    this.rightDelim = rightDelim || RIGHT_DELIM
  }

  next(): number {
    if (this.pos >= this.input.length) {
      this.atEOF = true
      return EOF
    }
    const rune = this.input.codePointAt(this.pos)!
    this.pos += rune > 0xffff ? 2 : 1
    if (rune === 10) this.line++
    return rune
  }

  peek(): number {
    const rune = this.next()
    this.backup()
    return rune
  }

  backup(): void {
    if (this.atEOF || this.pos === 0) return
    const low = this.input.charCodeAt(this.pos - 1)
    const high = this.input.charCodeAt(this.pos - 2)
    const pair =
      low >= 0xdc00 && low <= 0xdfff && high >= 0xd800 && high <= 0xdbff
    this.pos -= pair ? 2 : 1
    if (low === 10) this.line--
  }

  thisItem(type: ItemType): Item {
    const item = {
      type,
      pos: this.start,
      value: this.input.slice(this.start, this.pos),
      line: this.startLine,
    }
    this.start = this.pos
    this.startLine = this.line
    return item
  }

  emit(type: ItemType): State {
    return this.emitItem(this.thisItem(type))
  }

  emitItem(item: Item): State {
    this.item = item
    return null
  }

  ignore(): void {
    this.line += countNewlines(this.input, this.start, this.pos)
    this.start = this.pos
    this.startLine = this.line
  }

  accept(valid: string): boolean {
    const rune = this.next()
    if (rune !== EOF && valid.includes(String.fromCodePoint(rune))) return true
    this.backup()
    return false
  }

  acceptRun(valid: string): void {
    while (this.accept(valid));
  }

  error(message: string): State {
    this.item = {
      type: 'error',
      pos: this.start,
      value: message,
      line: this.startLine,
    }
    this.start = 0
    this.pos = 0
    this.input = ''
    return null
  }

  nextItem(): Item {
    this.item = {
      type: 'eof',
      pos: this.pos,
      value: 'EOF',
      line: this.startLine,
    }
    let state: State = this.insideAction ? lexInsideAction : lexText
    while (state) state = state(this)
    return this.item
  }

  hasLeftTrimMarker(at: number): boolean {
    return this.input[at] === '-' && isSpace(this.input.charCodeAt(at + 1))
  }

  hasRightTrimMarker(at: number): boolean {
    return isSpace(this.input.charCodeAt(at)) && this.input[at + 1] === '-'
  }

  atRightDelim(): { delim: boolean; trimSpaces: boolean } {
    if (
      this.hasRightTrimMarker(this.pos) &&
      this.input.startsWith(this.rightDelim, this.pos + TRIM_MARKER_LENGTH)
    )
      return { delim: true, trimSpaces: true }
    if (this.input.startsWith(this.rightDelim, this.pos))
      return { delim: true, trimSpaces: false }
    return { delim: false, trimSpaces: false }
  }

  delimBounds(delim: Item): { start: number; end: number; trim: boolean } {
    const end = delim.pos + delim.value.length
    if (delim.type === 'leftDelim') {
      const trim = this.hasLeftTrimMarker(end)
      return {
        start: delim.pos,
        end: trim ? end + TRIM_MARKER_LENGTH : end,
        trim,
      }
    }
    const marker = delim.pos - TRIM_MARKER_LENGTH
    const trim = this.hasRightTrimMarker(marker)
    return { start: trim ? marker : delim.pos, end, trim }
  }

  commentBounds(comment: Item): {
    start: number
    end: number
    trimLeft: boolean
    trimRight: boolean
  } {
    const after = comment.pos + comment.value.length
    const trimLeft = !this.input.startsWith(
      this.leftDelim,
      comment.pos - this.leftDelim.length,
    )
    const trimRight = !this.input.startsWith(this.rightDelim, after)
    return {
      start:
        comment.pos -
        this.leftDelim.length -
        (trimLeft ? TRIM_MARKER_LENGTH : 0),
      end:
        after + this.rightDelim.length + (trimRight ? TRIM_MARKER_LENGTH : 0),
      trimLeft,
      trimRight,
    }
  }

  leftTrimLength(from: number): number {
    let at = from
    while (isSpace(this.input.charCodeAt(at))) at++
    return at - from
  }

  atTerminator(): boolean {
    const rune = this.peek()
    if (rune === EOF || isSpace(rune)) return true
    if ('.,|:)('.includes(String.fromCodePoint(rune))) return true
    return this.input.startsWith(this.rightDelim, this.pos)
  }

  scanNumber(): boolean {
    this.accept('+-')
    let digits = DECIMAL
    if (this.accept('0')) {
      if (this.accept('xX')) digits = HEX
      else if (this.accept('oO')) digits = '01234567_'
      else if (this.accept('bB')) digits = '01_'
    }
    this.acceptRun(digits)
    if (this.accept('.')) this.acceptRun(digits)
    if (digits === DECIMAL && this.accept('eE')) {
      this.accept('+-')
      this.acceptRun(DECIMAL)
    }
    if (digits === HEX && this.accept('pP')) {
      this.accept('+-')
      this.acceptRun(DECIMAL)
    }
    this.accept('i')
    if (isAlphaNumeric(this.peek())) {
      this.next()
      return false
    }
    return true
  }
}

function lexText(l: Lexer): State {
  const found = l.input.indexOf(l.leftDelim, l.pos)
  if (found >= 0) {
    if (found > l.pos) {
      l.pos = found
      let trimLength = 0
      if (l.hasLeftTrimMarker(l.pos + l.leftDelim.length)) {
        let end = l.pos
        while (end > l.start && isSpace(l.input.charCodeAt(end - 1))) end--
        trimLength = l.pos - end
      }
      l.pos -= trimLength
      l.line += countNewlines(l.input, l.start, l.pos)
      const item = l.thisItem('text')
      l.pos += trimLength
      l.ignore()
      if (item.value.length > 0) return l.emitItem(item)
    }
    return lexLeftDelim
  }
  l.pos = l.input.length
  if (l.pos > l.start) {
    l.line += countNewlines(l.input, l.start, l.pos)
    return l.emit('text')
  }
  return l.emit('eof')
}

function lexLeftDelim(l: Lexer): State {
  l.pos += l.leftDelim.length
  const trimSpace = l.hasLeftTrimMarker(l.pos)
  const afterMarker = trimSpace ? TRIM_MARKER_LENGTH : 0
  if (l.input.startsWith(LEFT_COMMENT, l.pos + afterMarker)) {
    l.pos += afterMarker
    l.ignore()
    return lexComment
  }
  const item = l.thisItem('leftDelim')
  l.insideAction = true
  l.pos += afterMarker
  l.ignore()
  l.parenDepth = 0
  return l.emitItem(item)
}

function lexComment(l: Lexer): State {
  l.pos += LEFT_COMMENT.length
  const found = l.input.indexOf(RIGHT_COMMENT, l.pos)
  if (found < 0) return l.error('unclosed comment')
  l.pos = found + RIGHT_COMMENT.length
  const { delim, trimSpaces } = l.atRightDelim()
  if (!delim) return l.error('comment ends before closing delimiter')
  l.line += countNewlines(l.input, l.start, l.pos)
  const item = l.thisItem('comment')
  if (trimSpaces) l.pos += TRIM_MARKER_LENGTH
  l.pos += l.rightDelim.length
  if (trimSpaces) l.pos += l.leftTrimLength(l.pos)
  l.ignore()
  if (l.options.emitComment) return l.emitItem(item)
  return lexText
}

function lexRightDelim(l: Lexer): State {
  const { trimSpaces } = l.atRightDelim()
  if (trimSpaces) {
    l.pos += TRIM_MARKER_LENGTH
    l.ignore()
  }
  l.pos += l.rightDelim.length
  const item = l.thisItem('rightDelim')
  if (trimSpaces) {
    l.pos += l.leftTrimLength(l.pos)
    l.ignore()
  }
  l.insideAction = false
  return l.emitItem(item)
}

function lexInsideAction(l: Lexer): State {
  if (l.atRightDelim().delim) {
    if (l.parenDepth === 0) return lexRightDelim
    return l.error('unclosed left paren')
  }
  const rune = l.next()
  if (rune === EOF) return l.error('unclosed action')
  if (isSpace(rune)) {
    l.backup()
    return lexSpace
  }
  const char = String.fromCodePoint(rune)
  switch (char) {
    case '=':
      return l.emit('assign')
    case ':':
      if (l.next() !== 61) return l.error('expected :=')
      return l.emit('declare')
    case '|':
      return l.emit('pipe')
    case '"':
      return lexQuote
    case '`':
      return lexRawQuote
    case '$':
      return lexVariable
    case "'":
      return lexChar
    case '(':
      l.parenDepth++
      return l.emit('leftParen')
    case ')':
      l.parenDepth--
      if (l.parenDepth < 0) return l.error('unexpected right paren')
      return l.emit('rightParen')
  }
  if (char === '.') {
    const following = l.input[l.pos]
    if (following !== undefined && (following < '0' || following > '9'))
      return lexField
  }
  if (
    char === '.' ||
    char === '+' ||
    char === '-' ||
    (char >= '0' && char <= '9')
  ) {
    l.backup()
    return lexNumber
  }
  if (isAlphaNumeric(rune)) {
    l.backup()
    return lexIdentifier
  }
  if (rune > 0x20 && rune < 0x7f) return l.emit('char')
  return l.error(sprintf('unrecognized character in action: %#U', [rune]))
}

function lexSpace(l: Lexer): State {
  let spaces = 0
  while (isSpace(l.peek())) {
    l.next()
    spaces++
  }
  if (
    l.hasRightTrimMarker(l.pos - 1) &&
    l.input.startsWith(l.rightDelim, l.pos - 1 + TRIM_MARKER_LENGTH)
  ) {
    l.backup()
    if (spaces === 1) return lexRightDelim
  }
  return l.emit('space')
}

function lexIdentifier(l: Lexer): State {
  let rune = l.next()
  while (isAlphaNumeric(rune)) rune = l.next()
  l.backup()
  const word = l.input.slice(l.start, l.pos)
  if (!l.atTerminator()) return l.error(sprintf('bad character %#U', [rune]))
  const keyword = KEYWORDS.get(word)
  if (keyword) {
    if (
      (keyword === 'break' && !l.options.breakOK) ||
      (keyword === 'continue' && !l.options.continueOK)
    )
      return l.emit('identifier')
    return l.emit(keyword)
  }
  if (word === 'true' || word === 'false') return l.emit('bool')
  return l.emit('identifier')
}

function lexField(l: Lexer): State {
  return lexFieldOrVariable(l, 'field')
}

function lexVariable(l: Lexer): State {
  return lexFieldOrVariable(l, 'variable')
}

function lexFieldOrVariable(l: Lexer, type: 'field' | 'variable'): State {
  if (l.atTerminator()) return l.emit(type === 'variable' ? 'variable' : 'dot')
  let rune = l.next()
  while (isAlphaNumeric(rune)) rune = l.next()
  l.backup()
  if (!l.atTerminator()) return l.error(sprintf('bad character %#U', [rune]))
  return l.emit(type)
}

function lexQuoted(
  l: Lexer,
  mark: number,
  type: ItemType,
  message: string,
): State {
  for (;;) {
    const rune = l.next()
    if (rune === 92) {
      const escaped = l.next()
      if (escaped !== EOF && escaped !== 10) continue
      return l.error(message)
    }
    if (rune === EOF || rune === 10) return l.error(message)
    if (rune === mark) return l.emit(type)
  }
}

function lexChar(l: Lexer): State {
  return lexQuoted(l, 39, 'charConstant', 'unterminated character constant')
}

function lexQuote(l: Lexer): State {
  return lexQuoted(l, 34, 'string', 'unterminated quoted string')
}

function lexRawQuote(l: Lexer): State {
  for (;;) {
    const rune = l.next()
    if (rune === EOF) return l.error('unterminated raw quoted string')
    if (rune === 96) return l.emit('rawString')
  }
}

function lexNumber(l: Lexer): State {
  const bad = () =>
    l.error(`bad number syntax: ${quote(l.input.slice(l.start, l.pos))}`)
  if (!l.scanNumber()) return bad()
  const sign = l.peek()
  if (sign === 43 || sign === 45) {
    if (!l.scanNumber() || l.input[l.pos - 1] !== 'i') return bad()
    return l.emit('complex')
  }
  return l.emit('number')
}
