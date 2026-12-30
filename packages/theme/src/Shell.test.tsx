import React from "react";
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, within, act } from "@testing-library/react";
import { renderToString } from "react-dom/server";
import { Accordion, Tabs, Tab } from "@tomehq/components";
import { Shell } from "./Shell.js";

// ── jsdom matchMedia mock ─────────────────────────────────
// jsdom does not implement matchMedia; provide a minimal stub.
beforeAll(() => {
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    value: vi.fn().mockImplementation((query: string) => ({
      matches: false,
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })),
  });
});

it("keeps navigation available after an article throws and resets on the next page", async () => {
  function Broken(): never { throw new Error("Broken article"); }
  const navigate = vi.fn();
  const props = { config: baseConfig, navigation, headings: [], onNavigate: navigate, allPages };
  const broken = <Shell {...props} currentPageId="intro" pageTitle="Introduction" pageComponent={Broken} />;
  expect(() => renderToString(broken)).toThrow("Broken article");
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    const view = render(broken);
    expect(screen.getByRole("alert")).toHaveTextContent("This page couldn’t be displayed");
    fireEvent.click(screen.getAllByText("Quick Start")[0]);
    expect(navigate).toHaveBeenCalledWith("quickstart");
    view.rerender(<Shell {...props} currentPageId="quickstart" pageTitle="Quick Start" pageHtml="<p>Working page</p>" />);
    expect(screen.getByText("Working page")).toBeVisible();
  } finally {
    log.mockRestore();
  }
});

// ── Shared fixtures ───────────────────────────────────────

const baseConfig = {
  name: "Test Docs",
  theme: { preset: "amber" as const, mode: "light" as const },
};

const navigation = [
  {
    section: "Getting Started",
    pages: [
      { id: "intro", title: "Introduction", urlPath: "/intro" },
      { id: "quickstart", title: "Quick Start", urlPath: "/quickstart" },
    ],
  },
];

const allPages = [
  { id: "intro", title: "Introduction", description: "Intro page" },
  { id: "quickstart", title: "Quick Start" },
];

function renderShell(overrides: Partial<React.ComponentProps<typeof Shell>> = {}) {
  return render(
    <Shell
      config={baseConfig}
      navigation={navigation}
      currentPageId="intro"
      pageHtml="<p>Hello world</p>"
      pageTitle="Introduction"
      headings={[]}
      onNavigate={vi.fn()}
      allPages={allPages}
      {...overrides}
    />
  );
}

// ── Rendering ─────────────────────────────────────────────

