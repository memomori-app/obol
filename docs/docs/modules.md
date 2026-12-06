---
title: Modules
description: Every import path in the package and what it holds.
---

`@memomori-app/obol` holds `Template`, `TemplateError`, `ParseError` and
`ExecError`, and the types `FuncMap`, `TemplateFunc`, `Option` and
`MissingKey`. Import everything else by its own path, such as
`@memomori-app/obol/files`.

| Path        | Holds                                                        |
| ----------- | ------------------------------------------------------------ |
| `files`     | [`parseFiles` and `parseGlob`](files.md) (Node)              |
| `funcs`     | `isTrue`, `htmlEscape`, `jsEscape` and `urlQueryEscape`      |
| `format`    | [`formatTemplate`](format.md)                                |
| `highlight` | [`highlightTemplate`](highlight.md)                          |
| `parse`     | [`parse`, `Tree` and `isEmptyTree`](parse.md)                |
| `node`      | the syntax tree node classes, from `TextNode` to `RangeNode` |

`files` reads from disk with `node:fs`. Every other module runs in a browser or
a worker too.
