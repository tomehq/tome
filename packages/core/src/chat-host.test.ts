import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createChatWorker } from "./chat-host.js";

const provider = vi.fn().mockRejectedValue(new Error("unexpected provider call"));
beforeEach(() => { vi.stubGlobal("fetch", provider.mockClear()); });
afterEach(() => { vi.unstubAllGlobals(); });

it("checks the Worker limit before processing POSTs and fails closed on binding errors", async () => {
  const worker = createChatWorker("/docs", "MY_KEY");
  const path = "https://example.org/docs/_tome/";
  const assets = vi.fn(async (url: string) => {
    if (url === path + "chat-config.json") return Response.json({ siteName: "Site", provider: "anthropic" });
    if (url === path + "chat-index.json") return Response.json({
      sections: [{ title: "Setup", heading: "Setup", url: "/docs/", text: "Install Tome" }],
    });
    return new Response(null, { status: 404 });
  });
  const limit = vi.fn(async () => ({ success: false }));
  const env = { ASSETS: { fetch: assets }, CHAT_LIMIT: { limit }, MY_KEY: "test-key" };
  const url = path + "chat";
  expect((await worker.fetch(new Request(path + "other"), env)).status).toBe(404);
  const missing = await worker.fetch(new Request(url), { ...env, MY_KEY: "" });
  expect(await missing.json()).toEqual({ available: false });
  expect(assets).not.toHaveBeenCalled();
  expect(await (await worker.fetch(new Request(url), env)).json()).toEqual({ available: true });
  expect(assets.mock.calls.map(([url]) => url)).toEqual([path + "chat-config.json"]);
  expect(limit).not.toHaveBeenCalled();

  for (const ip of ["192.0.2.1", "192.0.2.2"]) {
    const response = await worker.fetch(new Request(url, {
      method: "POST", headers: { "CF-Connecting-IP": ip, "Content-Type": "application/json" },
      body: JSON.stringify({ messages: [{ role: "user", content: "install" }] }),
    }), env);
    expect(response.status).toBe(429);
    expect(response.headers.get("Retry-After")).toBe("60");
    expect(limit).toHaveBeenLastCalledWith({ key: ip });
  }
  limit.mockRejectedValueOnce(new Error("binding failed"));
  const failure = await worker.fetch(new Request(url, { method: "POST" }), env);
  expect(failure.status).toBe(503);
  expect(provider).not.toHaveBeenCalled();
  expect(assets.mock.calls.map(([url]) => url)).toEqual([path + "chat-config.json"]);

  limit.mockResolvedValueOnce({ success: true });
  const allowed = await worker.fetch(new Request(url, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ messages: [{ role: "user", content: "aardvark" }] }),
  }), env);
  expect(await allowed.text()).toContain("no_answer");
  expect(assets.mock.calls.map(([url]) => url)).toEqual([path + "chat-config.json", path + "chat-index.json"]);
});

it("keeps the Worker fallback inside the docs base and respects a static 404", async () => {
  const worker = createChatWorker("/docs");
  const get = (path: string) => worker.fetch(new Request("https://example.org" + path), env);
  const assets = vi.fn(async (url: string) => url.endsWith("/docs/")
    ? new Response("home") : new Response(null, { status: 404 }));
  const env = { ASSETS: { fetch: assets }, CHAT_LIMIT: { limit: vi.fn() } };
  expect((await get("/other")).status).toBe(404);
  expect((await get("/docs/missing.css")).status).toBe(404);
  expect(assets).not.toHaveBeenCalled();
  expect(await (await get("/docs/hidden")).text()).toBe("home");
  expect(assets.mock.calls.map(([url]) => url)).toEqual(["https://example.org/docs/404", "https://example.org/docs/"]);
  assets.mockResolvedValueOnce(new Response("custom", { headers: { "Content-Type": "text/html" } }));
  const missing = await get("/docs/unknown");
  expect(missing.status).toBe(404);
  expect(await missing.text()).toBe("custom");
  expect(env.CHAT_LIMIT.limit).not.toHaveBeenCalled();
});