describe("Shell rendering", () => {
  it("renders the site name in the sidebar", () => {
    renderShell();
    expect(screen.getAllByText("Test Docs").length).toBeGreaterThan(0);
  });

  it("renders the page title", () => {
    renderShell();
    expect(screen.getByRole("heading", { name: "Introduction" })).toBeInTheDocument();
  });

  it("preserves the Markdown heading target on the page title", () => {
    renderShell({ pageTitle: "Intro", pageHtml: '<h1 id="café">Café</h1><p>Start here</p>' });
    expect(screen.getByRole("heading", { level: 1, name: "Intro" })).toHaveAttribute("id", "café");
    expect(document.querySelectorAll("#café")).toHaveLength(1);
  });

  it("uses a single page title and retains the MDX fragment", () => {
    const { container } = renderShell({
      pageTitle: "Guide",
      pageComponent: ({ components }) => {
        const Heading: React.ElementType = components?.h1 ?? "h1";
        return <Heading id="guide">Guide</Heading>;
      },
    });
    expect(container.querySelectorAll("h1")).toHaveLength(1);
    expect(container.querySelector("#guide")).toBeTruthy();
  });

  it("renders pageHtml content", () => {
    renderShell({ pageHtml: "<p>Test content</p>" });
    expect(screen.getByText("Test content")).toBeInTheDocument();
  });

  it("renders navigation section labels", () => {
    renderShell();
    // Section label may appear in sidebar nav button and/or breadcrumb
    expect(screen.getAllByText("Getting Started").length).toBeGreaterThan(0);
  });

  it("renders navigation page links", () => {
    renderShell();
    // Titles appear in sidebar nav and/or prev-next and/or breadcrumb
    expect(screen.getAllByText("Introduction").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Quick Start").length).toBeGreaterThan(0);
  });

  it("renders page description when provided", () => {
    renderShell({ pageDescription: "This is the intro page" });
    expect(screen.getByText("This is the intro page")).toBeInTheDocument();
  });

  it("does not render description when omitted", () => {
    renderShell({ pageDescription: undefined });
    // No second paragraph about intro
    expect(screen.queryByText("This is the intro page")).not.toBeInTheDocument();
  });
});

// ── MDX rendering ─────────────────────────────────────────

describe("Shell MDX rendering", () => {
  it("renders a pageComponent instead of HTML when provided", () => {
    const PageComp = () => <div>MDX rendered content</div>;
    renderShell({ pageComponent: PageComp, pageHtml: undefined });
    expect(screen.getByText("MDX rendered content")).toBeInTheDocument();
  });

  it("passes mdxComponents to the pageComponent", () => {
    const Custom = () => <span>custom component</span>;
    let receivedComponents: Record<string, unknown> | undefined;
    const PageComp = ({ components }: { components?: Record<string, React.ComponentType> }) => {
      receivedComponents = components;
      return <div>Page</div>;
    };
    renderShell({ pageComponent: PageComp, mdxComponents: { Custom } });
    expect(receivedComponents).toHaveProperty("Custom");
  });
});

// ── Navigation ────────────────────────────────────────────

describe("Shell navigation", () => {
  it("calls onNavigate when a nav page link is clicked", () => {
    const onNavigate = vi.fn();
    const { container } = renderShell({ onNavigate });
    const link = container.querySelector('aside nav a[href="/quickstart"]');
    expect(link).toHaveTextContent("Quick Start");
    fireEvent.click(link!);
    expect(onNavigate).toHaveBeenCalledWith("quickstart");
  });

  it("renders Next button for first page", () => {
    renderShell({ currentPageId: "intro" });
    // "Quick Start" appears in nav and/or next-button
    expect(screen.getAllByText("Quick Start").length).toBeGreaterThan(0);
  });

  it("renders Prev button for last page", () => {
    renderShell({ currentPageId: "quickstart" });
    // "Introduction" appears in nav and/or prev-button
    expect(screen.getAllByText("Introduction").length).toBeGreaterThan(0);
  });
});

// ── Sidebar toggle ────────────────────────────────────────

describe("Shell sidebar toggle", () => {
  it("toggles sidebar visibility on menu button click", () => {
    const { container } = renderShell();
    const menuBtn = container.querySelector("header button") as HTMLButtonElement;
    const sidebar = container.querySelector("aside") as HTMLElement;
    const initialWidth = sidebar.style.width;
    fireEvent.click(menuBtn);
    expect(sidebar.style.width).not.toBe(initialWidth);
  });
});

it("uses the requested defaults on the server and keeps controls interactive", () => {
  const view = <>
    <Tabs items={["One", "Two"]} defaultValue="Two"><Tab>A</Tab><Tab>B</Tab></Tabs>
    <Tabs items={["Three", "Four"]} defaultValue="Missing"><Tab>C</Tab><Tab>D</Tab></Tabs>
    <Accordion defaultOpen title="More">Extra</Accordion>
  </>;
  const html = document.createElement("div");
  html.innerHTML = renderToString(view);
  expect([...html.querySelectorAll('[aria-selected="true"]')].map(t => t.textContent)).toEqual(["Two", "Three"]);
  expect(html.querySelector(".tome-label")).toHaveAttribute("aria-expanded", "true");
  render(view);
  expect(screen.getByText("B")).toBeVisible();
  fireEvent.click(screen.getByText("One"));
  expect(screen.getByText("A")).toBeVisible();
  fireEvent.click(screen.getByText("More"));
  expect(screen.queryByText("Extra")).toBeNull();
});

it("opens a custom aside inside the phone navigation dialog", () => {
  vi.stubGlobal("innerWidth", 390);
  try {
    renderShell({ overrides: { Sidebar: () => <aside>Custom menu</aside> } });
    fireEvent.click(screen.getByLabelText("Open sidebar"));
    const menu = screen.getByRole("dialog", { name: "Site navigation" });
    expect(within(menu).getByText("Custom menu")).toBeVisible();
  } finally {
    vi.unstubAllGlobals();
  }
});

it("hides the version with the Tome credit", () => {
  renderShell({ config: { ...baseConfig, branding: { powered: false } } });
  expect(screen.queryByText(/^v\d+\.\d+\.\d+/)).toBeNull();
  expect(screen.queryByText(/Built with/)).toBeNull();
});

// ── Theme mode ────────────────────────────────────────────

describe("Shell theme mode", () => {
  const logos = { light: "/light.svg", dark: "/dark.svg" };

  it("uses the system theme in the phone menu without a first-paint script", () => {
    vi.stubGlobal("innerWidth", 390);
    vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
    try {
      renderShell({ config: { name: baseConfig.name, logo: logos } });
      fireEvent.click(screen.getByLabelText("Open sidebar"));
      const menu = within(screen.getByRole("dialog", { name: "Site navigation" }));
      expect(menu.getByRole("img", { name: baseConfig.name })).toHaveAttribute("src", logos.dark);
    } finally {
      document.documentElement.classList.remove("dark");
      vi.unstubAllGlobals();
    }
  });

  it("shows only the active logo before hydration, after hydration and after switching", () => {
    const config = { name: baseConfig.name, logo: logos };
    const shell = <Shell config={config} navigation={navigation} currentPageId="intro" pageTitle="Introduction"
      pageHtml="<p>Hello</p>" headings={[]} onNavigate={vi.fn()} allPages={allPages} />;
    const container = document.body.appendChild(document.createElement("div"));
    const logo = () => within(container).getByRole("img", { name: config.name });
    try {
      localStorage.setItem("tome-theme", "dark");
      document.documentElement.classList.add("dark");
      container.innerHTML = renderToString(shell);
      const darkLogo = logo();
      expect(darkLogo).toBeVisible();
      expect(darkLogo).toHaveAttribute("src", logos.dark);

      const onRecoverableError = vi.fn();
      render(shell, { container, hydrate: true, onRecoverableError });
      expect(onRecoverableError).not.toHaveBeenCalled();
      expect(logo()).toBe(darkLogo);
      fireEvent.click(screen.getByLabelText("Switch to light mode"));
      expect(logo()).toHaveAttribute("src", logos.light);
      expect(darkLogo).not.toBeVisible();
    } finally {
      localStorage.removeItem("tome-theme");
      document.documentElement.classList.remove("dark");
      container.remove();
    }
  });

  it.each([
    ["light", logos, logos.light],
    ["dark", logos, logos.dark],
    ["auto", "/only.svg", "/only.svg"],
    ["auto", { light: "/same.svg", dark: "/same.svg" }, "/same.svg"],
    ["auto", { dark: logos.dark }, logos.dark],
    ["dark", { light: logos.light }, logos.light],
  ] as const)("renders one logo in %s mode for %j", (mode, logo, src) => {
    renderShell({ config: { ...baseConfig, theme: { mode }, logo } });
    const images = screen.getAllByAltText(baseConfig.name);
    expect(images).toHaveLength(1);
    expect(images[0]).toBeVisible();
    expect(images[0]).toHaveAttribute("src", src);
  });

  it("restores the reader's choice and clears it when they choose the default", () => {
    const config = { ...baseConfig, theme: { mode: "auto" } };
    try {
      const view = renderShell({ config });
      fireEvent.click(screen.getByLabelText("Switch to dark mode"));
      expect(localStorage.getItem("tome-theme")).toBe("dark");
      view.unmount();
      renderShell({ config });
      expect(document.documentElement).toHaveClass("dark");
      fireEvent.click(screen.getByLabelText("Switch to light mode"));
      expect(localStorage.getItem("tome-theme")).toBeNull();
      expect(document.documentElement).not.toHaveClass("dark");
    } finally {
      localStorage.removeItem("tome-theme");
    }
  });

  it("keeps a fixed light site light when dark was chosen elsewhere on the domain", () => {
    localStorage.setItem("tome-theme", "dark");
    try {
      renderShell({ config: { ...baseConfig, theme: { mode: "light" } } });
      expect(document.documentElement).not.toHaveClass("dark");
    } finally {
      localStorage.removeItem("tome-theme");
    }
  });

  it("sets a custom radius in pixels and uses a readable foreground for dark accents", () => {
    const { container } = renderShell({ config: {
      ...baseConfig, theme: { radius: 8, accent: "#1d4ed8", mode: "dark" },
    } });
    const root = container.querySelector<HTMLElement>(".tome-grain")!;
    expect(root.style.getPropertyValue("--radius")).toBe("8px");
    expect(root.style.getPropertyValue("--dark-acF")).toBe("#fff");
  });

  it("does NOT render dark mode toggle when mode is 'light'", () => {
    const { container } = renderShell({
      config: { ...baseConfig, theme: { preset: "amber", mode: "light" } },
    });
    // Toggle button only present in "auto" mode — in light mode the placeholder div is rendered
    // We check no moon/sun SVG icons are in the toggle slot
    const footer = container.querySelector("aside > div:last-child");
    expect(footer?.querySelectorAll("button")).toHaveLength(0);
  });

  it("renders dark mode toggle when mode is 'auto'", () => {
    const { container } = renderShell({
      config: { ...baseConfig, theme: { preset: "amber", mode: "auto" } },
    });
    const footer = container.querySelector("aside > div:last-child");
    const buttons = footer?.querySelectorAll("button");
    expect(buttons?.length).toBeGreaterThan(0);
  });

  it("defaults to light mode when mode is 'auto' and system preference is unavailable", () => {
    const { container } = renderShell({
      config: { ...baseConfig, theme: { preset: "amber", mode: "auto" } },
    });
    // matchMedia mock returns matches: false → light mode
    // In light mode, the root container uses light theme background
    const root = container.firstElementChild as HTMLElement;
    const bg = root?.style.getPropertyValue("--bg");
    // Amber light bg is #fafaf9 (not dark bg #09090b)
    expect(bg).toBe("#fafaf9");
  });
});

// ── TOC (TOM-52) ──────────────────────────────────────────

describe("Shell table of contents", () => {
  beforeEach(() => {
    // jsdom window.innerWidth defaults to 0 so 'wide' will be false — we need to set it
    Object.defineProperty(window, "innerWidth", { writable: true, configurable: true, value: 1400 });
    fireEvent(window, new Event("resize"));
  });

  const sampleHeadings = [
    { depth: 2, text: "Overview", id: "overview" },
    { depth: 3, text: "Details", id: "details" },
    { depth: 2, text: "Usage", id: "usage" },
  ];

  it("renders TOC headings when headings are provided", () => {
    renderShell({ headings: sampleHeadings });
    expect(screen.getByTestId("toc-sidebar")).toBeInTheDocument();
    expect(screen.getByText("Overview")).toBeInTheDocument();
    expect(screen.getByText("Details")).toBeInTheDocument();
    expect(screen.getByText("Usage")).toBeInTheDocument();
  });

  it("renders 'On this page' label", () => {
    renderShell({ headings: sampleHeadings });
    expect(screen.getByText("On this page")).toBeInTheDocument();
  });

  it("renders TOC links with correct href attributes", () => {
    renderShell({ headings: sampleHeadings });
    const overviewLink = screen.getByTestId("toc-link-overview");
    expect(overviewLink).toHaveAttribute("href", "#overview");
    const detailsLink = screen.getByTestId("toc-link-details");
    expect(detailsLink).toHaveAttribute("href", "#details");
  });

  it("renders TOC inside a nav element with aria-label", () => {
    renderShell({ headings: sampleHeadings });
    const nav = screen.getByRole("navigation", { name: "Table of contents" });
    expect(nav).toBeInTheDocument();
  });

  it("does not render TOC when fewer than 2 headings", () => {
    renderShell({
      headings: [{ depth: 2, text: "Only One", id: "only-one" }],
    });
    expect(screen.queryByTestId("toc-sidebar")).not.toBeInTheDocument();
  });

  it("does not render TOC when headings array is empty", () => {
    renderShell({ headings: [] });
    expect(screen.queryByTestId("toc-sidebar")).not.toBeInTheDocument();
  });

  it("hides TOC when tocEnabled is false (frontmatter toc: false)", () => {
    renderShell({ headings: sampleHeadings, tocEnabled: false });
    expect(screen.queryByTestId("toc-sidebar")).not.toBeInTheDocument();
  });

  it("hides TOC when config toc.enabled is false", () => {
    renderShell({
      headings: sampleHeadings,
      config: { ...baseConfig, toc: { enabled: false } },
    });
    expect(screen.queryByTestId("toc-sidebar")).not.toBeInTheDocument();
  });

  it("filters headings by config toc.depth", () => {
    const headingsWithH4 = [
      { depth: 2, text: "Section", id: "section" },
      { depth: 3, text: "Subsection", id: "subsection" },
      { depth: 4, text: "Deep", id: "deep" },
    ];
    // depth: 2 means only h2 headings
    renderShell({
      headings: headingsWithH4,
      config: { ...baseConfig, toc: { depth: 2 } },
    });
    // Only h2 shown, but need at least 2 headings — only 1 h2 so TOC hidden
    expect(screen.queryByTestId("toc-sidebar")).not.toBeInTheDocument();
  });

  it("shows only headings up to configured depth", () => {
    const headingsMultiDepth = [
      { depth: 2, text: "First", id: "first" },
      { depth: 2, text: "Second", id: "second" },
      { depth: 3, text: "Sub", id: "sub" },
      { depth: 4, text: "Deep", id: "deep" },
    ];
    // depth: 3 means h2 + h3, but not h4
    renderShell({
      headings: headingsMultiDepth,
      config: { ...baseConfig, toc: { depth: 3 } },
    });
    expect(screen.getByTestId("toc-sidebar")).toBeInTheDocument();
    expect(screen.getByText("First")).toBeInTheDocument();
    expect(screen.getByText("Second")).toBeInTheDocument();
    expect(screen.getByText("Sub")).toBeInTheDocument();
    expect(screen.queryByTestId("toc-link-deep")).not.toBeInTheDocument();
  });

  it("hides TOC on narrow viewports", () => {
    Object.defineProperty(window, "innerWidth", { writable: true, configurable: true, value: 800 });
    fireEvent(window, new Event("resize"));

    renderShell({ headings: sampleHeadings });
    expect(screen.queryByTestId("toc-sidebar")).not.toBeInTheDocument();
  });

  it("shows TOC on wide viewports", () => {
    Object.defineProperty(window, "innerWidth", { writable: true, configurable: true, value: 1400 });
    fireEvent(window, new Event("resize"));

    renderShell({ headings: sampleHeadings });
    expect(screen.getByTestId("toc-sidebar")).toBeInTheDocument();
  });
});

// ── Accent override ───────────────────────────────────────

describe("Shell accent override", () => {
  it("renders without errors when a custom accent is provided", () => {
    expect(() =>
      renderShell({
        config: { ...baseConfig, theme: { preset: "amber", mode: "light", accent: "#ff6b4a" } },
      })
    ).not.toThrow();
  });

  it("renders without errors when accent is omitted", () => {
    expect(() => renderShell()).not.toThrow();
  });
});

// ── Algolia search (TOM-16) ──────────────────────────────
describe("Shell Algolia search", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  const algoliaConfig = {
    name: "Test Docs",
    theme: { preset: "amber" as const, mode: "light" as const },
    search: {
      provider: "algolia" as const,
      appId: "test-app-id",
      apiKey: "test-api-key",
      indexName: "test-index",
    },
  };

  it("shows readers a way forward and logs the Algolia setup hint only once", async () => {
    vi.doMock("@docsearch/react", () => { throw new Error("Missing package"); });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      renderShell({ config: algoliaConfig });
      for (let i = 0; i < 2; i++) {
        fireEvent.keyDown(window, { key: "k", metaKey: true });
        await act(async () => { await vi.dynamicImportSettled(); });
        expect(screen.getByText("Search is unavailable. Browse the sidebar instead.")).toBeVisible();
        fireEvent.keyDown(window, { key: "Escape" });
      }
      expect(warn).toHaveBeenCalledExactlyOnceWith(expect.stringContaining("Install @docsearch/react"));
    } finally {
      vi.doUnmock("@docsearch/react");
    }
  });

  it("renders Algolia search modal when provider is 'algolia'", async () => {
    renderShell({ config: algoliaConfig });
    fireEvent.keyDown(window, { key: "k", metaKey: true });
    await act(async () => { await vi.advanceTimersByTimeAsync(100); });

    // @docsearch/react is not installed in test env, so AlgoliaSearchModal
    // renders its loading/fallback state — key assertion: NOT the local search input
    expect(screen.queryByPlaceholderText("Search documentation...")).not.toBeInTheDocument();
  });

  it("renders local search modal when provider is 'local' (default)", () => {
    renderShell({ config: { ...baseConfig, search: { provider: "local" } } });
    fireEvent.keyDown(window, { key: "k", metaKey: true });
    expect(screen.getByPlaceholderText("Search documentation...")).toBeInTheDocument();
  });

  it("renders local search modal when search config is missing", () => {
    renderShell({ config: baseConfig });
    fireEvent.keyDown(window, { key: "k", metaKey: true });
    expect(screen.getByPlaceholderText("Search documentation...")).toBeInTheDocument();
  });

  it("falls back to local search when algolia config is incomplete", () => {
    const incompleteConfig = {
      ...baseConfig,
      search: { provider: "algolia" as const, appId: "test-app" },
      // Missing apiKey and indexName
    };
    renderShell({ config: incompleteConfig });
    fireEvent.keyDown(window, { key: "k", metaKey: true });
    // Should fall back to local SearchModal since apiKey and indexName are missing
    expect(screen.getByPlaceholderText("Search documentation...")).toBeInTheDocument();
  });
});

