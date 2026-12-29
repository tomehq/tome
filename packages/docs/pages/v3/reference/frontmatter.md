---
title: Frontmatter
description: Reference for all YAML frontmatter fields supported in Tome documentation pages.
icon: file-text
---

Every Tome page can include YAML frontmatter at the top of the file. Frontmatter controls metadata like the page title, description, sidebar behavior, and search tags.

## Syntax

```markdown
---
title: My Page Title
description: A brief summary of the page content.
---

# My Page Title

Page content starts here.
```

## Fields

| Field | Type | Default | Description |
|-------|------|---------|-------------|
| `title` | `string` | First `#` heading | Page title for sidebar, browser tab, and search |
| `description` | `string` | — | Short summary for SEO and search results |
| `icon` | `string` | — | Icon identifier shown in the sidebar |
| `sidebarTitle` | `string` | `title` | Override the title shown in sidebar navigation |
| `hidden` | `boolean` | `false` | Hide this page from sidebar navigation |
| `tags` | `string[]` | — | Tags for search indexing and categorization |
| `ogImage` | `string` | auto-generated | Custom OpenGraph image URL or path |
| `draft` | `boolean` | `false` | Mark as draft — visible in dev, excluded from production builds |
| `badge` | `string \| { text: string; variant?: "default" \| "outline" \| "info" \| "warning" \| "success" \| "danger" }` | — | Badge shown next to the page title in sidebar navigation |

## Title resolution

If `title` is not set in frontmatter, Tome uses the first `# Heading` in the page content. If neither exists, the page is titled "Untitled".

The `sidebarTitle` field lets you show a shorter name in the sidebar:

```markdown
---
title: Configuring Authentication with OAuth 2.0
sidebarTitle: Authentication
---
```

## Hidden pages

Pages with `hidden: true` are excluded from sidebar navigation but remain accessible at their URL. Useful for:

- Landing pages that shouldn't appear in the sidebar
- Internal reference pages linked from other content
- Pages shared only via direct link

Note that hidden pages still exist in production and can be reached by anyone with the URL. To fully exclude a page from production, use `draft: true` instead.

## Draft pages

Pages with `draft: true` are completely removed from production builds. Unlike `hidden`, drafts don't exist at all in production — not even via direct URL.

In dev mode, draft pages are still visible so you can preview them, and they display a "DRAFT" banner at the top of the page to remind you they won't be published.

```markdown
---
title: Upcoming Feature
draft: true
---

This page is only visible during local development.
```

## Badges

The `badge` field adds a colored pill next to the page title in sidebar navigation. This is useful for marking pages as new, beta, deprecated, and so on.

A simple string value creates a badge with the default style:

```markdown
---
title: Streaming API
badge: "New"
---
```

For more control, pass an object with `text` and an optional `variant`:

```markdown
---
title: Legacy Auth
badge:
  text: "Beta"
  variant: "warning"
---
```

Available variants: `default`, `outline`, `info`, `warning`, `success`, `danger`. Each variant applies a different background and text color that matches the current theme.

## Tags

Tags improve search results by adding keywords that may not appear in the page content:

```markdown
---
title: Deployment
tags: [hosting, vercel, netlify, cloudflare, static]
---
```

Tags are indexed by both Pagefind and Algolia (when configured) and appear in MCP manifest output.

## Icons

Use a single emoji or one of these built-in names for the sidebar icon. Tome skips unknown names.

- `arrow-right-arrow-left`, `arrow-turn-right`, `book`, `cloud`, `cloud-download`
- `code`, `download`, `eye-off`, `file-code`, `file-text`, `folder`
- `gear`, `globe`, `layers`, `lock`, `map`, `palette`
- `puzzle`, `rocket`, `search`, `swatches`, `terminal`, `zap`

## OpenGraph images

By default, Tome auto-generates OG images for every page at build time. Use `ogImage` to override with a custom image:

```markdown
---
title: Getting Started
ogImage: /images/custom-og.png
---
```

The value can be a relative path (resolved from your site root) or a full URL. Pages with a custom `ogImage` skip auto-generation.
