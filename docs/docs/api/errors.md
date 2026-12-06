---
title: Errors
description: What Obol throws, and what the messages say.
order: 3
---

```ts
import { ExecError, ParseError, TemplateError } from '@memomori-app/obol'
```

| Class           | Thrown when                                                         |
| --------------- | ------------------------------------------------------------------- |
| `ParseError`    | `parse` meets bad syntax or an unknown function                     |
| `ExecError`     | `execute` fails, or a function you added throws                     |
| `TemplateError` | the base of both, and thrown alone for misuse, such as a bad option |

Messages match Go's, with the template name, line and column:

```text
template: page:3: function "upcase" not defined
template: page:3:9: executing "page" at <.user.email>: map has no entry for key "email"
```

Each error also carries the parts of its message as fields, so a tool can
point at the text without parsing the message:

| Field               | On           | Holds                                                        |
| ------------------- | ------------ | ------------------------------------------------------------ |
| `templateName`      | both         | the template whose text failed to parse, or that was running |
| `line`              | both         | the line, from 1                                             |
| `column`            | `ExecError`  | the column, from 0                                           |
| `context`           | `ExecError`  | the failing node as template text, such as `.user.email`     |
| `undefinedFunction` | `ParseError` | the name, when the text calls a function no one added        |
| `cause`             | `ExecError`  | what a function you added threw                              |

An `ExecError` from a run that never reached a node, such as an empty
template, has no `line`, `column` or `context`.

An error inside a `{{ define }}` gives the line and column in the text that
defined it, and `templateName` names the defined template.
`page.lookup(error.templateName).tree.parseName` names that text.

```ts
try {
  page.execute(data)
} catch (error) {
  if (error instanceof ExecError && error.cause) report(error.cause)
  throw error
}
```

## What fails

Parsing fails on:

- an unclosed action, string or comment
- an `{{ end }}`, `{{ else }}`, `{{ break }}` or `{{ continue }}` out of place
- an undefined variable or function

A run fails on:

- a call to a template no one defined
- a field a class instance lacks, or a key on `null`
- `index` or `slice` out of range
- a builtin given the wrong number or kind of arguments
- a missing key, under `missingkey=error`
- templates nested over 250 calls deep

`execute` returns all or nothing: a failed run drops what it printed.
