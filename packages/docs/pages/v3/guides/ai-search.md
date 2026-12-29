---
title: AI chat and search
description: Let readers ask questions about your docs, follow citations, and switch between chat and keyword search.
---

Readers can open **Ask AI** on any page. Answers appear as they stream in. Each numbered citation links to a section of your docs. Readers can stop an answer, ask a follow-up, or choose **New chat** to start over. If chat can't answer, **Search docs** opens keyword search with the question filled in.

## Try chat locally

Enable chat in `tome.config.js`. Set `search.ai` to `true` if you also want an **Ask AI** option in the built-in search window.

```js
export default {
  name: "My Docs",
  ai: { enabled: true, provider: "anthropic" },
  search: { ai: true },
};
```

Run `pnpm exec tome dev` and open **Ask AI**. If the key is missing, the window tells you which environment variable to set. Set `TOME_AI_KEY` in the server environment and restart `tome dev`. You can change the variable name with [`ai.apiKeyEnv`](/reference/config#aiconfig).

| `ai.provider` | Default model |
|---------------|---------------|
| `"anthropic"` | `claude-sonnet-5-6` |
| `"openai"` | `gpt-6-luna` |

Ask a question about one of your pages and follow a citation to check the answer. Anyone with access to your dev server can use chat and incur provider charges. Keep the server private.

## Ask from search

Open search with `Ctrl+K` or `Cmd+K`. In development, built-in search checks titles and descriptions. Choose **Ask AI** below the results to send your question. If search finishes without a match, you can also press Enter. Typing alone never sends a question to the AI provider.

If you choose **Search docs** after an unanswered question, Tome leaves the prefilled search out of search analytics. When you edit the query, Tome tracks the new search as usual.

Set `search.ai` to `false` to remove that option and keep the chat button. Sites using Algolia keep their own search window. Set `ai.enabled` to `false` to turn off chat entirely.

## What the provider receives

The browser sends the question to your site. The server looks up matching sections of your public docs. If it finds none, it skips the provider request.

Otherwise, the server sends the provider your site name, the question, up to five matching sections, and the previous question and answer if available. Each question and the previous answer have a limit of 2,000 characters. The provider key stays on the server.

## Publish with chat

With `ai.enabled` on, `tome build` writes `_tome/chat-index.json`. This public file contains documentation sections and excludes hidden pages and drafts.

To offer chat, mount `createChatHandler` from `@tomehq/core/chat-handler` at `<basePath>/_tome/chat` on your site's server. For example, a site under `/docs/` uses `/docs/_tome/chat`. Give the handler your site name, provider, server-side key and a `loadIndex` function that returns the parsed index from the same build.

The button appears only when a GET request to that address returns `{"available":true}`. The same handler accepts questions by POST and streams the answers. The browser remembers a definite answer for three minutes or until you reload the site. After that, or if the check fails, it checks again on the next page. A purely static host has no chat endpoint, so the button stays hidden and keyword search still works.

If an older version published your provider key in JavaScript, revoke and replace the key, then rebuild and republish your site.
