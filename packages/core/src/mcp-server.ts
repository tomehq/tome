import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createMcpServer } from "./mcp-protocol.js";
import type { McpManifest } from "./mcp-tools.js";
import { readFileSync, existsSync } from "fs";
import { resolve } from "path";

export { createMcpServer };
export { searchPages, listPages, getPage, type McpManifest, type McpPage } from "./mcp-tools.js";

/**
 * Load and parse the MCP manifest from disk.
 * Returns null if the file does not exist.
 */
export function loadManifest(manifestPath: string): McpManifest | null {
  if (!existsSync(manifestPath)) {
    return null;
  }
  return JSON.parse(readFileSync(manifestPath, "utf-8")) as McpManifest;
}

/**
 * Start an MCP server over stdio. Loads the manifest from disk,
 * creates the server, connects via stdio, and registers shutdown handlers.
 */
export async function startMcpServer(
  options: { root?: string; outDir?: string } = {}
) {
  const root = options.root || process.cwd();
  const outDir = options.outDir || "out";
  const manifestPath = resolve(root, outDir, "mcp.json");

  const manifest = loadManifest(manifestPath);

  if (!manifest) {
    console.error(
      `MCP manifest not found at ${manifestPath}. Run 'tome build' first.`
    );
    process.exit(1);
  }

  const server = createMcpServer(manifest);
  const transport = new StdioServerTransport();
  await server.connect(transport);

  // ── GRACEFUL SHUTDOWN ──────────────────────────────────

  const shutdown = async () => {
    try {
      await server.close();
    } catch {
      // Ignore errors during shutdown
    }
    process.exit(0);
  };

  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);

  return { server, transport };
}