// ── Search ────────────────────────────────────────────────

describe("Shell search", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const searchPages = [
    { id: "intro", title: "Introduction", description: "Getting started guide" },
    { id: "quickstart", title: "Quick Start", description: "Fast setup" },
    { id: "api", title: "API Reference", description: "Complete API docs" },
    { id: "config", title: "Configuration", description: "Configure your site" },
  ];

  // Pagefind loads with a real import, which the fake clock can't advance.
  async function searchSettled() {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(150);
      await vi.dynamicImportSettled();
    });
  }

  function getSearchModal(container: HTMLElement) {
    return within(container).getByRole("dialog", { name: "Search documentation" });
  }

  it("keeps keyboard focus in search, announces matches and restores the trigger", async () => {
    renderShell({ allPages: searchPages });
    const trigger = screen.getByText("Search...").closest("button")!;
    trigger.focus();
    fireEvent.click(trigger);
    const input = screen.getByRole("combobox", { name: "Search documentation" });
    expect(input).toHaveFocus();
    expect(document.body.style.overflow).toBe("hidden");
    fireEvent.change(input, { target: { value: "tion" } });
    await searchSettled();
    expect(screen.getByText("Showing title matches only.")).toBeVisible();
    expect(screen.getByRole("status")).toHaveTextContent("2 results");
    const list = screen.getByRole("listbox");
    expect(input).toHaveAttribute("aria-controls", list.id);
    fireEvent.keyDown(input, { key: "ArrowDown" });
    const option = within(list).getByRole("option", { selected: true });
    expect(option).toHaveTextContent("Configuration");
    expect(input).toHaveAttribute("aria-activedescendant", option.id);
    fireEvent.change(input, { target: { value: "nonsense" } });
    await searchSettled();
    expect(screen.getByRole("status")).toHaveTextContent("No results found");
    fireEvent.keyDown(input, { key: "Tab" });
    const close = screen.getByRole("button", { name: "Close search" });
    expect(close).toHaveFocus();
    fireEvent.keyDown(close, { key: "Tab" });
    expect(input).toHaveFocus();
    fireEvent.click(close);
    expect(trigger).toHaveFocus();
    expect(document.body.style.overflow).toBe("");
    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole("dialog"));
    expect(trigger).toHaveFocus();
  });

  it("closes image zoom and the phone menu, then fits the visible keyboard area", () => {
    const viewport = Object.assign(new EventTarget(), { height: 400, offsetTop: 10 });
    vi.stubGlobal("visualViewport", viewport);
    vi.stubGlobal("innerWidth", 390);
    try {
      const { container } = renderShell({ pageHtml: '<img src="/picture.png" alt="Picture">' });
      fireEvent.click(screen.getByAltText("Picture"));
      expect(container.querySelectorAll('img[src$="picture.png"]')).toHaveLength(2);
      fireEvent.keyDown(window, { key: "k", metaKey: true });
      expect(container.querySelectorAll('img[src$="picture.png"]')).toHaveLength(1);
      fireEvent.click(screen.getByLabelText("Close search"));
      const menu = screen.getByLabelText("Open sidebar");
      fireEvent.click(menu);
      fireEvent.keyDown(window, { key: "k", metaKey: true });
      const search = screen.getByRole("dialog");
      expect(search).toHaveAccessibleName("Search documentation");
      expect(search).toHaveStyle({ height: "400px", top: "10px" });
      viewport.height = 230;
      viewport.dispatchEvent(new Event("resize"));
      expect(search).toHaveStyle({ height: "230px" });
      fireEvent.keyDown(window, { key: "Escape" });
      expect(menu).toHaveFocus();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("opens search modal on Cmd+K", () => {
    renderShell({ allPages: searchPages });
    fireEvent.keyDown(window, { key: "k", metaKey: true });
    expect(screen.getByPlaceholderText("Search documentation...")).toBeInTheDocument();
  });

  it("closes search modal on Escape", () => {
    renderShell({ allPages: searchPages });
    fireEvent.keyDown(window, { key: "k", metaKey: true });
    expect(screen.getByPlaceholderText("Search documentation...")).toBeInTheDocument();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByPlaceholderText("Search documentation...")).not.toBeInTheDocument();
  });

  it("opens search modal on Ctrl+K", () => {
    renderShell({ allPages: searchPages });
    fireEvent.keyDown(window, { key: "k", ctrlKey: true });
    expect(screen.getByPlaceholderText("Search documentation...")).toBeInTheDocument();
  });

  it("shows matching results after typing and debounce", async () => {
    const { container } = renderShell({ allPages: searchPages });
    fireEvent.keyDown(window, { key: "k", metaKey: true });
    const input = screen.getByPlaceholderText("Search documentation...");
    fireEvent.change(input, { target: { value: "Quick" } });
    await searchSettled();
    const modal = getSearchModal(container);
    expect(within(modal).getByText("Quick Start")).toBeInTheDocument();
  });

  it("performs case-insensitive search", async () => {
    const { container } = renderShell({ allPages: searchPages });
    fireEvent.keyDown(window, { key: "k", metaKey: true });
    const input = screen.getByPlaceholderText("Search documentation...");
    fireEvent.change(input, { target: { value: "quick" } });
    await searchSettled();
    const modal = getSearchModal(container);
    expect(within(modal).getByText("Quick Start")).toBeInTheDocument();
  });

  it("matches pages by description", async () => {
    const { container } = renderShell({ allPages: searchPages });
    fireEvent.keyDown(window, { key: "k", metaKey: true });
    const input = screen.getByPlaceholderText("Search documentation...");
    fireEvent.change(input, { target: { value: "Complete API" } });
    await searchSettled();
    const modal = getSearchModal(container);
    expect(within(modal).getByText("API Reference")).toBeInTheDocument();
  });

  it("shows no results for empty query", async () => {
    renderShell({ allPages: searchPages });
    fireEvent.keyDown(window, { key: "k", metaKey: true });
    const input = screen.getByPlaceholderText("Search documentation...");
    fireEvent.change(input, { target: { value: "" } });
    await searchSettled();
    expect(screen.queryByText("No results found")).not.toBeInTheDocument();
  });

  it("shows 'No results found' for non-matching query", async () => {
    renderShell({ allPages: searchPages });
    fireEvent.keyDown(window, { key: "k", metaKey: true });
    const input = screen.getByPlaceholderText("Search documentation...");
    fireEvent.change(input, { target: { value: "zzzznonexistent" } });
    await searchSettled();
    expect(screen.getByText("No results found")).toBeInTheDocument();
  });

  it("ArrowDown moves selection without error", async () => {
    renderShell({ allPages: searchPages });
    fireEvent.keyDown(window, { key: "k", metaKey: true });
    const input = screen.getByPlaceholderText("Search documentation...");
    fireEvent.change(input, { target: { value: "a" } });
    await searchSettled();
    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.keyDown(input, { key: "ArrowDown" });
  });

  it("Enter on result calls onNavigate", async () => {
    const onNavigate = vi.fn();
    renderShell({ allPages: searchPages, onNavigate });
    fireEvent.keyDown(window, { key: "k", metaKey: true });
    const input = screen.getByPlaceholderText("Search documentation...");
    fireEvent.change(input, { target: { value: "API Ref" } });
    await searchSettled();
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onNavigate).toHaveBeenCalledWith("api");
  });

  it("clicking a result calls onNavigate", async () => {
    const onNavigate = vi.fn();
    const { container } = renderShell({ allPages: searchPages, onNavigate });
    fireEvent.keyDown(window, { key: "k", metaKey: true });
    const input = screen.getByPlaceholderText("Search documentation...");
    fireEvent.change(input, { target: { value: "API" } });
    await searchSettled();
    const modal = getSearchModal(container);
    fireEvent.click(within(modal).getByText("API Reference"));
    expect(onNavigate).toHaveBeenCalledWith("api");
  });

  it("fallback search works when pagefind is unavailable", async () => {
    const { container } = renderShell({ allPages: searchPages });
    fireEvent.keyDown(window, { key: "k", metaKey: true });
    const input = screen.getByPlaceholderText("Search documentation...");
    fireEvent.change(input, { target: { value: "Configure" } });
    await searchSettled();
    const modal = getSearchModal(container);
    expect(within(modal).getByText("Configuration")).toBeInTheDocument();
  });
});

