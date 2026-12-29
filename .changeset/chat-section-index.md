---
"@tomehq/core": minor
"@tomehq/theme": minor
---

Readers can open **Ask AI**, follow citations to the relevant sections, and ask follow-up questions. With `search.ai` enabled, readers choose **Ask AI** below keyword results. Typing no longer triggers a provider request.

If you already use `ai.enabled`, keep your provider key in the server environment. `tome dev` now handles questions on the server. Builds write public sections to `_tome/chat-index.json`. To show the button on a published site, serve `<basePath>/_tome/chat` with `createChatHandler` from `@tomehq/core/chat-handler`. Static sites keep keyword search.

If you import `AiChat` from `@tomehq/theme`, update its props. Pass `endpoint`, `request`, `mobile`, `onNavigate`, `onSearch`, and `onClose`. Set `request` to `null` to close the window, `{}` to open it, or `{ question: "How do I install it?" }` to open it and ask a question.
