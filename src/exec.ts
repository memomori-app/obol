import { ExecError } from './errors.ts'
import {
  ABSENT,
  entriesOf,
  entryOf,
  formatValue,
  kindOf,
  typeName,
} from './format.ts'
import { ARITY, builtins, SHORT_CIRCUIT } from './builtins.ts'
import { isTrue, type FuncMap, type TemplateFunc } from './funcs.ts'
import type {
  ChainNode,
  CommandNode,
  FieldNode,
  IdentifierNode,
  IfNode,
  Node,
  PipeNode,
  RangeNode,
  TemplateNode,
  VariableNode,
  WithNode,
} from './node.ts'
import type { Tree } from './parse.ts'
import { quote } from './quote.ts'

export type MissingKey = 'default' | 'zero' | 'error'

export const settings = Symbol('settings')

export interface Settings {
  missingKey: MissingKey
  funcs: FuncMap
}

export interface Executable {
  name: string
  tree: Tree | undefined
  lookup(name: string): Executable | undefined
  readonly [settings]: Settings
}

function findFunction(
  funcs: FuncMap,
  name: string,
): { fn: TemplateFunc; builtin: boolean } | undefined {
  if (Object.hasOwn(funcs, name)) return { fn: funcs[name]!, builtin: false }
  if (Object.hasOwn(builtins, name))
    return { fn: builtins[name]!, builtin: true }
  return undefined
}

interface Variable {
  name: string
  value: unknown
}

const MAX_EXEC_DEPTH = 250
const UNAWAITED =
  'got a Promise, and obol runs synchronously: resolve it before execute'
const MISSING = Symbol('missing')
const BREAK = Symbol('break')
const CONTINUE = Symbol('continue')
const HIDDEN = new Set(['constructor', '__proto__'])

class State {
  tmpl: Executable
  out: string[]
  node: Node | undefined
  vars: Variable[]
  depth: number

  constructor(tmpl: Executable, out: string[], dot: unknown, depth: number) {
    this.tmpl = tmpl
    this.out = out
    this.vars = [{ name: '$', value: dot }]
    this.depth = depth
  }

  push(name: string, value: unknown): void {
    this.vars.push({ name, value })
  }

  pop(mark: number): void {
    this.vars.length = mark
  }

  private variable(name: string): Variable {
    for (let at = this.vars.length - 1; at >= 0; at--)
      if (this.vars[at]!.name === name) return this.vars[at]!
    this.errorf(`undefined variable: ${name}`)
  }

  setVar(name: string, value: unknown): void {
    this.variable(name).value = value
  }

  setTopVar(depth: number, value: unknown): void {
    this.vars[this.vars.length - depth]!.value = value
  }

  varValue(name: string): unknown {
    return this.variable(name).value
  }

  errorf(message: string, cause?: unknown): never {
    const templateName = this.tmpl.name
    if (!this.node || !this.tmpl.tree)
      throw new ExecError(`template: ${templateName}: ${message}`, {
        templateName,
        cause,
      })
    const { location, context, line, column } = this.tmpl.tree.errorContext(
      this.node,
    )
    throw new ExecError(
      `template: ${location}: executing ${quote(templateName)} at <${context}>: ${message}`,
      { templateName, line, column, context, cause },
    )
  }

  walk(dot: unknown, node: Node): void {
    this.node = node
    switch (node.type) {
      case 'action': {
        const value = this.evalPipeline(dot, node.pipe)
        if (node.pipe.decl.length === 0) this.printValue(node, value)
        return
      }
      case 'break':
        throw BREAK
      case 'comment':
        return
      case 'continue':
        throw CONTINUE
      case 'if':
      case 'with':
        return this.walkIfOrWith(dot, node)
      case 'list':
        for (const child of node.nodes) this.walk(dot, child)
        return
      case 'range':
        return this.walkRange(dot, node)
      case 'template':
        return this.walkTemplate(dot, node)
      case 'text':
        this.out.push(node.text)
        return
      default:
        this.errorf(`unknown node: ${node}`)
    }
  }

