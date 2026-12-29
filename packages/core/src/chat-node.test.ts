import { createServer, type Server } from "node:http";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createTomeServer } from "./chat-node.js";

const origin = "http://127.0.0.1:8868";
const endpoint = origin + "/docs/_tome/chat";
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
    server.listen(8868, "127.0.0.1", resolve);
  });
});

afterEach(async () => {
  server.closeAllConnections();
  await new Promise<void>(resolve => server.close(() => resolve()));
  rmSync(root, { recursive: true, force: true });
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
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

it("aborts the provider on disconnect and limits the peer despite spoofed forwarding headers", async () => {
  expect(await (await ask(undefined, "aardvark")).text()).toContain("no_answer");
  const response = await ask();
  expect(upstream.aborted).toBe(false);
  await response.body!.cancel();
  await vi.waitFor(() => expect(upstream.aborted).toBe(true));
  expect(await (await ask("192.0.2.2")).text()).toContain('"type":"error"');
  expect(provider).toHaveBeenCalledTimes(1);
});

it("hides chat and refuses questions without a key", async () => {
  vi.stubEnv("TOME_AI_KEY", "");
  expect(await (await client(endpoint)).json()).toEqual({ available: false });
  expect((await ask()).status).toBe(503);
  expect(provider).not.toHaveBeenCalled();
});

it("rejects other methods, oversized bodies and cross-origin submissions", async () => {
  expect((await client(endpoint, { method: "PUT" })).status).toBe(405);
  expect((await ask(undefined, "a".repeat(100_000))).status).toBe(413);
  expect((await client(endpoint, { method: "POST", headers: { origin: "https://example.org" } })).status).toBe(403);
  expect(provider).not.toHaveBeenCalled();
});
