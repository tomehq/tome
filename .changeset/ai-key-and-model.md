---
"@tomehq/core": patch
"@tomehq/theme": patch
---

`tome build` no longer embeds the AI provider key in public JavaScript. Tome also removes build-only fields from the browser config.

If you published a site with an embedded AI key, revoke and replace it immediately. If your config included `webhooks`, replace the webhook secrets and URLs. Then rebuild and republish the site.

AI chat and AI search share the key during `tome dev`. **Both are off on published sites.** They need a server-side proxy, which Tome does not ship yet.

The default Anthropic model is now `claude-sonnet-5-6`. Tome requests up to 4096 tokens and displays the first text block even when a thinking block comes first.

The default OpenAI model is now `gpt-6-luna`. If your config specifies `gpt-4o-mini` or `gpt-4o`, change it to `gpt-6-luna` before January 14, 2027.
