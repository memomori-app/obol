import type { Tree } from './parse.ts'
import { quote } from './quote.ts'

export type Node =
  | ListNode
  | TextNode
  | CommentNode
  | PipeNode
  | ActionNode
  | CommandNode
  | IdentifierNode
  | VariableNode
  | DotNode
  | NilNode
  | FieldNode
  | ChainNode
  | BoolNode
  | NumberNode
  | StringNode
  | EndNode
  | ElseNode
  | IfNode
  | RangeNode
  | WithNode
  | BreakNode
  | ContinueNode
  | TemplateNode

export type NodeType = Node['type']

abstract class BaseNode {
  tr: Tree
  pos: number

  constructor(tr: Tree, pos: number) {
    this.tr = tr
    this.pos = pos
  }
}

export class ListNode extends BaseNode {
  readonly type = 'list'
  nodes: Node[] = []

  toString(): string {
    return this.nodes.join('')
  }

  copy(): ListNode {
    const list = new ListNode(this.tr, this.pos)
    list.nodes = this.nodes.map((node) => node.copy())
    return list
  }
}

export class TextNode extends BaseNode {
  readonly type = 'text'
  text: string

  constructor(tr: Tree, pos: number, text: string) {
    super(tr, pos)
    this.text = text
  }

  toString(): string {
    return this.text
  }

  copy(): TextNode {
    return new TextNode(this.tr, this.pos, this.text)
  }
}

export class CommentNode extends BaseNode {
  readonly type = 'comment'
  text: string

  constructor(tr: Tree, pos: number, text: string) {
    super(tr, pos)
    this.text = text
  }

  toString(): string {
    return `{{${this.text}}}`
  }

  copy(): CommentNode {
    return new CommentNode(this.tr, this.pos, this.text)
  }
}

export class PipeNode extends BaseNode {
  readonly type = 'pipe'
  line: number
  isAssign = false
  decl: VariableNode[] = []
  cmds: CommandNode[] = []

  constructor(tr: Tree, pos: number, line: number) {
    super(tr, pos)
    this.line = line
  }

  toString(): string {
    const cmds = this.cmds.join(' | ')
    if (this.decl.length === 0) return cmds
    return `${this.decl.join(', ')} ${this.isAssign ? '=' : ':='} ${cmds}`
  }

  copy(): PipeNode {
    const pipe = new PipeNode(this.tr, this.pos, this.line)
    pipe.isAssign = this.isAssign
    pipe.decl = this.decl.map((variable) => variable.copy())
    pipe.cmds = this.cmds.map((cmd) => cmd.copy())
    return pipe
  }
}

export class ActionNode extends BaseNode {
  readonly type = 'action'
  line: number
  pipe: PipeNode

  constructor(tr: Tree, pos: number, line: number, pipe: PipeNode) {
    super(tr, pos)
    this.line = line
    this.pipe = pipe
  }

  toString(): string {
    return `{{${this.pipe}}}`
  }

  copy(): ActionNode {
    return new ActionNode(this.tr, this.pos, this.line, this.pipe.copy())
  }
}

export class CommandNode extends BaseNode {
  readonly type = 'command'
  args: Node[] = []

  toString(): string {
    return this.args
      .map((arg) => (arg.type === 'pipe' ? `(${arg})` : String(arg)))
      .join(' ')
  }

  copy(): CommandNode {
    const command = new CommandNode(this.tr, this.pos)
    command.args = this.args.map((arg) => arg.copy())
    return command
  }
}

export class IdentifierNode extends BaseNode {
  readonly type = 'identifier'
  ident: string

  constructor(tr: Tree, pos: number, ident: string) {
    super(tr, pos)
    this.ident = ident
  }

  toString(): string {
    return this.ident
  }

  copy(): IdentifierNode {
    return new IdentifierNode(this.tr, this.pos, this.ident)
  }
}

export class VariableNode extends BaseNode {
  readonly type = 'variable'
  ident: string[]

  constructor(tr: Tree, pos: number, ident: string[]) {
    super(tr, pos)
    this.ident = ident
  }

  toString(): string {
    return this.ident.join('.')
  }

  copy(): VariableNode {
    return new VariableNode(this.tr, this.pos, [...this.ident])
  }
}

export class DotNode extends BaseNode {
  readonly type = 'dot'

  toString(): string {
    return '.'
  }

  copy(): DotNode {
    return new DotNode(this.tr, this.pos)
  }
}

export class NilNode extends BaseNode {
  readonly type = 'nil'

  toString(): string {
    return 'nil'
  }

  copy(): NilNode {
    return new NilNode(this.tr, this.pos)
  }
}

export class FieldNode extends BaseNode {
  readonly type = 'field'
  ident: string[]

  constructor(tr: Tree, pos: number, ident: string[]) {
    super(tr, pos)
    this.ident = ident
  }

  toString(): string {
    return this.ident.map((name) => `.${name}`).join('')
  }

  copy(): FieldNode {
    return new FieldNode(this.tr, this.pos, [...this.ident])
  }
}

export class ChainNode extends BaseNode {
  readonly type = 'chain'
  node: Node
  field: string[] = []