// ── Version Switcher (TOM-30) ────────────────────────────

describe("Shell version switcher", () => {
  const versioningInfo = { current: "v2", versions: ["v1", "v2"] };

  it("renders version switcher when versioning prop is provided", () => {
    renderShell({ versioning: versioningInfo });
    expect(screen.getByTestId("version-switcher")).toBeInTheDocument();
  });

  it("does not render version switcher when versioning is absent", () => {
    renderShell();
    expect(screen.queryByTestId("version-switcher")).not.toBeInTheDocument();
  });

  it("shows current version label in the switcher button", () => {
    renderShell({ versioning: versioningInfo, currentVersion: "v2" });
    expect(screen.getByTestId("version-switcher").textContent).toContain("v2");
  });

  it("opens dropdown when version switcher is clicked", () => {
    renderShell({ versioning: versioningInfo });
    fireEvent.click(screen.getByTestId("version-switcher"));
    expect(screen.getByTestId("version-dropdown")).toBeInTheDocument();
  });

  it("shows all versions in the dropdown", () => {
    renderShell({ versioning: versioningInfo });
    fireEvent.click(screen.getByTestId("version-switcher"));
    const dropdown = screen.getByTestId("version-dropdown");
    expect(within(dropdown).getByText("v1")).toBeInTheDocument();
    expect(within(dropdown).getByText(/v2/)).toBeInTheDocument();
  });

  it("marks current version as latest in the dropdown", () => {
    renderShell({ versioning: versioningInfo });
    fireEvent.click(screen.getByTestId("version-switcher"));
    const dropdown = screen.getByTestId("version-dropdown");
    expect(within(dropdown).getByText("v2 (latest)")).toBeInTheDocument();
  });

  it("shows old version banner when viewing a non-current version", () => {
    renderShell({ versioning: versioningInfo, currentVersion: "v1" });
    expect(screen.getByTestId("old-version-banner")).toBeInTheDocument();
    expect(screen.getByText(/You're viewing docs for v1/)).toBeInTheDocument();
    expect(screen.getByText("Switch to latest.")).toBeInTheDocument();
  });

  it("uses published locale routes for the banner and version switcher", () => {
    const onNavigate = vi.fn();
    const routes = [
      { id: "v2", urlPath: "/v2", locale: "en", version: "v2" },
      { id: "fr/v1/start", urlPath: "/fr/v1/start", locale: "fr", version: "v1" },
      { id: "fr/v2/start", urlPath: "/fr/v2/start", locale: "fr", version: "v2" },
    ];
    renderShell({ routes, versioning: versioningInfo, currentVersion: "v1", currentPageId: "fr/v1/start",
      currentLocale: "fr", i18n: { defaultLocale: "en", locales: ["en", "fr"] }, onNavigate });
    fireEvent.click(screen.getByText("Switch to latest."));
    expect(onNavigate).toHaveBeenCalledWith("fr/v2/start");
    fireEvent.click(screen.getByTestId("version-switcher"));
    fireEvent.click(within(screen.getByTestId("version-dropdown")).getByText("v2 (latest)"));
    expect(onNavigate).toHaveBeenNthCalledWith(2, "fr/v2/start");
  });

  it.each([
    ["the latest version", "v1", "v2 (latest)", "fr/guide"],
    ["an older version", "v2", "v1", "fr/v1/setup"],
  ])("keeps the language when %s has no start page", (_name, currentVersion, label, expected) => {
    const onNavigate = vi.fn();
    const routes = [
      { id: "v1/intro", urlPath: "/v1/intro", locale: "en", version: "v1" },
      { id: "index", urlPath: "/", locale: "en", version: "v2" },
      { id: "fr/v1/setup", urlPath: "/fr/v1/setup", locale: "fr", version: "v1" },
      { id: "fr/draft", urlPath: "/fr/draft", locale: "fr", version: "v2", frontmatter: { draft: true } },
      { id: "fr/guide", urlPath: "/fr/guide", locale: "fr", version: "v2" },
    ];
    renderShell({ routes, versioning: versioningInfo, currentVersion, currentLocale: "fr",
      currentPageId: currentVersion === "v1" ? "fr/v1/setup" : "fr/guide",
      i18n: { defaultLocale: "en", locales: ["en", "fr"] }, onNavigate });
    fireEvent.click(screen.getByTestId("version-switcher"));
    fireEvent.click(within(screen.getByTestId("version-dropdown")).getByText(label));
    expect(onNavigate).toHaveBeenCalledWith(expected);
  });

  it("keeps the version when another page without a version uses the same address", () => {
    const onNavigate = vi.fn();
    const routes = [
      { id: "api-reference", urlPath: "/v1/api" },
      { id: "index", urlPath: "/", locale: "en", version: "v2" },
      { id: "v1/intro", urlPath: "/v1/intro", locale: "en", version: "v1" },
      { id: "fr/v1/api", urlPath: "/fr/v1/api", locale: "fr", version: "v1" },
    ];
    renderShell({ routes, versioning: versioningInfo, currentVersion: "v1", currentLocale: "fr",
      currentPageId: "fr/v1/api", i18n: { defaultLocale: "en", locales: ["en", "fr"] }, onNavigate });
    fireEvent.click(screen.getByTestId("language-switcher"));
    fireEvent.click(within(screen.getByTestId("language-dropdown")).getByText("en"));
    expect(onNavigate).toHaveBeenCalledWith("v1/intro");
  });

  it("does not show old version banner for the current version", () => {
    renderShell({ versioning: versioningInfo, currentVersion: "v2" });
    expect(screen.queryByTestId("old-version-banner")).not.toBeInTheDocument();
  });

  it("does not show old version banner when versioning is absent", () => {
    renderShell();
    expect(screen.queryByTestId("old-version-banner")).not.toBeInTheDocument();
  });
});

// ── Language Switcher (TOM-34) ───────────────────────────

describe("Shell language switcher", () => {
  const i18nInfo = {
    defaultLocale: "en",
    locales: ["en", "es", "ja"],
    localeNames: { en: "English", es: "Español", ja: "日本語" },
  };

  it("renders language switcher when i18n prop is provided with multiple locales", () => {
    renderShell({ i18n: i18nInfo, currentLocale: "en" });
    expect(screen.getByTestId("language-switcher")).toBeInTheDocument();
  });

  it("does not render language switcher when i18n is absent", () => {
    renderShell();
    expect(screen.queryByTestId("language-switcher")).not.toBeInTheDocument();
  });

  it("does not render language switcher when i18n has only one locale", () => {
    renderShell({ i18n: { defaultLocale: "en", locales: ["en"] } });
    expect(screen.queryByTestId("language-switcher")).not.toBeInTheDocument();
  });

  it("shows locale display name in the switcher button", () => {
    renderShell({ i18n: i18nInfo, currentLocale: "en" });
    expect(screen.getByTestId("language-switcher").textContent).toContain("English");
  });

  it("shows locale code when localeNames is not provided", () => {
    const i18nNoNames = { defaultLocale: "en", locales: ["en", "es"] };
    renderShell({ i18n: i18nNoNames, currentLocale: "en" });
    expect(screen.getByTestId("language-switcher").textContent).toContain("en");
  });

  it("opens dropdown when language switcher is clicked", () => {
    renderShell({ i18n: i18nInfo, currentLocale: "en" });
    fireEvent.click(screen.getByTestId("language-switcher"));
    expect(screen.getByTestId("language-dropdown")).toBeInTheDocument();
  });

  it("shows all locales in the dropdown with display names", () => {
    renderShell({ i18n: i18nInfo, currentLocale: "en" });
    fireEvent.click(screen.getByTestId("language-switcher"));
    const dropdown = screen.getByTestId("language-dropdown");
    expect(within(dropdown).getByText("English")).toBeInTheDocument();
    expect(within(dropdown).getByText("Español")).toBeInTheDocument();
    expect(within(dropdown).getByText("日本語")).toBeInTheDocument();
  });

  it("calls onNavigate with locale-prefixed id when switching to non-default locale", () => {
    const onNavigate = vi.fn();
    renderShell({ i18n: i18nInfo, currentLocale: "en", currentPageId: "quickstart", onNavigate });
    fireEvent.click(screen.getByTestId("language-switcher"));
    const dropdown = screen.getByTestId("language-dropdown");
    fireEvent.click(within(dropdown).getByText("Español"));
    expect(onNavigate).toHaveBeenCalledWith("es/quickstart");
  });

  it("calls onNavigate with base id when switching to default locale", () => {
    const onNavigate = vi.fn();
    renderShell({ i18n: i18nInfo, currentLocale: "es", currentPageId: "es/quickstart", onNavigate });
    fireEvent.click(screen.getByTestId("language-switcher"));
    const dropdown = screen.getByTestId("language-dropdown");
    fireEvent.click(within(dropdown).getByText("English"));
    expect(onNavigate).toHaveBeenCalledWith("quickstart");
  });

  it("defaults to defaultLocale when currentLocale is not provided", () => {
    renderShell({ i18n: i18nInfo });
    expect(screen.getByTestId("language-switcher").textContent).toContain("English");
  });
});

// ── Edit this page on GitHub (TOM-48) ────────────────────

describe("Shell edit link", () => {
  it("renders edit link when editUrl is provided", () => {
    renderShell({ editUrl: "https://github.com/org/repo/edit/main/docs/intro.md" });
    const link = screen.getByTestId("edit-page-link");
    expect(link).toBeInTheDocument();
    expect(link.querySelector("a")?.getAttribute("href")).toBe(
      "https://github.com/org/repo/edit/main/docs/intro.md"
    );
  });

  it("edit link opens in new tab", () => {
    renderShell({ editUrl: "https://github.com/org/repo/edit/main/docs/intro.md" });
    const anchor = screen.getByTestId("edit-page-link").querySelector("a");
    expect(anchor?.getAttribute("target")).toBe("_blank");
    expect(anchor?.getAttribute("rel")).toBe("noopener noreferrer");
  });

  it("shows 'Edit this page on GitHub' text", () => {
    renderShell({ editUrl: "https://github.com/org/repo/edit/main/docs/intro.md" });
    expect(screen.getByText("Edit this page on GitHub")).toBeInTheDocument();
  });

  it("does not render edit link when editUrl is not provided", () => {
    renderShell();
    expect(screen.queryByTestId("edit-page-link")).not.toBeInTheDocument();
  });

  it("does not render edit link when editUrl is undefined", () => {
    renderShell({ editUrl: undefined });
    expect(screen.queryByTestId("edit-page-link")).not.toBeInTheDocument();
  });
});

// ── Last Updated (TOM-54) ────────────────────────────────

describe("Shell last updated", () => {
  it("renders last updated when lastUpdated is provided", () => {
    renderShell({ lastUpdated: "2025-01-15T10:00:00Z" });
    const el = screen.getByTestId("last-updated");
    expect(el).toBeInTheDocument();
    expect(el.textContent).toContain("Last updated");
  });

  it("does not render last updated when lastUpdated is not provided", () => {
    renderShell();
    expect(screen.queryByTestId("last-updated")).not.toBeInTheDocument();
  });

  it("does not render last updated when lastUpdated is undefined", () => {
    renderShell({ lastUpdated: undefined });
    expect(screen.queryByTestId("last-updated")).not.toBeInTheDocument();
  });

  it("renders both edit link and last updated when both provided", () => {
    renderShell({
      editUrl: "https://github.com/org/repo/edit/main/docs/intro.md",
      lastUpdated: "2025-06-01T12:00:00Z",
    });
    expect(screen.getByTestId("edit-page-link")).toBeInTheDocument();
    expect(screen.getByTestId("last-updated")).toBeInTheDocument();
  });

  it("shows relative date text for recent date", () => {
    // Use a date from "1 day ago" to test relative formatting
    const yesterday = new Date(Date.now() - 86400000).toISOString();
    renderShell({ lastUpdated: yesterday });
    const el = screen.getByTestId("last-updated");
    expect(el.textContent).toContain("Last updated 1 day ago");
  });
});

// ── Changelog (TOM-49) ──────────────────────────────────

describe("Shell changelog rendering", () => {
  const sampleEntries = [
    {
      version: "2.0.0",
      date: "2025-06-01",
      sections: [
        { type: "Added", items: ["New feature", "Another feature"] },
        { type: "Fixed", items: ["Bug fix"] },
      ],
    },
    {
      version: "1.0.0",
      date: "2025-01-15",
      sections: [
        { type: "Added", items: ["Initial release"] },
      ],
    },
  ];

  it("renders changelog timeline when entries provided", () => {
    renderShell({ changelogEntries: sampleEntries });
    expect(screen.getByTestId("changelog-timeline")).toBeInTheDocument();
  });

  it("renders each changelog entry", () => {
    renderShell({ changelogEntries: sampleEntries });
    expect(screen.getByTestId("changelog-entry-2.0.0")).toBeInTheDocument();
    expect(screen.getByTestId("changelog-entry-1.0.0")).toBeInTheDocument();
  });

  it("renders version text and dates", () => {
    renderShell({ changelogEntries: sampleEntries });
    expect(screen.getByText("2.0.0")).toBeInTheDocument();
    expect(screen.getByText("2025-06-01")).toBeInTheDocument();
  });

  it("renders section labels", () => {
    renderShell({ changelogEntries: sampleEntries });
    expect(screen.getAllByText("Added").length).toBeGreaterThan(0);
    expect(screen.getByText("Fixed")).toBeInTheDocument();
  });

  it("renders change items", () => {
    renderShell({ changelogEntries: sampleEntries });
    expect(screen.getByText("New feature")).toBeInTheDocument();
    expect(screen.getByText("Bug fix")).toBeInTheDocument();
    expect(screen.getByText("Initial release")).toBeInTheDocument();
  });

  it("does not render changelog when no entries provided", () => {
    renderShell();
    expect(screen.queryByTestId("changelog-timeline")).not.toBeInTheDocument();
  });

  it("does not render changelog when entries array is empty", () => {
    renderShell({ changelogEntries: [] });
    expect(screen.queryByTestId("changelog-timeline")).not.toBeInTheDocument();
  });
});

// ── AI Chat (TOM-32) ─────────────────────────────────────

describe("Shell AI chat integration", () => {
  afterEach(() => { vi.unstubAllGlobals(); sessionStorage.clear(); });

  it("hides AI chat on a static site even with AI enabled", async () => {
    const fetch = vi.fn(async () => new Response("<html></html>"));
    vi.stubGlobal("fetch", fetch);
    await act(async () => { renderShell({ config: { ...baseConfig, ai: { enabled: true } } }); });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId("ai-chat-button")).not.toBeInTheDocument();
  });

  it("does not render AI chat when ai is not enabled", () => {
    renderShell();
    expect(screen.queryByTestId("ai-chat-button")).not.toBeInTheDocument();
  });

  it("does not render AI chat when ai.enabled is false", () => {
    renderShell({
      config: { ...baseConfig, ai: { enabled: false, provider: "openai" } },
    });
    expect(screen.queryByTestId("ai-chat-button")).not.toBeInTheDocument();
  });

  it("renders AI chat floating button in dev when ai.enabled is true without a key", async () => {
    vi.stubGlobal("fetch", async () => Response.json({ available: false, missingKey: "TOME_AI_KEY" }));
    renderShell({
      config: { ...baseConfig, ai: { enabled: true, provider: "openai" } },
    });
    expect(await screen.findByTestId("ai-chat-button")).toBeInTheDocument();
  });
});

// ── Banner (Shell banner) ────────────────────────────────

describe("Shell banner", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("renders banner text when banner config is provided", () => {
    renderShell({ config: { ...baseConfig, banner: { text: "New version available!" } } });
    expect(screen.getByText("New version available!")).toBeInTheDocument();
  });

  it("renders banner as a link when link is provided", () => {
    renderShell({
      config: { ...baseConfig, banner: { text: "Click here", link: "https://example.com" } },
    });
    const link = screen.getByText("Click here");
    expect(link.tagName).toBe("A");
    expect(link).toHaveAttribute("href", "https://example.com");
  });

  it("does not render banner when banner config is not provided", () => {
    renderShell();
    expect(screen.queryByText("New version available!")).not.toBeInTheDocument();
  });

  it("dismisses banner when X button is clicked", () => {
    renderShell({ config: { ...baseConfig, banner: { text: "Dismiss me" } } });
    expect(screen.getByText("Dismiss me")).toBeInTheDocument();
    const dismissBtn = screen.getByLabelText("Dismiss banner");
    fireEvent.click(dismissBtn);
    expect(screen.queryByText("Dismiss me")).not.toBeInTheDocument();
  });
});

