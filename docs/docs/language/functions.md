---
title: Functions
description: Every builtin function, the printf verbs, and how to add your own.
order: 4
---

Call a function by name, with its arguments after it:

```gotmpl
{{ printf "%d items" (len .items) }}
{{ .items | len | printf "%d items" }}
```

## Logic

| Function    | Returns                                   |
| ----------- | ----------------------------------------- |
| `and x y …` | the first false argument, or the last one |
| `or x y …`  | the first true argument, or the last one  |
| `not x`     | whether `x` is false                      |

`and` and `or` stop at the first argument that settles the answer, so
`{{ and .user .user.admin }}` never reads `admin` from a missing user.

## Comparison

| Function   | True when                    |
| ---------- | ---------------------------- |
| `eq x y …` | `x` equals any of the others |
| `ne x y`   | `x` differs from `y`         |
| `lt x y`   | `x < y`                      |
| `le x y`   | `x <= y`                     |
| `gt x y`   | `x > y`                      |
| `ge x y`   | `x >= y`                     |

They compare booleans, numbers and strings, as in Go. Each needs values of one
kind: `{{ eq 1 "a" }}` is an error.

## Values

| Function       | Returns                                               |
| -------------- | ----------------------------------------------------- |
| `len x`        | the length of a string, array, object, `Map` or `Set` |
| `index x k …`  | `x[k]`, then the next key into that, and so on        |
| `slice x i j`  | `x` from `i` up to `j`; `slice x i` runs to the end   |
| `call f args…` | the result of calling the function `f`                |

```gotmpl
{{ index .rows 0 "name" }}
{{ slice .title 0 20 }}
{{ call .format .date }}
```

`call` runs a function you passed as data. A function stored on the data is a
value, not a method, so `{{ .format .date }}` fails; see [Data](../data.md).

## Printing

| Function            | Returns                                                      |
| ------------------- | ------------------------------------------------------------ |
| `print x …`         | its arguments, with a space between two that are not strings |
| `println x …`       | its arguments separated by spaces, then a newline            |
| `printf format x …` | the format with each verb filled in                          |

### printf verbs

`printf` takes Go's verbs:

| Verb                               | Prints                               |
| ---------------------------------- | ------------------------------------ |
| `%v`, `%+v`, `%#v`                 | the value in Go's default format     |
| `%T`                               | Go's name for the value's type       |
| `%s`, `%q`                         | a string, plain or quoted            |
| `%d`, `%b`, `%o`, `%O`, `%x`, `%X` | an integer in base 10, 2, 8 or 16    |
| `%c`, `%U`                         | a character, or its `U+0041` form    |
| `%e`, `%E`, `%f`, `%F`, `%g`, `%G` | a number with a fraction or exponent |
| `%t`                               | a boolean                            |
| `%%`                               | a percent sign                       |

Widths, precisions and the flags `+ - # 0` and space work as in Go:
`{{ printf "%-8s|%6.2f" .name .price }}`.

## Escaping

| Function       | Escapes its arguments for      |
| -------------- | ------------------------------ |
| `html x …`     | HTML text and attribute values |
| `js x …`       | a JavaScript string            |
| `urlquery x …` | a URL query value              |

Each joins its arguments as `print` does, then escapes the result:

```gotmpl
<a href="/search?q={{ urlquery .query }}">{{ html .query }}</a>
```

> [!WARNING]
> Obol has no `html/template`, so nothing escapes unless you call these.

For your own code, `@memomori-app/obol/funcs` exports the same escapers as
`htmlEscape`, `jsEscape` and `urlQueryEscape`.

## Your own functions

Pass `funcs` an object of named functions, then call them in the template like
builtins:

```ts
import { Template } from '@memomori-app/obol'

const page = new Template('page')
  .funcs({
    upper: (text: string) => text.toUpperCase(),
    truncate: (length: number, text: string) =>
      text.length > length ? `${text.slice(0, length)}…` : text,
    join: (separator: string, items: string[]) => items.join(separator),
  })
  .parse(
    '{{ .title | upper }}: {{ .summary | truncate 12 }} ({{ join ", " .tags }})',
  )

page.execute({
  title: 'Release notes',
  summary: 'Obol now reads printf verbs as Go does',
  tags: ['go', 'node'],
})
```

That returns `RELEASE NOTES: Obol now rea… (go, node)`.

A piped value comes last: `{{ .summary | truncate 12 }}` calls
`truncate(12, summary)`. Put the parameter you pipe to at the end, as
`truncate` does.

### Rules

- Add functions before you parse. The parser rejects a name it does not know,
  with `function "upper" not defined`.
- A name must be a valid identifier.
- A function with the name of a builtin replaces it, as in Go.
- Your function gets JavaScript values and returns one value.
- If it throws, the run stops with `error calling upper: …`. The `ExecError`
  holds what it threw as `cause`.

> [!WARNING]
> Obol never awaits a promise. `funcs` refuses an `async` function, and a run
> stops on a function that returns a promise. Fetch what a template needs
> before you run it.
