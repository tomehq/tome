// @vitest-environment jsdom
import { createElement, act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { TomeEditor } from "./Editor.js";

it("names the editor, reports formatting and keeps the author's image description", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const prompt = vi.spyOn(window, "prompt")
    .mockReturnValueOnce("https://example.org/chart.png")
    .mockReturnValueOnce("Visits by day");
  try {
    await act(async () => root.render(createElement(TomeEditor, { content: "Hello" })));
    const area = host.querySelector('[contenteditable="true"]')!;
    expect(area.getAttribute("aria-label")).toBe("Page content");
    const bold = host.querySelector<HTMLButtonElement>('button[aria-label^="Bold"]')!;
    expect(bold.getAttribute("aria-pressed")).toBe("false");
    await act(async () => bold.click());
    expect(bold.getAttribute("aria-pressed")).toBe("true");
    await act(async () => host.querySelector<HTMLButtonElement>('button[aria-label="Insert image"]')!.click());
    expect(area.querySelector("img")?.alt).toBe("Visits by day");
  } finally {
    await act(async () => root.unmount());
    host.remove();
    prompt.mockRestore();
    vi.unstubAllGlobals();
  }
});
