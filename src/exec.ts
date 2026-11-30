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
  ListNode,
  Node,
  PipeNode,
  RangeNode,
  VariableNode,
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

// A template runs as closures built once per parse tree, the first time it
// runs: each node becomes a function that already knows its kind, its
// arguments and what it calls, so a run spends no time sorting nodes. What can
// change between runs stays a lookup at run time: functions, the missingkey
// option and the templates a {{template}} names. Each closure marks
// state.node at the step Go's executor marks its place, so an error names the
// same node. break and continue return a signal to the range around them.

interface Variable {
  name: string
  value: unknown
}

const MAX_EXEC_DEPTH = 250
const UNAWAITED =
  'got a Promise, and Obol runs synchronously: resolve it before execute'
const MISSING = Symbol('missing')
const HIDDEN = new Set(['constructor', '__proto__'])

// What running a node tells the range around it.
const NEXT = 0
const BREAK = 1
const CONTINUE = 2
type Signal = typeof NEXT | typeof BREAK | typeof CONTINUE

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
    if (this.vars.length !== mark) this.vars.length = mark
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

  notAFunction(args: Node[], final: unknown): void {
    if (args.length > 1 || final !== MISSING)
      this.errorf(`can't give argument to non-function ${args[0]}`)
  }

  read(receiver: object, name: string, node: Node): unknown {
    try {
      return (receiver as Record<string, unknown>)[name]
    } catch (error) {
      this.node = node
      this.errorf(`error calling ${name}: ${formatValue(error)}`, error)
    }
  }

  printValue(node: Node, value: unknown): void {
    this.node = node
    if (typeof value === 'string') this.out.push(value)
    else if (value === undefined) this.out.push('<no value>')
    else if (value instanceof Promise)
      this.errorf(`can't print ${node}: ${UNAWAITED}`)
    else if (typeof value === 'function')
      this.errorf(`can't print ${node} of type ${typeName(value)}`)
    else this.out.push(formatValue(value))
  }
}

type Run = (s: State, dot: unknown) => Signal
type Eval = (s: State, dot: unknown) => unknown
type Command = (s: State, dot: unknown, final: unknown) => unknown
type Call = (
  s: State,
  dot: unknown,
  fn: TemplateFunc,
  receiver: unknown,
  builtin: boolean,
  final: unknown,
) => unknown

const compiled = new WeakMap<ListNode, Run>()

function compiledRoot(root: ListNode): Run {
  let run = compiled.get(root)
  if (!run) {
    run = compileNode(root)
    compiled.set(root, run)
  }
  return run
}

function compileNode(node: Node): Run {
  switch (node.type) {
    case 'action': {
      const pipe = compilePipeline(node.pipe)
      const prints = node.pipe.decl.length === 0
      return (s, dot) => {
        s.node = node
        const value = pipe(s, dot)
        if (prints) s.printValue(node, value)
        return NEXT
      }
    }
    case 'break':
      return (s) => {
        s.node = node
        return BREAK
      }
    case 'continue':
      return (s) => {
        s.node = node
        return CONTINUE
      }
    case 'comment':
      return (s) => {
        s.node = node
        return NEXT
      }
    case 'if':
    case 'with': {
      const pipe = compilePipeline(node.pipe)
      const list = compileNode(node.list)
      const elseList = node.elseList && compileNode(node.elseList)
      const isWith = node.type === 'with'
      return (s, dot) => {
        s.node = node
        const mark = s.vars.length
        const value = pipe(s, dot)
        let signal: Signal = NEXT
        if (isTrue(value)) signal = list(s, isWith ? value : dot)
        else if (elseList) signal = elseList(s, dot)
        s.pop(mark)
        return signal
      }
    }
    case 'list': {
      const runs = node.nodes.map(compileNode)
      return (s, dot) => {
        s.node = node
        for (let at = 0; at < runs.length; at++) {
          const signal = runs[at]!(s, dot)
          if (signal !== NEXT) return signal
        }
        return NEXT
      }
    }
    case 'range':
      return compileRange(node)
    case 'template': {
      const name = node.name
      const pipe = node.pipe && compilePipeline(node.pipe)
      return (s: State, dot: unknown): Signal => {
        s.node = node
        const tmpl = s.tmpl.lookup(name)
        if (!tmpl?.tree?.root) s.errorf(`template ${quote(name)} not defined`)
        if (s.depth === MAX_EXEC_DEPTH)
          s.errorf(`exceeded maximum template depth (${MAX_EXEC_DEPTH})`)
        const data = pipe ? pipe(s, dot) : undefined
        const state = new State(tmpl, s.out, data, s.depth + 1)
        try {
          return compiledRoot(tmpl.tree.root)(state, data)
        } catch (error) {
          if (!(error instanceof RangeError)) throw error
          s.node = node
          return s.errorf(
            'exceeded maximum template depth: the call stack ran out',
            error,
          )
        }
      }
    }
    case 'text': {
      const text = node.text
      return (s) => {
        s.node = node
        s.out.push(text)
        return NEXT
      }
    }
    default:
      return (s) => {
        s.node = node
        return s.errorf(`unknown node: ${node}`)
      }
  }
}

