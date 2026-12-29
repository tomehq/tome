---
"@tomehq/core": minor
---

When `ai.enabled` is true, builds write public documentation sections to `_tome/chat-index.json`. Use `searchChatIndex` from `@tomehq/core/chat` to search them by keyword. Hidden pages and drafts are excluded.

Use `createChatHandler` from `@tomehq/core/chat-handler` on your server to stream answers from Anthropic or OpenAI. Each answer includes source links from your index.
