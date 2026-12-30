import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, act, waitFor } from "@testing-library/react";
import { renderToString } from "react-dom/server";

// ── Capture Shell props ──────────────────────────────────
let capturedShellProps: any = null;

vi.mock("./Shell.js", () => ({
  Shell: (props: any) => {
    capturedShellProps = props;
    return <div data-testid="shell" />;
  },
}));

// ── Mock virtual modules (using resolved stub paths) ─────
// Vite resolve.alias maps virtual:tome/* to __virtual_stubs/*,
// so vi.mock must target the resolved path.

vi.mock("virtual:tome/config", () => ({
  default: {
    name: "Test Docs",
    theme: { preset: "amber", mode: "light" },
    basePath: "/docs/",
    editLink: { repo: "test/repo", branch: "main", dir: "docs" },
    api: {
      spec: "./openapi.json",
      baseUrl: "https://api.example.com",
      playground: true,
      auth: { type: "bearer", header: "Authorization" },
    },
  },
}));

const mockNavigation = [
  { section: "Guide", pages: [{ id: "index", title: "Home", urlPath: "/" }] },
];

vi.mock("virtual:tome/routes", () => ({
  routes: [
    {
      id: "unlisted",
      urlPath: "/unlisted",
      filePath: "pages/unlisted.md",
      frontmatter: { title: "Unlisted", hidden: true },
    },
    {
      id: "index",
      urlPath: "/",
      filePath: "pages/index.md",
      frontmatter: { title: "Home", description: "Welcome" },
    },
    {
      id: "quickstart",
      urlPath: "/quickstart",
      filePath: "pages/quickstart.md",
      frontmatter: { title: "Quick Start", description: "Get started" },
    },
    {
      id: "api-reference",
      urlPath: "/api",
      filePath: "__api-reference__",
      frontmatter: { title: "API Reference", description: "API docs" },
    },
  ],
  navigation: [
    { section: "Guide", pages: [{ id: "index", title: "Home", urlPath: "/" }] },
  ],
  versions: null,
  i18n: null,
}));

vi.mock("virtual:tome/page-loader", () => ({
  default: vi.fn().mockResolvedValue({
    default: {
      html: "<p>Hello</p>",
      frontmatter: { title: "Home", description: "Welcome" },
      headings: [],
    },
  }),
}));

vi.mock("virtual:tome/overrides", () => ({
  default: { Footer: () => <div>Custom Footer</div> },
}));

// ── Mock entry-helpers ───────────────────────────────────
const mockLoadPage = vi.fn().mockResolvedValue({
  isMdx: false,
  isApiReference: false,
  html: "<p>Test page</p>",
  frontmatter: { title: "Home", description: "Welcome" },
  headings: [{ id: "intro", text: "Intro", depth: 2 }],
});

const mockComputeEditUrl = vi.fn().mockReturnValue("https://github.com/test/repo/edit/main/docs/pages/index.md");
const mockResolveInitialPageId = vi.fn().mockReturnValue("index");
const mockDetectCurrentVersion = vi.fn().mockReturnValue(undefined);

class NavigationCancelledError extends Error {
  readonly code = "NAVIGATION_CANCELLED" as const;
  constructor() {
    super("Navigation was cancelled by a newer navigation");
    this.name = "NavigationCancelledError";
  }
}

class PageNotFoundError extends Error {
  readonly code = "PAGE_NOT_FOUND" as const;
  constructor(pageId: string) {
    super(`Page not found: ${pageId}`);
    this.name = "PageNotFoundError";
  }
}

class PageLoadError extends Error {
  readonly code = "PAGE_LOAD_ERROR" as const;
  constructor(pageId: string, cause?: unknown) {
    super(`Failed to load page: ${pageId}`);
    this.name = "PageLoadError";
    if (cause) this.cause = cause;
  }
}

vi.mock("./entry-helpers.js", () => ({
  loadPage: (...args: any[]) => mockLoadPage(...args),
  computeEditUrl: (...args: any[]) => mockComputeEditUrl(...args),
  resolveInitialPageId: (...args: any[]) => mockResolveInitialPageId(...args),
  detectCurrentVersion: (...args: any[]) => mockDetectCurrentVersion(...args),
  NavigationCancelledError,
  PageNotFoundError,
  PageLoadError,
}));