function compileRange(range: RangeNode): Run {
  const pipe = compilePipeline(range.pipe)
  const list = compileNode(range.list)
  const elseList = range.elseList && compileNode(range.elseList)
  const decl = range.pipe.decl
  const isAssign = range.pipe.isAssign
  const first = decl[0]?.ident[0]
  const second = decl[1]?.ident[0]

  // Runs the body once; true when a break ends the loop.
  const once = (
    s: State,
    mark: number,
    index: unknown,
    elem: unknown,
  ): boolean => {
    if (first !== undefined) {
      if (!isAssign) s.setTopVar(1, elem)
      else s.setVar(first, second !== undefined ? index : elem)
    }
    if (second !== undefined) {
      if (!isAssign) s.setTopVar(2, index)
      else s.setVar(second, elem)
    }
    const signal = list(s, elem)
    s.pop(mark)
    return signal === BREAK
  }

  const single = (s: State, value: unknown) => {
    if (second !== undefined)
      s.errorf(
        `can't use ${formatValue(value)} to iterate over more than one variable`,
      )
  }

  // Whether the body ran, or a break ended it.
  const iterate = (s: State, dot: unknown): boolean => {
    const value = pipe(s, dot)
    const mark = s.vars.length
    switch (kindOf(value)) {
      case 'nil':
        return false
      case 'int': {
        single(s, value)
        const count = Number(value)
        for (let at = 0; at < count; at++)
          if (once(s, mark, undefined, at)) return true
        return count > 0
      }
      case 'slice': {
        const items = value as ArrayLike<unknown>
        let ran = false
        for (let at = 0; at < items.length; at++) {
          ran = true
          if (once(s, mark, at, items[at])) return true
        }
        return ran
      }
      case 'map': {
        let ran = false
        for (const [key, item] of entriesOf(value as object)) {
          ran = true
          if (once(s, mark, key, item)) return true
        }
        return ran
      }
      case 'struct':
        if (
          typeof (value as Iterable<unknown>)[Symbol.iterator] === 'function'
        ) {
          single(s, value)
          let ran = false
          for (const item of value as Iterable<unknown>) {
            ran = true
            if (once(s, mark, undefined, item)) return true
          }
          return ran
        }
    }
    s.errorf(`range can't iterate over ${formatValue(value)}`)
  }

  return (s, dot) => {
    s.node = range
    const outer = s.vars.length
    let signal: Signal = NEXT
    if (!iterate(s, dot) && elseList) signal = elseList(s, dot)
    s.pop(outer)
    return signal
  }
}

function compilePipeline(pipe: PipeNode): Eval {
  const cmds = pipe.cmds.map(compileCommand)
  const names = pipe.decl.map((variable) => variable.ident[0]!)
  const isAssign = pipe.isAssign
  return (s, dot) => {
    s.node = pipe
    let value: unknown = MISSING
    for (let at = 0; at < cmds.length; at++) {
      value = cmds[at]!(s, dot, value)
      if (value === null) value = undefined
    }
    for (const name of names) {
      if (isAssign) s.setVar(name, value)
      else s.push(name, value)
    }
    return value
  }
}

function compileCommand(cmd: CommandNode): Command {
  const args = cmd.args
  const first = args[0]
  if (!first)
    return () => {
      throw new TypeError('command has no arguments')
    }
  switch (first.type) {
    case 'field':
      return compileField(first, args)
    case 'chain':
      return compileChain(first, args)
    case 'identifier':
      return compileFunction(first, cmd, args)
    case 'pipe': {
      const pipe = compilePipeline(first)
      return (s, dot, final) => {
        s.notAFunction(args, final)
        return pipe(s, dot)
      }
    }
    case 'variable':
      return compileVariable(first, args)
  }
  const value = constantOf(first)
  return (s, dot, final) => {
    s.node = first
    s.notAFunction(args, final)
    switch (first.type) {
      case 'dot':
        return dot
      case 'nil':
        s.errorf('nil is not a command')
    }
    if (value === MISSING)
      s.errorf(`can't evaluate command ${quote(String(first))}`)
    return value
  }
}

