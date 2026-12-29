# Changelog

## 0.10.0

### Minor Changes

- 017474f: Readers can open **Ask AI**, follow citations to the relevant sections, and ask follow-up questions. With `search.ai` enabled, readers choose **Ask AI** below keyword results. Typing no longer triggers a provider request.

  On public Tome Cloud sites, you can offer chat without a provider key. Set `ai.enabled` to `true`. Run `tome build` and then `tome deploy`. Cloud includes 500 answers a month and Team includes 2,000 across your sites. Chat pauses at the limit. Open **AI chat** in your project dashboard to check usage, see which questions went unanswered and delete the question log. The log shows the last 90 days of questions. A daily job deletes expired entries. Partial answers count toward the limit once the reader receives text.

  Tome Cloud serves docs from the root of their address. For production and preview deployments, remove `basePath` or set it to `"/"` before building.

  To try chat locally, run `tome dev`. To host it yourself, run `tome chat:setup <host>` for Vercel, Netlify, Cloudflare Workers or Node. Follow the setup instructions to install the matching version of `@tomehq/core`. Choose the provider and model in your site config and set `TOME_AI_KEY` on the server. The server searches public sections in `_tome/chat-index.json` and streams answers to the browser. Static sites keep keyword search.

  If you import `AiChat` from `@tomehq/theme`, update its props. Pass `endpoint`, `request`, `mobile`, `onNavigate`, `onSearch`, and `onClose`. Set `request` to `null` to close the window, `{}` to open it, or `{ question: "How do I install it?" }` to open it and ask a question.

- 1017aa0: Connect MCP clients to public Tome Cloud sites at `/mcp`, or serve your own docs with `createMcpHandler`. Both HTTP and `tome mcp` now search sections, read Markdown by URL or path, and list pages in groups of 50. Use `mcp.enabled` to turn off manifest generation. The unused `mcp.server` option has been removed.
- 6976432: Copy a page as Markdown, view its Markdown file, or open its URL in ChatGPT or Claude. Set `pageMenu: false` to hide these actions. Downloads for both Markdown and MDX pages start with the title and optional description.

  Below 960 pixels, chat and built-in search open full screen. The sidebar menu includes top navigation, social links, versions, and languages. Switching versions or languages keeps readers on the same page when available.

  Use `logo` for one image or separate light and dark images. Tome supports data URLs and protocol-relative URLs for logos and favicons. It shows the configured favicon on nested pages and supports built-in sidebar icons.

### Patch Changes

- 17664c2: Include analytics and plugin head tags on nested pages. Count in-app page visits and send page views to the selected Plausible or PostHog provider. On Cloud and Team sites, the built-in dashboard now shows searches without results and reader ratings with their date, page and optional comment.

  The feedback widget remembers ratings in the browser. If readers leave before submitting a comment, it tries to send just the rating.

  To turn off Tome analytics, set `analytics: false` in `tome.config.js`, rebuild and deploy. Tome Cloud deletes events after 12 months. Deleting a project also deletes its analytics events.

- 5a0a2c2: The CLI retries interrupted file uploads up to three times and sends the correct file paths from Windows.

  If a reader has an old tab open after a deployment and the next page’s code no longer loads, Tome opens that page in a fresh browser request. It tries once to avoid a reload loop.

## 0.9.2