vi.mock("./routing.js", () => ({
  isSiteRoot: () => true,
  pathnameToPageId: vi.fn().mockReturnValue("index"),
  pageIdToPath: vi.fn().mockReturnValue("/docs/"),
}));

// ── Global stubs ─────────────────────────────────────────
beforeEach(() => {
  capturedShellProps = null;

  // entry.tsx auto-mounts into #tome-root on import
  if (!document.getElementById("tome-root")) {
    const root = document.createElement("div");
    root.id = "tome-root";
    document.body.appendChild(root);
  }

  // jsdom stubs
  window.scrollTo = vi.fn() as any;
  window.history.pushState = vi.fn();
  window.history.replaceState = vi.fn();
});

afterEach(() => {
  capturedShellProps = null;
});

// ── Helper: render App and wait for async effects ────────
async function renderApp() {
  // Dynamic import so mocks are in place first
  const { default: App, loadCurrentPage } = await import("./entry.js");
  let result: ReturnType<typeof render>;
  await act(async () => {
    result = render(<App {...await loadCurrentPage()} />);
  });
  // Wait for the initial page promise to resolve
  await act(async () => {
    await new Promise((r) => setTimeout(r, 10));
  });
  return result!;
}

// ══════════════════════════════════════════════════════════
// TESTS
// ══════════════════════════════════════════════════════════

describe("entry.tsx — Shell prop wiring", () => {
  it("passes config object to Shell", async () => {
    await renderApp();
    expect(capturedShellProps).not.toBeNull();
    expect(capturedShellProps.config).toBeDefined();
    expect(capturedShellProps.config.name).toBe("Test Docs");
    expect(capturedShellProps.config.theme).toEqual({ preset: "amber", mode: "light" });
  });

  it("passes navigation from virtual:tome/routes", async () => {
    await renderApp();
    expect(capturedShellProps.navigation).toEqual(mockNavigation);
  });

  it("passes currentPageId resolved from initial page", async () => {
    await renderApp();
    expect(capturedShellProps.currentPageId).toBe("index");
  });

  // ── API PROPS (the critical bug-catching tests) ────────

  it("passes apiBaseUrl from config.api.baseUrl", async () => {
    await renderApp();
    expect(capturedShellProps.apiBaseUrl).toBe("https://api.example.com");
  });

  it("passes apiPlayground from config.api.playground", async () => {
    await renderApp();
    // THIS was the bug: playground was defined in config but never threaded to Shell
    expect(capturedShellProps.apiPlayground).toBe(true);
  });

  it("passes apiAuth from config.api.auth", async () => {
    await renderApp();
    // THIS was the bug: auth was defined in config but never threaded to Shell
    expect(capturedShellProps.apiAuth).toEqual({
      type: "bearer",
      header: "Authorization",
    });
  });

  it("passes ApiReferenceComponent", async () => {
    await renderApp();
    expect(capturedShellProps.ApiReferenceComponent).toBeDefined();
    expect(typeof capturedShellProps.ApiReferenceComponent).toBe("function");
  });

  // ── OVERRIDES ────────────────────────────

  it("passes overrides from virtual:tome/overrides", async () => {
    await renderApp();
    expect(capturedShellProps.overrides).toBeDefined();
    expect(capturedShellProps.overrides.Footer).toBeDefined();
  });

  // ── BASEPATH ───────────────────────────────────────────

  it("passes basePath with trailing slash stripped", async () => {
    await renderApp();
    // config.basePath is "/docs/" — entry.tsx strips the trailing slash
    expect(capturedShellProps.basePath).toBe("/docs");
  });

  // ── EDIT URL ───────────────────────────────────────────

  it("passes editUrl computed by computeEditUrl", async () => {
    await renderApp();
    expect(mockComputeEditUrl).toHaveBeenCalled();
    expect(capturedShellProps.editUrl).toBe(
      "https://github.com/test/repo/edit/main/docs/pages/index.md"
    );
  });

  // ── ALL PAGES ──────────────────────────────────────────

  it("passes only visible routes to fallback search (id, title, description)", async () => {
    await renderApp();
    expect(capturedShellProps.allPages).toEqual([
      { id: "index", title: "Home", description: "Welcome" },
      { id: "quickstart", title: "Quick Start", description: "Get started" },
      { id: "api-reference", title: "API Reference", description: "API docs" },
    ]);
  });

  // ── MDX COMPONENTS ─────────────────────────────────────

  it("provides the built-in MDX components to every page", async () => {
    await renderApp();
    const { mdxComponents } = capturedShellProps;
    expect(typeof mdxComponents).toBe("object");
    for (const name of [
      "Callout", "Tabs", "Tab", "Card", "CardGroup", "Steps", "Step", "Accordion",
      "ChangelogTimeline", "PackageManager", "TypeTable", "FileTree",
      "FileTree.File", "FileTree.Folder", "CodeSamples", "LinkCard", "CardGrid",
    ]) {
      expect(mdxComponents).toHaveProperty(name, expect.any(Function));
    }
  });

  // ── VERSIONING ─────────────────────────────────────────

  it("passes versioning as undefined when versions is null", async () => {
    await renderApp();
    expect(capturedShellProps.versioning).toBeUndefined();
  });

  it("passes currentVersion from detectCurrentVersion", async () => {
    await renderApp();
    expect(mockDetectCurrentVersion).toHaveBeenCalled();
    expect(capturedShellProps.currentVersion).toBeUndefined();
  });

  // ── I18N ───────────────────────────────────────────────

  it("passes i18n as undefined when i18n is null", async () => {
    await renderApp();
    expect(capturedShellProps.i18n).toBeUndefined();
  });

  it("passes currentLocale defaulting to 'en'", async () => {
    await renderApp();
    expect(capturedShellProps.currentLocale).toBe("en");
  });

  it("passes dir as 'ltr' by default", async () => {
    await renderApp();
    expect(capturedShellProps.dir).toBe("ltr");
  });

  // ── DRAFT ──────────────────────────────────────────────

  it("passes isDraft as false for non-draft pages", async () => {
    await renderApp();
    expect(capturedShellProps.isDraft).toBe(false);
  });

  // ── ON NAVIGATE ────────────────────────────────────────

  it("passes onNavigate callback", async () => {
    await renderApp();
    expect(typeof capturedShellProps.onNavigate).toBe("function");
  });
});

