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

Produces a static site and runs Pagefind to build the search index.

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
