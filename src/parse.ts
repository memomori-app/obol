import { builtins } from './builtins.ts'
import { parseError } from './errors.ts'
import { describeItem, Lexer, type Item, type ItemType } from './lex.ts'
import {
  ActionNode,
  BoolNode,
  BreakNode,
  ChainNode,
  CommandNode,
  CommentNode,
  ContinueNode,
  DotNode,
  ElseNode,
  EndNode,
  FieldNode,
  IdentifierNode,
  IfNode,
  ListNode,
  NilNode,
  NumberNode,
  PipeNode,
  RangeNode,
  StringNode,
  TemplateNode,
  TextNode,
  VariableNode,
  WithNode,
  type Node,
} from './node.ts'
import { quote, unquote, unquoteChar } from './quote.ts'

export type FuncNames = Record<string, unknown>

const MAX_STACK_DEPTH = 1000
const MAX_UINT64 = 2n ** 64n - 1n
const MAX_INT64 = 2n ** 63n - 1n
const NO_ITEM: Item = { type: 'eof', pos: 0, value: '', line: 0 }

type Control = [number, number, PipeNode, ListNode, ListNode | undefined]

function underscoreOK(text: string): boolean {
  let saw = '^'
  let at = 0
  if (text[0] === '+' || text[0] === '-') at++
  let hex = false
  const prefix = text[at + 1]?.toLowerCase()
  if (
    text[at] === '0' &&
    (prefix === 'b' || prefix === 'o' || prefix === 'x')
  ) {
    at += 2
    saw = '0'
    hex = prefix === 'x'
  }
  for (; at < text.length; at++) {
    const char = text[at]!
    if (/[0-9]/.test(char) || (hex && /[a-fA-F]/.test(char))) saw = '0'
    else if (char === '_') {
      if (saw !== '0') return false
      saw = '_'
    } else {
      if (saw === '_') return false
      saw = '!'
    }
  }
  return saw !== '_'
}

function parseInteger(text: string): number | undefined {
  const signed = text[0] === '+' || text[0] === '-'
  const body = signed ? text.slice(1) : text
  if (body.includes('_') && !underscoreOK(body)) return undefined
  const digits = body.replaceAll('_', '')
  let literal = digits
  if (/^0[0-7]+$/.test(digits)) literal = `0o${digits.slice(1)}`
  else if (
    !/^(0[xX][0-9a-fA-F]+|0[bB][01]+|0[oO][0-7]+|0|[1-9][0-9]*)$/.test(digits)
  )
    return undefined
  const value = BigInt(literal)
  const limit = !signed
    ? MAX_UINT64
    : text[0] === '-'
      ? MAX_INT64 + 1n
      : MAX_INT64
  if (value > limit) return undefined
  return text[0] === '-' && value !== 0n ? -Number(value) : Number(value)
}

function parseFloat(text: string): number | undefined {
  if (text.includes('_') && !underscoreOK(text)) return undefined
  const plain = text.replaceAll('_', '')
  if (/^[+-]?([0-9]+\.?[0-9]*|\.[0-9]+)([eE][+-]?[0-9]+)?$/.test(plain))
    return Number(plain)
  const hex =
    /^([+-]?)0[xX]([0-9a-fA-F]*)\.?([0-9a-fA-F]*)[pP]([+-]?[0-9]+)$/.exec(plain)
  if (!hex) return undefined
  const [, sign, whole = '', fraction = '', exponent] = hex
  if (whole + fraction === '') return undefined
  const mantissa = Number(BigInt(`0x${whole}${fraction}`))
  const value = mantissa * 2 ** (Number(exponent) - 4 * fraction.length)
  return sign === '-' ? -value : value
}

export function isEmptyTree(node: Node | undefined): boolean {
  if (node === undefined) return true
  switch (node.type) {
    case 'comment':
      return true
    case 'list':
      return node.nodes.every(isEmptyTree)
    case 'text':
      return node.text.trim() === ''
    default:
      return false
  }
}