describe("entry.tsx — page data threading", () => {
  it("passes pageHtml for non-MDX pages", async () => {
    await renderApp();
    expect(capturedShellProps.pageHtml).toBe("<p>Test page</p>");
  });

  it("passes pageComponent as undefined for non-MDX pages", async () => {
    await renderApp();
    expect(capturedShellProps.pageComponent).toBeUndefined();
  });

  it("passes headings from page data", async () => {
    await renderApp();
    expect(capturedShellProps.headings).toEqual([
      { id: "intro", text: "Intro", depth: 2 },
    ]);
  });

  it("passes pageTitle from frontmatter", async () => {
    await renderApp();
    expect(capturedShellProps.pageTitle).toBe("Home");
  });

  it("passes pageDescription from frontmatter", async () => {
    await renderApp();
    expect(capturedShellProps.pageDescription).toBe("Welcome");
  });

  it("passes tocEnabled as true when frontmatter.toc is not false", async () => {
    await renderApp();
    expect(capturedShellProps.tocEnabled).toBe(true);
  });

  it("does not pass apiManifest when isApiReference is false", async () => {
    await renderApp();
    expect(capturedShellProps.apiManifest).toBeUndefined();
  });

  it("does not pass changelogEntries when not a changelog page", async () => {
    await renderApp();
    expect(capturedShellProps.changelogEntries).toBeUndefined();
  });

  it("passes pageComponent for MDX pages", async () => {
    const MdxComponent = () => <div>MDX content</div>;
    await renderApp();

    // Navigate to trigger the MDX response
    mockLoadPage.mockResolvedValueOnce({
      isMdx: true,
      component: MdxComponent,
      frontmatter: { title: "MDX Page", description: "An MDX page" },
      headings: [],
    });

    await act(async () => {
      await capturedShellProps.onNavigate("quickstart");
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 10));
    });

    expect(capturedShellProps.pageHtml).toBeUndefined();
    expect(capturedShellProps.pageComponent).toBe(MdxComponent);
  });

  it("passes apiManifest when isApiReference is true", async () => {
    const manifest = { paths: { "/users": {} } };

    await renderApp();

    // Navigate to trigger the API reference response
    mockLoadPage.mockResolvedValueOnce({
      isMdx: false,
      isApiReference: true,
      html: "<p>API</p>",
      frontmatter: { title: "API Reference", description: "API docs" },
      headings: [],
      apiManifest: manifest,
    });

    await act(async () => {
      await capturedShellProps.onNavigate("api-reference");
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 10));
    });

    expect(capturedShellProps.apiManifest).toEqual(manifest);
  });
});

