---
"@tomehq/core": minor
"@tomehq/components": minor
"@tomehq/theme": minor
---

MDX pages now show the same syntax colors, titles, line numbers, highlights, and TypeScript hints as Markdown pages. In `.mdx` files, wrap code blocks in `<CodeGroup>` to show them in tabs labeled by title or language.

Tome recognizes bundled Shiki languages regardless of case and keeps formatting for unknown languages. Code blocks preserve indentation and accept line ranges such as `js{1,3}`. If Twoslash fails, Tome warns you and renders the block without type hints.

Mermaid diagrams and KaTeX formulas now appear when you open a tab, accordion, or code group in MDX. If a diagram fails to render, Tome shows its source. Code blocks marked `ansi` keep their terminal colors.