export class Tree {
  name: string
  parseName = ''
  root: ListNode | undefined
  mode = { comments: false, skipFuncCheck: false }
  text = ''
  private funcs: FuncNames[]
  private lex: Lexer | undefined
  private token: [Item, Item, Item] = [NO_ITEM, NO_ITEM, NO_ITEM]
  private peekCount = 0
  private vars: string[] = []
  private treeSet: Map<string, Tree> | undefined
  private actionLine = 0
  private rangeDepth = 0
  private stackDepth = 0

  constructor(name: string, ...funcs: FuncNames[]) {
    this.name = name
    this.funcs = funcs
  }

  copy(): Tree {
    const tree = new Tree(this.name)
    tree.parseName = this.parseName
    tree.root = this.root?.copy()
    tree.text = this.text
    return tree
  }

  errorContext(node: Node): {
    location: string
    context: string
    line: number
    column: number
  } {
    const tree = node.tr
    const before = tree.text.slice(0, node.pos)
    const newline = before.lastIndexOf('\n')
    const column = newline < 0 ? node.pos : node.pos - newline - 1
    const line = before.split('\n').length
    return {
      location: `${tree.parseName}:${line}:${column}`,
      context: String(node),
      line,
      column,
    }
  }

  parse(
    text: string,
    leftDelim: string,
    rightDelim: string,
    treeSet: Map<string, Tree>,
    ...funcs: FuncNames[]
  ): this {
    try {
      this.parseName = this.name
      this.startParse(funcs, new Lexer(text, leftDelim, rightDelim), treeSet)
      this.text = text
      this.parseTop()
      this.add()
      return this
    } finally {
      this.stopParse()
    }
  }

  private next(): Item {
    if (this.peekCount > 0) this.peekCount--
    else this.token[0] = this.lex!.nextItem()
    return this.token[this.peekCount]!
  }

  private backup(): void {
    this.peekCount++
  }

  private backup2(first: Item): void {
    this.token[1] = first
    this.peekCount = 2
  }

  private backup3(second: Item, first: Item): void {
    this.token[1] = first
    this.token[2] = second
    this.peekCount = 3
  }

  private peek(): Item {
    if (this.peekCount > 0) return this.token[this.peekCount - 1]!
    this.peekCount = 1
    this.token[0] = this.lex!.nextItem()
    return this.token[0]
  }

  private nextNonSpace(): Item {
    let token = this.next()
    while (token.type === 'space') token = this.next()
    return token
  }

  private peekNonSpace(): Item {
    const token = this.nextNonSpace()
    this.backup()
    return token
  }

  private errorf(message: string, undefinedFunction?: string): never {
    this.root = undefined
    const line = this.token[0].line
    throw parseError(message, {
      templateName: this.parseName,
      line,
      undefinedFunction,
    })
  }

  private expect(expected: ItemType, context: string): Item {
    const token = this.nextNonSpace()
    if (token.type !== expected) this.unexpected(token, context)
    return token
  }

  private unexpected(token: Item, context: string): never {
    if (token.type !== 'error')
      this.errorf(`unexpected ${describeItem(token)} in ${context}`)
    let extra = ''
    if (this.actionLine !== 0 && this.actionLine !== token.line) {
      extra = ` in action started at ${this.parseName}:${this.actionLine}`
      if (token.value.endsWith(' action'))
        extra = extra.slice(' in action'.length)
    }
    this.errorf(`${token.value}${extra}`)
  }

  private startParse(
    funcs: FuncNames[],
    lex: Lexer,
    treeSet: Map<string, Tree>,
  ): void {
    this.root = undefined
    this.lex = lex
    this.vars = ['$']
    this.funcs = funcs
    this.treeSet = treeSet
    this.stackDepth = 0
    this.rangeDepth = 0
    lex.options = {
      emitComment: this.mode.comments,
      breakOK: !this.hasFunction('break'),
      continueOK: !this.hasFunction('continue'),
    }
  }

  private stopParse(): void {
    this.lex = undefined
    this.vars = []
    this.funcs = []
    this.treeSet = undefined
  }

  private child(name: string): Tree {
    const tree = new Tree(name)
    tree.text = this.text
    tree.mode = this.mode
    tree.parseName = this.parseName
    tree.startParse(this.funcs, this.lex!, this.treeSet!)
    return tree
  }