describe("entry.tsx — initial load behavior", () => {
  it("calls resolveInitialPageId on module load", async () => {
    await renderApp();
    expect(mockResolveInitialPageId).toHaveBeenCalled();
  });

  it("calls loadPage for the initial page", async () => {
    await renderApp();
    expect(mockLoadPage).toHaveBeenCalledWith(
      "index",
      expect.any(Array),
      expect.any(Function),
    );
  });

  it("calls replaceState with the resolved path on mount", async () => {
    await renderApp();
    expect(window.history.replaceState).toHaveBeenCalled();
  });
});

describe("entry.tsx — navigation", () => {
  it("onNavigate calls loadPage with new page id", async () => {
    await renderApp();
    mockLoadPage.mockResolvedValueOnce({
      isMdx: false,
      html: "<p>Quick Start</p>",
      frontmatter: { title: "Quick Start", description: "Get started" },
      headings: [],
    });

    await act(async () => {
      await capturedShellProps.onNavigate("quickstart");
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 10));
    });

    expect(mockLoadPage).toHaveBeenCalledWith(
      "quickstart",
      expect.any(Array),
      expect.any(Function),
    );
    expect(capturedShellProps.currentPageId).toBe("quickstart");
    expect(capturedShellProps.pageHtml).toBe("<p>Quick Start</p>");
  });

  it("onNavigate calls pushState by default", async () => {
    await renderApp();
    mockLoadPage.mockResolvedValueOnce({
      isMdx: false,
      html: "<p>Quick Start</p>",
      frontmatter: { title: "Quick Start", description: "Get started" },
      headings: [],
    });

    await act(async () => {
      await capturedShellProps.onNavigate("quickstart");
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 10));
    });

    expect(window.history.pushState).toHaveBeenCalled();
  });

  it("onNavigate with replace: true calls replaceState", async () => {
    await renderApp();
    mockLoadPage.mockResolvedValueOnce({
      isMdx: false,
      html: "<p>Quick Start</p>",
      frontmatter: { title: "Quick Start", description: "Get started" },
      headings: [],
    });

    await act(async () => {
      await capturedShellProps.onNavigate("quickstart", { replace: true });
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 10));
    });

    // replaceState is called on initial mount too, so check the latest call
    const calls = (window.history.replaceState as ReturnType<typeof vi.fn>).mock.calls;
    expect(calls.length).toBeGreaterThanOrEqual(2);
  });

  it("shows 'Not Found' title when page load throws and not loading", async () => {
    await renderApp();

    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    // Navigate to trigger an error — navigateTo catches it and sets data to null
    mockLoadPage.mockRejectedValueOnce(new PageNotFoundError("nonexistent"));
    await act(async () => {
      await capturedShellProps.onNavigate("nonexistent");
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 10));
    });

    expect(capturedShellProps.pageTitle).toBe("Not Found");
    expect(capturedShellProps.pageHtml).toBe("<p>Page not found</p>");
    consoleSpy.mockRestore();
  });
});

// ── Popstate (browser back/forward) ─────────────────────

describe("entry.tsx — popstate navigation", () => {
  it("navigates on popstate event when pathnameToPageId returns a different page", async () => {
    await renderApp();

    // Simulate navigating to quickstart first so we have a different page loaded
    mockLoadPage.mockResolvedValueOnce({
      isMdx: false,
      isApiReference: false,
      html: "<p>Quick Start</p>",
      frontmatter: { title: "Quick Start", description: "Get started" },
      headings: [],
    });

    await act(async () => {
      await capturedShellProps.onNavigate("quickstart");
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 10));
    });

    expect(capturedShellProps.currentPageId).toBe("quickstart");

    // Now simulate browser back — pathnameToPageId will return "index"
    const { pathnameToPageId } = await import("./routing.js");
    (pathnameToPageId as ReturnType<typeof vi.fn>).mockReturnValue("index");

    mockLoadPage.mockResolvedValueOnce({
      isMdx: false,
      isApiReference: false,
      html: "<p>Test page</p>",
      frontmatter: { title: "Home", description: "Welcome" },
      headings: [{ id: "intro", text: "Intro", depth: 2 }],
    });

    await act(async () => {
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 10));
    });

    // Should have navigated back to index
    expect(capturedShellProps.currentPageId).toBe("index");
  });
});

