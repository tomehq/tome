import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  ListResourcesRequestSchema,
  ReadResourceRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import { tools, callTool, getPage, type McpManifest } from "./mcp-tools.js";

export function createMcpServer(manifest: McpManifest): Server {
  const server = new Server(
    { name: manifest.name, version: manifest.version },
    { capabilities: { tools: {}, resources: {} } }
  );

  server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools }));
  server.setRequestHandler(CallToolRequestSchema, async ({ params }) =>
    callTool(manifest, params.name, params.arguments));

  // ── RESOURCES ─────────────────────────────────────────

  server.setRequestHandler(ListResourcesRequestSchema, async () => ({
    resources: manifest.pages.map((p) => ({
      uri: `docs://${p.url}`,
      name: p.title,
      description: p.description,
      mimeType: "text/plain",
    })),
  }));

  server.setRequestHandler(ReadResourceRequestSchema, async (request) => {
    const uri = request.params.uri;
    const url = uri.replace("docs://", "");
    const page = getPage(manifest.pages, url);
    if (!page) {
      throw new Error(`Page not found: ${url}`);
    }
    return {
      contents: [
        {
          uri,
          mimeType: "text/plain",
          text: page.content || `# ${page.title}\n\n${page.description}`,
        },
      ],
    };
  });

  return server;
}
