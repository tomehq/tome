import type { ChatIndex } from "./chat.js";
import { createChatHandler, type ChatHandlerOptions } from "./chat-handler.js";

type Settings = Pick<ChatHandlerOptions, "siteName" | "provider" | "model">;
type ReadAsset = (file: string, signal: AbortSignal) => Promise<unknown>;

/** One cache per immutable deployment. Never retain a request, key or pending I/O. */
export function createHostedChat() {
  let settings: Settings | undefined;
  let index: ChatIndex | undefined;

  return async (
    request: Request, key: string | undefined, read: ReadAsset,
    beforeProvider?: ChatHandlerOptions["beforeProvider"],
  ) => {
    const apiKey = key?.trim();
    if (apiKey) {
      try {
        settings ??= await read("chat-config.json", request.signal) as Settings;
        const { siteName, provider, model } = settings;
        return await createChatHandler({
          siteName, provider, model, apiKey, beforeProvider,
          async loadIndex(signal) {
            return index ??= await read("chat-index.json", signal) as ChatIndex;
          },
        })(request);
      } catch {
        if (!request.signal.aborted) console.error("Could not start chat. Check the Tome build and AI settings.");
      }
    }
    return Response.json({ available: false }, {
      status: request.method === "GET" ? 200 : 503, headers: { "Cache-Control": "no-store" },
    });
  };
}

interface Bindings {
  ASSETS: { fetch(url: string, init?: RequestInit): Promise<Response> };
  CHAT_LIMIT: { limit(options: { key: string }): Promise<{ success: boolean }> };
  [name: string]: unknown;
}

/** Cloudflare Workers with Static Assets. */
export function createChatWorker(basePath: string, keyName = "TOME_AI_KEY") {
  const chat = createHostedChat();
  const prefix = basePath + "/_tome/";
  return {
    async fetch(request: Request, env: Bindings): Promise<Response> {
      const url = new URL(request.url);
      if (url.pathname !== prefix + "chat") return new Response(null, { status: 404 });
      const key = env[keyName];
      return chat(request, typeof key === "string" ? key : undefined, async (file, signal) => {
        const response = await env.ASSETS.fetch(url.origin + prefix + file, { signal });
        if (!response.ok) throw new Error("Missing chat asset");
        return response.json();
      }, async () => {
        const ip = request.headers.get("CF-Connecting-IP") ?? "unknown";
        return (await env.CHAT_LIMIT.limit({ key: ip })).success;
      });
    },
  };
}
