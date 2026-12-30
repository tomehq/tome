---
title: Introduction
description: Tome is an open-source documentation platform for Markdown and MDX. Beautiful docs without the $450/month price tag.
---

# Tome

Welcome to Tome — beautiful documentation, zero vendor lock-in.

---

Tome is an open-source documentation platform built for developers who believe great docs shouldn't cost $450/month. Write in Markdown or MDX, deploy anywhere, and own your content forever.

## What is Tome?

Tome transforms your Markdown and MDX files into stunning, fully-searchable documentation sites. It handles navigation, theming, API references, code highlighting, and versioning — all from a simple folder of `.md` and `.mdx` files.

> **OPEN SOURCE FOREVER**
>
> Tome is free and open source under the MIT license. You own your docs and can host the built site anywhere.

## Why Tome?

Good docs tools are often priced for large companies. We built Tome because every project deserves good docs.

The software is free, with search, themes, components, versions and API reference pages. You can host your site anywhere, or let Tome Cloud host it. Tome Cloud’s free Community plan includes 10 deploys a month and 100 MB of storage across your projects. Paid plans add your own domain, more storage, analytics and AI chat. See [plans and limits](https://www.tome.center/docs/guides/plans).

```bash
# Get started in 30 seconds
npx @tomehq/cli init my-docs
cd my-docs && npm install && npm run dev
```

## Features

- **Markdown and MDX** — Write docs in `.md` or use `.mdx` for interactive components like tabs, callouts, and code playgrounds.
- **File-system routing** — Drop files into `pages/` and they become pages. No router config, no manifest files.
- **Built-in components** — Callouts, tabs, cards, steps, accordions, and API playgrounds work out of the box.
- **Two theme presets** — Ship with a warm amber aesthetic or an editorial brutalist look. Both support dark mode.
- **Search included** — Pagefind indexes your site at build time. No external service required.
- **API reference** — Point Tome at an OpenAPI spec and get a rendered reference with an interactive playground.
- **Versioning** — Maintain multiple documentation versions side by side with a version switcher.
- **i18n** — Serve docs in multiple languages with locale-based routing.
- **Deploy anywhere** — Static output works on Vercel, Netlify, Cloudflare Pages, or Tome Cloud.

## Learn more

- **[Quickstart](./quickstart)** — Get a docs site running in under a minute.
- **[Installation](./installation)** — Detailed setup instructions and prerequisites.
- **[Configuration](./configuration)** — Customize your site name, navigation, theme, and more.
- **[CLI Reference](./cli)** — Every command and flag available in the `tome` CLI.
