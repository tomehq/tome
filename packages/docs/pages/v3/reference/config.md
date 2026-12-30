---
title: Config Reference
description: Complete reference for every field in tome.config.js — types, defaults, and descriptions.
icon: file-text
---

The config file (`tome.config.js`, `.mjs`, or `.ts`) is validated at startup. Invalid values produce clear error messages with the field path and expected type.

## Top-level fields

| Field | Type | Default | Description |
|-------|------|---------|-------------|
| `name` | `string` | `"My Docs"` | Site name shown in the header and browser tab |
| `logo` | `string` or `{ light, dark }` | — | Sidebar image that links to the home page |
| `favicon` | `string` | — | Browser tab icon for the site |
| `pageMenu` | `boolean` | `true` | Show **Copy page** and the page options menu |
| `baseUrl` | `string` | — | Full URL where the site is hosted (for canonical links) |
| `basePath` | `string` | — | URL subpath prefix (e.g., `"/docs/"`) — sets Vite's `base` option |
| `theme` | `ThemeConfig` | `{}` | Theme configuration (see below) |
| `navigation` | `NavigationGroup[]` | `[]` | Sidebar navigation structure |
| `topNav` | `TopNavItem[]` | — | Header navigation links |
| `search` | `SearchConfig` | `{ provider: "local", ai: false }` | Keyword search and optional chat shortcut |
| `api` | `ApiConfig` | — | OpenAPI spec and playground settings |
| `ai` | `AiConfig` | — | AI chat widget configuration |
| `mcp` | `McpConfig` | `{ enabled: true }` | MCP server manifest generation |
| `i18n` | `I18nConfig` | — | Internationalization settings |
| `versioning` | `VersioningConfig` | — | Multi-version documentation |
| `analytics` | `AnalyticsConfig` or `false` | — | Choose a provider or disable Tome analytics |
| `banner` | `BannerConfig` | — | Announcement banner at the top of every page |
| `math` | `boolean` | `false` | Enable `$` inline and `$$` display math in `.md` files |
| `webhooks` | `WebhookConfig[]` | — | Webhook notifications for deploy events |
| `socialLinks` | `SocialLink[]` | — | Social media icons in the header |
| `overrides` | `OverridesConfig` | — | Custom React components to replace default UI sections |
| `tomePlugins` | `TomePlugin[]` | — | Plugins that hook into the build lifecycle |
| `contentSources` | `ContentSource[]` | — | Remote content sources (GitHub, Notion) |

## Logo and favicon

Put local images in `public/`. Tome adds `basePath` to local paths such as `/logo.svg`. It leaves HTTPS URLs, addresses such as `//cdn.example/logo.svg`, and data URLs unchanged. The logo uses the site name as its text alternative.

Use `logo: "/logo.svg"` for one image, or choose a different image for each theme.

```js
export default {
  name: "Handbook",
  logo: { light: "/logo.svg", dark: "/logo-dark.svg" },
  favicon: "/icon.svg",
}
```

## Page menu

**Copy page** copies the page’s Markdown, starting with the title and optional description. Open the menu beside it to view the Markdown or start a chat in ChatGPT or Claude. The prompt includes the Markdown URL. The service needs access to that URL. On localhost, copy the page and paste it into your chat.

Tome converts MDX to Markdown without running JavaScript. Dynamic content may be missing. The menu stays off for drafts, hidden pages, and the API reference. Set `pageMenu: false` to hide it everywhere. This setting leaves the Markdown files available.

## ThemeConfig

| Field | Type | Default | Description |
|-------|------|---------|-------------|
| `preset` | `"amber" \| "editorial" \| "cipher" \| "mint"` | `"amber"` | Base theme preset |
| `accent` | `string` | — | Custom accent color (hex, e.g., `"#ff6b4a"`) |
| `mode` | `"light" \| "dark" \| "auto"` | `"auto"` | Color mode |
| `fonts.heading` | `string` | — | Heading font family |
| `fonts.body` | `string` | — | Body font family |
| `fonts.code` | `string` | — | Code font family |
| `radius` | `string` \| `number` | Varies by component | Corner radius as a CSS length (`"8px"`) or pixels (`8`) |

## NavigationGroup

```typescript
{
  group: string;
  pages: Array<string | NavigationGroup>;
}
```

Page IDs are filenames without extensions, relative to `pages/`. Nested groups are supported.

## SearchConfig

| Field | Type | Default | Description |
|-------|------|---------|-------------|
| `provider` | `"local" \| "algolia"` | `"local"` | Search provider |
| `ai` | `boolean` | `false` | Show **Ask AI** below built-in results when chat is available. Typing a query never sends it to the AI provider. |
| `appId` | `string` | — | Algolia application ID |
| `apiKey` | `string` | — | Algolia search-only API key |
| `indexName` | `string` | — | Algolia index name |

## ApiConfig

| Field | Type | Default | Description |
|-------|------|---------|-------------|
| `spec` | `string` | — | Path to OpenAPI spec file (required) |
| `playground` | `boolean` | `true` | Enable interactive API playground |
| `path` | `string` | `/api` | Reference page route |
| `baseUrl` | `string` | Spec servers | Override the server for requests and code samples |
| `auth.type` | `"bearer" \| "apiKey" \| "oauth2"` | — | Fallback when the spec omits security requirements. `oauth2` accepts a pasted access token and does not start a sign-in flow. |
| `auth.header` | `string` | — | Auth header name |

## AiConfig

