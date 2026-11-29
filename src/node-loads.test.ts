import { execFileSync } from 'node:child_process'
import { expect, test } from 'vitest'

test('plain Node runs the sources without a build step', () => {
  const script = `
    const { Template } = await import('./src/template.ts')
    const { parseFiles } = await import('./src/files.ts')
    await import('./src/errors.ts')
    await import('./src/funcs.ts')
    await import('./src/parse.ts')
    if (typeof parseFiles !== 'function') throw new Error('no parseFiles')
    process.stdout.write(new Template('t').parse('{{.n | printf "%03d"}}').execute({ n: 7 }))
  `
  const out = execFileSync(
    process.execPath,
    ['--input-type=module', '-e', script],
    { cwd: new URL('..', import.meta.url), encoding: 'utf8' },
  )
  expect(out).toBe('007')
})
