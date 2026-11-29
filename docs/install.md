---
title: Install
description: Add obol to a project and find each module's import path.
---

```sh
npm install @memomori-app/obol
```

obol needs Node 22.18 or later. It ships as ES modules with types, and has no
dependencies.

## Imports

| Import                     | Holds                                                  |
| -------------------------- | ------------------------------------------------------ |
| `@memomori-app/obol`       | `Template`, `TemplateError`, `ParseError`, `ExecError` |
| `@memomori-app/obol/files` | `parseFiles`, `parseGlob`                              |
| `@memomori-app/obol/funcs` | `isTrue`, `htmlEscape`, `jsEscape`, `urlQueryEscape`   |
| `@memomori-app/obol/parse` | `parse`, `Tree`, `isEmptyTree`                         |
| `@memomori-app/obol/node`  | the syntax tree node classes                           |

The main import also holds the types `FuncMap`, `TemplateFunc`, `Option` and
`MissingKey`.

`@memomori-app/obol/files` reads from disk with `node:fs`. Every other module runs
in a browser or a worker too.

## First template

```ts
import { Template } from '@memomori-app/obol'

const hello = new Template('hello').parse('Hello, {{ .name }}!')

hello.execute({ name: 'Ann' })
```

That returns `Hello, Ann!`. Parse once and execute many times: a parsed
template holds no state between runs.

A key the data lacks prints `<no value>`, as in Go. To fail on a misspelled
key, set [`missingkey=error`](api/index.md#missingkey):

```ts
new Template('hello').option('missingkey=error').parse('Hello, {{ .nmae }}!')
```
