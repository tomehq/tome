import React from "react";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { Shell } from "./Shell.js";

const href = "/docs/setup/?mode=cli#install";
const options = { search: "?mode=cli", hash: "#install" };

vi.mock("@docsearch/react", () => ({
  DocSearchModal: ({ navigator, hitComponent: Hit }: any) => {
    const url = "https://example.org" + href;
    return <>
      <button onClick={() => navigator.navigate({ itemUrl: url })}>Select hit</button>
      <Hit hit={{ url }}>Click hit</Hit>
    </>;
  },
}));

function renderLinks(basePath = "/docs/", search = {}, navHref = href) {
  const onNavigate = vi.fn();
  render(<Shell
    config={{
      name: "Docs", theme: { mode: "light" }, search,
      banner: { text: "Banner", link: navHref },
      topNav: [{ label: "Top nav", href: navHref }],
    }}
    currentPageId="intro"
    pageTitle="Intro"
    pageHtml={'<a href="./setup.mdx?mode=cli#install">Markdown</a>'}
    basePath={basePath}
    routes={[
      { id: "setup", urlPath: "/setup" },
      { id: "intro", urlPath: "/intro" },
      { id: "api-reference", urlPath: "/events-api" },
      { id: "release", urlPath: "/release.v2" },
    ]}
    navigation={[{ section: "Guide", pages: [
      { id: "setup", title: "Setup", urlPath: href },
      { id: "intro", title: "Intro", urlPath: "/intro" },
    ] }]}
    allPages={[{ id: "docs/troubleshooting", title: "Troubleshooting" }]}
    headings={[]}
    onNavigate={onNavigate}
  />);
  return onNavigate;
}

describe.each(["Banner", "Top nav"])("%s links", (label) => {
  it.each([
    ["", "/events-api/", "api-reference"],
    ["", "./setup", "setup"],
    ["/docs/", "/docs/setup", "setup"],
    ["/docs/", "#setup", "setup"],
  ])("opens a docs page under '%s' from %s", (base, link, id) => {
    const onNavigate = renderLinks(base, {}, link);
    const anchor = screen.getByText(label).closest("a")!;
    expect(anchor.getAttribute("href")).toBe(link === "#setup" ? "/docs/setup" : link.replace(/^\.\//, "/"));
    expect(anchor.hasAttribute("target")).toBe(false);
    fireEvent.click(anchor);
    expect(onNavigate).toHaveBeenCalledExactlyOnceWith(id);
  });

  it.each([
    ["", "/blog"],
    ["/docs/", "/docs/unknown"],
    ["/docs/", "/dashboard"],
    ["/docs/", "/setup"],
  ])("leaves non-docs links under '%s' to the browser for %s", (base, link) => {
    const onNavigate = renderLinks(base, {}, link);
    const anchor = screen.getByText(label).closest("a")!;
    expect(anchor.getAttribute("href")).toBe(link);
    expect.soft(anchor.target).toBe("_blank");
    expect.soft(anchor.rel).toBe("noopener noreferrer");
    if (label === "Top nav") expect.soft(anchor.querySelector("svg")).not.toBeNull();
    expect.soft(fireEvent.click(anchor)).toBe(true);
    expect(onNavigate).not.toHaveBeenCalled();
  });
});

describe("links in page content", () => {
  it.each([["target", "_blank"], ["target", "preview"], ["download", ""]])(
    "lets the browser handle internal links with %s=%s", (attribute, value) => {
      const onNavigate = renderLinks();
      const link = screen.getByText("Markdown");
      link.setAttribute(attribute, value);
      const observe = vi.fn((event: Event) => {
        const intercepted = event.defaultPrevented;
        event.preventDefault();
        return intercepted;
      });
      document.addEventListener("click", observe, { once: true });
      fireEvent.click(link);
      expect(observe).toHaveReturnedWith(false);
      expect(onNavigate).not.toHaveBeenCalled();
    },
  );

  it.each(["/docs/manual.pdf?download=1#page=2", "/docs/assets/file%2Ezip"])(
    "lets the browser open %s", link => {
      const onNavigate = renderLinks();
      const anchor = screen.getByText("Markdown");
      anchor.setAttribute("href", link);
      // Observe cancellation before stopping jsdom from trying to navigate.
      let intercepted = false;
      document.addEventListener("click", event => {
        intercepted = event.defaultPrevented;
        event.preventDefault();
      }, { once: true });
      fireEvent.click(anchor);
      expect(intercepted).toBe(false);
      expect(onNavigate).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["/docs/release.v2", "release"],
    ["/docs/v1.2/missing", "v1.2/missing"],
    ["/docs/missing.md", "missing"],
    ["/docs/missing.mdx", "missing"],
    ["/docs/missing.html", "missing"],
  ])("keeps %s in the app", (link, id) => {
    const onNavigate = renderLinks();
    const anchor = screen.getByText("Markdown");
    anchor.setAttribute("href", link);
    expect(fireEvent.click(anchor)).toBe(false);
    expect(onNavigate).toHaveBeenCalledExactlyOnceWith(id);
  });
});

describe("links to another page's headings", () => {
  it.each(["Banner", "Top nav", "Markdown", "Guide"])("navigates once from %s", (label) => {
    const onNavigate = renderLinks();
    const scope = label === "Guide" ? within(screen.getByTestId("breadcrumbs")) : screen;
    fireEvent.click(scope.getByText(label));
    expect(onNavigate).toHaveBeenCalledExactlyOnceWith("setup", options);
  });

  it.each(["Select hit", "Click hit"])("preserves Algolia URLs via %s", async (label) => {
    const onNavigate = renderLinks("/docs", {
      provider: "algolia", appId: "app", indexName: "index", apiKey: "test",
    });
    fireEvent.keyDown(window, { key: "k", metaKey: true });
    fireEvent.click(await screen.findByText(label));
    expect(onNavigate).toHaveBeenCalledExactlyOnceWith("setup", options);
  });

  it("keeps the original page ID for title matches when Pagefind cannot load", async () => {
    const onNavigate = renderLinks();
    fireEvent.keyDown(window, { key: "k", metaKey: true });
    fireEvent.change(screen.getByPlaceholderText("Search documentation..."), { target: { value: "trouble" } });
    fireEvent.click(await screen.findByText("Troubleshooting"));
    expect(onNavigate).toHaveBeenCalledExactlyOnceWith("docs/troubleshooting");
  });

  it.each(["/", "/docs/"])("loads Pagefind and follows a result under %s", async (base) => {
    const optionsSpy = vi.fn();
    const path = base + "_pagefind/pagefind.js";
    vi.doMock(path, () => ({
      options: optionsSpy,
      init: vi.fn(),
      search: async () => ({
        results: [{ data: async () => ({
          url: base + "setup/index.html?mode=cli#install", meta: { title: "Body hit" },
        }) }],
      }),
    }));
    try {
      const onNavigate = renderLinks(base);
      fireEvent.keyDown(window, { key: "k", metaKey: true });
      fireEvent.change(screen.getByPlaceholderText("Search documentation..."), { target: { value: "needle" } });
      fireEvent.click(await screen.findByText("Body hit"));
      expect(optionsSpy).toHaveBeenCalledWith({ baseUrl: base });
      expect(onNavigate).toHaveBeenCalledExactlyOnceWith("setup", options);
    } finally {
      vi.doUnmock(path);
    }
  });
});