  constructor(tr: Tree, pos: number, node: Node) {
    super(tr, pos)
    this.node = node
  }

  toString(): string {
    const head = this.node.type === 'pipe' ? `(${this.node})` : `${this.node}`
    return head + this.field.map((name) => `.${name}`).join('')
  }

  copy(): ChainNode {
    const chain = new ChainNode(this.tr, this.pos, this.node.copy())
    chain.field = [...this.field]
    return chain
  }
}

export class BoolNode extends BaseNode {
  readonly type = 'bool'
  value: boolean

  constructor(tr: Tree, pos: number, value: boolean) {
    super(tr, pos)
    this.value = value
  }

  toString(): string {
    return String(this.value)
  }

  copy(): BoolNode {
    return new BoolNode(this.tr, this.pos, this.value)
  }
}

export class NumberNode extends BaseNode {
  readonly type = 'number'
  text: string
  value: number
  isInt: boolean

  constructor(tr: Tree, pos: number, text: string, value: number) {
    super(tr, pos)
    this.text = text
    this.value = value
    this.isInt = Number.isInteger(value)
  }

  toString(): string {
    return this.text
  }

  copy(): NumberNode {
    return new NumberNode(this.tr, this.pos, this.text, this.value)
  }
}

export class StringNode extends BaseNode {
  readonly type = 'string'
  quoted: string
  text: string

  constructor(tr: Tree, pos: number, quoted: string, text: string) {
    super(tr, pos)
    this.quoted = quoted
    this.text = text
  }

  toString(): string {
    return this.quoted
  }

  copy(): StringNode {
    return new StringNode(this.tr, this.pos, this.quoted, this.text)
  }
}

export class EndNode extends BaseNode {
  readonly type = 'end'

  toString(): string {
    return '{{end}}'
  }

  copy(): EndNode {
    return new EndNode(this.tr, this.pos)
  }
}

export class ElseNode extends BaseNode {
  readonly type = 'else'
  line: number

  constructor(tr: Tree, pos: number, line: number) {
    super(tr, pos)
    this.line = line
  }

  toString(): string {
    return '{{else}}'
  }

  copy(): ElseNode {
    return new ElseNode(this.tr, this.pos, this.line)
  }
}

abstract class BranchNode extends BaseNode {
  abstract readonly type: 'if' | 'range' | 'with'
  line: number
  pipe: PipeNode
  list: ListNode
  elseList: ListNode | undefined

  constructor(
    tr: Tree,
    pos: number,
    line: number,
    pipe: PipeNode,
    list: ListNode,
    elseList: ListNode | undefined,
  ) {
    super(tr, pos)
    this.line = line
    this.pipe = pipe
    this.list = list
    this.elseList = elseList
  }

  toString(): string {
    const otherwise = this.elseList ? `{{else}}${this.elseList}` : ''
    return `{{${this.type} ${this.pipe}}}${this.list}${otherwise}{{end}}`
  }

  protected parts(): [
    Tree,
    number,
    number,
    PipeNode,
    ListNode,
    ListNode | undefined,
  ] {
    return [
      this.tr,
      this.pos,
      this.line,
      this.pipe.copy(),
      this.list.copy(),
      this.elseList?.copy(),
    ]
  }
}

export class IfNode extends BranchNode {
  readonly type = 'if'

  copy(): IfNode {
    return new IfNode(...this.parts())
  }
}

export class RangeNode extends BranchNode {
  readonly type = 'range'

  copy(): RangeNode {
    return new RangeNode(...this.parts())
  }
}

export class WithNode extends BranchNode {
  readonly type = 'with'

  copy(): WithNode {
    return new WithNode(...this.parts())
  }
}

export class BreakNode extends BaseNode {
  readonly type = 'break'
  line: number

  constructor(tr: Tree, pos: number, line: number) {
    super(tr, pos)
    this.line = line
  }

  toString(): string {
    return '{{break}}'
  }

  copy(): BreakNode {
    return new BreakNode(this.tr, this.pos, this.line)
  }
}

export class ContinueNode extends BaseNode {
  readonly type = 'continue'
  line: number

  constructor(tr: Tree, pos: number, line: number) {
    super(tr, pos)
    this.line = line
  }

  toString(): string {
    return '{{continue}}'
  }

  copy(): ContinueNode {
    return new ContinueNode(this.tr, this.pos, this.line)
  }
}

export class TemplateNode extends BaseNode {
  readonly type = 'template'
  line: number
  name: string
  pipe: PipeNode | undefined

  constructor(
    tr: Tree,
    pos: number,
    line: number,
    name: string,
    pipe: PipeNode | undefined,
  ) {
    super(tr, pos)
    this.line = line
    this.name = name
    this.pipe = pipe
  }

  toString(): string {
    const pipe = this.pipe ? ` ${this.pipe}` : ''
    return `{{template ${quote(this.name)}${pipe}}}`
  }

  copy(): TemplateNode {
    return new TemplateNode(
      this.tr,
      this.pos,
      this.line,
      this.name,
      this.pipe?.copy(),
    )
  }
}
