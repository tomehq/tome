import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { createServer as createHttpServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { once } from "node:events";
import { createServer } from "vite";
import { expect, it, vi } from "vitest";
import tomePlugin from "./vite-plugin.js";

it("streams dev answers from a local provider, refreshes pages, and cancels on disconnect", async () => {
  const root = mkdtempSync(join(tmpdir(), "tome-chat-"));
  mkdirSync(join(root, "pages"));
  writeFileSync(join(root, "tome.config.mjs"), `export default {
    name: "Test", basePath: "/docs/", ai: { enabled: true, provider: "openai", apiKeyEnv: "VITE_TEST_CHAT_KEY" }
  }`);
  const file = join(root, "pages", "index.md");
  writeFileSync(file, "# Settings\n\n## First\n\nConfigure widgets.");
  const calls: { key?: string; body: string }[] = [];
  let finish: () => void;
  let disconnected = false;
  const provider = createHttpServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    calls.push({ key: req.headers.authorization, body });
    res.writeHead(200, { "content-type": "text/event-stream" });
    res.write('data: {"choices":[{"delta":{"content":"Start [1]"}}]}\n\n');
    finish = () => res.end('data: {"choices":[{"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n');
    if (calls.length === 2) res.on("close", () => { disconnected = true; });
  });
  const http = globalThis.fetch;
  vi.stubEnv("VITE_TEST_CHAT_KEY", "server-only");
  const server = await createServer({
    root, configFile: false, plugins: tomePlugin({ root }), logLevel: "silent",
    server: { host: "127.0.0.1", port: 0 }, optimizeDeps: { noDiscovery: true },
  });
  try {
    provider.listen(0, "127.0.0.1");
    await once(provider, "listening");
    const address = provider.address();
    if (!address || typeof address === "string") throw new Error("Missing provider address");
    vi.stubGlobal("fetch", (url: string, init: RequestInit) => {
      if (url !== "https://api.openai.com/v1/chat/completions") throw new Error("Unexpected provider");
      return http("http://127.0.0.1:" + address.port, init);
    });
    await server.listen();
    const base = server.resolvedUrls!.local[0];
    const endpoint = new URL("_tome/chat", base);
    expect(endpoint.pathname).toBe("/docs/_tome/chat");
    expect(server.config.env).not.toHaveProperty("VITE_TEST_CHAT_KEY");
    vi.stubEnv("VITE_TEST_CHAT_KEY", undefined);
    expect(await (await http(endpoint)).json()).toEqual({ available: false, missingKey: "VITE_TEST_CHAT_KEY" });
    vi.stubEnv("VITE_TEST_CHAT_KEY", "server-only");
    expect(await (await http(endpoint)).json()).toEqual({ available: true });
    const ask = (content: string, origin = endpoint.origin, signal?: AbortSignal) => http(endpoint, {
      method: "POST", headers: { "Content-Type": "application/json", Origin: origin }, signal,
      body: JSON.stringify({ messages: [{ role: "user", content }] }),
    });
    expect((await ask("widgets", "https://elsewhere.invalid")).status).toBe(403);
    expect((await ask("a".repeat(33000))).status).toBe(413);
    expect(calls).toHaveLength(0);
    const response = await ask("widgets");
    const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader();
    let chunk = (await reader.read()).value!;
    while (!chunk.includes("Start [1]")) chunk += (await reader.read()).value;
    expect(chunk).toContain("/docs/#first");
    expect(calls[0].key).toBe("Bearer server-only");
    expect(JSON.parse(calls[0].body).model).toBe("gpt-6-luna");
    finish!();
    expect((await reader.read()).value).toContain('"type":"done"');

    const reload = new Promise<void>(resolve => {
      const send = server.ws.send.bind(server.ws);
      vi.spyOn(server.ws, "send").mockImplementation((payload: any) => {
        if (payload.type === "full-reload") resolve();
        send(payload);
      });
    });
    writeFileSync(file, "# Settings\n\n## Second\n\nConfigure gizmos.");
    await reload;
    expect(await (await ask("widgets")).text()).toContain("no_answer");
    const controller = new AbortController();
    const second = await ask("gizmos", endpoint.origin, controller.signal);
    const first = await second.body!.getReader().read();
    expect(new TextDecoder().decode(first.value)).toContain("/docs/#second");
    controller.abort();
    await vi.waitFor(() => expect(disconnected).toBe(true));
  } finally {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    provider.closeAllConnections();
    provider.close();
    await server.close();
    rmSync(root, { recursive: true, force: true });
  }
}, 15000);
