# Changelog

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
