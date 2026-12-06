---
title: Parse trees
description: Parse a template into a syntax tree, read or change it, and run it.
order: 4
---

```ts
import { parse } from '@memomori-app/obol/parse'
import { Template } from '@memomori-app/obol'

const trees = parse('page', 'Hello {{ .name | printf "%q" }}')

const page = new Template('page')
for (const [name, tree] of trees) page.addParseTree(name, tree)

page.execute({ name: 'Ann' })
```

That returns `Hello "Ann"`. `parse(name, text, options)` is Go's
`parse.Parse`. It returns a `Map` from each template name to its `Tree`, one
per `define` plus the body.

The parser knows the builtins. Name any other function the text calls in
`funcs`; a value of `true` will do, since the parser reads only the keys:

```ts
parse('page', '[[ upper .name ]]', {
  leftDelim: '[[',
  rightDelim: ']]',
  funcs: { upper: true },
})
```

## Read a tree

`tree.root` is a `ListNode`. Each node has a `type`, a `pos` in the text and a
`copy()`. `String(node)` prints it back as template text:

```ts
for (const node of trees.get('page')!.root!.nodes) {
  console.log(node.type, String(node))
}
// text Hello
// action {{.name | printf "%q"}}
```

`@memomori-app/obol/node` exports each node class, from `TextNode` and
`ActionNode` to `IfNode`, `RangeNode` and `TemplateNode`. Their fields match
Go's `text/template/parse`.

`isEmptyTree(node)` tells whether a tree holds only white space and
definitions. `addParseTree` uses it to keep an existing body.

## Change a tree

A template compiles each tree the first time it runs it, and keeps the result.
So change a tree before it runs. To change one that has run, change its
`copy()` and add that with `addParseTree`:

```ts
const tree = page.lookup('page')!.tree!.copy()
tree.root!.nodes.pop()
page.addParseTree('page', tree)
```
