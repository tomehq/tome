---
title: Architecture
description: How Tome works internally — the Vite plugin, virtual modules, build pipeline, and theme system.
---

Tome is built on Vite and React. Understanding the architecture helps when debugging build issues or building advanced customizations.

## Overview

A Tome site is a Vite application with a custom plugin that handles page discovery, routing, and content processing. The theme package provides the React UI shell.

```mermaid
flowchart LR
    A["tome.config.js"] --> B["Vite Plugin"]
    B --> C["Virtual Modules"]
    C --> D["Theme Shell"]
    D --> E["Static Site"]
```

## Vite plugin

The core of Tome is `vite-plugin-tome` in `@tomehq/core`. It has three responsibilities:

**1. Page discovery** — On startup, the plugin scans `pages/` for `.md` and `.mdx` files, extracts frontmatter, and builds a route table. It watches for file changes during development and triggers hot reloads.

**2. Virtual modules** — The plugin exposes content through Vite's virtual module system:

| Module | Contents |
|--------|----------|
| `virtual:tome/config` | The resolved config as JSON |
| `virtual:tome/routes` | Route table with IDs, URLs, and frontmatter |
| `virtual:tome/page/:id` | Processed page content |
| `virtual:tome/api` | Parsed OpenAPI manifest |
| `virtual:tome/analytics` | Analytics provider settings |

**3. Build-time generation** — During builds, the plugin injects analytics scripts, JSON-LD schema markup, and generates machine-readable files (`mcp.json`, `llms.txt`, `skill.md`, `robots.txt`, `search.json`).

## Theme system

The theme package (`@tomehq/theme`) provides the React shell:

- **Shell component** — Header, sidebar, content area, footer
- **Preset system** — Color tokens and CSS variables per preset
- **Search integration** — Pagefind or Algolia, loaded dynamically
- **AI chat** — The shell checks `<basePath>/_tome/chat` for availability and loads the chat window when a reader opens it.

The entry point (`.tome/entry.tsx`) bootstraps the shell by importing `@tomehq/theme/entry`.

## Chat requests

With `ai.enabled` on, `tome dev` serves chat locally and `tome build` writes public documentation sections to `_tome/chat-index.json`. Tome Cloud serves chat for public sites on Cloud and Team. On your own server, use `createChatHandler` from `@tomehq/core/chat-handler` to read the index. Static hosting alone supports keyword search.

The server searches the index and sends the provider the question, the previous exchange when available, and matching sections. It streams the answer back to the browser with links from the index. The key stays on the server. See [AI chat and search](/guides/ai-search).

## Content pipeline

```mermaid
flowchart TD
    A["pages/*.md"] --> B["gray-matter"]
    B --> C["Frontmatter"]
    B --> D["Markdown body"]
    D --> E["remark + rehype"]
    E --> F["Shiki highlighting"]
    F --> G["DOMPurify sanitize"]
    G --> H["HTML + headings"]

    I["pages/*.mdx"] --> J["Extract frontmatter"]
    J --> K["@mdx-js/rollup"]
    K --> L["React component"]
```

### Markdown (`.md`)

1. Frontmatter extracted via `gray-matter`
2. Markdown processed through remark (GFM, math) and rehype (slugs, autolink headings)
3. Shiki highlights code. Tome leaves placeholders for Mermaid diagrams and fenced math.
4. HTML sanitized with DOMPurify, headings extracted for table of contents
5. HTML + headings + frontmatter served as virtual module

### MDX (`.mdx`)

1. Frontmatter and headings extracted from raw source
2. `@mdx-js/rollup` compiles the file to JSX. It uses the same rehype plugin as Markdown to highlight code and add placeholders for diagrams and math.
3. The virtual module exports the React component and page metadata.
4. The browser draws each diagram and formula when it appears, including when a reader opens a tab or accordion.

## Build output

```text
out/
├── index.html           # Home page with navigation
├── assets/
│   ├── index-[hash].js  # Application bundle
│   └── index-[hash].css # Styles
├── [page]/index.html    # HTML for each published page
├── _pagefind/           # Search index
├── mcp.json             # MCP manifest
├── llms.txt             # AI-readable page index
├── llms-full.txt        # Full page content for LLMs
├── skill.md             # Agent capability file
├── robots.txt           # Crawler directives (AI-friendly)
├── search.json          # Structured page index (JSON API)
├── og/                  # Auto-generated Open Graph images
└── 404.html             # Error page
```

Readers can follow links and read the HTML before JavaScript loads. React then adds interactive controls and handles navigation. Tome marks the article with `data-pagefind-body` so Pagefind indexes the page text, including the home page. Hidden pages stay out of search.

Six machine-readable files are auto-generated at build time to make your docs discoverable by AI tools, search engines, and language models — no configuration needed.

## Package structure

| Package | Purpose |
|---------|---------|
| `@tomehq/cli` | CLI commands (init, dev, build, deploy, mcp, typedoc) |
| `@tomehq/core` | Config, routing, Vite plugin, markdown processing, MCP server |
| `@tomehq/theme` | Shell UI, presets, search, AI chat |
| `@tomehq/components` | MDX components (Callout, Tabs, Card, etc.) |
| `@tomehq/landing` | Marketing landing page |
| `@tomehq/dashboard` | Tome Cloud dashboard |