// ── Feedback widget ──────────────────────────────────────

describe("Shell feedback widget", () => {
  beforeEach(() => localStorage.removeItem("tome-feedback-intro"));

  it("renders 'Was this helpful?' text", () => {
    renderShell();
    expect(screen.getByText("Was this helpful?")).toBeInTheDocument();
  });

  it("renders thumbs up and thumbs down buttons", () => {
    renderShell();
    for (const name of ["Yes, helpful", "No, not helpful"]) {
      const button = screen.getByRole("button", { name });
      expect(button.querySelector("svg")).toHaveAttribute("aria-hidden", "true");
    }
  });

  it("shows 'Thanks for your feedback!' after clicking thumbs up", () => {
    renderShell();
    fireEvent.click(screen.getByRole("button", { name: "Yes, helpful" }));
    expect(screen.getByText("Thanks for your feedback!")).toBeInTheDocument();
  });

  it("shows 'Thanks for your feedback!' after clicking thumbs down", () => {
    renderShell();
    fireEvent.click(screen.getByRole("button", { name: "No, not helpful" }));
    expect(screen.getByText("Thanks for your feedback!")).toBeInTheDocument();
  });

  it("feedback section is inside the scrollable content container, not clipped by root", () => {
    renderShell();
    const feedbackEl = screen.getByText("Was this helpful?");
    // The feedback widget must be a descendant of the overflow:auto scroll container
    const scrollContainer = feedbackEl.closest('[style*="overflow: auto"]') || feedbackEl.closest('[style*="overflow:auto"]');
    expect(scrollContainer).not.toBeNull();
    // The root container must use overflow:clip (not hidden) to avoid clip containment issues
    const root = feedbackEl.closest(".tome-grain");
    expect(root).not.toBeNull();
    expect((root as HTMLElement).style.overflow).toBe("clip");
  });

  it("feedback section remains in DOM and is not conditionally removed", () => {
    const { container } = renderShell();
    // Feedback must always render inside <main>
    const main = container.querySelector("main");
    expect(main).not.toBeNull();
    const feedbackText = within(main!).getByText("Was this helpful?");
    expect(feedbackText).toBeInTheDocument();
    // Verify feedback is not position:fixed or absolute (it flows with content)
    const feedbackParent = feedbackText.closest("div")!;
    expect(feedbackParent.style.position).not.toBe("fixed");
    expect(feedbackParent.style.position).not.toBe("absolute");
  });
});

