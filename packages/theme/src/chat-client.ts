import type { ChatEvent } from "@tomehq/core/chat-handler";

export type Source = Extract<ChatEvent, { type: "sources" }>["sources"][number];
export interface Exchange {
  question: string;
  answer: string;
  sources: Source[];
  state: "waiting" | "streaming" | "done" | "no_answer" | "error" | "stopped";
  error?: string;
}

export interface ChatScope {
  endpoint: string;
  version?: string;
  locale?: string;
  onUnavailable?: () => void;
}

export const limit = 2000;

function requestBody({ version, locale }: ChatScope, question: string, previous?: Exchange) {
  const messages = [{ role: "user", content: question }];
  const serialize = () => JSON.stringify({ messages, page: location.pathname, version, locale });
  const answer = previous && Array.from(previous.answer).slice(0, limit).join("");
  if (previous?.question.trim() && Array.from(previous.question).length <= limit && answer?.trim()) {
    messages.unshift(
      { role: "user", content: previous.question },
      { role: "assistant", content: answer },
    );
    if (new TextEncoder().encode(serialize()).length > 32768) messages.splice(0, 2);
  }
  return serialize();
}

export async function streamChat(
  scope: ChatScope, question: string, previous: Exchange | undefined,
  signal: AbortSignal, update: (exchange: Exchange) => void,
) {
  const turn: Exchange = { question, answer: "", sources: [], state: "waiting" };
  update({ ...turn });
  try {
    const response = await fetch(scope.endpoint, {
      method: "POST", signal, redirect: "error", headers: { "Content-Type": "application/json" },
      body: requestBody(scope, question, previous),
    });
    if (response.status === 404) scope.onUnavailable?.();
    if (response.status === 429) {
      update({ ...turn, state: "error", error: "Too many questions. Please try again later." });
      return;
    }
    if (!response.ok || !response.body) throw new Error("Chat unavailable");
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    try {
      while (!signal.aborted) {
        const { done, value } = await reader.read();
        const lines = (buffer + decoder.decode(value, { stream: !done })).split("\n");
        buffer = done ? "" : lines.pop()!;
        for (const line of lines) {
          if (!line.trim()) continue;
          const event: ChatEvent = JSON.parse(line);
          switch (event.type) {
            case "sources":
              turn.sources = event.sources;
              continue;
            case "text":
              turn.state = "streaming";
              turn.answer += event.text;
              update({ ...turn });
              continue;
            case "error":
              if (event.available === false) scope.onUnavailable?.();
              turn.error = event.message;
              break;
            case "done":
            case "no_answer":
              break;
            default:
              throw new Error("Unexpected chat event");
          }
          update({ ...turn, state: event.type });
          return;
        }
        if (done) throw new Error("Missing final chat event");
      }
    } finally {
      void reader.cancel().catch(() => {});
    }
  } catch {
    if (!signal.aborted) update({ ...turn, state: "error", error: "Couldn’t finish the answer." });
  }
}
