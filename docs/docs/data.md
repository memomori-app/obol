---
title: Data
description: How JavaScript values act as Go's maps, slices, structs and numbers.
---

Go reads data through reflection. Obol maps JavaScript values to the same
roles:

| JavaScript value               | Acts as a Go                            |
| ------------------------------ | --------------------------------------- |
| plain object, `Map`            | map                                     |
| array, typed array             | slice                                   |
| class instance                 | struct, with its methods                |
| `Set`, generator, any iterable | iterator: `range` takes one variable    |
| `null`                         | `nil`                                   |
| `undefined`, a missing key     | no value                                |
| `number`, `bigint`             | `int` if a safe integer, else `float64` |
| `string`, `boolean`            | `string`, `bool`                        |

## Keys and fields

A plain object or `Map` follows [`missingkey`](api/index.md#missingkey):
`{{ .nope }}` prints `<no value>` by default. A class instance is a struct, so a
field it lacks is an error under every option.

Only a plain object's own properties count, and `constructor` and
`__proto__` give no value, so a template cannot read the prototype.

## Methods

A method is a function on the prototype. `{{ .user.greet "Hi" }}` calls it with
`this` bound and `"Hi"` as its argument:

```ts
class User {
  name: string
  constructor(name: string) {
    this.name = name
  }
  greet(word: string) {
    return `${word}, ${this.name}`
  }
}

new Template('t').parse('{{ .greet "Hi" }}').execute(new User('Ann'))
```

That returns `Hi, Ann`.

A function stored in a property is a value, as in Go. `{{ .fn 1 }}` fails with
`fn is not a method but has arguments`; run it with `{{ call .fn 1 }}`.

A class field set to an arrow function, such as `greet = () => …`, is a
property too, so it needs `call`. Write it as a method to call it as one.

A method or function that throws stops the run with
`error calling name: message`. Obol does not await a promise: it stops when a
function returns one or a template prints one.

## Printing

Values print as Go prints them:

| Value                   | Prints          |
| ----------------------- | --------------- |
| `[1, 'x', null]`        | `[1 x <nil>]`   |
| `{ a: 1, b: 'x' }`      | `map[a:1 b:x]`  |
| `null`, a missing value | `<no value>`    |
| `new User('Ann')`       | `{Ann}`         |
| `1e6`                   | `1000000`       |
| `1234567.5`             | `1.2345675e+06` |

A class instance whose class has a `toString`, such as a `Date` or `URL`,
prints through it, as a Go `Stringer` does. A plain object prints as a map,
even with a `toString` key.

> [!WARNING]
> A `Date` prints in the machine's time zone. When the output must match on
> every host, pass a string or call a method, as in `{{ .when.toISOString }}`.

Use `printf` for any other format.
