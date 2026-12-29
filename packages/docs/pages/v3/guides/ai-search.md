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

## Host chat yourself

You need a server or a host that runs functions. GitHub Pages and other static-only hosts can serve keyword search, but they can’t run chat.

1. Use the [configuration above](#try-chat-locally). Set `ai.enabled` to `true`, choose `ai.provider` and optionally set `ai.model`. Keep the key out of your config, source files and browser environment variables.
2. From your project root, run **one** of these commands.

```sh
npx tome chat:setup vercel
npx tome chat:setup netlify
npx tome chat:setup cloudflare
npx tome chat:setup node
```

If setup prints an install command, run it to add `@tomehq/core` at the CLI’s version. Keep the CLI, core and theme versions in sync. For Node and Docker, include core in `dependencies` so production installs keep it.

Setup stops if a target file exists. To merge with an existing host config, back it up and move it aside, run setup, then copy your settings back. `--force` replaces the files in full. Run setup again if you change `basePath` or `ai.apiKeyEnv`. Changes to the provider or model only need a rebuild and redeploy.

**Set a monthly spending limit at the provider before you publish.** Anyone can call the endpoint, even without opening the chat window. Check whether the limit actually blocks requests. Some budgets, including OpenAI project budgets, only send alerts. If you need a hard cap, use a provider or gateway that stops requests at the limit. Turn on host rate limiting too. A limit per IP can’t cap total spending.

### Vercel

1. In **Project → Settings → Environment Variables**, add `TOME_AI_KEY` for Production. Use a key for the provider you chose.
2. In **Firewall → Configure → + New Rule**, create a [rate limit rule](https://vercel.com/docs/vercel-firewall/vercel-waf/rate-limiting). On a dedicated docs project, match all POST requests so you cover both the chat URL and the direct `/api/tome-chat` route. On a shared project, cover both paths in your rules.
3. Choose **Rate Limit**, **Fixed Window**, 20 requests in 60 seconds, IP address as the key and **Too Many Requests (429)**. Select **Save Rule**, then **Publish**. Counters are regional.
4. Deploy the project with Vercel. Keep `api/tome-chat.mjs` and `vercel.json` in the project. The rewrite sends chat to a Node function with [request cancellation](https://vercel.com/docs/functions/functions-api-reference#cancel-requests) enabled.

To test the generated function with `vercel dev --local`, temporarily remove the `dev` script from the test project’s `package.json`. Otherwise the CLI can launch `tome dev` instead. The local proxy may keep the provider request open after you press Stop. Check cancellation on the deployed site.

### Netlify

1. In **Project configuration → Environment variables**, add `TOME_AI_KEY` for the production context. Include the Functions scope.
2. Deploy the project with `netlify.toml` and `netlify/functions/tome-chat.mjs`. Keep the function’s `path` and `rateLimit` together. This enables [20 requests per minute per IP and domain](https://docs.netlify.com/manage/security/secure-access-to-sites/rate-limiting/), including availability checks.
3. Check the deploy log’s post-processing step to confirm Netlify applied the rule. Change `windowLimit` in the function and redeploy to adjust it.

Netlify limits [streaming functions](https://docs.netlify.com/build/functions/api/#streaming-responses) to 60 seconds and 20 MB per response. Stop ends the browser stream. The provider can continue generating if the host doesn’t forward the disconnect.

### Cloudflare Workers

1. Check the Worker name in `wrangler.jsonc`. Choose a new name to avoid updating another Worker. The generated [rate limit binding](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/) allows about 10 questions per minute per IP at each Cloudflare location. Choose an unused numeric `namespace_id` if another Worker uses `1001`. Adjust `simple.limit` to change the rate.
2. Run `npx wrangler deploy` from the project root. Wrangler builds the site and publishes the Worker and static assets together.
3. Run `npx wrangler secret put TOME_AI_KEY` and paste the key at the prompt. Chat stays hidden until you add the secret.

Keep the generated compatibility date and flags for disconnect handling and provider redirect protection. The Worker reads the index through its assets binding. Each asset must fit within [25 MiB](https://developers.cloudflare.com/workers/platform/limits/). Test with your full docs. The free plan allows only 10 ms of CPU time per request.

### Node and Docker

Run `npx tome build`, set `TOME_AI_KEY` in the server environment and start `node tome-server.mjs` from the project root. The server listens on `PORT` (default 3000). In Docker, include `out/`, `tome-server.mjs` and your production dependencies. Pass the secret at runtime. For example, with the key already exported in your shell, run `docker run -p 3000:3000 -e TOME_AI_KEY my-docs`.

The server allows 10 questions per minute per socket IP per process. To change this, set `perMinute` in the generated file’s `createTomeServer` options. Restart the process after each build.

Behind an HTTPS proxy, set `TOME_ORIGIN` to your public origin, such as `https://docs.example.com`. Disable response buffering and forward client disconnects. The server ignores `X-Forwarded-For`, so readers behind the same proxy share a limit. Set an IP limit at the proxy before increasing the server limit. Use a shared limit if you run multiple replicas.

### Check the deployment

With `basePath: "/docs/"`, open `/docs/_tome/chat`. Without a base path, open `/_tome/chat`. Look for `{"available":true}`, then ask about a page to check the key and model. The browser remembers a definite answer for three minutes or until you reload the site. After that, or if the check fails, it checks again on the next page. If you get HTML, check redirects and SPA fallbacks. Keep the exact chat route ahead of catch-all rules. Deploy the project with its generated files. Uploading only `out/` won’t install the handler.

The serverless build commands put the site under its base path inside `out/`. Use a clean build directory. Node mounts `out/` at the base path itself. Each build publishes `_tome/chat-config.json` with the site name, provider and model, and `_tome/chat-index.json` with public sections. The index excludes hidden pages and drafts.

Node and Cloudflare count every chat POST, including questions with no matching section. Availability checks are free. When the limit applies, readers can retry after the wait time in the `Retry-After` header.

Node and Cloudflare serve `index.html` for page addresses without a file so the browser can open hidden pages and API references. If the build includes `404.html`, they serve it with HTTP 404 for unknown pages instead. With a base path, the generated Vercel and Netlify build commands also copy that file to the publish root.

Vercel and Netlify bundle both files with the function. Count them toward [Vercel’s 250 MB uncompressed limit](https://vercel.com/docs/functions/limits) and the underlying [Lambda package limits](https://docs.aws.amazon.com/lambda/latest/dg/gettingstarted-limits.html) on Netlify (250 MB uncompressed). Larger packages can slow startup. Each fresh instance reads the small settings file first, then parses and caches the index on the first valid question.

For a custom integration, mount `createChatHandler` from `@tomehq/core/chat-handler` at the same URL. Supply your site name, provider, server-side key and a `loadIndex` function for the same build.

If an older version published your provider key in JavaScript, revoke and replace the key, then rebuild and republish your site.
