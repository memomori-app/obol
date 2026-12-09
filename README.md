# Obol

[Go templates](https://pkg.go.dev/text/template) in JavaScript, with the same output as Go.

[![npm](https://img.shields.io/npm/v/@memomori-app/obol)](https://www.npmjs.com/package/@memomori-app/obol)
[![license](https://img.shields.io/npm/l/@memomori-app/obol)](LICENSE)

Obol ports Go's lexer, parser and executor, so a template that runs in Go
runs here and prints the same text. It has no dependencies.

```sh
npm install @memomori-app/obol
```

```ts
import { Template } from '@memomori-app/obol'

new Template('hello').parse('Hello, {{ .name }}!').execute({ name: 'Ann' })
// Hello, Ann!
```

**Read the docs at [obol.memomori.app](https://obol.memomori.app).**

## Develop

```sh
pnpm install
pnpm verify
```

The docs live in [`docs/`](docs).
[Conformance](https://obol.memomori.app/docs/conformance) explains how tests
compare Obol with Go.

## License

[MIT](LICENSE)
