import React from "react";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { streamChat } from "./chat-client.js";
import { ChatLauncher, useChat } from "./ChatLauncher.js";

const navigate = vi.fn();
let basePath: string;
function Site({ enabled = true, mobile = false, version = "v2", page = "intro" }) {
  const chat = useChat(enabled, basePath, page);
  return chat.available ? <ChatLauncher chat={chat} mobile={mobile} version={version}
    locale="ja" onSearch={vi.fn()} onNavigate={navigate} /> : null;
}

const fetchChat = vi.fn<typeof fetch>();
let output: ReadableStreamDefaultController<Uint8Array>;
beforeEach(({ task }) => {
  basePath = `/docs/${task.id}/`;
  fetchChat.mockReset().mockImplementation(async (_, init) => {
    if (!init?.method) return Response.json({ available: true });
    return new Response(new ReadableStream({ start(controller) { output = controller; } }));
  });
  vi.stubGlobal("fetch", fetchChat);
  navigate.mockClear();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const button = (name: string) => screen.getByRole("button", { name });
const input = () => screen.getByRole("textbox", { name: "Ask a question" });
const type = (value: string) => fireEvent.change(input(), { target: { value } });
async function open(mobile = false) {
  const view = render(<Site mobile={mobile} />);
  fireEvent.click(await screen.findByTestId("ai-chat-button"));
  await screen.findByRole("dialog", { name: "Ask AI" });
  return view;
}
function ask(text = "Configure?") {
  type(text);
  fireEvent.keyDown(input(), { key: "Enter" });
}
async function events(...items: unknown[]) {
  await act(async () => {
    const bytes = new TextEncoder().encode(items.map(item => JSON.stringify(item) + "\n").join(""));
    for (let i = 0; i < bytes.length; i += 3) output.enqueue(bytes.slice(i, i + 3));
  });
}
const text = (text: string) => ({ type: "text", text });
const done = { type: "done" };
const sources = { type: "sources", sources: [
  { number: 1, title: "Home", heading: "Start", url: "/docs/#start" },
  { number: 2, title: "Config", heading: "Install", url: "/docs/config#install" },
  { number: 3, title: "Secret", heading: "", url: "javascript:alert(1)" },
  { number: 4, title: "Unused", heading: "", url: "/docs/unused" },
] };

it.each([
  new Response("", { status: 404 }), new Response("<html>fallback</html>", { headers: { "Content-Type": "text/html" } }),
  Response.json({ available: false }), Response.json({ available: "true" }),
  Response.json({ available: false, missingKey: "PRIVATE" }),
])("hides chat when production returns %s", async response => {
  vi.stubEnv("DEV", false);
  fetchChat.mockResolvedValueOnce(response);
  await act(async () => { render(<Site />); });
  expect(fetchChat).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole("button")).toBeNull();
});

it("checks only enabled sites and caches across mounts even when storage is blocked", async () => {
  vi.stubEnv("DEV", false);
  vi.stubGlobal("sessionStorage", undefined);
  const view = render(<Site enabled={false} />);
  expect(fetchChat).not.toHaveBeenCalled();
  view.rerender(<Site />);
  await screen.findByTestId("ai-chat-button");
  view.unmount();
  await open();
  expect(fetchChat).toHaveBeenCalledTimes(1);
  expect(fetchChat.mock.calls[0][0]).toBe(basePath + "_tome/chat");
  expect(screen.getByText("AI answers can be wrong. Check the sources.")).toBeVisible();
});

it("checks again on a new page only after the cached answer expires", async () => {
  vi.stubEnv("DEV", false);
  vi.useFakeTimers();
  const { rerender } = render(<Site page="one" />);
  const visit = (page: string) => act(async () => { rerender(<Site page={page} />); });
  await act(() => vi.advanceTimersByTimeAsync(179_999));
  await visit("two");
  expect(screen.getByTestId("ai-chat-button")).toBeVisible();
  expect(fetchChat).toHaveBeenCalledTimes(1);

  // An idle tab makes no requests.
  await act(() => vi.advanceTimersByTimeAsync(1));
  expect(fetchChat).toHaveBeenCalledTimes(1);
  fetchChat.mockResolvedValueOnce(Response.json({ available: false }));
  await visit("three");
  expect(fetchChat).toHaveBeenCalledTimes(2);
  expect(screen.queryByTestId("ai-chat-button")).toBeNull();
  await act(() => vi.advanceTimersByTimeAsync(180_000));
  expect(fetchChat).toHaveBeenCalledTimes(2);
  await visit("four");
  expect(screen.getByTestId("ai-chat-button")).toBeVisible();
  expect(fetchChat).toHaveBeenCalledTimes(3);
});

it.each([
  new Response(null, { status: 404 }),
  new Response("<html>fallback</html>", { headers: { "Content-Type": "text/html; charset=utf-8" } }),
])("remembers that a static host has no chat after %s", async response => {
  vi.stubEnv("DEV", false);
  fetchChat.mockResolvedValueOnce(response);
  const { rerender } = render(<Site page="one" />);
  await act(async () => {});
  await act(async () => { rerender(<Site page="two" />); });
  expect(fetchChat).toHaveBeenCalledTimes(1);
  expect(screen.queryByTestId("ai-chat-button")).toBeNull();
});

it("retries a failed check after remounting", async () => {
  vi.stubEnv("DEV", false);
  fetchChat.mockResolvedValueOnce(new Response(null, { status: 503 }));
  const view = render(<Site />);
  await act(async () => {});
  expect(screen.queryByTestId("ai-chat-button")).toBeNull();
  view.unmount();
  await open();
  expect(fetchChat).toHaveBeenCalledTimes(2);
});

it.each([
  new Response(null, { status: 429 }),
  new Response(null, { status: 403 }),
  new Response(null, { status: 503 }),
  Response.json({ available: "true" }),
  new Response("unexpected"),
  new TypeError("Network error"),
])("retries a failed check on the next page after %s", async failure => {
  vi.stubEnv("DEV", false);
  if (failure instanceof Error) fetchChat.mockRejectedValueOnce(failure);
  else fetchChat.mockResolvedValueOnce(failure);
  const view = render(<Site />);
  await act(async () => {});
  expect(screen.queryByTestId("ai-chat-button")).toBeNull();
  expect(fetchChat).toHaveBeenCalledTimes(1);
  await act(async () => { view.rerender(<Site page="next" />); });
  expect(fetchChat).toHaveBeenCalledTimes(2);
  expect(screen.getByTestId("ai-chat-button")).toBeVisible();
});

it("ignores a slow check after a question reports that chat is unavailable", async () => {
  vi.stubEnv("DEV", false);
  const view = await open();
  vi.useFakeTimers();
  await act(() => vi.advanceTimersByTimeAsync(180_000));
  let finishCheck!: (response: Response) => void;
  fetchChat.mockReturnValueOnce(new Promise(resolve => { finishCheck = resolve; }));
  view.rerender(<Site page="next" />);
  expect(fetchChat).toHaveBeenCalledTimes(2);
  ask();
  await events({ type: "error", available: false, message: "Try searching." });
  await act(async () => { finishCheck(Response.json({ available: true })); });
  expect(screen.getByText("Try searching.", { selector: "p" })).toBeVisible();
  fireEvent.click(button("Close chat"));
  expect(screen.queryByTestId("ai-chat-button")).toBeNull();
  view.unmount();
  await act(async () => { render(<Site />); });
  expect(screen.queryByTestId("ai-chat-button")).toBeNull();
  expect(fetchChat).toHaveBeenCalledTimes(3);
});

it("keeps the unavailable message visible but retires the launcher after close", async () => {
  vi.stubEnv("DEV", false);
  const view = await open();
  ask();
  await events({ type: "error", available: false, message: "Try searching." });
  expect(screen.getByText("Try searching.", { selector: "p" })).toBeVisible();
  fireEvent.click(button("Close chat"));
  expect(screen.queryByTestId("ai-chat-button")).toBeNull();
  view.unmount();
  await act(async () => { render(<Site />); });
  expect(screen.queryByTestId("ai-chat-button")).toBeNull();
  expect(fetchChat).toHaveBeenCalledTimes(2);
});

it("omits invalid history from a follow-up", async () => {
  fetchChat.mockResolvedValueOnce(new Response('{"type":"done"}\n'));
  await streamChat({ endpoint: "/_tome/chat" }, "Next?", {
    question: "🍂".repeat(2001), answer: "OK", sources: [], state: "done",
  }, new AbortController().signal, vi.fn());
  expect(JSON.parse(String(fetchChat.mock.calls[0][1]?.body)).messages)
    .toEqual([{ role: "user", content: "Next?" }]);
});

it("shows the saving notice on Cloud and keeps it when reopening from the cache", async () => {
  vi.stubEnv("DEV", false);
  fetchChat.mockResolvedValueOnce(Response.json({ available: true, saved: true }));
  const view = await open();
  expect(screen.getByText(/Questions are saved for the site owner/)).toBeVisible();
  view.unmount();
  await open();
  expect(screen.getByText(/Questions are saved for the site owner/)).toBeVisible();
  expect(fetchChat).toHaveBeenCalledTimes(1);
});

it("lets readers retry the same question after a rate limit", async () => {
  await open();
  fetchChat.mockResolvedValueOnce(new Response(null, { status: 429, headers: { "Retry-After": "60" } }));
  ask("How do I deploy?");
  const turn = within(await screen.findByRole("article"));
  expect(await turn.findByText("Too many questions. Please try again later.")).toBeVisible();
  expect(turn.getByText("How do I deploy?")).toBeVisible();
  fireEvent.click(button("Try again"));
  expect(fetchChat.mock.calls[2][1]?.body).toEqual(fetchChat.mock.calls[1][1]?.body);
  await events(text("Run tome deploy."), done);
  expect(screen.getAllByRole("article")).toHaveLength(1);
  expect(turn.getByText("Run tome deploy.", { selector: "p" })).toBeVisible();
});

it("rechecks the development server after a key is removed, even with a cached yes", async () => {
  const view = await open();
  view.unmount();

  // Production must fetch its own answer, and development must ignore it.
  vi.stubEnv("DEV", false);
  const production = await open();
  production.unmount();
  expect(fetchChat).toHaveBeenCalledTimes(2);

  vi.stubEnv("DEV", true);
  fetchChat.mockResolvedValueOnce(Response.json({ available: false, missingKey: "NEW_KEY" }));
  await open();
  expect(screen.getByText("NEW_KEY")).toBeVisible();
  expect(fetchChat).toHaveBeenCalledTimes(3);
});

it("grows the touch area vertically without sizing inline citations like source rows", async () => {
  await open(true);
  ask();
  await events(sources, text("See [1][2]."), done);
  const dialog = screen.getByRole("dialog");
  const sheet = dialog.querySelector("style")!.sheet!;
  const touch = Array.from(sheet.cssRules).find(rule =>
    rule instanceof CSSMediaRule && rule.conditionText.includes("any-pointer")) as CSSMediaRule;
  const citation = within(dialog).getByRole("link", { name: "[1]" });
  const rules = Array.from(touch.cssRules) as CSSStyleRule[];
  const target = rules.find(rule => rule.selectorText.endsWith("::after") &&
    citation.matches(rule.selectorText.replace("::after", "")));
  expect(target?.style.getPropertyValue("inset-inline")).toBe("0px");
  expect(target?.style.getPropertyValue("inset-block")).toContain("22px");
  expect(rules.some(rule => citation.matches(rule.selectorText) && rule.style.minHeight)).toBe(false);
  expect(getComputedStyle(dialog.querySelector(".chat-sources a")!).minHeight).toBe("44px");
});

it("explains missing dev keys without offering submission", async () => {
  fetchChat.mockResolvedValueOnce(Response.json({ available: false, missingKey: "MY_KEY" }));
  await open();
  expect(screen.getByText("MY_KEY")).toBeVisible();
  expect(screen.getByText("tome dev")).toBeVisible();
  expect(screen.queryByRole("textbox")).toBeNull();
});

it("moves and restores focus, closes by Escape or button, and guards composition and empty input", async () => {
  await open();
  expect(input()).toHaveFocus();
  expect(screen.getByText(/Ask a question about/)).toBeVisible();
  expect(button("Send")).toBeDisabled();
  ask("   ");
  type("日本語");
  fireEvent.keyDown(input(), { key: "Enter", isComposing: true });
  fireEvent.keyDown(input(), { key: "Enter", keyCode: 229 });
  fireEvent.keyDown(input(), { key: "Enter", shiftKey: true });
  expect(fetchChat).toHaveBeenCalledTimes(1);
  fireEvent.keyDown(input(), { key: "Escape" });
  expect(button("Ask AI")).toHaveFocus();
  fireEvent.click(button("Ask AI"));
  expect(input()).toHaveValue("日本語");
  fireEvent.click(button("Close chat"));
  expect(screen.queryByRole("dialog")).toBeNull();
});

it("counts code points near the limit and blocks overlong messages", async () => {
  await open();
  type("short");
  expect(screen.queryByText(/2,000/)).toBeNull();
  ask("😀".repeat(2001));
  expect(screen.getByText(/Question too long/)).toBeVisible();
  expect(button("Send")).toBeDisabled();
  expect(fetchChat).toHaveBeenCalledTimes(1);
  type("😀".repeat(2000));
  fireEvent.click(button("Send"));
  expect(fetchChat).toHaveBeenCalledTimes(2);
});

it("lists sources by number and keeps inline citations in answer order", async () => {
  await open();
  ask();
  await events({ type: "sources", sources: [
    { number: 10, title: "Deploy", heading: "", url: "/docs/deploy" },
    ...sources.sources,
  ] }, text("See [10], [1] and [2]."), done);
  expect(within(screen.getByRole("article")).getAllByRole("link").map(a => a.textContent)).toEqual([
    "[10]", "[1]", "[2]", "[1] Home › Start", "[2] Config › Install", "[10] Deploy",
  ]);
});

it("renders only safe formatting, joins split citations, lists cited sources in order and preserves history", async () => {
  const view = await open(true);
  ask();
  expect(input()).toHaveValue("");
  expect(screen.getByText("Configure?")).toBeVisible();
  expect(screen.getByText(/Looking through/, { selector: "p" })).toBeVisible();
  await events(sources, text("**日本語** ["));
  expect(screen.getByText("日本語").tagName).toBe("STRONG");
  await events(text("2] [8] [1] [2] [3] <img src=x> [evil](https://evil.test)\n- `[4]`\n\n```js\nalert(1)"));
  expect(screen.getByText("alert(1)").closest("pre")).toBeTruthy();
  await events(text("\n```"), done);
  const article = screen.getByRole("article");
  expect(article.querySelector("img")).toBeNull();
  expect(article).toHaveTextContent("[8]");
  expect(article).toHaveTextContent("<img src=x> [evil](https://evil.test)");
  expect(within(article).getAllByRole("link").map(a => a.textContent)).toEqual([
    "[2]", "[1]", "[2]", "[1] Home › Start", "[2] Config › Install",
  ]);
  fireEvent.click(within(article).getAllByText("[2]")[0]);
  expect(navigate).toHaveBeenCalledWith("/docs/config#install");
  expect(screen.queryByRole("dialog")).toBeNull();
  view.rerender(<Site version="v3" />);
  fireEvent.click(button("Ask AI"));
  expect(screen.getByText("Configure?")).toBeVisible();
  ask("Next?");
  await events(text("Latest"), done);
  ask("More?");
  expect(JSON.parse(String(fetchChat.mock.calls.at(-1)![1]!.body))).toEqual({
    messages: [{ role: "user", content: "Next?" }, { role: "assistant", content: "Latest" }, { role: "user", content: "More?" }],
    version: "v3", locale: "ja", page: location.pathname,
  });
});

it("respects a scroll up even if the next chunk arrives before the scroll event", async () => {
  await open();
  const log = screen.getByRole("region", { name: "Conversation" });
  let height = 500;
  let top = 0;
  Object.defineProperties(log, {
    scrollHeight: { get: () => height },
    clientHeight: { value: 200 },
    scrollTop: {
      get: () => top,
      set: (value: number) => { top = Math.min(value, height - 200); },
    },
  });
  ask();
  await events(text("First"));
  expect(log.scrollTop).toBe(300);
  log.scrollTop = 100;
  height += 50;
  await events(text("Second"));
  expect(log.scrollTop).toBe(100);
  log.scrollTop = 350;
  fireEvent.scroll(log);
  height += 50;
  await events(text("Third"), done);
  expect(log.scrollTop).toBe(400);
});

it("keeps a stopped answer, copies it, and starts over", async () => {
  const writeText = vi.fn();
  vi.stubGlobal("navigator", { clipboard: { writeText } });
  await open();
  ask();
  await events(text("Partial"));
  fireEvent.click(button("Stop"));
  expect(fetchChat.mock.calls[1][1]!.signal!.aborted).toBe(true);
  expect(screen.getByText("Stopped", { selector: "p" })).toBeVisible();
  expect(screen.getByText("Partial")).toBeVisible();
  fireEvent.click(button("Copy answer"));
  await screen.findByText("Copied");
  expect(writeText).toHaveBeenCalledWith("Partial");
  fireEvent.click(button("New chat"));
  expect(screen.queryByRole("article")).toBeNull();
  expect(input()).toHaveFocus();
});

it("retries the failed turn and reports a truncated stream", async () => {
  await open();
  ask();
  await events({ type: "error", message: "Busy" });
  fireEvent.click(button("Try again"));
  expect(fetchChat.mock.calls[1][1]?.body).toEqual(fetchChat.mock.calls[2][1]?.body);
  output.close();
  await screen.findByText("Try again");
  fireEvent.click(button("Try again"));
  await events(text("OK"), done);
  await waitFor(() => expect(screen.getAllByRole("article")).toHaveLength(1));
  expect(screen.getByText("OK", { selector: "p" })).toBeVisible();
});

it("keeps the page available and retries a failed chat import", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  vi.doMock("./AiChat.js", () => { throw new Error("Chat chunk unavailable"); });
  try {
    render(<><p>Article</p><Site /></>);
    const trigger = await screen.findByTestId("ai-chat-button");
    fireEvent.click(trigger);
    expect(await screen.findByRole("alert")).toHaveTextContent("Chat couldn’t open");
    expect(screen.getByText("Article")).toBeVisible();
    vi.doUnmock("./AiChat.js");
    fireEvent.click(trigger);
    expect(await screen.findByRole("dialog", { name: "Ask AI" })).toBeVisible();
    expect(screen.queryByText(/Chat couldn’t open/)).toBeNull();
  } finally {
    vi.doUnmock("./AiChat.js");
    log.mockRestore();
  }
});