// ── Breadcrumbs ──────────────────────────────────────────

describe("Shell breadcrumbs", () => {
  const multiSectionNav = [
    {
      section: "Getting Started",
      pages: [
        { id: "intro", title: "Introduction", urlPath: "/intro" },
        { id: "quickstart", title: "Quick Start", urlPath: "/quickstart" },
      ],
    },
    {
      section: "Guides",
      pages: [
        { id: "search", title: "Search", urlPath: "/search" },
        { id: "deploy", title: "Deploy", urlPath: "/deploy" },
      ],
    },
  ];

  const multiSectionAllPages = [
    { id: "intro", title: "Introduction" },
    { id: "quickstart", title: "Quick Start" },
    { id: "search", title: "Search" },
    { id: "deploy", title: "Deploy" },
  ];

  it("renders breadcrumbs for a non-index page", () => {
    renderShell({
      navigation: multiSectionNav,
      allPages: multiSectionAllPages,
      currentPageId: "quickstart",
      pageTitle: "Quick Start",
    });
    const breadcrumbs = screen.getByTestId("breadcrumbs");
    expect(breadcrumbs).toBeInTheDocument();
    expect(within(breadcrumbs).getByText("Getting Started")).toBeInTheDocument();
    expect(within(breadcrumbs).getByText("Quick Start")).toBeInTheDocument();
  });

  it("does not render breadcrumbs on the index page", () => {
    renderShell({
      currentPageId: "index",
      pageTitle: "Home",
    });
    expect(screen.queryByTestId("breadcrumbs")).not.toBeInTheDocument();
  });

  it("renders section name as a link", () => {
    renderShell({
      navigation: multiSectionNav,
      allPages: multiSectionAllPages,
      currentPageId: "deploy",
      pageTitle: "Deploy",
    });
    const breadcrumbs = screen.getByTestId("breadcrumbs");
    const sectionLink = within(breadcrumbs).getByText("Guides");
    expect(sectionLink.tagName).toBe("A");
  });

  it("renders current page as plain text (not a link)", () => {
    renderShell({
      navigation: multiSectionNav,
      allPages: multiSectionAllPages,
      currentPageId: "deploy",
      pageTitle: "Deploy",
    });
    const breadcrumbs = screen.getByTestId("breadcrumbs");
    const currentPage = within(breadcrumbs).getByText("Deploy");
    expect(currentPage.tagName).toBe("SPAN");
  });

  it("clicking section link calls onNavigate with first page id", () => {
    const onNavigate = vi.fn();
    renderShell({
      navigation: multiSectionNav,
      allPages: multiSectionAllPages,
      currentPageId: "deploy",
      pageTitle: "Deploy",
      onNavigate,
    });
    const breadcrumbs = screen.getByTestId("breadcrumbs");
    fireEvent.click(within(breadcrumbs).getByText("Guides"));
    expect(onNavigate).toHaveBeenCalledWith("search");
  });

  it("renders separator between breadcrumb items", () => {
    renderShell({
      navigation: multiSectionNav,
      allPages: multiSectionAllPages,
      currentPageId: "quickstart",
      pageTitle: "Quick Start",
    });
    const breadcrumbs = screen.getByTestId("breadcrumbs");
    expect(breadcrumbs.textContent).toContain("\u203A");
  });

  it("has proper aria-label for accessibility", () => {
    renderShell({
      navigation: multiSectionNav,
      allPages: multiSectionAllPages,
      currentPageId: "quickstart",
      pageTitle: "Quick Start",
    });
    const nav = screen.getByRole("navigation", { name: "Breadcrumbs" });
    expect(nav).toBeInTheDocument();
  });
});

