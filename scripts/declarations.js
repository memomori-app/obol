import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const dist = new URL('../dist/', import.meta.url).pathname
for (const name of readdirSync(dist, { recursive: true, encoding: 'utf8' })) {
  if (!name.endsWith('.d.ts')) continue
  const file = join(dist, name)
  writeFileSync(
    file,
    readFileSync(file, 'utf8').replace(
      /((?:from|import)\s*\(?\s*['"]\.\.?\/[^'"]+)\.ts(['"])/g,
      '$1.js$2',
    ),
  )
}
