import type { IncomingMessage, ServerResponse } from "node:http";
import { serveChatRequest } from "./chat-http.js";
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

  return serveChatRequest(req, res, createChatHandler({
    provider: ai.provider, apiKey: key, model: ai.model, siteName: config.name, loadIndex,
  }));
}
