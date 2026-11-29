import { globSync, readFileSync } from 'node:fs'
import { basename } from 'node:path'
import { TemplateError } from './errors.ts'
import { Template } from './template.ts'

export function parseFiles(filenames: string[], template?: Template): Template {
  if (filenames.length === 0)
    throw new TemplateError('template: no files named in call to ParseFiles')
  let root = template
  for (const filename of filenames) {
    const text = readFileSync(filename, 'utf8')
    const name = basename(filename)
    root ??= new Template(name)
    const target = name === root.name ? root : root.new(name)
    target.parse(text)
  }
  return root!
}

export function parseGlob(pattern: string, template?: Template): Template {
  const filenames = globSync(pattern).sort()
  if (filenames.length === 0)
    throw new TemplateError(
      `template: pattern matches no files: \`${pattern}\``,
    )
  return parseFiles(filenames, template)
}
