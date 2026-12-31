# Changelog

## 0.11.2

### Patch Changes

- 28bd1ea: Chat now lists sources in numerical order below each answer.
- Updated dependencies [595f24d]
  - @tomehq/core@0.11.2
  - @tomehq/components@0.11.2

## 0.11.1

### Patch Changes

- eb8b965: Search now has a close button, keeps keyboard focus inside the window, and announces results to screen readers. On phones, results stay within reach when the keyboard opens.

  You can keep reading the current page while the next one loads. If an article or chat fails to open, you can still navigate the site and try again.

  Tome now labels Docusaurus danger warnings as DANGER, including on sites imported with earlier versions.

- 7b6cd8f: Docs now show the right logo for the reader’s theme as soon as the page loads. Feedback buttons and file trees use line icons that match the text color.
- eea744c: Make documentation and the editor easier to use on phones. Cards fit narrow screens, wide diagrams scroll, and controls stay clear of screen cutouts. Readers can use the keyboard to switch tabs and zoom images. The editor now asks for an image description. Links in running text are underlined. Extra `#` headings in a Markdown page, which used to be hidden, now show as sections.
- a1edd99: Improve text contrast in light and dark modes and make selected text easier to see in the editor. Tome remembers the reader’s theme choice, loads the fonts used by the site, and applies the configured corner radius.

  Custom sidebars now open on phones. Turning off Tome branding also hides the version. Links that open another window or download a file keep their browser behavior.

  Docs components now accept HTML attributes and styles. Tabs can start on a chosen label and accordions can start open. Cards skip unknown icon names, and package manager tabs show the right commands for common npm examples.

- Updated dependencies [77985ff]
- Updated dependencies [eb8b965]
- Updated dependencies [c9a863c]
- Updated dependencies [7b6cd8f]
- Updated dependencies [eea744c]
- Updated dependencies [a1edd99]
  - @tomehq/core@0.11.1
  - @tomehq/components@0.11.1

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

### Patch Changes

- Updated dependencies [852cab7]
- Updated dependencies [924dde5]
- Updated dependencies [56100e9]
- Updated dependencies [6f0f72b]
  - @tomehq/core@0.11.0
  - @tomehq/components@0.11.0

## 0.10.0

### Minor Changes

- 017474f: Readers can open **Ask AI**, follow citations to the relevant sections, and ask follow-up questions. With `search.ai` enabled, readers choose **Ask AI** below keyword results. Typing no longer triggers a provider request.

  On public Tome Cloud sites, you can offer chat without a provider key. Set `ai.enabled` to `true`. Run `tome build` and then `tome deploy`. Cloud includes 500 answers a month and Team includes 2,000 across your sites. Chat pauses at the limit. Open **AI chat** in your project dashboard to check usage, see which questions went unanswered and delete the question log. The log shows the last 90 days of questions. A daily job deletes expired entries. Partial answers count toward the limit once the reader receives text.

  Tome Cloud serves docs from the root of their address. For production and preview deployments, remove `basePath` or set it to `"/"` before building.

  To try chat locally, run `tome dev`. To host it yourself, run `tome chat:setup <host>` for Vercel, Netlify, Cloudflare Workers or Node. Follow the setup instructions to install the matching version of `@tomehq/core`. Choose the provider and model in your site config and set `TOME_AI_KEY` on the server. The server searches public sections in `_tome/chat-index.json` and streams answers to the browser. Static sites keep keyword search.

  If you import `AiChat` from `@tomehq/theme`, update its props. Pass `endpoint`, `request`, `mobile`, `onNavigate`, `onSearch`, and `onClose`. Set `request` to `null` to close the window, `{}` to open it, or `{ question: "How do I install it?" }` to open it and ask a question.

- 6976432: Copy a page as Markdown, view its Markdown file, or open its URL in ChatGPT or Claude. Set `pageMenu: false` to hide these actions. Downloads for both Markdown and MDX pages start with the title and optional description.

  Below 960 pixels, chat and built-in search open full screen. The sidebar menu includes top navigation, social links, versions, and languages. Switching versions or languages keeps readers on the same page when available.

  Use `logo` for one image or separate light and dark images. Tome supports data URLs and protocol-relative URLs for logos and favicons. It shows the configured favicon on nested pages and supports built-in sidebar icons.

### Patch Changes

- 17664c2: Include analytics and plugin head tags on nested pages. Count in-app page visits and send page views to the selected Plausible or PostHog provider. On Cloud and Team sites, the built-in dashboard now shows searches without results and reader ratings with their date, page and optional comment.

  The feedback widget remembers ratings in the browser. If readers leave before submitting a comment, it tries to send just the rating.

  To turn off Tome analytics, set `analytics: false` in `tome.config.js`, rebuild and deploy. Tome Cloud deletes events after 12 months. Deleting a project also deletes its analytics events.

- 5a0a2c2: The CLI retries interrupted file uploads up to three times and sends the correct file paths from Windows.

  If a reader has an old tab open after a deployment and the next page’s code no longer loads, Tome opens that page in a fresh browser request. It tries once to avoid a reload loop.

- Updated dependencies [017474f]
- Updated dependencies [17664c2]
- Updated dependencies [1017aa0]
- Updated dependencies [6976432]
- Updated dependencies [5a0a2c2]
  - @tomehq/core@0.10.0
  - @tomehq/components@0.10.0

## 0.9.2

### Patch Changes

- @tomehq/core@0.9.2
- @tomehq/components@0.9.2
