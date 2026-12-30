---
title: Code Blocks
description: Advanced code block features — syntax highlighting, line numbers, titles, line highlighting, and TypeScript hover types with Twoslash.
icon: code
---

Tome uses [Shiki](https://shiki.style) for syntax highlighting. All standard fenced code blocks work out of the box with no configuration. This guide covers the additional features available on top of basic highlighting.

## Syntax highlighting

Use a language identifier after the opening fence:

```javascript
const greeting = "hello";
console.log(greeting);
```

Tome loads [Shiki’s 200+ languages](https://shiki.style/languages) as needed. Language names are case-insensitive, so `JSON` and `json` work the same way. If Tome doesn’t recognize a language, it displays plain text and keeps the title, line numbers, and highlights.

## Code block titles

Add a `title` attribute to show a filename or label above the code block:

```javascript title="tome.config.js"
export default {
  name: "My Docs",
};
```

The title renders as a label bar above the code, styled to match your theme.

## CodeGroup

In `.mdx` files only, wrap code blocks in `<CodeGroup>` to show one tab per block. Each tab uses the block’s title or, if you omit the title, its language.

````mdx
<CodeGroup>

```bash title="npm"
npm install @tomehq/cli
```

```bash title="pnpm"
pnpm add @tomehq/cli
```

</CodeGroup>
````

## Line highlighting

Highlight specific lines using curly braces after the language:

```javascript {2,4}
const a = 1;
const b = 2; // highlighted
const c = 3;
const d = 4; // highlighted
```

Use ranges for consecutive lines:

```javascript {1,3-5}
import { config } from "./config";  // highlighted

export function init() {   // highlighted
  config.load();            // highlighted
  config.validate();        // highlighted
}
```

Highlighted lines receive a subtle background color that works in both light and dark mode.

## Line numbers

Show line numbers in the gutter with `showLineNumbers`:

```typescript showLineNumbers
interface User {
  id: string;
  name: string;
  email: string;
}
```

You can also use `lineNumbers` as an alias.

## Combining features

All meta attributes can be combined on a single code fence:

```typescript title="types.ts" showLineNumbers {3-4}
interface Config {
  name: string;
  theme: ThemeOptions;   // highlighted
  plugins: Plugin[];     // highlighted
}
```

## Twoslash (TypeScript hover types)

Twoslash renders TypeScript type information inline — the same hover popups you see in VS Code, but rendered statically in your docs. This is powerful for documenting TypeScript APIs where seeing inferred types matters.

````markdown
```ts twoslash
const user = {
  name: "Alice",
  age: 30,
};

user.name;
//   ^?
```
````

The `^?` marker tells Twoslash to show the inferred type at that position. In the rendered output, hovering over `user.name` displays `(property) name: string`.

### Setup

Twoslash requires an optional peer dependency:

```bash
npm install @shikijs/twoslash
```

If the package is missing or Twoslash reports an unexpected error, Tome warns you and continues the build. The code keeps its syntax colors and formatting without the type hints.

### Twoslash features

| Syntax | Effect |
|--------|--------|
| `//  ^?` | Show type at cursor position |
| `// @errors: 2304` | Expect and display a TypeScript error |
| `// @noErrors` | Suppress all TypeScript errors |
| `// ---cut---` | Hide code above this line (setup code) |

Example with hidden setup code:

````markdown
```ts twoslash
interface User {
  id: string;
  name: string;
}
// ---cut---
function greet(user: User) {
  return `Hello, ${user.name}`;
}
//              ^?
```
````

Only the code below `---cut---` is shown in the rendered output, but the `User` type is still available for inference.

## Copy button

Every code block includes a copy-to-clipboard button in the top-right corner. This is automatic — no configuration or markup needed.

## Diff highlighting

Show added and removed lines in code blocks using inline markers:

```javascript
const config = {
  name: "My Docs",    // [!code --]
  name: "Acme Docs",  // [!code ++]
};
```

Lines marked with `// [!code --]` are styled with a red background, and `// [!code ++]` with a green background. The markers are stripped from the rendered output.
