import type { ChatHandlerOptions } from "./chat-handler.js";
import { readBytes } from "./chat-stream.js";

export const defaultChatModel = {
  anthropic: "claude-sonnet-5-6",
  openai: "gpt-6-luna",
};

function requestAnswer(
  { provider, apiKey, model }: Required<ChatHandlerOptions>,
  system: string,
  content: string,
  signal: AbortSignal,
): Promise<Response> {
  const headers = new Headers({ "Content-Type": "application/json" });
  const user = { role: "user", content };
  const init = { method: "POST", headers, signal, redirect: "error" } as const;
  if (provider === "anthropic") {
    headers.set("x-api-key", apiKey);
    headers.set("anthropic-version", "2023-06-01");
    // Sonnet 5.6 always thinks. Its output budget includes those tokens.
    const sonnet = model.startsWith(defaultChatModel.anthropic);
    const haiku = model.startsWith("claude-haiku-5-5");
    return fetch("https://api.anthropic.com/v1/messages", {
      ...init,
      body: JSON.stringify({
        model, stream: true, system, messages: [user],
        max_tokens: sonnet ? 1536 : 1024,
        output_config: sonnet || haiku ? { effort: "low" } : undefined,
        thinking: haiku ? { type: "disabled" } : undefined,
      }),
    });
  }

  headers.set("Authorization", "Bearer " + apiKey);
  return fetch("https://api.openai.com/v1/chat/completions", {
    ...init,
    body: JSON.stringify({
      model, stream: true, messages: [{ role: "system", content: system }, user],
      max_completion_tokens: 1024,
      reasoning_effort: model.startsWith(defaultChatModel.openai) ? "none" : undefined,
    }),
  });
}

// Decode bytes before splitting lines. A blank line commits one SSE event.
async function* eventData(response: Response, signal: AbortSignal) {
  if (!response.body) throw new Error("Missing provider stream");
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let pending = "";
  let data: string[] = [];
  for await (const bytes of readBytes(response.body, signal)) {
    const lines = (pending + decoder.decode(bytes, { stream: true })).split(/\r?\n/);
    pending = lines.pop()!;
    for (const line of lines) {
      if (line.startsWith("data:")) data.push(line.slice(5).trimStart());
      if (!line && data.length) {
        yield data.join("\n");
        data = [];
      }
    }
  }
  throw new Error("Provider stream ended early");
}

export class ProviderBusy extends Error {}

export async function* streamAnswer(
  options: Required<ChatHandlerOptions>, system: string, content: string, signal: AbortSignal,
): AsyncGenerator<string> {
  let response: Response | undefined;
  try {
    response = await requestAnswer(options, system, content, signal);
    signal.throwIfAborted();
    if (!response.ok) {
      void response.body?.cancel().catch(() => {});
      if ([429, 503, 529].includes(response.status)) throw new ProviderBusy();
      throw new Error("Provider request failed");
    }
    yield* answerText(options.provider, response, signal);
  } catch (error) {
    if (!signal.aborted) {
      const id = response?.headers.get("request-id") ?? response?.headers.get("x-request-id");
      const requestId = id && /^[\w-]{1,128}$/.test(id) && !id.includes(options.apiKey) ? id : null;
      console.error("Chat provider error", { status: response?.status ?? null, requestId });
    }
    throw error;
  }
}

async function* answerText(provider: ChatHandlerOptions["provider"], response: Response, signal: AbortSignal) {
  const openai = provider === "openai";
  let finished = false;
  for await (const data of eventData(response, signal)) {
    if (openai && data === "[DONE]") break;
    const event = JSON.parse(data);
    if (!openai && event.type === "message_stop") break;
    if (event.error || event.type === "error") {
      const busy = ["overloaded_error", "rate_limit_error", "rate_limit_exceeded", "server_is_overloaded"];
      if (busy.includes(event.error?.type) || busy.includes(event.error?.code)) throw new ProviderBusy();
      throw new Error("Provider stream error");
    }

    if (openai) {
      const choice = event.choices[0];
      if (!choice) continue;
      if (choice.delta?.refusal != null) throw new Error("Provider refused");
      if (choice.finish_reason != null) {
        if (choice.finish_reason !== "stop") throw new Error("Incomplete answer");
        finished = true;
      }
      if (choice.delta?.content) yield choice.delta.content;
    } else if (event.type === "message_delta" && event.delta.stop_reason != null) {
      if (event.delta.stop_reason !== "end_turn") throw new Error("Incomplete answer");
      finished = true;
    } else if (event.type === "content_block_delta" && event.delta.type === "text_delta") {
      yield event.delta.text;
    }
  }
  if (!finished) throw new Error("Missing finish reason");
}
