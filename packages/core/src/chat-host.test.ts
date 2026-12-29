import { expect, it, vi } from "vitest";
import { createChatWorker } from "./chat-host.js";

it("loads only the settings for availability and checks the Worker binding before each paid request", async () => {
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

  const provider = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("unexpected provider call"));
  try {
    for (const ip of ["192.0.2.1", "192.0.2.2"]) {
      const response = await worker.fetch(new Request(url, {
        method: "POST", headers: { "CF-Connecting-IP": ip, "Content-Type": "application/json" },
        body: JSON.stringify({ messages: [{ role: "user", content: "install" }] }),
      }), env);
      expect(JSON.parse(await response.text()).type).toBe("error");
      expect(limit).toHaveBeenLastCalledWith({ key: ip });
    }
    expect(provider).not.toHaveBeenCalled();
    expect(assets.mock.calls.map(([url]) => url)).toEqual([path + "chat-config.json", path + "chat-index.json"]);
  } finally {
    provider.mockRestore();
  }
});
