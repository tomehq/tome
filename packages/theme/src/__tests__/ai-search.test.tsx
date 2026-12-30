import { describe, it, expect, vi, beforeEach, beforeAll, afterEach } from "vitest";
import React from "react";
import { render, screen, fireEvent, act } from "@testing-library/react";
import Shell from "../Shell.js";

vi.mock("@docsearch/react", () => ({
  DocSearchModal: ({ initialQuery }: { initialQuery: string }) => <input aria-label="DocSearch" defaultValue={initialQuery} />,
}));

// jsdom doesn't provide matchMedia
beforeAll(() => {
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    value: vi.fn().mockImplementation((query: string) => ({
      matches: query.includes("dark"),
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  });
});

it("closes chat before opening search from the keyboard", async () => {
  renderShell();
  fireEvent.click(await screen.findByTestId("ai-chat-button"));
  const panel = await screen.findByRole("dialog", { name: "Ask AI" });
  fireEvent.keyDown(panel, { key: "k", metaKey: true });
  expect(screen.getByRole("combobox", { name: "Search documentation" })).toHaveFocus();
  expect(panel).not.toHaveAttribute("open");
  fireEvent.keyDown(window, { key: "Escape" });
  expect(screen.getByTestId("ai-chat-button")).toHaveFocus();
});

// ── Minimal Shell props ─────────────────────────────────

const baseConfig = {
  name: "Test Docs",
  theme: { preset: "amber", mode: "auto" },
  toc: { enabled: false },
  search: { provider: "local", ai: true },
  ai: { enabled: true, provider: "anthropic" as const },
};

const navigation = [{
  section: "Docs",
  pages: [
    { id: "index", title: "Introduction", urlPath: "/" },
    { id: "config", title: "Configuration", urlPath: "/config" },
    { id: "theming", title: "Theming", urlPath: "/theming" },
  ],
}];

const allPages = [
  { id: "index", title: "Introduction", description: "Welcome to the docs" },
  { id: "config", title: "Configuration", description: "How to configure" },
  { id: "theming", title: "Theming", description: "Customize your theme" },
];

const onNavigate = vi.fn();

function renderShell(configOverrides = {}) {
  return render(
    <Shell
      config={{ ...baseConfig, ...configOverrides }}
      navigation={navigation}
      currentPageId="index"
      pageHtml="<h1>Introduction</h1>"
      pageTitle="Introduction"
      headings={[]}
      allPages={allPages}
      onNavigate={onNavigate}
    />
  );
}

// ── Setup ────────────────────────────────────────────────

const chatFetch = vi.fn<typeof fetch>(async (_, init) =>
  init?.method === "POST" ? new Response('{"type":"no_answer"}\n') : Response.json({ available: true })
);

beforeEach(() => {
  vi.stubGlobal("fetch", chatFetch);
  sessionStorage.clear();
  localStorage.clear();
  (window as any).__tome = {
    trackSearch: vi.fn(),
    trackFeedback: vi.fn(),
  };
});

afterEach(() => {
  vi.unstubAllGlobals();
  chatFetch.mockClear();
  onNavigate.mockClear();
  vi.useRealTimers();
});

// ── Tests ────────────────────────────────────────────────

describe("AI Search in SearchModal", () => {
  async function searchFor(value: string) {
    renderShell();
    await screen.findByTestId("ai-chat-button");
    fireEvent.keyDown(document, { key: "k", metaKey: true });
    const input = screen.getByPlaceholderText("Search documentation...");
    fireEvent.change(input, { target: { value } });
    return input;
  }

  it("puts Ask AI after the last result and outside the scrolling list", async () => {
    await searchFor("Configure");
    const result = await screen.findByText("How to configure");
    const list = result.closest("button")!.parentElement!;
    const ask = screen.getByRole("option", { name: "Ask AI: Configure" });
    expect(list.style.overflow).toBe("auto");
    expect(list).not.toContainElement(ask);
    expect(list.compareDocumentPosition(ask) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("ignores quick Enter until this query finishes without results", async () => {
    const input = await searchFor("unknown");
    fireEvent.keyDown(input, { key: "Enter" });
    expect(input).toBeInTheDocument();
    expect(chatFetch).toHaveBeenCalledTimes(1);
    await screen.findByText("No results found");
    fireEvent.keyDown(input, { key: "Enter" });
    await screen.findByText("Search docs");
    expect(chatFetch).toHaveBeenCalledTimes(2);
  });

  it("never selects a previous query's result and allows explicit selection while pending", async () => {
    const input = await searchFor("Configure");
    const previous = await screen.findByText("How to configure");
    fireEvent.change(input, { target: { value: "Theming" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(input).toBeInTheDocument();
    expect(onNavigate).not.toHaveBeenCalled();
    expect(chatFetch).toHaveBeenCalledTimes(1);
    expect(previous).toBeVisible();
    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.keyDown(input, { key: "Enter" });
    await screen.findByText("Search docs");
    expect(JSON.parse(String(chatFetch.mock.calls[1][1]?.body)).messages[0].content).toBe("Theming");
  });

  it("keeps results until the next search finishes and clears them on empty input", async () => {
    const input = await searchFor("Configure");
    const previous = await screen.findByText("How to configure");
    fireEvent.change(input, { target: { value: "unknown" } });
    expect(previous).toBeVisible();
    expect(screen.queryByText("No results found")).not.toBeInTheDocument();
    await screen.findByText("No results found");
    expect(previous).not.toBeInTheDocument();
    fireEvent.change(input, { target: { value: "Theming" } });
    expect(screen.queryByText("No results found")).not.toBeInTheDocument();
    const next = await screen.findByText("Customize your theme");
    fireEvent.change(input, { target: { value: "" } });
    expect(next).not.toBeInTheDocument();
    expect(screen.queryByText("No results found")).not.toBeInTheDocument();
  });

  it("does not reuse a finished empty search when the reader backspaces", async () => {
    const input = await searchFor("unknown");
    await screen.findByText("No results found");
    fireEvent.change(input, { target: { value: "unknowns" } });
    fireEvent.change(input, { target: { value: "unknown" } });
    expect(screen.queryByText("No results found")).not.toBeInTheDocument();
    fireEvent.keyDown(input, { key: "Enter" });
    expect(chatFetch).toHaveBeenCalledTimes(1);
    await screen.findByText("No results found");
  });

  it.each(["click", "keyboard"])("opens a visible previous result by %s while pending", async method => {
    const input = await searchFor("Configure");
    const previous = await screen.findByText("How to configure");
    fireEvent.change(input, { target: { value: "Theming" } });
    if (method === "click") {
      fireEvent.click(previous);
    } else {
      fireEvent.keyDown(input, { key: "ArrowDown" });
      fireEvent.keyDown(input, { key: "Enter" });
    }
    expect(onNavigate).toHaveBeenCalledWith("config");
    expect(chatFetch).toHaveBeenCalledTimes(1);
  });

  it("resets a highlight on the second old result to the first new result", async () => {
    const input = await searchFor("tion");
    await screen.findByText("How to configure");
    fireEvent.change(input, { target: { value: "Theming" } });
    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.keyDown(input, { key: "ArrowDown" });
    await screen.findByText("Customize your theme");
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onNavigate).toHaveBeenCalledWith("theming");
    expect(chatFetch).toHaveBeenCalledTimes(1);
  });

  it("keeps an explicit Ask AI selection when the result count changes", async () => {
    const input = await searchFor("Configure");
    await screen.findByText("How to configure");
    fireEvent.change(input, { target: { value: "tion" } });
    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.keyDown(input, { key: "ArrowDown" });
    await screen.findByText("Welcome to the docs");
    fireEvent.keyDown(input, { key: "Enter" });
    await screen.findByText("Search docs");
    expect(JSON.parse(String(chatFetch.mock.calls[1][1]?.body)).messages[0].content).toBe("tion");
  });

  it("ignores an empty Pagefind response for a superseded query", async () => {
    const path = "/_pagefind/pagefind.js";
    let finishFirst!: () => void;
    const first = new Promise(resolve => { finishFirst = () => resolve({ results: [] }); });
    const search = vi.fn().mockReturnValueOnce(first).mockResolvedValue({
      results: [{ data: async () => ({ url: "/latest", meta: { title: "Latest match" } }) }],
    });
    vi.doMock(path, () => ({ options: vi.fn(), init: vi.fn(), search }));
    try {
      const input = await searchFor("old");
      await vi.waitFor(() => expect(search).toHaveBeenCalledWith("old"));
      fireEvent.change(input, { target: { value: "new" } });
      await screen.findByText("Latest match");
      await act(async () => finishFirst());
      expect(screen.getByText("Latest match")).toBeVisible();
      fireEvent.keyDown(input, { key: "Enter" });
      expect(chatFetch).toHaveBeenCalledTimes(1);
    } finally {
      vi.doUnmock(path);
    }
  });

  it("waits for a keyboard selection, then opens chat and can search for an unanswered question", async () => {
    renderShell();
    await screen.findByTestId("ai-chat-button");
    fireEvent.keyDown(document, { key: "k", metaKey: true });
    const input = screen.getByPlaceholderText("Search documentation...");
    fireEvent.change(input, { target: { value: "Configure" } });
    await screen.findByText("How to configure");
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 600)); });
    expect(chatFetch).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(await screen.findByText("I couldn't find that in these docs.", { selector: "p" })).toBeVisible();
    expect(chatFetch).toHaveBeenCalledTimes(2);
    expect(chatFetch.mock.calls[1][0]).toBe("/_tome/chat");
    expect(JSON.parse(String(chatFetch.mock.calls[1][1]?.body)).messages).toEqual([{ role: "user", content: "Configure" }]);
    fireEvent.click(screen.getByText("Search docs"));
    expect(screen.getByPlaceholderText("Search documentation...")).toHaveValue("Configure");
  });

  it("tracks edits but never logs the unanswered question filled in by chat", async () => {
    renderShell();
    fireEvent.click(await screen.findByTestId("ai-chat-button"));
    const input = await screen.findByLabelText("Ask a question");
    fireEvent.change(input, { target: { value: "Configure" } });
    fireEvent.keyDown(input, { key: "Enter" });
    fireEvent.click(await screen.findByText("Search docs"));
    await screen.findByText("How to configure");
    const track = (window as any).__tome.trackSearch;
    expect(track).not.toHaveBeenCalled();
    fireEvent.change(screen.getByPlaceholderText("Search documentation..."), { target: { value: "theme" } });
    await screen.findByText("Customize your theme");
    expect(track).toHaveBeenCalledExactlyOnceWith("theme", 1);
  });

  it("opens Algolia with the unanswered question", async () => {
    renderShell({ search: { provider: "algolia", appId: "app", apiKey: "test", indexName: "docs" } });
    fireEvent.click(await screen.findByTestId("ai-chat-button"));
    const input = await screen.findByLabelText("Ask a question");
    fireEvent.change(input, { target: { value: "Where is it?" } });
    fireEvent.keyDown(input, { key: "Enter" });
    fireEvent.click(await screen.findByText("Search docs"));
    expect(await screen.findByLabelText("DocSearch")).toHaveValue("Where is it?");
  });

  it("keeps keyword search available without AI on a built site", async () => {
    chatFetch.mockResolvedValueOnce(new Response("", { status: 404 }));
    vi.useFakeTimers();
    renderShell();
    fireEvent.keyDown(document, { key: "k", metaKey: true });
    fireEvent.change(screen.getByPlaceholderText("Search documentation..."), { target: { value: "Configure" } });
    await vi.waitFor(async () => {
      await act(async () => { await vi.advanceTimersByTimeAsync(50); });
      expect(screen.getByText("How to configure")).toBeInTheDocument();
    });
    await act(async () => { await vi.advanceTimersByTimeAsync(600); });
    expect(screen.queryByRole("option", { name: /Ask AI:/ })).not.toBeInTheDocument();
    expect(chatFetch).toHaveBeenCalledTimes(1);
  });

  it("opens search modal with Cmd+K", async () => {
    renderShell();
    await act(async () => {
      fireEvent.keyDown(document, { key: "k", metaKey: true });
    });
    expect(screen.getByPlaceholderText("Search documentation...")).toBeInTheDocument();
  });

  it("shows search results for keyword queries", async () => {
    renderShell();

    // Open search
    await act(async () => {
      fireEvent.keyDown(document, { key: "k", metaKey: true });
    });

    const input = screen.getByPlaceholderText("Search documentation...");

    // Type a query that matches a page title
    await act(async () => {
      fireEvent.change(input, { target: { value: "Configuration" } });
    });

    // Wait for debounce
    await act(async () => {
      await new Promise(r => setTimeout(r, 200));
    });

    // Should show keyword results (fallback since Pagefind not available in tests)
    // "Configuration" appears in sidebar too, so check that search results area has it
    expect(screen.getAllByText("Configuration").length).toBeGreaterThanOrEqual(1);
  });

  it("does not show AI answer card when search.ai is false", async () => {
    renderShell({ search: { provider: "local", ai: false } });

    await act(async () => {
      fireEvent.keyDown(document, { key: "k", metaKey: true });
    });

    const input = screen.getByPlaceholderText("Search documentation...");
    await act(async () => {
      fireEvent.change(input, { target: { value: "how to configure" } });
    });

    await act(async () => {
      await new Promise(r => setTimeout(r, 600));
    });

    expect(screen.queryByRole("option", { name: /Ask AI:/ })).not.toBeInTheDocument();
  });

  it("offers short questions too and sends only on click", async () => {
    renderShell();
    fireEvent.keyDown(document, { key: "k", metaKey: true });
    fireEvent.change(screen.getByPlaceholderText("Search documentation..."), { target: { value: "hi" } });
    const ask = await screen.findByRole("option", { name: "Ask AI: hi" });
    expect(chatFetch).toHaveBeenCalledTimes(1);
    fireEvent.click(ask);
    await screen.findByText("Search docs");
    expect(chatFetch).toHaveBeenCalledTimes(2);
  });

  it("tracks search queries in analytics", async () => {
    renderShell();

    await act(async () => {
      fireEvent.keyDown(document, { key: "k", metaKey: true });
    });

    const input = screen.getByPlaceholderText("Search documentation...");
    await act(async () => {
      fireEvent.change(input, { target: { value: "Configuration" } });
    });

    await act(async () => {
      await new Promise(r => setTimeout(r, 200));
    });

    expect((window as any).__tome.trackSearch).toHaveBeenCalled();
  });
});
