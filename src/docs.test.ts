import { readdirSync, readFileSync } from 'node:fs'
import { expect, test } from 'vitest'
import { formatTemplate } from './formatter.ts'

const root = new URL('../', import.meta.url)
const pages = [
  'README.md',
  ...readdirSync(new URL('docs/', root), { recursive: true, encoding: 'utf8' })
    .filter((name) => name.endsWith('.md'))
    .map((name) => `docs/${name}`),
]

const VERBATIM = new Set([
  '{{',
  '{{-',
  '{{ /*',
  '[[',
  '{{-3}}',
  '{{range $i,$u:=.users}}{{$u.name|upper}}{{end}}',
  '[[.name|upper]]',
  'action {{.name | printf "%q"}}',
])

function templatesIn(markdown: string): string[] {
  const found: string[] = []
  const prose = markdown.replace(
    /^```(\w*)\n([\s\S]*?)^```$/gm,
    (_, lang: string, code: string) => {
      if (lang === '' || lang === 'gotmpl' || lang === 'text') found.push(code)
      if (lang === 'ts') found.push(...stringsInScript(code), ...comments(code))
      if (lang === 'json') found.push(...stringsInJSON(JSON.parse(code)))
      return ''
    },
  )
  for (const [, code] of prose.matchAll(/`([^`\n]+)`/g)) found.push(code!)
  return found.filter((code) => code.includes('{{') || code.includes('[['))
}

function stringsInScript(code: string): string[] {
  return [...code.matchAll(/'((?:[^'\\\n]|\\.)*)'|`((?:[^`\\]|\\.)*)`/g)].map(
    ([, single, back]) => single ?? back!,
  )
}

function comments(code: string): string[] {
  return [...code.matchAll(/(?:^|\s)\/\/ (.*)$/gm)].map(([, text]) => text!)
}

function stringsInJSON(value: unknown): string[] {
  if (typeof value === 'string') return [value]
  if (value && typeof value === 'object')
    return Object.values(value).flatMap(stringsInJSON)
  return []
}

function formatted(code: string): string {
  return formatTemplate(
    code,
    code.includes('[[') ? { leftDelim: '[[', rightDelim: ']]' } : {},
  )
}

test.each(pages)('every template in %s is formatted', (page) => {
  const templates = templatesIn(
    readFileSync(new URL(page, root), 'utf8'),
  ).filter((code) => !VERBATIM.has(code))
  expect(templates.map(formatted)).toEqual(templates)
})
