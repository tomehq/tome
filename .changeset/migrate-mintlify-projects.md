---
"@tomehq/core": patch
"@tomehq/cli": patch
---

Import Mintlify pages, navigation, local snippets and assets from `docs.json` or `mint.json`. Tome skips files excluded by `.mintignore` and hides unlisted pages from search unless the site uses `seo.indexing: all`. It inserts snippet content at `{children}` and converts code titles, highlights and line numbers. Code groups show each title once in its tab. GitBook and Mintlify imports convert exact redirects and warn about wildcard rules.

Tome skips restricted Mintlify pages, snippets, Visibility blocks and OpenAPI documents. It lists access warnings in full. Check dashboard sign-in settings before publishing. Tome keeps language and version home pages searchable, expands nested snippet imports and warns about unusual static files.

All four importers use the site name in the home page title and check for existing files before writing. Dry runs perform the same checks. Tome groups other warnings by kind and shows the most common details, their counts and up to three affected files. Add `--verbose` to see each warning.
