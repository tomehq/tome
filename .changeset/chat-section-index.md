---
"@tomehq/core": minor
"@tomehq/theme": minor
---

Readers can open **Ask AI**, follow citations to the relevant sections, and ask follow-up questions. With `search.ai` enabled, readers choose **Ask AI** below keyword results. Typing no longer triggers a provider request.

On Tome Cloud, set `ai.enabled` to `true` and deploy a public site to offer chat without a provider key. Cloud includes 500 answers a month and Team includes 2,000 across your sites. Chat pauses at the limit. Open **AI chat** in your project dashboard to check usage, see which questions went unanswered and delete the question log. Tome keeps questions for 90 days.

For local development and self-hosting, keep your provider key in the server environment. `tome dev` now handles questions on the server. Builds write public sections to `_tome/chat-index.json`. On your own server, serve `<basePath>/_tome/chat` with `createChatHandler` from `@tomehq/core/chat-handler`. Static sites keep keyword search.

If you import `AiChat` from `@tomehq/theme`, update its props. Pass `endpoint`, `request`, `mobile`, `onNavigate`, `onSearch`, and `onClose`. Set `request` to `null` to close the window, `{}` to open it, or `{ question: "How do I install it?" }` to open it and ask a question.