  private add(): void {
    const tree = this.treeSet!.get(this.name)
    if (tree === undefined || isEmptyTree(tree.root)) {
      this.treeSet!.set(this.name, this)
      return
    }
    if (!isEmptyTree(this.root))
      this.errorf(
        `template: multiple definition of template ${quote(this.name)}`,
      )
  }

  private parseTop(): void {
    this.root = new ListNode(this, this.peek().pos)
    while (this.peek().type !== 'eof') {
      if (this.peek().type === 'leftDelim') {
        const delim = this.next()
        if (this.nextNonSpace().type === 'define') {
          this.child('definition').parseDefinition()
          continue
        }
        this.backup2(delim)
      }
      const node = this.textOrAction()
      if (node.type === 'end' || node.type === 'else')
        this.errorf(`unexpected ${node}`)
      this.root.nodes.push(node)
    }
  }

  private parseDefinition(): void {
    const context = 'define clause'
    const name = this.nextNonSpace()
    this.name = this.parseTemplateName(name, context)
    this.expect('rightDelim', context)
    const [list, end] = this.itemList()
    this.root = list
    if (end.type !== 'end') this.errorf(`unexpected ${end} in ${context}`)
    this.add()
    this.stopParse()
  }

  private itemList(): [ListNode, Node] {
    const list = new ListNode(this, this.peekNonSpace().pos)
    while (this.peekNonSpace().type !== 'eof') {
      const node = this.textOrAction()
      if (node.type === 'end' || node.type === 'else') return [list, node]
      list.nodes.push(node)
    }
    this.errorf('unexpected EOF')
  }

  private textOrAction(): Node {
    const token = this.nextNonSpace()
    switch (token.type) {
      case 'text':
        return new TextNode(this, token.pos, token.value)
      case 'leftDelim':
        this.actionLine = token.line
        try {
          return this.action()
        } finally {
          this.actionLine = 0
        }
      case 'comment':
        return new CommentNode(this, token.pos, token.value)
      default:
        this.unexpected(token, 'input')
    }
  }

  private action(): Node {
    const token = this.nextNonSpace()
    switch (token.type) {
      case 'block':
        return this.blockControl()
      case 'break':
        this.loopControl('{{break}}')
        return new BreakNode(this, token.pos, token.line)
      case 'continue':
        this.loopControl('{{continue}}')
        return new ContinueNode(this, token.pos, token.line)
      case 'else':
        return this.elseControl()
      case 'end':
        return new EndNode(this, this.expect('rightDelim', 'end').pos)
      case 'if':
        return new IfNode(this, ...this.parseControl('if'))
      case 'range':
        return new RangeNode(this, ...this.parseControl('range'))
      case 'template':
        return this.templateControl()
      case 'with':
        return new WithNode(this, ...this.parseControl('with'))
    }
    this.backup()
    const first = this.peek()
    return new ActionNode(
      this,
      first.pos,
      first.line,
      this.pipeline('command', 'rightDelim'),
    )
  }

  private loopControl(context: string): void {
    const token = this.nextNonSpace()
    if (token.type !== 'rightDelim') this.unexpected(token, context)
    if (this.rangeDepth === 0) this.errorf(`${context} outside {{range}}`)
  }

  private declareVariable(pipe: PipeNode, variable: Item): void {
    pipe.decl.push(new VariableNode(this, variable.pos, [variable.value]))
    this.vars.push(variable.value)
  }

