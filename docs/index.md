---
title: Obol
nav: Overview
template: top
start: docs/install
description: Go's text/template for Node.js, tested against Go's output.
---

Obol is Go's [`text/template`](https://pkg.go.dev/text/template) for Node.js.
It ports Go's lexer, parser and executor, so a template that runs in Go runs
here and prints the same text.

```ts
import { Template } from '@memomori-app/obol'

const page = new Template('page').parse(`
{{- define "item" }}<li>{{ .name }}{{ if .done }} ✓{{ end }}</li>{{ end -}}
<h1>{{ printf "%s (%d)" .title (len .items) | html }}</h1>
<ul>{{ range .items }}{{ template "item" . }}{{ else }}<li>Nothing yet</li>{{ end }}</ul>
`)

page.execute({
  title: 'Groceries',
  items: [
    { name: 'Rice', done: true },
    { name: 'Tea', done: false },
  ],
})
```

```text
<h1>Groceries (2)</h1>
<ul><li>Rice ✓</li><li>Tea</li></ul>
```

## What it covers

- actions, pipelines, variables, comments and trim markers
- `if`, `with`, `range`, `break` and `continue`, each with `else`
- `define`, `block` and `template`, and sets of associated templates
- every builtin function, `printf` verbs included
- custom delimiters and `missingkey` options
- `parseFiles` and `parseGlob`
- Go's error messages, with line and column
- a [formatter](docs/tools/format.md) and a [highlighter](docs/tools/highlight.md)
  that read source with the same lexer

It has no dependencies and runs on Node 22.18 or later.

## Why

A Go service and a JavaScript tool can share templates: a site generator, an
email preview, an editor that renders what the server will. Tests compare
Obol with Go on about 800 templates; see [Conformance](docs/conformance.md).

JavaScript forces a few [differences](docs/differences.md), such as one number
type.

## Related projects

Obol came out of [MemoMori](https://memomori.app), a Markdown notes app.

[Charon](https://charon.memomori.app), the Markdown renderer behind MemoMori,
uses Obol to highlight `go-template` code, and
[Elysium](https://elysium.memomori.app), which builds docs sites from
Markdown, uses it to fill page templates. This site is built with Elysium.

## License

MIT.
