---
title: AI chat and search
description: Let readers ask questions about your docs, follow citations, and switch between chat and keyword search.
---

Readers can open **Ask AI** on any page. Answers appear as they stream in. Each numbered citation links to a section of your docs. Readers can stop an answer, ask a follow-up, or choose **New chat** to start over. If chat can't answer, **Search docs** opens keyword search with the question filled in.

## Turn on chat on Tome Cloud

Add `ai: { enabled: true }` to `tome.config.js`. Run `tome build` and then `tome deploy`. Open the live site and choose **Ask AI**. You don’t need an API key or a separate server. Tome chooses the model and ignores your provider and model settings. Leave out the reserved `"custom"` provider because it hides the chat button.

Chat is available on public sites on the Cloud and Team plans. Community sites, previews, password-protected sites and sites with single sign-on (SSO) have no hosted chat.

If the uploaded `_tome/chat-index.json` file exceeds 10 MB, Tome Cloud disables chat.

### Monthly limits

Cloud includes **500 answers a month** and Team includes **2,000**. All sites on your account share the limit. When you reach it, readers can still search, but chat disappears until the first day of the next month at 00:00 UTC. There are no overage charges.

An answer counts as soon as Tome sends the first text to the reader, even if the stream stops early. An AI reply that the docs don’t cover the topic also counts. If Tome finds no matching section or the request fails before any text arrives, it uses no answers.

Tome also limits each visitor to 10 questions per minute per site. The daily limit per visitor on each site is 50 questions on Cloud and 200 on Team. These limits apply even if a question doesn’t use an answer. Readers on the same IP address share these limits.

### Review reader questions

Open your project in the dashboard and choose **AI chat** to see your account’s usage and local reset time. **Not answered** shows questions your docs couldn’t answer. Choose **All** to include answered, stopped and failed requests. Follow the page link to see where the reader asked the question.

Tome Cloud sends readers’ questions and the matching sections of your docs to OpenAI to write the answers.

The log shows each question, its outcome, the page and the date for 90 days. A daily job deletes expired entries. The log stores no IP addresses or answers. Readers’ questions can contain personal data. In your privacy notice, mention the question log and what Tome sends to OpenAI.

Choose **Delete question log** to permanently remove all saved questions for that project, including those outside the current filter. Deleting the log doesn’t change your monthly usage.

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

Tome Cloud handles the server setup for eligible sites. If you host your own site, mount `createChatHandler` from `@tomehq/core/chat-handler` at `<basePath>/_tome/chat`. For example, a site under `/docs/` uses `/docs/_tome/chat`. Give the handler your site name, provider, server-side key and a `loadIndex` function that returns the parsed index from the same build.

The button appears only when a GET request to that address returns `{"available":true}`. The same handler accepts questions by POST and streams the answers. The browser remembers a definite answer for three minutes or until you reload the site. After that, or if the check fails, it checks again on the next page. A purely static host has no chat endpoint, so the button stays hidden and keyword search still works.

If an older version published your provider key in JavaScript, revoke and replace the key, then rebuild and republish your site.
