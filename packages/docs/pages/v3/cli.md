---
title: CLI Reference
description: Complete reference for every command and flag in the Tome CLI.
icon: terminal
---

The `tome` CLI is the primary interface for creating, developing, building, and deploying documentation sites.

## Installation

```bash
npm install -D @tomehq/cli
# or globally
npm install -g @tomehq/cli
```

## Commands

### `tome init [name]`

Create a new Tome documentation project.

```bash
tome init my-docs
```

| Argument | Default | Description |
|----------|---------|-------------|
| `name` | `my-docs` | Project directory name |

| Flag | Default | Description |
|------|---------|-------------|
| `-t, --template <name>` | `default` | Starter template |

Creates `tome.config.js`, `package.json`, `index.html`, `.tome/entry.tsx`, starter pages in `pages/`, and `public/` and `styles/` directories.

---

### `tome dev`

Start the development server with hot reloading.

```bash
tome dev
tome dev -p 4000
tome dev --host
```

| Flag | Default | Description |
|------|---------|-------------|
| `-p, --port <number>` | `3000` | Server port |
| `--host` | `false` | Expose to network (bind `0.0.0.0`) |

Watches `pages/` for file changes and reloads automatically. Config changes trigger a full reload.

---

### `tome build`

Build the documentation site for production.

```bash
tome build
tome build -o dist
```

| Flag | Default | Description |
|------|---------|-------------|
| `-o, --outDir <dir>` | `out` | Output directory |

Tome writes HTML for the home page and each published page. It creates `404.html` unless you provide one in `public/`. Configure your host to serve `404.html` for unknown addresses. Pagefind indexes the page content, including the home page.

Without JavaScript, readers can follow links, scroll through pages, and read all tabs and accordion panels together. On phones, **Navigation** jumps to the page list. Search, chat, copy buttons, feedback, the theme switch, interactive API requests, and client-side diagrams need JavaScript.

The default sidebar opens every group in menus with up to 200 page links. In larger menus, it starts with only the current page’s group and its parents open. When readers follow a link, the sidebar opens the destination section without closing other groups. Without JavaScript, each closed group links to its first page.

Hidden pages have their own URLs. Tome leaves them out of navigation and search and asks search engines to skip them. Anyone with the URL can read them. Use a draft to keep a page out of the build.

Tome runs local MDX and theme overrides during the build. Only build local code you trust. Tome renders pages in a worker whose environment contains only `NODE_ENV=production`. This does not isolate code from files or the network. Vite makes `VITE_` variables public. Keep secrets out of those variables and out of components. Tome rejects JavaScript frontmatter when you import or build a site. Use YAML or JSON instead.

Tome includes the text of remote MDX from `contentSources` in the HTML. Remote MDX cannot import files, but its code can run in readers’ browsers. Only use sources you trust.

Move browser-only work such as reading `window` into a React effect. The first render must match the HTML. If a component throws while rendering a page, Tome warns you and includes the page text. If a shared override fails to load, this fallback can affect every page.

If you supply `index.html`, include an empty `<div id="tome-root"></div>` without extra attributes. The browser build uses your Vite config. The separate HTML renderer skips `vite.config.js` because loading the Tome plugin again could start another build. If an import needs an alias from that config, only pages that use the import fall back to text. Use relative imports for components that need to render at build time.

---

### `tome deploy`

Upload the last build to Tome Cloud. Sign in with `tome login` first. After each change, run `tome build` before you deploy.

Tome Cloud serves docs from the root of their address. For production and previews, omit `basePath` or set it to `"/"` before building.

```bash
tome build
tome deploy
```

Builds, collects output files, and uploads using hash-based deduplication.

---

### `tome login`

Authenticate with Tome Cloud.

```bash
tome login
```

Asks for the API token from [Settings](https://tome.center/dashboard/settings) in the Tome dashboard and stores it in `~/.tome/config`.

---

### `tome domains:add <domain>`

Add a custom domain. Returns DNS records to configure.

```bash
tome domains:add docs.example.com
```

### `tome domains:verify <domain>`

Verify DNS configuration for a custom domain.

```bash
tome domains:verify docs.example.com
```

### `tome domains:list`

List all custom domains for the current project.

### `tome domains:remove <domain>`

Remove a custom domain.

---

### `tome algolia:init`

Initialize an Algolia DocSearch index. Prompts for credentials and creates a crawler configuration.

---

### `tome typedoc <files...>`

Generate API reference documentation from TypeScript source files.

```bash
tome typedoc src/index.ts
tome typedoc src/index.ts src/utils.ts
```

Parses exported functions, interfaces, and type aliases using the TypeScript compiler API. Generates a Markdown page per export with signatures, parameters, return types, and JSDoc descriptions.

---

### `tome mcp`

Run `tome build` first. Then run `tome mcp` from the same directory to serve `out/mcp.json` over stdio. For remote access, see [Connect an MCP client](/guides/mcp).