  walkIfOrWith(dot: unknown, node: IfNode | WithNode): void {
    const mark = this.vars.length
    try {
      const value = this.evalPipeline(dot, node.pipe)
      if (isTrue(value))
        this.walk(node.type === 'with' ? value : dot, node.list)
      else if (node.elseList) this.walk(dot, node.elseList)
    } finally {
      this.pop(mark)
    }
  }

  walkRange(dot: unknown, range: RangeNode): void {
    const outer = this.vars.length
    try {
      if (!this.ranOver(dot, range) && range.elseList)
        this.walk(dot, range.elseList)
    } finally {
      this.pop(outer)
    }
  }

  private ranOver(dot: unknown, range: RangeNode): boolean {
    try {
      return this.iterate(dot, range)
    } catch (signal) {
      if (signal !== BREAK) throw signal
      return true
    }
  }

  private iterate(dot: unknown, range: RangeNode): boolean {
    const value = this.evalPipeline(dot, range.pipe)
    const decl = range.pipe.decl
    const mark = this.vars.length
    let ran = false
    const once = (index: unknown, elem: unknown) => {
      ran = true
      if (decl.length > 0) {
        if (!range.pipe.isAssign) this.setTopVar(1, elem)
        else this.setVar(decl[0]!.ident[0]!, decl.length > 1 ? index : elem)
      }
      if (decl.length > 1) {
        if (!range.pipe.isAssign) this.setTopVar(2, index)
        else this.setVar(decl[1]!.ident[0]!, elem)
      }
      try {
        this.walk(elem, range.list)
      } catch (signal) {
        if (signal !== CONTINUE) throw signal
      } finally {
        this.pop(mark)
      }
    }
    const single = () => {
      if (decl.length > 1)
        this.errorf(
          `can't use ${formatValue(value)} to iterate over more than one variable`,
        )
    }
    switch (kindOf(value)) {
      case 'nil':
        return false
      case 'int':
        single()
        for (let at = 0; at < Number(value); at++) once(undefined, at)
        return ran
      case 'slice': {
        const list = value as ArrayLike<unknown>
        for (let at = 0; at < list.length; at++) once(at, list[at])
        return ran
      }
      case 'map':
        for (const [key, item] of entriesOf(value as object)) once(key, item)
        return ran
      case 'struct':
        if (
          typeof (value as Iterable<unknown>)[Symbol.iterator] === 'function'
        ) {
          single()
          for (const item of value as Iterable<unknown>) once(undefined, item)
          return ran
        }
    }
    this.errorf(`range can't iterate over ${formatValue(value)}`)
  }

  walkTemplate(dot: unknown, node: TemplateNode): void {
    const tmpl = this.tmpl.lookup(node.name)
    if (!tmpl?.tree?.root)
      this.errorf(`template ${quote(node.name)} not defined`)
    if (this.depth === MAX_EXEC_DEPTH)
      this.errorf(`exceeded maximum template depth (${MAX_EXEC_DEPTH})`)
    const data = node.pipe ? this.evalPipeline(dot, node.pipe) : undefined
    const state = new State(tmpl, this.out, data, this.depth + 1)
    try {
      state.walk(data, tmpl.tree.root)
    } catch (error) {
      if (!(error instanceof RangeError)) throw error
      this.node = node
      this.errorf(
        'exceeded maximum template depth: the call stack ran out',
        error,
      )
    }
  }

  evalPipeline(dot: unknown, pipe: PipeNode): unknown {
    this.node = pipe
    let value: unknown = MISSING
    for (const cmd of pipe.cmds) {
      value = this.evalCommand(dot, cmd, value)
      if (value === null) value = undefined
    }
    for (const variable of pipe.decl) {
      if (pipe.isAssign) this.setVar(variable.ident[0]!, value)
      else this.push(variable.ident[0]!, value)
    }
    return value
  }

  notAFunction(args: Node[], final: unknown): void {
    if (args.length > 1 || final !== MISSING)
      this.errorf(`can't give argument to non-function ${args[0]}`)
  }

