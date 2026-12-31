# Changelog

## 0.11.2

### Patch Changes

- d71a0d7: The starter tutorial now explains how to choose a unique address on Tome Cloud.
- Updated dependencies [595f24d]
  - @tomehq/core@0.11.2

## 0.11.1

### Patch Changes

- Updated dependencies [77985ff]
- Updated dependencies [eb8b965]
- Updated dependencies [c9a863c]
- Updated dependencies [eea744c]
- Updated dependencies [a1edd99]
  - @tomehq/core@0.11.1

## 0.11.0

### Minor Changes

- 6f0f72b: `tome build` now writes HTML for every published page and a `404.html` with navigation. Readers can follow links and read tabs, accordion answers, and API details without JavaScript. React adds search, chat, copy buttons, feedback, and interactive API requests when JavaScript loads.

  In menus with more than 200 page links, the default sidebar starts with only the current section and its parents open. Without JavaScript, a closed section links to its first page.

  Pagefind now indexes the home page. Hidden pages remain available by URL and stay out of search. Tome skips drafts.

  When the MDX sandbox is on, Tome also checks code inside exports. It now blocks access to the global names `process`, `global`, and `require`.

  Use YAML or JSON frontmatter. Tome rejects JavaScript frontmatter during imports and builds. Remote MDX cannot import files. Remote MDX appears as text in the HTML and can run in the browser. Use trusted sources.

  The API reference keeps its footer. Page titles follow navigation, and readers can still see the HTML if a page script fails to load.

  If a local component fails to render, Tome warns you and includes the page text. Page titles containing HTML no longer break out of JSON-LD scripts.

### Patch Changes

- 56100e9: Import Mintlify pages, navigation, local snippets and assets from `docs.json` or `mint.json`. Tome skips files excluded by `.mintignore` and hides unlisted pages from search unless the site uses `seo.indexing: all`. It inserts snippet content at `{children}` and converts code titles, highlights and line numbers. Code groups show each title once in its tab. GitBook and Mintlify imports convert exact redirects and warn about wildcard rules.

  Tome skips restricted Mintlify pages, snippets, Visibility blocks and OpenAPI documents. It lists access warnings in full. Check dashboard sign-in settings before publishing. Tome keeps language and version home pages searchable, expands nested snippet imports and warns about unusual static files.

  All four importers use the site name in the home page title and check for existing files before writing. Dry runs perform the same checks. Tome groups other warnings by kind and shows the most common details, their counts and up to three affected files. Add `--verbose` to see each warning.

- Updated dependencies [852cab7]
- Updated dependencies [924dde5]
- Updated dependencies [56100e9]
- Updated dependencies [6f0f72b]
  - @tomehq/core@0.11.0

## 0.10.0

### Minor Changes

- 017474f: Readers can open **Ask AI**, follow citations to the relevant sections, and ask follow-up questions. With `search.ai` enabled, readers choose **Ask AI** below keyword results. Typing no longer triggers a provider request.

  On public Tome Cloud sites, you can offer chat without a provider key. Set `ai.enabled` to `true`. Run `tome build` and then `tome deploy`. Cloud includes 500 answers a month and Team includes 2,000 across your sites. Chat pauses at the limit. Open **AI chat** in your project dashboard to check usage, see which questions went unanswered and delete the question log. The log shows the last 90 days of questions. A daily job deletes expired entries. Partial answers count toward the limit once the reader receives text.

  Tome Cloud serves docs from the root of their address. For production and preview deployments, remove `basePath` or set it to `"/"` before building.

  To try chat locally, run `tome dev`. To host it yourself, run `tome chat:setup <host>` for Vercel, Netlify, Cloudflare Workers or Node. Follow the setup instructions to install the matching version of `@tomehq/core`. Choose the provider and model in your site config and set `TOME_AI_KEY` on the server. The server searches public sections in `_tome/chat-index.json` and streams answers to the browser. Static sites keep keyword search.

  If you import `AiChat` from `@tomehq/theme`, update its props. Pass `endpoint`, `request`, `mobile`, `onNavigate`, `onSearch`, and `onClose`. Set `request` to `null` to close the window, `{}` to open it, or `{ question: "How do I install it?" }` to open it and ask a question.

### Patch Changes

- 1017aa0: Connect MCP clients to public Tome Cloud sites at `/mcp`, or serve your own docs with `createMcpHandler`. Both HTTP and `tome mcp` now search sections, read Markdown by URL or path, and list pages in groups of 50. Use `mcp.enabled` to turn off manifest generation. The unused `mcp.server` option has been removed.
- 5a0a2c2: The CLI retries interrupted file uploads up to three times and sends the correct file paths from Windows.

  If a reader has an old tab open after a deployment and the next page’s code no longer loads, Tome opens that page in a fresh browser request. It tries once to avoid a reload loop.

- Updated dependencies [017474f]
- Updated dependencies [17664c2]
- Updated dependencies [1017aa0]
- Updated dependencies [6976432]
- Updated dependencies [5a0a2c2]
  - @tomehq/core@0.10.0

## 0.9.2

### Patch Changes

- 157b756: Fix the GitHub Actions workflow that `tome init` and `npm create tome` add to new projects. The old workflow used pnpm without a version, so it stopped before it could build or deploy.

  Updating Tome does not change the workflow in an existing project. To fix it, open `.github/workflows/deploy.yml` and remove `pnpm/action-setup`. Set `node-version: "^22.22.2"` and `cache: npm` in `actions/setup-node`. Replace the pnpm commands with `npm ci` and `npm run build`. Run `npm install` locally and commit `package-lock.json`.

  - @tomehq/core@0.9.2
