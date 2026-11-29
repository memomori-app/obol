import { TemplateError } from './errors.ts'
import {
  execute,
  settings,
  type Executable,
  type MissingKey,
  type Settings,
} from './exec.ts'
import type { FuncMap } from './funcs.ts'
import { isEmptyTree, parse, type Tree } from './parse.ts'
import { quote } from './quote.ts'

export { ExecError, ParseError, TemplateError } from './errors.ts'
export type { ExecErrorDetails, ParseErrorDetails } from './errors.ts'
export type { MissingKey } from './exec.ts'
export type { FuncMap, TemplateFunc } from './funcs.ts'

export type Option =
  | 'missingkey=default'
  | 'missingkey=invalid'
  | 'missingkey=zero'
  | 'missingkey=error'

interface Common extends Settings {
  templates: Map<string, Template>
}

const IDENTIFIER = /^[\p{L}_][\p{L}\p{Nd}_]*$/u

const MISSING_KEYS = new Map<string, MissingKey>([
  ['missingkey=default', 'default'],
  ['missingkey=invalid', 'default'],
  ['missingkey=zero', 'zero'],
  ['missingkey=error', 'error'],
])

export class Template implements Executable {
  readonly name: string
  tree: Tree | undefined;
  [settings]: Common
  private leftDelim = ''
  private rightDelim = ''

  constructor(name: string) {
    this.name = name
    this[settings] = {
      templates: new Map(),
      funcs: Object.create(null),
      missingKey: 'default',
    }
  }

  new(name: string): Template {
    const template = new Template(name)
    template[settings] = this[settings]
    template.leftDelim = this.leftDelim
    template.rightDelim = this.rightDelim
    return template
  }

  clone(): Template {
    const copy = new Template(this.name)
    copy.tree = this.tree
    copy.leftDelim = this.leftDelim
    copy.rightDelim = this.rightDelim
    Object.assign(copy[settings].funcs, this[settings].funcs)
    copy[settings].missingKey = this[settings].missingKey
    for (const [name, template] of this[settings].templates) {
      if (name === this.name) {
        copy[settings].templates.set(name, copy)
        continue
      }
      const associated = copy.new(name)
      associated.tree = template.tree
      associated.leftDelim = template.leftDelim
      associated.rightDelim = template.rightDelim
      copy[settings].templates.set(name, associated)
    }
    return copy
  }

  addParseTree(name: string, tree: Tree): Template {
    const template = name === this.name ? this : this.new(name)
    const existing = this[settings].templates.get(name)
    const keepsExisting = existing?.tree !== undefined && isEmptyTree(tree.root)
    if (!keepsExisting) this[settings].templates.set(name, template)
    if (!keepsExisting || template.tree === undefined) template.tree = tree
    return template
  }

  templates(): Template[] {
    return [...this[settings].templates.values()]
  }

  definedTemplates(): string {
    const names = this.templates()
      .filter((template) => template.tree?.root)
      .map((template) => quote(template.name))
    return names.length ? `; defined templates are: ${names.join(', ')}` : ''
  }

  delims(left: string, right: string): this {
    this.leftDelim = left
    this.rightDelim = right
    return this
  }

  funcs(funcs: FuncMap): this {
    for (const [name, fn] of Object.entries(funcs)) {
      if (!IDENTIFIER.test(name))
        throw new TemplateError(
          `function name ${quote(name)} is not a valid identifier`,
        )
      if (typeof fn !== 'function')
        throw new TemplateError(`value for ${name} not a function`)
      if (Object.prototype.toString.call(fn) === '[object AsyncFunction]')
        throw new TemplateError(
          `value for ${name} is an async function, and obol runs synchronously`,
        )
    }
    Object.assign(this[settings].funcs, funcs)
    return this
  }

  option(...options: Option[]): this {
    for (const option of options) {
      if (!option) throw new TemplateError('empty option string')
      const missingKey = MISSING_KEYS.get(option)
      if (!missingKey) throw new TemplateError(`unrecognized option: ${option}`)
      this[settings].missingKey = missingKey
    }
    return this
  }

  lookup(name: string): Template | undefined {
    return this[settings].templates.get(name)
  }

  parse(text: string): this {
    const trees = parse(this.name, text, {
      leftDelim: this.leftDelim,
      rightDelim: this.rightDelim,
      funcs: this[settings].funcs,
    })
    for (const [name, tree] of trees) this.addParseTree(name, tree)
    return this
  }

  execute(data?: unknown): string {
    return execute(this, data)
  }

  executeTemplate(name: string, data?: unknown): string {
    const template = this.lookup(name)
    if (!template)
      throw new TemplateError(
        `template: no template ${quote(name)} associated with template ${quote(this.name)}`,
      )
    return template.execute(data)
  }
}
