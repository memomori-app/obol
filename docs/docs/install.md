---
title: Install
description: Add Obol to a project and run a first template.
---

```sh
npm install @memomori-app/obol
```

Obol needs Node 22.18 or later. It ships as ES modules with types, and has no
dependencies.

## Imports

The root path holds the template class and its errors:

```ts
import {
  Template,
  TemplateError,
  ParseError,
  ExecError,
} from '@memomori-app/obol'
```

Every other module has its own path, such as `@memomori-app/obol/files`. See
[Modules](modules.md).

## First template

```ts
import { Template } from '@memomori-app/obol'

const hello = new Template('hello').parse('Hello, {{ .name }}!')

hello.execute({ name: 'Ann' })
```

That returns `Hello, Ann!`. Parse once and execute many times: a parsed
template holds no state between runs.

A key the data lacks prints `<no value>`, as in Go. To fail on a misspelled
key, set [`missingkey=error`](template.md#missingkey):

```ts
new Template('hello').option('missingkey=error').parse('Hello, {{ .nmae }}!')
```