function constantOf(node: Node): unknown {
  switch (node.type) {
    case 'bool':
    case 'number':
      return node.value
    case 'string':
      return node.text
  }
  return MISSING
}

function compileArg(node: Node): Eval {
  switch (node.type) {
    case 'dot':
      return (s, dot) => {
        s.node = node
        return dot
      }
    case 'nil':
      return (s) => {
        s.node = node
        return null
      }
    case 'field': {
      const field = compileField(node, [node])
      return (s, dot) => {
        s.node = node
        return field(s, dot, MISSING)
      }
    }
    case 'variable': {
      const variable = compileVariable(node, undefined)
      return (s, dot) => {
        s.node = node
        return variable(s, dot, MISSING)
      }
    }
    case 'pipe': {
      const pipe = compilePipeline(node)
      return (s, dot) => {
        s.node = node
        return pipe(s, dot)
      }
    }
    case 'identifier': {
      const fn = compileFunction(node, node, undefined)
      return (s, dot) => {
        s.node = node
        return fn(s, dot, MISSING)
      }
    }
    case 'chain': {
      const chain = compileChain(node, undefined)
      return (s, dot) => {
        s.node = node
        return chain(s, dot, MISSING)
      }
    }
  }
  const value = constantOf(node)
  return (s) => {
    s.node = node
    if (value === MISSING) s.errorf(`can't handle ${node} for arg`)
    return value
  }
}

type FieldChain = (
  s: State,
  dot: unknown,
  receiver: unknown,
  final: unknown,
) => unknown

function compileFieldChain(
  node: Node,
  ident: string[],
  args: Node[] | undefined,
): FieldChain {
  const last = ident.length - 1
  const steps = ident.map((name, at) =>
    compileFieldStep(name, node, at === last ? args : undefined),
  )
  const final = steps[last]!
  return (s, dot, receiver, finalArg) => {
    for (let at = 0; at < last; at++)
      receiver = steps[at]!(s, dot, receiver, MISSING)
    return final(s, dot, receiver, finalArg)
  }
}

function compileField(field: FieldNode, args: Node[]): Command {
  const chain = compileFieldChain(field, field.ident, args)
  return (s, dot, final) => {
    s.node = field
    return chain(s, dot, dot, final)
  }
}

function compileChain(chain: ChainNode, args: Node[] | undefined): Command {
  const hasFields = chain.field.length > 0
  const receiverOf = compileArg(chain.node)
  const fields = hasFields
    ? compileFieldChain(chain, chain.field, args)
    : undefined
  return (s: State, dot: unknown, final: unknown) => {
    s.node = chain
    if (!fields) s.errorf('internal error: no fields in evalChainNode')
    if (chain.node.type === 'nil')
      s.errorf(`indirection through explicit nil in ${chain}`)
    const receiver = receiverOf(s, dot)
    return fields(s, dot, receiver, final)
  }
}

function compileVariable(
  variable: VariableNode,
  args: Node[] | undefined,
): Command {
  const name = variable.ident[0]!
  const given = args ?? []
  const fields =
    variable.ident.length > 1
      ? compileFieldChain(variable, variable.ident.slice(1), args)
      : undefined
  return (s, dot, final) => {
    s.node = variable
    const value = s.varValue(name)
    if (!fields) {
      s.notAFunction(given, final)
      return value
    }
    return fields(s, dot, value, final)
  }
}

function compileFunction(
  ident: IdentifierNode,
  cmd: Node,
  args: Node[] | undefined,
): Command {
  const name = ident.ident
  const call = compileCall(name, cmd, args)
  return (s, dot, final) => {
    s.node = ident
    const funcs = s.tmpl[settings].funcs
    if (Object.hasOwn(funcs, name))
      return call(s, dot, funcs[name]!, undefined, false, final)
    if (Object.hasOwn(builtins, name))
      return call(s, dot, builtins[name]!, undefined, true, final)
    s.errorf(`${quote(name)} is not a defined function`)
  }
}

type FieldStep = (
  s: State,
  dot: unknown,
  receiver: unknown,
  final: unknown,
) => unknown