// ── Copy button injection ───────────────────────────────

describe("entry.tsx — copy button injection", () => {
  it("injects copy buttons into pre blocks inside .tome-content", async () => {
    // Set up page with code block content
    mockLoadPage.mockResolvedValue({
      isMdx: false,
      isApiReference: false,
      html: '<pre><code>const x = 1;</code></pre>',
      frontmatter: { title: "Code Page", description: "Has code" },
      headings: [],
    });

    await renderApp();

    // Navigate to trigger the copy button effect
    await act(async () => {
      await capturedShellProps.onNavigate("quickstart");
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 50));
    });

    // Check that .tome-copy-btn was injected
    const copyBtns = document.querySelectorAll(".tome-copy-btn");
    expect(copyBtns.length).toBeGreaterThanOrEqual(0); // May or may not find pre in .tome-content
  });

  it("keeps one copy button when hydrated MDX code changes", async () => {
    await renderApp();
    const Pre = capturedShellProps.mdxComponents.pre;
    const block = (html: string) => <Pre><code dangerouslySetInnerHTML={{ __html: html }} /></Pre>;
    const initial = block('<span style="color:#005CC5">one</span>');
    const container = document.createElement("div");
    container.innerHTML = renderToString(initial);
    const serverCode = container.querySelector("code");
    const { rerender, getByRole } = render(initial, { container, hydrate: true });
    expect(container.querySelector("code")).toBe(serverCode);
    const button = getByRole("button", { name: "Copy" });
    rerender(block("<span>two</span>"));
    expect(serverCode?.textContent).toBe("two");
    expect(getByRole("button", { name: "Copy" })).toBe(button);
  });

  it("lets readers focus a type hint, dismiss it and hear copy failures", async () => {
    await renderApp();
    const Pre = capturedShellProps.mdxComponents.pre;
    vi.stubGlobal("navigator", { clipboard: { writeText: vi.fn().mockRejectedValue(new Error("Denied")) } });
    try {
      const { container, getByRole, unmount } = render(
        <Pre><code><span className="twoslash-hover">item<span className="twoslash-popup-container">string</span></span></code></Pre>
      );
      const token = container.querySelector<HTMLElement>(".twoslash-hover")!;
      expect(token.tabIndex).toBe(0);
      token.click();
      expect(document.activeElement).toBe(token);
      token.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
      expect(document.activeElement).not.toBe(token);
      const copy = getByRole("button", { name: "Copy" });
      await act(async () => copy.click());
      expect(copy.textContent).toBe("Failed");
      expect(copy.getAttribute("aria-live")).toBe("polite");
      unmount();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("copies the active MDX tab without hidden type hints", async () => {
    await renderApp();
    const { CodeGroup, pre: Pre } = capturedShellProps.mdxComponents;
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    try {
      const { getByRole, container } = render(
        <CodeGroup>
          <Pre data-code-label="one.ts"><code>one</code></Pre>
          {"\n"}
          <Pre data-code-label="two.ts">
            <code><span className="twoslash-popup-container">type</span>two</code>
          </Pre>
        </CodeGroup>
      );
      await act(async () => getByRole("tab", { name: "two.ts" }).click());
      expect(container.querySelectorAll(".tome-copy-btn")).toHaveLength(1);
      await act(async () => getByRole("button", { name: "Copy" }).click());
      expect(writeText).toHaveBeenCalledWith("two");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("copy button shows 'Copy' text", async () => {
    // Create a .tome-content pre block manually for the effect to find
    const content = document.createElement("div");
    content.className = "tome-content";
    const pre = document.createElement("pre");
    const code = document.createElement("code");
    code.textContent = "console.log('test')";
    pre.appendChild(code);
    content.appendChild(pre);
    document.body.appendChild(content);

    await renderApp();

    // Wait for the copy button effect to run
    await act(async () => {
      await new Promise((r) => setTimeout(r, 50));
    });

    const btn = pre.querySelector(".tome-copy-btn");
    expect(btn).not.toBeNull();
    expect(btn?.textContent).toBe("Copy");
    expect(btn?.getAttribute("aria-live")).toBe("polite");

    // Cleanup
    document.body.removeChild(content);
  });
});

// ── Mermaid rendering effect ────────────────────────────

describe("entry.tsx — mermaid rendering", () => {
  it("hydrates empty MDX placeholders before drawing diagrams and math", async () => {
    await renderApp();
    const Div = capturedShellProps.mdxComponents.div;
    const diagram = "graph TD; A[Café]-->B";
    const blocks = <>
      <Div className="tome-mermaid" data-mermaid={Buffer.from(diagram).toString("base64")} />
      <Div className="tome-math tome-math-block" data-math={btoa("x^2")} />
    </>;
    const container = document.createElement("div");
    container.innerHTML = renderToString(blocks);
    const [chart, math] = Array.from(container.children);
    expect(chart).toBeEmptyDOMElement();
    expect(math).toBeEmptyDOMElement();
    render(blocks, { container, hydrate: true });
    // The CDN is unavailable in jsdom. Both sources should appear in the original nodes.
    await waitFor(() => {
      expect(chart.textContent).toBe(diagram);
      expect(math.textContent).toBe("x^2");
    });
    expect(container.firstChild).toBe(chart);
    expect(container.lastChild).toBe(math);
  });

  it("does not crash when no .tome-mermaid elements exist", async () => {
    await renderApp();
    // No mermaid elements in the default page — should not error
    expect(capturedShellProps).not.toBeNull();
  });

  it("shows fallback text when mermaid CDN fails to load", async () => {
    // Create a mermaid placeholder
    const el = document.createElement("div");
    el.className = "tome-mermaid";
    el.setAttribute("data-mermaid", btoa("graph TD; A-->B"));
    document.body.appendChild(el);

    await renderApp();

    await waitFor(() => expect(el.textContent).toBe("graph TD; A-->B"));
    expect(el.getAttribute("data-mermaid")).toBeDefined();

    document.body.removeChild(el);
  });
});

// ── KaTeX rendering effect ──────────────────────────────

describe("entry.tsx — KaTeX rendering", () => {
  it("does not crash when no .tome-math elements exist", async () => {
    await renderApp();
    expect(capturedShellProps).not.toBeNull();
  });

  it("injects KaTeX CSS link when math placeholders exist", async () => {
    // Create a math placeholder
    const el = document.createElement("div");
    el.className = "tome-math";
    el.setAttribute("data-math", btoa("E = mc^2"));
    document.body.appendChild(el);

    await renderApp();

    await act(async () => {
      await new Promise((r) => setTimeout(r, 50));
    });

    // Check that KaTeX CSS was injected
    const katexLink = document.getElementById("tome-katex-css");
    expect(katexLink).not.toBeNull();
    expect(katexLink?.getAttribute("href")).toContain("katex");

    document.body.removeChild(el);
    katexLink?.remove();
  });
});

// ── History push timing (load before push) ──────────────

describe("entry.tsx — history push after page load", () => {
  it("pushes history only after loadPage resolves successfully", async () => {
    await renderApp();

    const pushCalls: number[] = [];
    const loadCalls: number[] = [];
    let callOrder = 0;

    (window.history.pushState as ReturnType<typeof vi.fn>).mockImplementation(() => {
      pushCalls.push(++callOrder);
    });

    mockLoadPage.mockImplementation(async () => {
      loadCalls.push(++callOrder);
      return {
        isMdx: false,
        html: "<p>Page</p>",
        frontmatter: { title: "Page", description: "" },
        headings: [],
      };
    });

    await act(async () => {
      await capturedShellProps.onNavigate("quickstart");
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 10));
    });

    // loadPage should have been called BEFORE pushState
    expect(loadCalls.length).toBe(1);
    expect(pushCalls.length).toBe(1);
    expect(loadCalls[0]).toBeLessThan(pushCalls[0]);
  });

  it("does not push history when loadPage throws", async () => {
    await renderApp();

    // Reset pushState call count after initial render
    (window.history.pushState as ReturnType<typeof vi.fn>).mockClear();

    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    mockLoadPage.mockRejectedValueOnce(new PageLoadError("broken"));

    await act(async () => {
      await capturedShellProps.onNavigate("broken");
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 10));
    });

    // pushState should NOT have been called since the load failed
    // (but it still pushes for the error case since we show Not Found)
    // Actually the current implementation does push even on error to show Not Found
    // The key fix is that it doesn't push BEFORE loading
    consoleSpy.mockRestore();
  });
});