| Field | Type | Default | Description |
|-------|------|---------|-------------|
| `enabled` | `boolean` | `false` | Enable chat in `tome dev` and generate `_tome/chat-index.json` at build time. |
| `provider` | `"openai" \| "anthropic" \| "custom"` | `"anthropic"` | Chat supports Anthropic and OpenAI. The reserved `"custom"` value disables the button. |
| `model` | `string` | `"claude-sonnet-5-6"` (Anthropic), `"gpt-6-luna"` (OpenAI) | Model identifier |
| `apiKeyEnv` | `string` | `"TOME_AI_KEY"` | Name of the server environment variable that `tome dev` and the generated server read for the provider key. |

Published sites show **Ask AI** only when `<basePath>/_tome/chat` reports that chat is available. Tome Cloud serves this route on public Cloud and Team sites and chooses the model. You don’t need a key. For self-hosting, run `tome chat:setup <host>` and keep your provider key on the server. Static sites still have keyword search. See [AI chat and search](/guides/ai-search).

## McpConfig

[Connect an MCP client](/guides/mcp) to search and read public docs on Tome Cloud or your own server.

| Field | Type | Default | Description |
|-------|------|---------|-------------|
| `enabled` | `boolean` | `true` | Generate `mcp.json` manifest at build time |
| `includeContent` | `boolean` | `true` | Include page content in the manifest |
| `excludePages` | `string[]` | `[]` | Page IDs to exclude |

## I18nConfig

| Field | Type | Default | Description |
|-------|------|---------|-------------|
| `defaultLocale` | `string` | `"en"` | Default locale code |
| `locales` | `string[]` | `["en"]` | All available locale codes |
| `localeNames` | `Record<string, string>` | — | Display names (e.g., `{ en: "English" }`) |
| `fallback` | `boolean` | `true` | Fall back to default locale for missing translations |
| `localeDirs` | `Record<string, "ltr" \| "rtl">` | — | Text direction per locale (e.g., `{ ar: "rtl", he: "rtl" }`) |

## VersioningConfig

| Field | Type | Default | Description |
|-------|------|---------|-------------|
| `current` | `string` | — | Label for the current version (required) |
| `versions` | `string[]` | — | All version labels, newest first (required) |

## AnalyticsConfig

Cloud and Team sites use [Tome analytics](/guides/search-analytics) by default. To turn it off for the whole site, set `analytics: false`, rebuild and deploy. To use another provider, pass an object with these fields.

| Field | Type | Default | Description |
|-------|------|---------|-------------|
| `provider` | `"plausible" \| "posthog" \| "custom"` | — | Analytics provider |
| `key` | `string` | — | Site ID or API key |

## BannerConfig

| Field | Type | Default | Description |
|-------|------|---------|-------------|
| `text` | `string` | — | Banner message text (required) |
| `link` | `string` | — | URL to navigate to when clicked |
| `dismissible` | `boolean` | `true` | Show a close button |

When a user dismisses the banner, it stays hidden until the `text` value changes. Updating the text resets dismissal for all users.

## WebhookConfig

Send notifications to Slack, Discord, or generic HTTP endpoints when deploy events occur.

```js
webhooks: [
  {
    url: "https://hooks.slack.com/services/T.../B.../...",
    channel: "slack",
    events: ["deploy.succeeded", "deploy.failed"],
  },
  {
    url: "https://discord.com/api/webhooks/...",
    channel: "discord",
  },
  {
    url: "https://example.com/webhook",
    channel: "http",
    secret: "my-hmac-secret",
  },
]
```

| Field | Type | Default | Description |
|-------|------|---------|-------------|
| `url` | `string` | — | Webhook endpoint URL (required) |
| `channel` | `"slack" \| "discord" \| "http"` | — | Notification format (required) |
| `events` | `WebhookEventType[]` | all | Filter which events trigger the webhook |
| `secret` | `string` | — | HMAC-SHA256 secret for HTTP signature (`X-Tome-Signature` header) |

**Event types:** `deploy.succeeded`, `deploy.failed`, `preview.deployed`, `domain.verified`

## SocialLinksConfig

Add social media icons to the site header. Each entry specifies a platform and URL.

```js
socialLinks: [
  { platform: "github", url: "https://github.com/my-org/my-repo" },
  { platform: "discord", url: "https://discord.gg/my-server" },
  { platform: "twitter", url: "https://x.com/my-handle" },
  { platform: "custom", url: "https://mastodon.social/@me", icon: "mastodon" },
]
```

| Field | Type | Default | Description |
|-------|------|---------|-------------|
| `platform` | `"github" \| "twitter" \| "discord" \| "slack" \| "linkedin" \| "youtube" \| "custom"` | — | Social platform (required) |
| `url` | `string` | — | Link URL (required) |
| `icon` | `string` | — | Custom icon identifier (only used when `platform` is `"custom"`) |

## OverridesConfig

Replace default UI sections with your own React components. Each field accepts a file path (relative to the project root) that exports a default React component.

```js
overrides: {
  Header: "./components/MyHeader.tsx",
  Footer: "./components/MyFooter.tsx",
}
```

| Field | Type | Default | Description |
|-------|------|---------|-------------|
| `Header` | `string` | — | Path to a React component that replaces the default site header |
| `Footer` | `string` | — | Path to a React component that replaces the default site footer |
| `Sidebar` | `string` | — | Path to a React component that replaces the default sidebar |
| `Toc` | `string` | — | Path to a React component that replaces the default table of contents |
| `PageFooter` | `string` | — | Path to a React component that replaces the default page footer |
