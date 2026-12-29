import type { IncomingMessage, ServerResponse } from "node:http";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { TLSSocket } from "node:tls";

/** Bridge the request and response streams without buffering an answer. */
export async function serveChatRequest(
  req: IncomingMessage, res: ServerResponse, handle: (request: Request) => Promise<Response>, origin?: string,
) {
  const controller = new AbortController();
  res.once("close", () => {
    if (!res.writableFinished) controller.abort();
  });
  try {
    const protocol = (req.socket as TLSSocket).encrypted ? "https" : "http";
    const headers = new Headers();
    for (const [name, value] of Object.entries(req.headers)) {
      if (value != null) headers.set(name, String(value));
    }
    // Cancelling an oversized body must leave the socket open for the 413.
    const input = req.method === "POST"
      ? Readable.from(req.iterator({ destroyOnReturn: false }), { objectMode: false })
      : undefined;
    const init: RequestInit & { duplex: "half" } = {
      method: req.method, headers, signal: controller.signal, duplex: "half",
      body: input ? Readable.toWeb(input) as ReadableStream<Uint8Array> : undefined,
    };
    const response = await handle(new Request((origin ?? `${protocol}://${req.headers.host}`) + req.url, init));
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
