---
"@tomehq/core": patch
---

Tome finds your pages with Node's own file search instead of the `glob` package, which had known security issues. A comment in a page's frontmatter no longer becomes its title in the menu.
