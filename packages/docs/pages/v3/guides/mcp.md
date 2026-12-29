---
title: Connect an MCP client
description: Search and read public Tome docs from Claude, ChatGPT, Cursor or VS Code.
---

Every public Tome Cloud site with an MCP manifest has a Model Context Protocol (MCP) server at `https://your-site.tome.center/mcp`. You can also use your verified custom domain. Replace `docs.example.com` below with your site's host.

All plans include this endpoint. It works without AI chat or an API key. Tome searches the docs without calling a model. Your client may send the results to its model. Preview sites and sites that require a password or single sign-on don't offer this endpoint.

## Connect

Use Streamable HTTP with no authentication. Your workspace may require an administrator to add the server.

- [Claude Code](https://code.claude.com/docs/en/mcp) — Run `claude mcp add --transport http tome https://docs.example.com/mcp`.
- [Claude](https://support.claude.com/en/articles/11175166-getting-started-with-custom-connectors-using-remote-mcp) — Open **Connectors**, select **+ Add**, then **Add custom connector**. Enter the server URL and save.
- [ChatGPT](https://developers.openai.com/api/docs/guides/developer-mode/) — On the web, open **Plugins**. Select **+**, then **Add custom MCP server**. Name the plugin, enter the URL, and select **No authentication**. Review the permissions, create the plugin and install it.
- [VS Code](https://code.visualstudio.com/docs/copilot/customization/mcp-servers) — Run **MCP: Add Server** from the Command Palette. Choose **HTTP**, enter the URL and name the server `tome`.
- [Cursor](https://cursor.com/docs/context/mcp) — Add this entry to your project's `.cursor/mcp.json`.

```json
{
  "mcpServers": {
    "tome": { "url": "https://docs.example.com/mcp" }
  }
}
```

Ask your client to use `search_docs` to find installation instructions, then use `get_page` to read a result. Search defaults to the current version and default language. Pass `version` or `locale` to change them. Use `list_pages` to browse up to 50 pages at a time. Pass `offset: 50` for the next group.

## Control what clients can read

Tome builds `out/mcp.json` from visible pages, including MDX. It omits hidden pages and drafts. To omit more pages, set `mcp.excludePages` to an array of page IDs in `tome.config.js`. To share only metadata, set `mcp.includeContent` to `false`. To disable MCP, set `mcp.enabled` to `false`. Rebuild and deploy after changing these settings.

These settings apply only to MCP. They don't protect published pages or other files such as `llms-full.txt`. Tome Cloud accepts manifests up to 10 MiB and limits each visitor to 60 requests per minute per site.

## Run your own server

For a local stdio client, run `tome build` and configure the client to run `tome mcp` in your project directory. Set `baseUrl` before building to get absolute links.

For HTTP, load the manifest after each build. Route requests for `/mcp` to this handler on a server that supports web standard requests and responses.

```js
import { readFileSync } from "node:fs";
import { createMcpHandler } from "@tomehq/core/mcp-handler";

const manifest = JSON.parse(readFileSync("out/mcp.json", "utf8"));
export const handleMcp = createMcpHandler({ manifest });
```

Serve the handler on the same host as the docs. It accepts same-origin browser requests by default. To allow a browser client on another origin, pass an `allowOrigin` function that checks for that exact origin. Apply your own access controls and rate limits. A static file host alone can't run this handler.