function compileFieldStep(
  name: string,
  node: Node,
  args: Node[] | undefined,
): FieldStep {
  const call = compileCall(name, node, args)
  const manyArgs = args !== undefined && args.length > 1
  const hidden = HIDDEN.has(name)
  return (s: State, dot: unknown, receiver: unknown, final: unknown) => {
    if (receiver === undefined) {
      if (s.tmpl[settings].missingKey === 'error')
        s.errorf(`nil data; no entry for key ${quote(name)}`)
      return undefined
    }
    if (receiver === null) s.errorf(`nil pointer evaluating null.${name}`)
    const hasArgs = manyArgs || final !== MISSING
    if (!hasArgs && isPlainRecord(receiver))
      return Object.hasOwn(receiver, name)
        ? receiver[name]
        : missingEntry(s, name)
    const kind = kindOf(receiver)
    if (kind === 'map') {
      if (hasArgs) s.errorf(`${name} is not a method but has arguments`)
      const value = entryOf(receiver as object, name)
      return value === ABSENT ? missingEntry(s, name) : value
    }
    const reachable =
      (kind === 'struct' || kind === 'slice') &&
      typeof receiver === 'object' &&
      !hidden &&
      name in receiver
    if (!reachable)
      s.errorf(`can't evaluate field ${name} in type ${typeName(receiver)}`)
    const value = s.read(receiver, name, node)
    if (typeof value === 'function' && !Object.hasOwn(receiver, name))
      return call(s, dot, value as TemplateFunc, receiver, false, final)
    if (hasArgs)
      s.errorf(`${name} has arguments but cannot be invoked as function`)
    return value
  }
}

// An object kindOf calls a map and entryOf reads by own key, decided without
// either: most data a template reads is such objects.
function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null) return false
  const proto = Object.getPrototypeOf(value)
  return (
    (proto === Object.prototype || proto === null) &&
    !Array.isArray(value) &&
    !ArrayBuffer.isView(value)
  )
}

function missingEntry(s: State, name: string): unknown {
  const missingKey = s.tmpl[settings].missingKey
  if (missingKey === 'error')
    s.errorf(`map has no entry for key ${quote(name)}`)
  return missingKey === 'zero' ? null : undefined
}

function compileCall(name: string, node: Node, args: Node[] | undefined): Call {
  const operandNodes = args?.slice(1) ?? []
  const operands = operandNodes.map(compileArg)
  const count = operands.length
  const arity = Object.hasOwn(ARITY, name) ? ARITY[name] : undefined
  const shortCircuit = SHORT_CIRCUIT.has(name)
  const orElse = name === 'or'
  const format = name === 'printf' ? operandNodes[0] : undefined
  const badFormat =
    format !== undefined && ['bool', 'number', 'nil'].includes(format.type)
  const isCall = name === 'call'
  const callee = isCall && operandNodes[0] ? String(operandNodes[0]) : undefined

  return (s, dot, fn, receiver, builtin, final) => {
    if (builtin && arity) {
      const given = count + (final === MISSING ? 0 : 1)
      const [least, variadic] = arity
      if (variadic && given < least)
        s.errorf(
          `wrong number of args for ${name}: want at least ${least} got ${count}`,
        )
      if (!variadic && given !== least)
        s.errorf(`wrong number of args for ${name}: want ${least} got ${given}`)
    }
    if (builtin && shortCircuit) {
      let value: unknown
      for (let at = 0; at < count; at++) {
        value = operands[at]!(s, dot)
        if (isTrue(value) === orElse) return value
      }
      return final === MISSING ? value : final
    }
    if (builtin && badFormat) {
      s.node = format
      s.errorf(`expected string; found ${format}`)
    }
    const argv: unknown[] = []
    for (let at = 0; at < count; at++) argv.push(operands[at]!(s, dot))
    if (final !== MISSING) argv.push(final)
    let result: unknown
    try {
      if (builtin && isCall)
        result = invoke(callee ?? formatValue(final), argv[0], argv.slice(1))
      else result = fn.apply(receiver, argv)
    } catch (error) {
      if (error instanceof ExecError) throw error
      s.node = node
      s.errorf(`error calling ${name}: ${formatValue(error)}`, error)
    }
    if (result instanceof Promise) {
      result.catch(() => {})
      s.node = node
      s.errorf(`error calling ${name}: ${UNAWAITED}`)
    }
    return result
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
  compiledRoot(root)(state, dot)
  return state.out.join('')
}
