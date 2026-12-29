---
title: Draft Pages
description: Mark pages as drafts to hide them from production builds while keeping them visible in development.
icon: eye-off
---

Tome supports draft pages — content that is visible during local development but automatically excluded from production builds. This is useful for work-in-progress content, internal notes, or pages you want to preview before publishing.

## Marking a page as a draft

Add `draft: true` to the page's frontmatter:

```markdown
---
title: Upcoming Feature
draft: true
---

This page is a work in progress. It won't appear in production.
```

That's it. No other configuration is needed.

## How drafts behave

### Development (`tome dev`)

Draft pages are **included** in development. They appear in the sidebar navigation and are fully routable. A yellow banner is shown at the top of the page:

> Draft — This page is only visible in development

This makes it easy to tell at a glance which pages are drafts while you work.

### Production (`tome build`)

Draft pages are **excluded** from production builds:

- Removed from the sidebar navigation
- Removed from the route manifest (no URL is generated)
- Excluded from `llms.txt` and `search.json`
- Not included in the page loader bundle

If someone navigates to a draft page's URL in production, they'll get a 404.

## Use cases

**Work-in-progress content.** Start writing a new guide and set `draft: true`. Preview it locally, share the dev URL with teammates, then remove the flag when it's ready.

**Internal notes.** Keep internal-only pages (runbooks, architecture decisions) as permanent drafts so they never leak into the public site.

**Staged launches.** Write docs for an upcoming feature ahead of time. When the feature ships, remove `draft: true` from all related pages and run `tome build` before you deploy again.

## Combining with `hidden`

Drafts and hidden pages are different:

| Frontmatter | Dev sidebar | Dev URL | Prod sidebar | Prod URL |
|-------------|-------------|---------|-------------- |----------|
| *(default)* | Visible | Works | Visible | Works |
| `hidden: true` | Hidden | Works | Hidden | Works |
| `draft: true` | Visible | Works | Hidden | 404 |

Use `hidden` for pages that should exist in production but not appear in navigation (e.g., linked from other pages). Use `draft` for pages that should not exist in production at all.
