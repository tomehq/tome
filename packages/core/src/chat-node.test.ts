import { createServer, type Server } from "node:http";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createTomeServer } from "./chat-node.js";

let origin: string;
let endpoint: string;
const client = fetch;
let server: Server;
let root: string;
let upstream: AbortSignal;
let finish: () => void;

const provider = vi.fn(async (_url: string, init: RequestInit) => {
  upstream = init.signal!;
  const encoder = new TextEncoder();
  return new Response(new ReadableStream({
    start(body) {
      function send(content: string, finish_reason: string | null = null) {
        const data = { choices: [{ delta: { content }, finish_reason }] };
        body.enqueue(encoder.encode("data: " + JSON.stringify(data) + "\n\n"));
      }
      send("first");
      finish = () => {
        send(" last", "stop");
        body.enqueue(encoder.encode("data: [DONE]\n\n"));
        body.close();
      };
    },
  }));
});

function ask(ip = "192.0.2.1", content = "install") {
  return client(endpoint, {
    method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": ip, origin },
    body: JSON.stringify({ messages: [{ role: "user", content }] }),
  });
}

beforeEach(async () => {
  vi.stubEnv("TOME_AI_KEY", "test-only");
  vi.stubGlobal("fetch", provider.mockClear());
  root = mkdtempSync(join(tmpdir(), "tome-http-"));
  mkdirSync(join(root, "_tome"));
  writeFileSync(join(root, "index.html"), "home");
  writeFileSync(join(root, "_tome/chat-config.json"), JSON.stringify({
    siteName: "Docs", provider: "openai", model: "test-model",
  }));
  writeFileSync(join(root, "_tome/chat-index.json"), JSON.stringify({
    sections: [{ title: "Install", heading: "Install", text: "Install Tome", url: "/docs/" }],
  }));
  server = createServer(createTomeServer({ directory: root, basePath: "/docs", perMinute: 1 }));
  await new Promise<void>((resolve, reject) => {
    // Don't return pooled sockets to the client across separate server instances.
    server.maxRequestsPerSocket = 1;
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Missing test server port");
  origin = "http://127.0.0.1:" + address.port;
  endpoint = origin + "/docs/_tome/chat";
});

afterEach(async () => {
  server.closeAllConnections();
  await new Promise<void>(resolve => server.close(() => resolve()));
  rmSync(root, { recursive: true, force: true });
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("serves the built site and streams before the provider finishes", async () => {
  expect(await (await client(origin + "/docs/")).text()).toBe("home");
  expect((await client(origin + "/_tome/chat")).status).toBe(404);
  expect(await (await client(endpoint)).json()).toEqual({ available: true });
  const response = await ask();
  expect(response.status).toBe(200);
  const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader();
  let text = "";
  while (!text.includes("first")) {
    const chunk = await reader.read();
    expect(chunk.done).toBe(false);
    text += chunk.value;
  }
  expect(provider.mock.calls[0][0]).toBe("https://api.openai.com/v1/chat/completions");
  expect(JSON.parse(String(provider.mock.calls[0][1].body)).model).toBe("test-model");
  finish();
  while (true) {
    const chunk = await reader.read();
    if (chunk.done) break;
    text += chunk.value;
  }
  expect(text).toContain(" last");
  expect(text).toContain('"type":"done"');
  expect(text).not.toContain("test-only");
});

it("serves redirect files at clean paths before the custom 404", async () => {
  writeFileSync(join(root, "404.html"), "custom");
  writeFileSync(join(root, "legacy.html"), '<meta http-equiv="refresh" content="0;url=/docs/new">');
  for (const path of ["legacy", "legacy/"]) {
    const page = await client(origin + "/docs/" + path);
    expect(page.status).toBe(200);
    expect(await page.text()).toContain("url=/docs/new");
  }
});

it("uses the app for page routes until a custom 404 exists, never for missing assets", async () => {
  for (const path of ["api-reference", "private/guide/"]) {
    const page = await client(origin + "/docs/" + path);
    expect(page.status).toBe(200);
    expect(page.headers.get("cache-control")).toBe("no-cache");
    expect(await page.text()).toBe("home");
  }
  expect((await client(origin + "/docs/missing.js")).status).toBe(404);
  expect((await client(origin + "/docs/_tome/unknown")).status).toBe(404);
  writeFileSync(join(root, "404.html"), "custom");
  const missing = await client(origin + "/docs/unknown");
  expect(missing.status).toBe(404);
  expect(await missing.text()).toBe("custom");
  for (const path of ["/docs/missing.js", "/docs/missing.png", "/docs/a.css", "/elsewhere"]) {
    const response = await client(origin + path);
    expect(response.status).toBe(404);
    expect(await response.text()).toBe("");
  }
});

it("caches hashed assets but revalidates HTML", async () => {
  mkdirSync(join(root, "assets"));
  for (const file of ["index-C99_v19t.js", "index.js"]) {
    writeFileSync(join(root, "assets", file), "script");
  }
  const head = async (file: string) => (await client(origin + "/docs/" + file, { method: "HEAD" })).headers;
  expect((await head("assets/index-C99_v19t.js")).get("cache-control")).toBe("public, max-age=31536000, immutable");
  expect((await head("assets/index.js")).get("cache-control")).toBeNull();
  expect((await head("")).get("cache-control")).toBe("no-cache");
});

it("counts unanswered POSTs and returns the remaining time until the window resets", async () => {
  const now = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 61_000);
  expect(await (await ask(undefined, "aardvark")).text()).toContain("no_answer");
  now.mockReturnValue(Date.now() + 25_500);
  const limited = await ask();
  expect(limited.status).toBe(429);
  expect(limited.headers.get("retry-after")).toBe("35");
  expect(await (await client(endpoint)).json()).toEqual({ available: true });
  now.mockReturnValue(Date.now() + 34_500);
  expect(await (await ask(undefined, "aardvark")).text()).toContain("no_answer");
  expect(provider).not.toHaveBeenCalled();
});

it("aborts the provider on disconnect and limits the peer despite spoofed forwarding headers", async () => {
  const response = await ask();
  expect(upstream.aborted).toBe(false);
  await response.body!.cancel();
  await vi.waitFor(() => expect(upstream.aborted).toBe(true));
  expect((await ask("192.0.2.2")).status).toBe(429);
  expect(provider).toHaveBeenCalledTimes(1);
});

it("hides chat and refuses questions without a key", async () => {
  vi.stubEnv("TOME_AI_KEY", "");
  expect(await (await client(endpoint)).json()).toEqual({ available: false });
  expect((await ask()).status).toBe(503);
  expect(provider).not.toHaveBeenCalled();
});

it("rejects other methods and oversized bodies", async () => {
  expect((await client(endpoint, { method: "PUT" })).status).toBe(405);
  expect((await ask(undefined, "a".repeat(100_000))).status).toBe(413);
  expect(provider).not.toHaveBeenCalled();
});

it("rejects cross-origin submissions", async () => {
  expect((await client(endpoint, { method: "POST", headers: { origin: "https://example.org" } })).status).toBe(403);
  expect(provider).not.toHaveBeenCalled();
});
