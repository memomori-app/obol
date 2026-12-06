---
title: Conformance
description: How tests check Obol against the output of real Go.
---

`conformance/cases.json` in the package holds about 800 templates.
`pnpm conformance` runs each through Go's `text/template` and records the
output, or the error, in `golden.json`.

The test suite then runs each case through Obol and compares:

- Output must match byte for byte.
- A parse error must match Go's message exactly.
- An execution error must fail at the same line, column and node.

The cases avoid the [differences](differences.md), which have tests of their
own.

## Add a case

The file holds one shared `data` object and a list of `cases`. Each case needs
a `template` and may set the rest:

```json
{
  "template": "{{ range $i, $u := .users }}{{ $i }}:{{ $u.name | upper }} {{ end }}",
  "data": { "users": [{ "name": "Ada" }, { "name": "Bob" }] },
  "options": ["missingkey=error"],
  "delims": ["{{", "}}"],
  "templates": { "row": "<li>{{ . }}</li>" }
}
```

| Key         | Sets                                    |
| ----------- | --------------------------------------- |
| `template`  | the body of the template under test     |
| `data`      | the data, in place of the shared object |
| `options`   | options passed to `option`              |
| `delims`    | the delimiters                          |
| `templates` | other templates in the set, by name     |

Both sides add the same functions: `upper`, `add`, `repeat`, `list` and
`fail`, which throws its argument.

Then record Go's answer and run the tests:

```sh
pnpm conformance
pnpm test
```

Recording needs Go 1.26 or later. The tests need only Node, and one fails
when `golden.json` no longer matches `cases.json`.
