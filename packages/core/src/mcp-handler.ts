import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { readBytes } from "./chat-stream.js";
import { createMcpServer } from "./mcp-protocol.js";
import { callTool, tools, type McpManifest } from "./mcp-tools.js";

export type { McpManifest };

const current = "2026-07-28";
const supported = [current, "2025-11-25", "2025-06-18", "2025-03-26"];
const prefix = "io.modelcontextprotocol/";
const bodyLimit = 32 * 1024;

function object(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function error(status: number, code: number, message: string, id?: unknown, data?: unknown) {
  return Response.json({ jsonrpc: "2.0", id, error: { code, message, data } }, { status });
}

function decodeName(header: string | null) {
  if (!header?.startsWith("=?base64?") || !header.endsWith("?=")) return header;
  try {
    const bytes = Uint8Array.from(atob(header.slice(9, -2)), c => c.charCodeAt(0));
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

// SDK 1.x implements the initialize handshake through 2025-11-25.
// New clients send capabilities and mirrored HTTP headers on each request.
function modernRequest(headers: Headers, message: Record<string, unknown>, manifest: McpManifest) {
  const { id, method, params } = message;
  const meta = object(params) && object(params._meta) ? params._meta : {};
  const version = meta[prefix + "protocolVersion"];
  const name = object(params) && (method === "resources/read" ? params.uri : params.name);
  const needsName = method === "tools/call" || method === "resources/read" || method === "prompts/get";
  if (headers.get("mcp-method") !== method || !headers.has("mcp-protocol-version") ||
      (version !== undefined && version !== headers.get("mcp-protocol-version")) ||
      (needsName && (typeof name !== "string" || decodeName(headers.get("mcp-name")) !== name))) {
    return error(400, -32020, "Missing or mismatched MCP headers", id);
  }
  if (!object(params) || version !== current || !object(meta[prefix + "clientCapabilities"])) {
    return error(400, -32602, "Invalid request metadata", id);
  }
  function complete(result: object) {
    const _meta = { [prefix + "serverInfo"]: { name: manifest.name, version: manifest.version } };
    return Response.json({ jsonrpc: "2.0", id, result: { resultType: "complete", _meta, ...result } });
  }
  switch (method) {
    case "server/discover":
      return complete({ supportedVersions: supported, capabilities: { tools: {} } });
    case "tools/list": return complete({ tools });
    case "tools/call":
      if (typeof name !== "string" || !tools.some(t => t.name === name) ||
          (params.arguments !== undefined && !object(params.arguments))) {
        return error(400, -32602, "Unknown tool or invalid arguments", id);
      }
      return complete(callTool(manifest, name, params.arguments));
    default: return error(404, -32601, "Method not found", id);
  }
}

async function post(request: Request, manifest: McpManifest) {
  const { headers } = request;
  const media = headers.get("accept")?.toLowerCase().split(",").map(s => s.split(";")[0].trim());
  if (!media?.includes("application/json") || !media.includes("text/event-stream")) {
    return error(406, -32600, "Accept application/json and text/event-stream");
  }
  if (headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
    return error(415, -32600, "Expected application/json");
  }
  if (Number(headers.get("content-length")) > bodyLimit) return error(413, -32600, "Request too large");
  let message: unknown;
  try {
    if (!request.body) return error(400, -32700, "Empty request");
    const buffer = new Uint8Array(bodyLimit);
    let size = 0;
    for await (const bytes of readBytes(request.body, request.signal)) {
      if (size + bytes.length > bodyLimit) return error(413, -32600, "Request too large");
      buffer.set(bytes, size);
      size += bytes.length;
    }
    message = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(buffer.subarray(0, size)));
  } catch {
    return error(400, -32700, "Invalid JSON");
  }
  if (!object(message) || message.jsonrpc !== "2.0" || typeof message.method !== "string" ||
      "result" in message || "error" in message ||
      (message.id !== undefined && typeof message.id !== "string" && !Number.isSafeInteger(message.id)) ||
      (message.params !== undefined && !object(message.params))) {
    return error(400, -32600, "Expected one JSON-RPC request or notification");
  }
  const version = headers.get("mcp-protocol-version");
  if (version !== null && !supported.includes(version)) {
    return error(400, -32022, "Unsupported protocol version", message.id, { supported, requested: version });
  }
  if (message.id === undefined) return new Response(null, { status: 202 });
  const params = message.params;
  if (version === current || headers.has("mcp-method") || message.method === "server/discover" ||
      (object(params) && object(params._meta) && prefix + "protocolVersion" in params._meta)) {
    return modernRequest(headers, message, manifest);
  }

  const server = createMcpServer(manifest);
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined, enableJsonResponse: true,
  });
  await server.connect(transport);
  try {
    return await transport.handleRequest(request, { parsedBody: message });
  } finally {
    await server.close();
  }
}

export interface McpHandlerOptions {
  manifest: McpManifest;
  /** Additional trusted browser origins. Same-origin requests are always allowed. */
  allowOrigin?: (origin: string) => boolean;
}

export function createMcpHandler({ manifest, allowOrigin }: McpHandlerOptions) {
  return async (request: Request): Promise<Response> => {
    const url = new URL(request.url);
    const origin = request.headers.get("origin");
    const headers = new Headers({ "Cache-Control": "no-store", Vary: "Origin" });
    if (origin !== null) {
      let valid = false;
      try {
        const source = new URL(origin);
        valid = source.origin === origin && /^https?:$/.test(source.protocol) &&
          (origin === url.origin || !!allowOrigin?.(origin));
      } catch { /* Reject malformed and opaque origins. */ }
      if (!valid) return new Response(null, { status: 403, headers });
      headers.set("Access-Control-Allow-Origin", origin);
    }
    if (request.method === "OPTIONS") {
      headers.set("Access-Control-Allow-Methods", "POST, OPTIONS");
      headers.set("Access-Control-Allow-Headers", "Accept, Content-Type, MCP-Protocol-Version, Mcp-Method, Mcp-Name");
      return new Response(null, { status: 204, headers });
    }
    if (request.method !== "POST") {
      headers.set("Allow", "POST, OPTIONS");
      return new Response(null, { status: 405, headers });
    }
    const response = await post(request, { ...manifest, origin: url.origin });
    headers.forEach((value, key) => response.headers.set(key, value));
    return response;
  };
}