  evalCommand(dot: unknown, cmd: CommandNode, final: unknown): unknown {
    const first = cmd.args[0]!
    switch (first.type) {
      case 'field':
        return this.evalFieldNode(dot, first, cmd.args, final)
      case 'chain':
        return this.evalChainNode(dot, first, cmd.args, final)
      case 'identifier':
        return this.evalFunction(dot, first, cmd, cmd.args, final)
      case 'pipe':
        this.notAFunction(cmd.args, final)
        return this.evalPipeline(dot, first)
      case 'variable':
        return this.evalVariableNode(dot, first, cmd.args, final)
    }
    this.node = first
    this.notAFunction(cmd.args, final)
    switch (first.type) {
      case 'bool':
        return first.value
      case 'dot':
        return dot
      case 'nil':
        this.errorf('nil is not a command')
      case 'number':
        return first.value
      case 'string':
        return first.text
    }
    this.errorf(`can't evaluate command ${quote(String(first))}`)
  }

  evalFieldNode(
    dot: unknown,
    field: FieldNode,
    args: Node[],
    final: unknown,
  ): unknown {
    this.node = field
    return this.evalFieldChain(dot, dot, field, field.ident, args, final)
  }

  evalChainNode(
    dot: unknown,
    chain: ChainNode,
    args: Node[] | undefined,
    final: unknown,
  ): unknown {
    this.node = chain
    if (chain.field.length === 0)
      this.errorf('internal error: no fields in evalChainNode')
    if (chain.node.type === 'nil')
      this.errorf(`indirection through explicit nil in ${chain}`)
    const receiver = this.evalArg(dot, chain.node)
    return this.evalFieldChain(dot, receiver, chain, chain.field, args, final)
  }

  evalVariableNode(
    dot: unknown,
    variable: VariableNode,
    args: Node[] | undefined,
    final: unknown,
  ): unknown {
    this.node = variable
    const value = this.varValue(variable.ident[0]!)
    if (variable.ident.length === 1) {
      this.notAFunction(args ?? [], final)
      return value
    }
    return this.evalFieldChain(
      dot,
      value,
      variable,
      variable.ident.slice(1),
      args,
      final,
    )
  }

  evalFieldChain(
    dot: unknown,
    receiver: unknown,
    node: Node,
    ident: string[],
    args: Node[] | undefined,
    final: unknown,
  ): unknown {
    const last = ident.length - 1
    for (let at = 0; at < last; at++)
      receiver = this.evalField(
        dot,
        ident[at]!,
        node,
        undefined,
        MISSING,
        receiver,
      )
    return this.evalField(dot, ident[last]!, node, args, final, receiver)
  }

  evalFunction(
    dot: unknown,
    node: IdentifierNode,
    cmd: Node,
    args: Node[] | undefined,
    final: unknown,
  ): unknown {
    this.node = node
    const found = findFunction(this.tmpl[settings].funcs, node.ident)
    if (!found) this.errorf(`${quote(node.ident)} is not a defined function`)
    return this.evalCall(
      dot,
      found.fn,
      undefined,
      found.builtin,
      cmd,
      node.ident,
      args,
      final,
    )
  }

  evalField(
    dot: unknown,
    name: string,
    node: Node,
    args: Node[] | undefined,
    final: unknown,
    receiver: unknown,
  ): unknown {
    if (receiver === undefined) {
      if (this.tmpl[settings].missingKey === 'error')
        this.errorf(`nil data; no entry for key ${quote(name)}`)
      return undefined
    }
    if (receiver === null) this.errorf(`nil pointer evaluating null.${name}`)
    const hasArgs = (args !== undefined && args.length > 1) || final !== MISSING
    const kind = kindOf(receiver)
    if (kind === 'map') {
      if (hasArgs) this.errorf(`${name} is not a method but has arguments`)
      const value = entryOf(receiver as object, name)
      if (value !== ABSENT) return value
      if (this.tmpl[settings].missingKey === 'error')
        this.errorf(`map has no entry for key ${quote(name)}`)
      return this.tmpl[settings].missingKey === 'zero' ? null : undefined
    }
    const reachable =
      (kind === 'struct' || kind === 'slice') &&
      typeof receiver === 'object' &&
      !HIDDEN.has(name) &&
      name in receiver
    if (!reachable)
      this.errorf(`can't evaluate field ${name} in type ${typeName(receiver)}`)
    const value = this.read(receiver, name, node)
    if (typeof value === 'function' && !Object.hasOwn(receiver, name))
      return this.evalCall(
        dot,
        value as TemplateFunc,
        receiver,
        false,
        node,
        name,
        args,
        final,
      )
    if (hasArgs)
      this.errorf(`${name} has arguments but cannot be invoked as function`)
    return value
  }

