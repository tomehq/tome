---
"@tomehq/core": minor
"@tomehq/cli": patch
---

Connect MCP clients to public Tome Cloud sites at `/mcp`, or serve your own docs with `createMcpHandler`. Both HTTP and `tome mcp` now search sections, read Markdown by URL or path, and list pages in groups of 50. Use `mcp.enabled` to turn off manifest generation. The unused `mcp.server` option has been removed.