  private pipeline(context: string, end: ItemType): PipeNode {
    const first = this.peekNonSpace()
    const pipe = new PipeNode(this, first.pos, first.line)
    for (;;) {
      const variable = this.peekNonSpace()
      if (variable.type !== 'variable') break
      this.next()
      const afterVariable = this.peek()
      const next = this.peekNonSpace()
      if (next.type === 'assign' || next.type === 'declare') {
        pipe.isAssign = next.type === 'assign'
        this.nextNonSpace()
        this.declareVariable(pipe, variable)
      } else if (next.type === 'char' && next.value === ',') {
        this.nextNonSpace()
        this.declareVariable(pipe, variable)
        if (context !== 'range' || pipe.decl.length >= 2)
          this.errorf(`too many declarations in ${context}`)
        const following = this.peekNonSpace().type
        if (
          following === 'variable' ||
          following === 'rightDelim' ||
          following === 'rightParen'
        )
          continue
        this.errorf('range can only initialize variables')
      } else if (afterVariable.type === 'space')
        this.backup3(variable, afterVariable)
      else this.backup2(variable)
      break
    }
    for (;;) {
      const token = this.nextNonSpace()
      switch (token.type) {
        case end:
          this.checkPipeline(pipe, context)
          return pipe
        case 'bool':
        case 'charConstant':
        case 'complex':
        case 'dot':
        case 'field':
        case 'identifier':
        case 'number':
        case 'nil':
        case 'rawString':
        case 'string':
        case 'variable':
        case 'leftParen':
          this.backup()
          pipe.cmds.push(this.command())
          break
        default:
          this.unexpected(token, context)
      }
    }
  }

  private checkPipeline(pipe: PipeNode, context: string): void {
    if (pipe.cmds.length === 0) this.errorf(`missing value for ${context}`)
    pipe.cmds.slice(1).forEach((cmd, at) => {
      const type = cmd.args[0]!.type
      if (['bool', 'dot', 'nil', 'number', 'string'].includes(type))
        this.errorf(`non executable command in pipeline stage ${at + 2}`)
    })
  }

  private parseControl(context: 'if' | 'range' | 'with'): Control {
    const vars = this.vars.length
    try {
      const pipe = this.pipeline(context, 'rightDelim')
      if (context === 'range') this.rangeDepth++
      const [list, next] = this.itemList()
      if (context === 'range') this.rangeDepth--
      let elseList: ListNode | undefined
      if (next.type === 'else') {
        if (context !== 'range' && this.peek().type === context) {
          this.next()
          const Branch = context === 'if' ? IfNode : WithNode
          elseList = new ListNode(this, next.pos)
          elseList.nodes.push(new Branch(this, ...this.parseControl(context)))
        } else {
          const [otherwise, end] = this.itemList()
          if (end.type !== 'end') this.errorf(`expected end; found ${end}`)
          elseList = otherwise
        }
      }
      return [pipe.pos, pipe.line, pipe, list, elseList]
    } finally {
      this.vars.length = vars
    }
  }

  private elseControl(): Node {
    const peek = this.peekNonSpace()
    if (peek.type === 'if' || peek.type === 'with')
      return new ElseNode(this, peek.pos, peek.line)
    const token = this.expect('rightDelim', 'else')
    return new ElseNode(this, token.pos, token.line)
  }

  private blockControl(): Node {
    const context = 'block clause'
    const token = this.nextNonSpace()
    const name = this.parseTemplateName(token, context)
    const pipe = this.pipeline(context, 'rightDelim')
    const block = this.child(name)
    const [list, end] = block.itemList()
    block.root = list
    if (end.type !== 'end') this.errorf(`unexpected ${end} in ${context}`)
    block.add()
    block.stopParse()
    return new TemplateNode(this, token.pos, token.line, name, pipe)
  }

  private templateControl(): Node {
    const context = 'template clause'
    const token = this.nextNonSpace()
    const name = this.parseTemplateName(token, context)
    let pipe: PipeNode | undefined
    if (this.nextNonSpace().type !== 'rightDelim') {
      this.backup()
      pipe = this.pipeline(context, 'rightDelim')
    }
    return new TemplateNode(this, token.pos, token.line, name, pipe)
  }

  private checked<T>(parse: () => T): T {
    try {
      return parse()
    } catch (error) {
      this.errorf((error as Error).message)
    }
  }

  private parseTemplateName(token: Item, context: string): string {
    if (token.type !== 'string' && token.type !== 'rawString')
      this.unexpected(token, context)
    return this.checked(() => unquote(token.value))
  }

