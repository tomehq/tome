---
title: AI Search
description: Augment keyword search results with AI-generated answers using your own API key.
---

During local development, the dev server searches only page titles and descriptions. AI search shows a short answer above those results. AI chat and AI search use the same [provider and key settings](/v3/reference/config#aiconfig).

## Requirements

Set both `search.ai` and `ai.enabled` to `true` in `tome.config.js`.

```js
// tome.config.js
export default {
  name: "My Docs",
  search: {
    ai: true,
  },
  ai: {
    enabled: true,
    provider: "anthropic", // or "openai"
    apiKeyEnv: "TOME_AI_KEY",
  },
};
```

## Use a key locally

Set your provider key in the environment variable named by `ai.apiKeyEnv`. The default is `TOME_AI_KEY`. Start the dev server with that variable set.

```bash
TOME_AI_KEY=your-key pnpm exec tome dev
```

Anyone who can access the dev server can read the key. Keep the server private.

| Provider | `provider` value | Models |
|----------|-----------------|--------|
| Anthropic | `"anthropic"` | `claude-sonnet-5-6` (default) |
| OpenAI | `"openai"` | `gpt-4o-mini` (default) |

## What the provider receives

Open search with `Ctrl+K` or `Cmd+K` and type at least three characters. Your browser sends the query, up to five matching excerpts, and available documentation context directly to the provider. This context can include content from other pages.

## Published sites

`tome build` omits the provider key because anyone can download the site files. AI chat and AI search are off in the published site. Keyword search still works.

AI chat and AI search on a published site need a server-side proxy to keep the key private. Tome does not ship a proxy yet. If you published a site with a key in its JavaScript, revoke and replace that key, then rebuild and republish the site.

## Disabling AI search

Remove `search.ai` or set it to `false`.

```js
search: {
  ai: false,
},
```

Standard Pagefind keyword search continues to work without any AI features.
