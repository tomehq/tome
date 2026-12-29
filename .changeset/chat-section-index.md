---
"@tomehq/core": minor
"@tomehq/theme": minor
"@tomehq/cli": patch
---

Readers can open **Ask AI**, follow citations to the relevant sections, and ask follow-up questions. With `search.ai` enabled, readers choose **Ask AI** below keyword results. Typing no longer triggers a provider request.

On public Tome Cloud sites, you can offer chat without a provider key. Set `ai.enabled` to `true`. Run `tome build` and then `tome deploy`. Cloud includes 500 answers a month and Team includes 2,000 across your sites. Chat pauses at the limit. Open **AI chat** in your project dashboard to check usage, see which questions went unanswered and delete the question log. The log shows the last 90 days of questions. A daily job deletes expired entries. Partial answers count toward the limit once the reader receives text.

Tome Cloud serves docs from the root of their address. For production and preview deployments, remove `basePath` or set it to `"/"` before building.

For local development and self-hosting, keep your provider key in the server environment. `tome dev` now handles questions on the server. Builds write public sections to `_tome/chat-index.json`. On your own server, serve `<basePath>/_tome/chat` with `createChatHandler` from `@tomehq/core/chat-handler`. Static sites keep keyword search.

If you import `AiChat` from `@tomehq/theme`, update its props. Pass `endpoint`, `request`, `mobile`, `onNavigate`, `onSearch`, and `onClose`. Set `request` to `null` to close the window, `{}` to open it, or `{ question: "How do I install it?" }` to open it and ask a question.
