---
"@tomehq/core": minor
"@tomehq/theme": minor
"@tomehq/components": minor
"@tomehq/cli": minor
---

`tome build` now writes HTML for every published page and a `404.html` with navigation. Readers can follow links and read tabs, accordion answers, and API details without JavaScript. React adds search, chat, copy buttons, feedback, and interactive API requests when JavaScript loads.

In menus with more than 200 page links, the default sidebar starts with only the current section and its parents open. Without JavaScript, a closed section links to its first page.

Pagefind now indexes the home page. Hidden pages remain available by URL and stay out of search. Tome skips drafts.

When the MDX sandbox is on, Tome also checks code inside exports. It now blocks access to the global names `process`, `global`, and `require`.

Use YAML or JSON frontmatter. Tome rejects JavaScript frontmatter during imports and builds. Remote MDX cannot import files. Remote MDX appears as text in the HTML and can run in the browser. Use trusted sources.

The API reference keeps its footer. Page titles follow navigation, and readers can still see the HTML if a page script fails to load.

If a local component fails to render, Tome warns you and includes the page text. Page titles containing HTML no longer break out of JSON-LD scripts.
