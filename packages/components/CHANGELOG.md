# Changelog

## 0.11.0

### Minor Changes

- 852cab7: Open the API reference from navigation or its own URL. Try requests using the servers, examples, authentication options and content types from your OpenAPI spec. Copy matching code samples with credential placeholders, cancel requests and inspect responses. Playground requests no longer follow redirects or send cookies, including same-site cookies.
- 924dde5: MDX pages now show the same syntax colors, titles, line numbers, highlights, and TypeScript hints as Markdown pages. In `.mdx` files, wrap code blocks in `<CodeGroup>` to show them in tabs labeled by title or language.

  Tome recognizes bundled Shiki languages regardless of case and keeps formatting for unknown languages. Code blocks preserve indentation and accept line ranges such as `js{1,3}`. If Twoslash fails, Tome warns you and renders the block without type hints.

  Mermaid diagrams and KaTeX formulas now appear when you open a tab, accordion, or code group in MDX. If a diagram fails to render, Tome shows its source. Code blocks marked `ansi` keep their terminal colors.

- 6f0f72b: `tome build` now writes HTML for every published page and a `404.html` with navigation. Readers can follow links and read tabs, accordion answers, and API details without JavaScript. React adds search, chat, copy buttons, feedback, and interactive API requests when JavaScript loads.

  In menus with more than 200 page links, the default sidebar starts with only the current section and its parents open. Without JavaScript, a closed section links to its first page.

  Pagefind now indexes the home page. Hidden pages remain available by URL and stay out of search. Tome skips drafts.

  When the MDX sandbox is on, Tome also checks code inside exports. It now blocks access to the global names `process`, `global`, and `require`.

  Use YAML or JSON frontmatter. Tome rejects JavaScript frontmatter during imports and builds. Remote MDX cannot import files. Remote MDX appears as text in the HTML and can run in the browser. Use trusted sources.

  The API reference keeps its footer. Page titles follow navigation, and readers can still see the HTML if a page script fails to load.

  If a local component fails to render, Tome warns you and includes the page text. Page titles containing HTML no longer break out of JSON-LD scripts.

## 0.10.0

## 0.9.2