  private read(receiver: object, name: string, node: Node): unknown {
    try {
      return (receiver as Record<string, unknown>)[name]
    } catch (error) {
      this.node = node
      this.errorf(`error calling ${name}: ${formatValue(error)}`, error)
    }
  }

  evalCall(
    dot: unknown,
    fn: TemplateFunc,
    receiver: unknown,
    builtin: boolean,
    node: Node,
    name: string,
    args: Node[] | undefined,
    final: unknown,
  ): unknown {
    const operands = args?.slice(1) ?? []
    const given = operands.length + (final === MISSING ? 0 : 1)
    const arity = builtin ? ARITY[name] : undefined
    if (arity) {
      const [least, variadic] = arity
      if (variadic && given < least)
        this.errorf(
          `wrong number of args for ${name}: want at least ${least} got ${operands.length}`,
        )
      if (!variadic && given !== least)
        this.errorf(
          `wrong number of args for ${name}: want ${least} got ${given}`,
        )
    }
    if (builtin && SHORT_CIRCUIT.has(name)) {
      let value: unknown
      for (const operand of operands) {
        value = this.evalArg(dot, operand)
        if (isTrue(value) === (name === 'or')) return value
      }
      return final === MISSING ? value : final
    }
    if (builtin && name === 'printf' && operands[0]) {
      const format = operands[0]
      if (['bool', 'number', 'nil'].includes(format.type)) {
        this.node = format
        this.errorf(`expected string; found ${format}`)
      }
    }
    const argv = operands.map((operand) => this.evalArg(dot, operand))
    if (final !== MISSING) argv.push(final)
    let result: unknown
    try {
      if (builtin && name === 'call') {
        const callee = operands[0] ? String(operands[0]) : formatValue(final)
        result = invoke(callee, argv[0], argv.slice(1))
      } else result = fn.apply(receiver, argv)
    } catch (error) {
      if (error instanceof ExecError) throw error
      this.node = node
      this.errorf(`error calling ${name}: ${formatValue(error)}`, error)
    }
    if (result instanceof Promise) {
      result.catch(() => {})
      this.node = node
      this.errorf(`error calling ${name}: ${UNAWAITED}`)
    }
    return result
  }

  evalArg(dot: unknown, node: Node): unknown {
    this.node = node
    switch (node.type) {
      case 'dot':
        return dot
      case 'nil':
        return null
      case 'field':
        return this.evalFieldNode(dot, node, [node], MISSING)
      case 'variable':
        return this.evalVariableNode(dot, node, undefined, MISSING)
      case 'pipe':
        return this.evalPipeline(dot, node)
      case 'identifier':
        return this.evalFunction(dot, node, node, undefined, MISSING)
      case 'chain':
        return this.evalChainNode(dot, node, undefined, MISSING)
      case 'bool':
      case 'number':
        return node.value
      case 'string':
        return node.text
    }
    this.errorf(`can't handle ${node} for arg`)
  }

  printValue(node: Node, value: unknown): void {
    this.node = node
    if (value === undefined) this.out.push('<no value>')
    else if (value instanceof Promise)
      this.errorf(`can't print ${node}: ${UNAWAITED}`)
    else if (typeof value === 'function')
      this.errorf(`can't print ${node} of type ${typeName(value)}`)
    else this.out.push(formatValue(value))
  }
}

function invoke(name: string, fn: unknown, args: unknown[]): unknown {
  if (fn === null || fn === undefined) throw new Error('call of nil')
  if (typeof fn !== 'function')
    throw new Error(`non-function ${name} of type ${typeName(fn)}`)
  return fn(...args)
}

export function execute(tmpl: Executable, data: unknown): string {
  const dot = data === null ? undefined : data
  const state: State = new State(tmpl, [], dot, 0)
  const root = tmpl.tree?.root
  if (!root)
    state.errorf(`${quote(tmpl.name)} is an incomplete or empty template`)
  state.walk(dot, root)
  return state.out.join('')
}