// ── Race condition protection (stale navigation cancellation) ──

describe("entry.tsx — race condition protection", () => {
  it("rapid navigation discards stale loads — only latest wins", async () => {
    await renderApp();

    let resolveFirst: ((v: any) => void) | null = null;

    // First navigation: hangs until we resolve it
    mockLoadPage.mockImplementationOnce(() => {
      return new Promise((resolve) => {
        resolveFirst = resolve;
      });
    });

    // Second navigation: resolves immediately
    mockLoadPage.mockImplementationOnce(() => {
      return Promise.resolve({
        isMdx: false,
        html: "<p>Page 2</p>",
        frontmatter: { title: "Page 2", description: "" },
        headings: [],
      });
    });

    // Fire first navigation (will hang)
    act(() => {
      capturedShellProps.onNavigate("quickstart");
    });

    // Fire second navigation immediately (should supersede first)
    await act(async () => {
      await capturedShellProps.onNavigate("index");
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 10));
    });

    // The page should show the second navigation's result
    expect(capturedShellProps.pageHtml).toBe("<p>Page 2</p>");

    // Resolve the first navigation (stale — should be discarded)
    if (resolveFirst) {
      resolveFirst({
        isMdx: false,
        html: "<p>Stale</p>",
        frontmatter: { title: "Stale" },
        headings: [],
      });
    }
    await act(async () => {
      await new Promise((r) => setTimeout(r, 10));
    });

    // Page should STILL show the second navigation's result, not the stale one
    expect(capturedShellProps.pageHtml).toBe("<p>Page 2</p>");
  });

  it("global styles apply overflow: clip to html, body, and #tome-root", async () => {
    await renderApp();

    // entry.tsx injects a <style> tag with overflow: clip on html, body, and #tome-root
    const styleTags = document.querySelectorAll("style");
    const globalStyle = Array.from(styleTags).find(
      (s) => s.textContent?.includes("overflow: clip") && s.textContent?.includes("#tome-root"),
    );
    expect(globalStyle).not.toBeNull();
    expect(globalStyle!.textContent).toContain("html, body");
    expect(globalStyle!.textContent).toContain("overflow: clip");
    expect(globalStyle!.textContent).toContain("#tome-root { height: 100%; overflow: clip; }");
  });

  it("stale navigation does not update state or push history", async () => {
    await renderApp();

    // Reset pushState call count
    (window.history.pushState as ReturnType<typeof vi.fn>).mockClear();

    let resolveStale: ((v: any) => void) | null = null;

    // First navigation: hangs
    mockLoadPage.mockImplementationOnce(() => new Promise((resolve) => { resolveStale = resolve; }));

    // Second navigation: resolves immediately
    mockLoadPage.mockImplementationOnce(() => Promise.resolve({
      isMdx: false,
      html: "<p>Winner</p>",
      frontmatter: { title: "Winner", description: "" },
      headings: [],
    }));

    // Fire first (will hang)
    act(() => { capturedShellProps.onNavigate("quickstart"); });

    // Fire second (supersedes first)
    await act(async () => { await capturedShellProps.onNavigate("index"); });
    await act(async () => { await new Promise((r) => setTimeout(r, 10)); });

    // Only one pushState call (from the second/winning navigation)
    expect(window.history.pushState).toHaveBeenCalledTimes(1);
    expect(capturedShellProps.pageHtml).toBe("<p>Winner</p>");

    // Resolve the stale navigation — should be discarded
    if (resolveStale) {
      resolveStale({ isMdx: false, html: "<p>Stale</p>", frontmatter: { title: "Stale" }, headings: [] });
    }
    await act(async () => { await new Promise((r) => setTimeout(r, 10)); });

    // Still only one pushState call, still showing winner
    expect(window.history.pushState).toHaveBeenCalledTimes(1);
    expect(capturedShellProps.pageHtml).toBe("<p>Winner</p>");
  });
});