// ── Image zoom ───────────────────────────────────────────

describe("Shell image zoom", () => {
  it("skips linked images, opens by keyboard and restores focus on cancel", () => {
    renderShell({ pageHtml: '<a href="#more"><img src="a" alt="Link"></a><img src="b" alt="Map">' });
    expect(screen.getByAltText("Link")).not.toHaveAttribute("tabindex");
    const image = screen.getByRole("button", { name: "Zoom image: Map" });
    image.focus();
    fireEvent.keyDown(image, { key: "Enter" });
    const dialog = screen.getByRole("dialog", { name: "Zoomed image" });
    expect(within(dialog).getByAltText("Map")).toHaveAttribute("src", expect.stringMatching(/b$/));
    fireEvent(dialog, new Event("cancel"));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(image).toHaveFocus();
  });

  it("does not show zoom overlay initially", () => {
    const { container } = renderShell();
    const zoomOverlay = container.querySelector('dialog.tome-zoom');
    expect(zoomOverlay).toBeNull();
  });
});

// ── RTL support ──────────────────────────────────────────

describe("Shell RTL support", () => {
  it("sets dir='rtl' on root element when dir prop is 'rtl'", () => {
    const { container } = renderShell({ dir: "rtl" });
    const root = container.querySelector("[dir='rtl']");
    expect(root).not.toBeNull();
  });

  it("sets dir='ltr' on root element by default", () => {
    const { container } = renderShell();
    const root = container.querySelector("[dir='ltr']");
    expect(root).not.toBeNull();
  });

  it("sets dir='ltr' when dir prop is explicitly 'ltr'", () => {
    const { container } = renderShell({ dir: "ltr" });
    const root = container.querySelector("[dir='ltr']");
    expect(root).not.toBeNull();
    expect(container.querySelector("[dir='rtl']")).toBeNull();
  });

  it("resolves dir from i18n.localeDirs when dir prop is not set", () => {
    const { container } = renderShell({
      i18n: {
        defaultLocale: "en",
        locales: ["en", "ar"],
        localeDirs: { ar: "rtl" },
      },
      currentLocale: "ar",
    });
    const root = container.querySelector("[dir='rtl']");
    expect(root).not.toBeNull();
  });

  it("defaults to ltr when locale has no entry in localeDirs", () => {
    const { container } = renderShell({
      i18n: {
        defaultLocale: "en",
        locales: ["en", "ar"],
        localeDirs: { ar: "rtl" },
      },
      currentLocale: "en",
    });
    const root = container.querySelector("[dir='ltr']");
    expect(root).not.toBeNull();
  });

  it("reverses main layout flex direction for RTL", () => {
    const { container } = renderShell({ dir: "rtl" });
    const flexRow = container.querySelector('[style*="flex-direction: row-reverse"]');
    expect(flexRow).not.toBeNull();
  });

  it("uses normal row direction for LTR", () => {
    const { container } = renderShell({ dir: "ltr" });
    const flexRowReverse = container.querySelector('[style*="flex-direction: row-reverse"]');
    expect(flexRowReverse).toBeNull();
  });

  it("mirrors sidebar border to borderLeft for RTL", () => {
    const { container } = renderShell({ dir: "rtl" });
    const aside = container.querySelector("aside");
    expect(aside).not.toBeNull();
    expect(aside!.style.borderLeft).toContain("1px solid");
  });

  it("renders without errors in RTL mode", () => {
    expect(() =>
      renderShell({ dir: "rtl" })
    ).not.toThrow();
  });
});

// ── API Reference (TOM-19) ──────────────────────────────

describe("Shell API reference rendering", () => {
  const mockManifest = {
    title: "Test API",
    version: "1.0.0",
    servers: [{ url: "https://api.example.com" }],
    tags: [{ name: "Users", description: "User management" }],
    endpoints: [
      {
        method: "GET",
        path: "/users",
        summary: "List all users",
        tags: ["Users"],
        parameters: [],
        responses: [{ status: "200", description: "OK" }],
      },
    ],
  };

  const MockApiRef: React.ComponentProps<typeof Shell>["ApiReferenceComponent"] = ({
    manifest, baseUrl, showPlayground, playgroundAuth,
  }) => {
    return (
      <div data-testid="api-reference">
        <span data-testid="api-title">{manifest.title}</span>
        {baseUrl && <span data-testid="api-base-url">{baseUrl}</span>}
        {showPlayground && <span data-testid="api-playground">playground-enabled</span>}
        {playgroundAuth && <span data-testid="api-auth">{playgroundAuth.type}</span>}
      </div>
    );
  };

  it.each(["apiManifest", "asyncApiManifest"])("keeps the footer for %s without page HTML", manifest => {
    const props = { [manifest]: mockManifest, pageHtml: "", editUrl: "/edit" };
    const view = renderShell(props);
    expect(screen.getByTestId("edit-page-link")).toHaveTextContent("Edit this page");
    expect(screen.getByTestId("feedback-widget")).toBeInTheDocument();
    expect(document.querySelector(".tome-pagination")).toHaveTextContent("Next");
    view.unmount();

    renderShell({ ...props, overrides: { PageFooter: ({ next }) => <p>Continue to {next.title}</p> } });
    expect(screen.getByText("Continue to Quick Start")).toBeInTheDocument();
  });

  it("renders ApiReferenceComponent when both apiManifest and component are provided", () => {
    renderShell({
      apiManifest: mockManifest,
      ApiReferenceComponent: MockApiRef,
      pageHtml: undefined,
    });
    expect(screen.getByTestId("api-reference")).toBeInTheDocument();
    expect(screen.getByTestId("api-title")).toHaveTextContent("Test API");
  });

  it("passes baseUrl to ApiReferenceComponent", () => {
    renderShell({
      apiManifest: mockManifest,
      ApiReferenceComponent: MockApiRef,
      apiBaseUrl: "https://api.example.com",
      pageHtml: undefined,
    });
    expect(screen.getByTestId("api-base-url")).toHaveTextContent("https://api.example.com");
  });

  it("does not render API reference when only apiManifest is provided (no component)", () => {
    renderShell({
      apiManifest: mockManifest,
      pageHtml: "<p>Fallback content</p>",
    });
    expect(screen.queryByTestId("api-reference")).not.toBeInTheDocument();
  });

  it("does not render API reference when only component is provided (no manifest)", () => {
    renderShell({
      ApiReferenceComponent: MockApiRef,
      pageHtml: "<p>Fallback content</p>",
    });
    expect(screen.queryByTestId("api-reference")).not.toBeInTheDocument();
  });

  it("falls back to pageHtml when no apiManifest", () => {
    const { container } = renderShell({
      pageHtml: "<p>Regular page content</p>",
    });
    expect(container.querySelector(".tome-content")).toBeInTheDocument();
    expect(screen.queryByTestId("api-reference")).not.toBeInTheDocument();
  });

  it("API reference takes precedence over changelog entries", () => {
    const changelogEntries = [
      { version: "1.0.0", sections: [{ type: "Added", items: ["Feature"] }] },
    ];
    renderShell({
      apiManifest: mockManifest,
      ApiReferenceComponent: MockApiRef,
      changelogEntries,
      pageHtml: undefined,
    });
    // API reference should render, not changelog
    expect(screen.getByTestId("api-reference")).toBeInTheDocument();
    expect(screen.queryByTestId("changelog-timeline")).not.toBeInTheDocument();
  });

  it("API reference takes precedence over pageComponent", () => {
    const PageComp = () => <div data-testid="page-comp">MDX content</div>;
    renderShell({
      apiManifest: mockManifest,
      ApiReferenceComponent: MockApiRef,
      pageComponent: PageComp,
      pageHtml: undefined,
    });
    expect(screen.getByTestId("api-reference")).toBeInTheDocument();
    expect(screen.queryByTestId("page-comp")).not.toBeInTheDocument();
  });

  it("passes showPlayground prop to ApiReferenceComponent", () => {
    renderShell({
      apiManifest: mockManifest,
      ApiReferenceComponent: MockApiRef,
      apiPlayground: true,
      pageHtml: undefined,
    });
    expect(screen.getByTestId("api-playground")).toHaveTextContent("playground-enabled");
  });

  it("passes playgroundAuth prop to ApiReferenceComponent", () => {
    renderShell({
      apiManifest: mockManifest,
      ApiReferenceComponent: MockApiRef,
      apiPlayground: true,
      apiAuth: { type: "bearer" },
      pageHtml: undefined,
    });
    expect(screen.getByTestId("api-auth")).toHaveTextContent("bearer");
  });

  it("does not pass playground props when not provided", () => {
    renderShell({
      apiManifest: mockManifest,
      ApiReferenceComponent: MockApiRef,
      pageHtml: undefined,
    });
    expect(screen.getByTestId("api-reference")).toBeInTheDocument();
    expect(screen.queryByTestId("api-playground")).not.toBeInTheDocument();
    expect(screen.queryByTestId("api-auth")).not.toBeInTheDocument();
  });

  it("uses wider max-width for API reference pages", () => {
    const { container } = renderShell({
      apiManifest: mockManifest,
      ApiReferenceComponent: MockApiRef,
      pageHtml: undefined,
    });
    const main = container.querySelector("main") as HTMLElement;
    expect(main.style.maxWidth).toBe("1100px");
  });

  it("uses standard max-width for non-API pages", () => {
    const { container } = renderShell({
      pageHtml: "<p>Regular prose content</p>",
    });
    const main = container.querySelector("main") as HTMLElement;
    expect(main.style.maxWidth).toBe("760px");
  });
});

