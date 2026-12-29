import { createServer } from "node:http";
import { once } from "node:events";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { expect, it } from "vitest";
import { createMcpHandler, type McpManifest } from "./mcp-handler.js";
import { callTool } from "./mcp-tools.js";

const page = {
  url: "/docs/guide", title: "Guide", description: "", tags: [], headings: ["Deploy"],
  content: "## Deploy\n\nUse the publish command.", offsets: [[0, 9, "deploy"]] as [number, number, string][],
};
const manifest: McpManifest = { name: "Manual", version: "1", pages: [page] };
const handle = createMcpHandler({ manifest });
const endpoint = "https://docs.example.org/mcp";
const headers = { accept: "application/json, text/event-stream", "content-type": "application/json" };
const version = "2026-07-28";
const meta = {
  "io.modelcontextprotocol/protocolVersion": version,
  "io.modelcontextprotocol/clientCapabilities": {},
};
function post(input: unknown, extra = {}) {
  return handle(new Request(endpoint, {
    method: "POST", headers: { ...headers, ...extra },
    body: typeof input === "string" ? input : JSON.stringify(input),
  }));
}

it("connects the official client over HTTP and reads the result of a natural-language search", async () => {
  const url = new URL("http://127.0.0.1:8873/mcp");
  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const bytes of req) chunks.push(bytes);
    const response = await handle(new Request(url, {
      method: req.method, headers: req.headers as Record<string, string>,
      body: chunks.length ? Buffer.concat(chunks) : undefined,
    }));
    res.writeHead(response.status, Object.fromEntries(response.headers));
    res.end(await response.text());
  });
  const client = new Client({ name: "test", version: "1" });
  const transport = new StreamableHTTPClientTransport(url);
  server.listen(8873, "127.0.0.1");
  try {
    await once(server, "listening");
    await client.connect(transport);
    expect(transport.sessionId).toBeUndefined();
    expect((await client.listTools()).tools.map(t => t.name)).toEqual(["search_docs", "get_page", "list_pages"]);
    async function call(name: string, args: Record<string, string>) {
      const result = await client.callTool({ name, arguments: args });
      expect(result.isError).toBeFalsy();
      return JSON.parse((result.content as { text: string }[])[0].text);
    }
    const [hit] = await call("search_docs", { query: "Which command do I use to deploy?" });
    expect(hit).toEqual({ title: "Guide", heading: "Deploy", url: url.origin + page.url + "#deploy",
      text: "Use the publish command." });
    expect((await call("get_page", { url: hit.url })).content).toEqual(page.content);
    expect((await call("list_pages", {}))[0].url).toBe(url.origin + page.url);
  } finally {
    await client.close();
    server.close();
    server.closeAllConnections();
  }
});

it("accepts only the site's own URLs and paginates metadata without page bodies", () => {
  const site = { ...manifest, origin: "https://docs.example.org" };
  for (const url of ["/docs/guide", "docs/guide/", "/docs/guide.md#deploy", site.origin + page.url + "/?a=b#deploy"]) {
    expect(JSON.parse(callTool(site, "get_page", { url }).content[0].text).content).toBe(page.content);
  }
  for (const url of ["//other.org/docs/guide", "https://other.org/docs/guide", "data:,docs/guide", "%XX"]) {
    expect(callTool(site, "get_page", { url })).toMatchObject({ isError: true });
  }
  site.pages = Array.from({ length: 51 }, (_, i) => ({ ...page, url: "/" + i }));
  const list = (offset: number) => JSON.parse(callTool(site, "list_pages", { offset }).content[0].text);
  expect(list(0)).toHaveLength(50);
  expect(list(0)[0]).not.toHaveProperty("content");
  expect(list(50)).toEqual([expect.objectContaining({ url: site.origin + "/50" })]);
  expect(list(51)).toEqual([]);
  expect(callTool(site, "list_pages", { offset: -1 })).toMatchObject({ isError: true });
  expect(callTool(site, "search_docs", { query: 42 })).toMatchObject({ isError: true });
});