  private command(): CommandNode {
    const cmd = new CommandNode(this, this.peekNonSpace().pos)
    for (;;) {
      this.peekNonSpace()
      const operand = this.operand()
      if (operand) cmd.args.push(operand)
      const token = this.next()
      if (token.type === 'space') continue
      if (token.type === 'rightDelim' || token.type === 'rightParen')
        this.backup()
      else if (token.type !== 'pipe') this.unexpected(token, 'operand')
      break
    }
    if (cmd.args.length === 0) this.errorf('empty command')
    return cmd
  }

  private operand(): Node | undefined {
    const node = this.term()
    if (node === undefined || this.peek().type !== 'field') return node
    const pos = this.peek().pos
    const fields: string[] = []
    while (this.peek().type === 'field') fields.push(this.next().value.slice(1))
    switch (node.type) {
      case 'field':
        return new FieldNode(this, pos, [...node.ident, ...fields])
      case 'variable':
        return new VariableNode(this, pos, [...node.ident, ...fields])
      case 'bool':
      case 'string':
      case 'number':
      case 'nil':
      case 'dot':
        return this.errorf(`unexpected . after term ${quote(String(node))}`)
      default: {
        const chain = new ChainNode(this, pos, node)
        chain.field = fields
        return chain
      }
    }
  }

  private term(): Node | undefined {
    const token = this.nextNonSpace()
    switch (token.type) {
      case 'identifier':
        if (!this.mode.skipFuncCheck && !this.hasFunction(token.value))
          this.errorf(`function ${quote(token.value)} not defined`, token.value)
        return new IdentifierNode(this, token.pos, token.value)
      case 'dot':
        return new DotNode(this, token.pos)
      case 'nil':
        return new NilNode(this, token.pos)
      case 'variable':
        if (!this.vars.includes(token.value))
          this.errorf(`undefined variable ${quote(token.value)}`)
        return new VariableNode(this, token.pos, [token.value])
      case 'field':
        return new FieldNode(this, token.pos, [token.value.slice(1)])
      case 'bool':
        return new BoolNode(this, token.pos, token.value === 'true')
      case 'charConstant':
      case 'complex':
      case 'number':
        return this.number(token)
      case 'leftParen':
        if (this.stackDepth >= MAX_STACK_DEPTH)
          this.errorf('max expression depth exceeded')
        this.stackDepth++
        try {
          return this.pipeline('parenthesized pipeline', 'rightParen')
        } finally {
          this.stackDepth--
        }
      case 'string':
      case 'rawString':
        return new StringNode(
          this,
          token.pos,
          token.value,
          this.checked(() => unquote(token.value)),
        )
    }
    this.backup()
    return undefined
  }

  private number(token: Item): NumberNode {
    const text = token.value
    const node = (value: number) => new NumberNode(this, token.pos, text, value)
    if (token.type === 'charConstant') {
      const char = this.checked(() => unquoteChar(text.slice(1), "'"))
      if (char.tail !== "'")
        this.errorf(`malformed character constant: ${text}`)
      return node(char.value)
    }
    const imaginary =
      text.endsWith('i') && parseFloat(text.slice(0, -1)) !== undefined
    if (token.type === 'complex' || imaginary)
      this.errorf(`complex number ${text} is not supported`)
    const integer = parseInteger(text)
    if (integer !== undefined) return node(integer)
    const float = parseFloat(text)
    if (float === undefined)
      this.errorf(`illegal number syntax: ${quote(text)}`)
    if (!/[.eEpP]/.test(text)) this.errorf(`integer overflow: ${quote(text)}`)
    return node(float)
  }

  private hasFunction(name: string): boolean {
    return this.funcs.some(
      (funcs) => Object.hasOwn(funcs, name) && funcs[name] != null,
    )
  }
}

export interface ParseOptions {
  leftDelim?: string
  rightDelim?: string
  funcs?: FuncNames
}

export function parse(
  name: string,
  text: string,
  { leftDelim = '', rightDelim = '', funcs = {} }: ParseOptions = {},
): Map<string, Tree> {
  const treeSet = new Map<string, Tree>()
  new Tree(name).parse(text, leftDelim, rightDelim, treeSet, funcs, builtins)
  return treeSet
}
