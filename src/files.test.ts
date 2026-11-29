import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { TemplateError } from './errors.ts'
import { parseFiles, parseGlob } from './files.ts'
import { Template } from './template.ts'

function directoryOf(files: Record<string, string>): string {
  const directory = mkdtempSync(join(tmpdir(), 'obol-'))
  for (const [name, text] of Object.entries(files))
    writeFileSync(join(directory, name), text)
  return directory
}

test('files parse into one set, named by base name, led by the first', () => {
  const directory = directoryOf({
    'page.html': '<main>{{template "nav.html" .}}{{template "foot"}}</main>',
    'nav.html': '<nav>{{.title}}</nav>{{define "foot"}}<footer/>{{end}}',
  })
  const page = parseFiles([
    join(directory, 'page.html'),
    join(directory, 'nav.html'),
  ])
  expect(page.name).toBe('page.html')
  expect(page.execute({ title: 'Home' })).toBe(
    '<main><nav>Home</nav><footer/></main>',
  )
})

test('files join an existing template and can use its functions', () => {
  const directory = directoryOf({
    root: 'root says {{template "part.tmpl" .}}',
    'part.tmpl': '{{shout .}}',
  })
  const root = new Template('root').funcs({ shout: (s: string) => `${s}!` })
  const result = parseFiles(
    [join(directory, 'part.tmpl'), join(directory, 'root')],
    root,
  )
  expect(result).toBe(root)
  expect(root.execute('hey')).toBe('root says hey!')
})

test('parsing no files is an error', () => {
  expect(() => parseFiles([])).toThrow(
    new TemplateError('template: no files named in call to ParseFiles'),
  )
})

test('a file that does not exist fails with the path', () => {
  expect(() => parseFiles(['/nonexistent/obol.tmpl'])).toThrow(
    '/nonexistent/obol.tmpl',
  )
})

test('a glob parses its matches in name order', () => {
  const directory = directoryOf({
    'b.tmpl': 'B{{template "a.tmpl"}}',
    'a.tmpl': 'A',
    'skip.txt': '{{',
  })
  const set = parseGlob(join(directory, '*.tmpl'))
  expect(set.name).toBe('a.tmpl')
  expect(set.executeTemplate('b.tmpl')).toBe('BA')
  expect(set.lookup('skip.txt')).toBeUndefined()
})

test('a glob with no match is an error', () => {
  const pattern = join(directoryOf({}), '*.tmpl')
  expect(() => parseGlob(pattern)).toThrow(
    new TemplateError(`template: pattern matches no files: \`${pattern}\``),
  )
})
