# obol

Go's [`text/template`](https://pkg.go.dev/text/template) for Node.js.

obol ports Go's lexer, parser and executor, so a template that runs in Go
runs here and prints the same text. Tests compare it with Go on about 800
templates. It has no dependencies.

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

Read the docs at https://obol.memomori.app for the
[API](https://obol.memomori.app/api), how
[JavaScript values act as Go data](https://obol.memomori.app/data), the
[formatter](https://obol.memomori.app/tools/format) and
[highlighter](https://obol.memomori.app/tools/highlight), and the
[differences from Go](https://obol.memomori.app/differences).

## License

MIT
