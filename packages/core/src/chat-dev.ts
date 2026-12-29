import type { IncomingMessage, ServerResponse } from "node:http";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { TLSSocket } from "node:tls";
import { createChatHandler, type ChatHandlerOptions } from "./chat-handler.js";
import type { TomeConfig } from "./config.js";

export async function serveChat(
  req: IncomingMessage, res: ServerResponse, config: TomeConfig, loadIndex: ChatHandlerOptions["loadIndex"],
) {
  const ai = config.ai!;
  const key = process.env[ai.apiKeyEnv]?.trim();
  if (!key || ai.provider === "custom") {
    res.writeHead(req.method === "GET" ? 200 : 503, {
      "Content-Type": "application/json", "Cache-Control": "no-store",
    });
    res.end(JSON.stringify({ available: false, missingKey: ai.provider === "custom" ? undefined : ai.apiKeyEnv }));
    return;
  }

  const controller = new AbortController();
  res.once("close", () => {
    if (!res.writableFinished) controller.abort();
  });
  try {
    const handle = createChatHandler({
      provider: ai.provider, apiKey: key, model: ai.model, siteName: config.name, loadIndex,
    });
    const protocol = (req.socket as TLSSocket).encrypted ? "https" : "http";
    const headers = new Headers();
    for (const [name, value] of Object.entries(req.headers)) {
      if (value != null) headers.set(name, String(value));
    }
    const init: RequestInit & { duplex: "half" } = {
      method: req.method, headers, signal: controller.signal, duplex: "half",
      body: req.method === "POST" ? Readable.toWeb(req) as ReadableStream<Uint8Array> : undefined,
    };
    const response = await handle(new Request(`${protocol}://${req.headers.host}${req.url}`, init));
    if (res.destroyed) return;
    res.writeHead(response.status, Object.fromEntries(response.headers));
    if (response.body) await pipeline(Readable.fromWeb(response.body), res);
    else res.end();
  } catch {
    if (res.destroyed) return;
    if (res.headersSent) res.destroy();
    else res.writeHead(500).end("Chat is unavailable.");
  }
}