it("supports discovery, per-request metadata, header checks and modern errors", async () => {
  const rpc = (method: string, params = {}, extra = {}) =>
    post({ jsonrpc: "2.0", id: 0, method, params: { _meta: meta, ...params } },
      { "mcp-protocol-version": version, "mcp-method": method, ...extra });
  expect(await (await rpc("server/discover")).json()).toMatchObject({
    id: 0, result: { resultType: "complete", supportedVersions: expect.arrayContaining([version]), capabilities: { tools: {} } },
  });
  expect(await (await rpc("tools/list")).json()).toMatchObject({ result: { tools: expect.any(Array) } });
  const params = { name: "get_page", arguments: { url: page.url } };
  const read = await rpc("tools/call", params, { "mcp-name": "=?base64?Z2V0X3BhZ2U=?=" });
  expect(await read.text()).toContain("publish command");
  for (const response of [await rpc("tools/call", params), await rpc("tools/list", {}, { "mcp-method": "ping" }),
    await rpc("tools/call", params, { "mcp-name": "search_docs" })]) {
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ id: 0, error: { code: -32020 } });
  }
  const unsupported = await rpc("ping", {}, { "mcp-protocol-version": "2099-01-01" });
  expect(unsupported.status).toBe(400);
  expect(await unsupported.json()).toMatchObject({ error: { code: -32022, data: { supported: expect.arrayContaining([version]) } } });
  expect((await rpc("ping")).status).toBe(404);
  const unknown = await rpc("unknown");
  expect(unknown.status).toBe(404);
  expect(await unknown.json()).toMatchObject({ error: { code: -32601 } });
  expect(await (await rpc("tools/list", { _meta: { ...meta, "io.modelcontextprotocol/clientCapabilities": null } })).json())
    .toMatchObject({ error: { code: -32602 } });
});

it("negotiates legacy initialization and accepts notifications without a session", async () => {
  const base = { jsonrpc: "2.0", id: 1, method: "initialize" };
  const init = await post({ ...base, params: {
    clientInfo: { name: "client", version: "1" }, protocolVersion: "2099-01-01", capabilities: {},
  } });
  expect(await init.json()).toMatchObject({ result: { protocolVersion: "2025-11-25" } });
  expect(init.headers.has("mcp-session-id")).toBe(false);
  const notification = await post({ jsonrpc: "2.0", method: "notifications/initialized" });
  expect(notification.status).toBe(202);
  expect(await notification.text()).toBe("");
  expect(await (await post({ ...base, method: "missing" })).json()).toMatchObject({ error: { code: -32601 } });
});

it("rejects malformed envelopes, batches, wrong media types, and oversized bodies", async () => {
  const ping = { jsonrpc: "2.0", id: 1, method: "ping" };
  for (const input of [[], [ping], [ping, ping], {}, { ...ping, id: null }, { ...ping, params: [] }]) {
    const response = await post(input);
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: { code: -32600 } });
  }
  expect(await (await post("{")).json()).toMatchObject({ error: { code: -32700 } });
  expect((await post(" ".repeat(32769))).status).toBe(413);
  expect((await post(ping, { "content-type": "text/plain" })).status).toBe(415);
  expect((await post(ping, { accept: "application/json" })).status).toBe(406);
});

it("checks browser origins, handles preflight and declines standalone streams or sessions", async () => {
  const origin = new URL(endpoint).origin;
  for (const method of ["GET", "DELETE", "PUT", "POST", "OPTIONS"]) {
    for (const bad of ["null", "https://elsewhere.example", "https://docs.example.org/path"]) {
      expect((await handle(new Request(endpoint, { method, headers: { origin: bad } }))).status).toBe(403);
    }
    if (method === "POST") continue;
    const response = await handle(new Request(endpoint, { method, headers: { origin } }));
    expect(response.status).toBe(method === "OPTIONS" ? 204 : 405);
    expect(response.headers.get("access-control-allow-origin")).toBe(origin);
    expect(response.headers.has("access-control-allow-credentials")).toBe(false);
  }
});