// ── Content link interception ───────────────────────────────

describe("Content link interception", () => {
  it("intercepts internal bare page ID links and calls onNavigate", () => {
    const onNavigate = vi.fn();
    renderShell({
      onNavigate,
      pageHtml: '<p><a href="quickstart">Go to quickstart</a></p>',
    });
    const link = screen.getByText("Go to quickstart");
    fireEvent.click(link);
    expect(onNavigate).toHaveBeenCalledWith("quickstart");
  });

  it("intercepts ./relative links and strips the prefix", () => {
    const onNavigate = vi.fn();
    renderShell({
      onNavigate,
      pageHtml: '<p><a href="./installation">Install</a></p>',
    });
    fireEvent.click(screen.getByText("Install"));
    expect(onNavigate).toHaveBeenCalledWith("installation");
  });

  it("does not intercept external http links", () => {
    const onNavigate = vi.fn();
    renderShell({
      onNavigate,
      pageHtml: '<p><a href="https://example.com">External</a></p>',
    });
    fireEvent.click(screen.getByText("External"));
    expect(onNavigate).not.toHaveBeenCalled();
  });

  it("does not intercept mailto links", () => {
    const onNavigate = vi.fn();
    renderShell({
      onNavigate,
      pageHtml: '<p><a href="mailto:test@example.com">Email</a></p>',
    });
    fireEvent.click(screen.getByText("Email"));
    expect(onNavigate).not.toHaveBeenCalled();
  });

  it("does not intercept pure anchor links", () => {
    const onNavigate = vi.fn();
    renderShell({
      onNavigate,
      pageHtml: '<p><a href="#section-1">Jump to section</a></p>',
    });
    fireEvent.click(screen.getByText("Jump to section"));
    expect(onNavigate).not.toHaveBeenCalled();
  });

  it("strips basePath prefix from links", () => {
    const onNavigate = vi.fn();
    renderShell({
      onNavigate,
      basePath: "/docs/",
      pageHtml: '<p><a href="/docs/quickstart">Go</a></p>',
    });
    fireEvent.click(screen.getByText("Go"));
    expect(onNavigate).toHaveBeenCalledWith("quickstart");
  });

  it("resolves basePath-only link to index", () => {
    const onNavigate = vi.fn();
    renderShell({
      onNavigate,
      basePath: "/docs/",
      pageHtml: '<p><a href="/docs/">Home</a></p>',
    });
    fireEvent.click(screen.getByText("Home"));
    expect(onNavigate).toHaveBeenCalledWith("index");
  });

  it("resolves empty path to index", () => {
    const onNavigate = vi.fn();
    renderShell({
      onNavigate,
      pageHtml: '<p><a href="./">Home</a></p>',
    });
    fireEvent.click(screen.getByText("Home"));
    expect(onNavigate).toHaveBeenCalledWith("index");
  });
});

// ── Nested navigation groups ─────────────────────────────

describe("Shell nested navigation groups", () => {
  const nestedNav = [
    {
      section: "SDK",
      pages: [
        { id: "sdk/overview", title: "Overview", urlPath: "/sdk/overview" },
        {
          section: "Languages",
          pages: [
            { id: "sdk/javascript", title: "JavaScript", urlPath: "/sdk/javascript" },
            { id: "sdk/python", title: "Python", urlPath: "/sdk/python" },
          ],
        },
      ],
    },
  ];

  const nestedAllPages = [
    { id: "sdk/overview", title: "Overview" },
    { id: "sdk/javascript", title: "JavaScript" },
    { id: "sdk/python", title: "Python" },
  ];

  it("renders nested group section label in sidebar", () => {
    renderShell({
      navigation: nestedNav,
      allPages: nestedAllPages,
      currentPageId: "sdk/overview",
      pageTitle: "Overview",
    });
    // Top-level section
    expect(screen.getAllByText("SDK").length).toBeGreaterThan(0);
    // Nested section
    expect(screen.getAllByText("Languages").length).toBeGreaterThan(0);
  });

  it("renders pages inside nested groups", () => {
    renderShell({
      navigation: nestedNav,
      allPages: nestedAllPages,
      currentPageId: "sdk/overview",
      pageTitle: "Overview",
    });
    // "JavaScript" and "Python" may appear in sidebar + prev/next cards
    expect(screen.getAllByText("JavaScript").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Python").length).toBeGreaterThan(0);
  });

  it("navigates to a page inside a nested group", () => {
    const onNavigate = vi.fn();
    renderShell({
      navigation: nestedNav,
      allPages: nestedAllPages,
      currentPageId: "sdk/overview",
      pageTitle: "Overview",
      onNavigate,
    });
    // Click the sidebar nav link for JavaScript (inside the sidebar nav element)
    const sidebarNav = screen.getByRole("navigation", { name: "" });
    const jsButton = within(sidebarNav).getAllByText("JavaScript")[0].closest("a");
    fireEvent.click(jsButton!);
    expect(onNavigate).toHaveBeenCalledWith("sdk/javascript");
  });

  it("renders breadcrumbs with nested group trail", () => {
    renderShell({
      navigation: nestedNav,
      allPages: nestedAllPages,
      currentPageId: "sdk/python",
      pageTitle: "Python",
    });
    // Breadcrumb should include SDK > Languages > Python
    const breadcrumbs = screen.getByTestId("breadcrumbs");
    expect(within(breadcrumbs).getByText("SDK")).toBeInTheDocument();
    expect(within(breadcrumbs).getByText("Languages")).toBeInTheDocument();
    expect(within(breadcrumbs).getByText("Python")).toBeInTheDocument();
  });

  it("collapses nested group when its header is clicked", () => {
    renderShell({
      navigation: nestedNav,
      allPages: nestedAllPages,
      currentPageId: "sdk/overview",
      pageTitle: "Overview",
    });
    // Pages should be visible initially (expanded by default)
    expect(screen.getAllByText("JavaScript").length).toBeGreaterThan(0);
    // Click the "Languages" section toggle to collapse
    const langButtons = screen.getAllByText("Languages");
    const toggleButton = langButtons.find(el => el.closest("button"))?.closest("button");
    expect(toggleButton).toBeTruthy();
    fireEvent.click(toggleButton!);
    // After collapsing, nested pages should not appear in sidebar
    // (they may still appear in prev/next cards, so check the sidebar specifically)
    const sidebarButtons = screen.queryAllByText("JavaScript").filter(
      el => el.closest("nav") !== null
    );
    expect(sidebarButtons).toHaveLength(0);
  });
});
