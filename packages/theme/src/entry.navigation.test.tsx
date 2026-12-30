import React from "react";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";

vi.mock("virtual:tome/config", () => ({
  default: { name: "Docs", basePath: "/docs/", theme: { mode: "light" } },
}));
vi.mock("virtual:tome/routes", () => ({
  routes: ["index", "guide", "install"].map(id => ({
    id, urlPath: id === "index" ? "/" : "/" + id, frontmatter: { title: id },
  })),
  navigation: [{ section: "Start", pages: [{ id: "index", title: "Start here", urlPath: "/" }] }],
  versions: null, i18n: null,
}));
vi.mock("virtual:tome/page-loader", () => ({
  default: vi.fn(async (id: string) => ({
    default: {
      frontmatter: { title: id }, headings: [],
      html: id === "guide"
        ? '<h2 id="install">Install</h2><h2 id="café">Café</h2><h2 id="bad%">Malformed</h2>'
        : '<h2 id="home">Home</h2><a href="/docs/guide?os=mac#install">Read guide</a>',
    },
  })),
}));

const scroll = vi.fn();
beforeEach(() => {
  vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(function (this: Element) {
    scroll(this.id);
  });
  vi.spyOn(window, "scrollTo").mockImplementation(() => {});
  scroll.mockClear();
});
afterEach(() => {
  vi.restoreAllMocks();
});

async function visit(path: string) {
  history.replaceState(null, "", path);
  vi.resetModules();
  const { default: App, loadCurrentPage } = await import("./entry.js");
  return render(<App {...await loadCurrentPage()} />);
}

function locationPath() {
  return location.pathname + location.search + location.hash;
}

it("preserves the project's home title, language and direction without i18n", async () => {
  document.title = "Mon site";
  document.documentElement.lang = "fr";
  document.documentElement.dir = "rtl";
  try {
    await visit("/docs/");
    expect.soft(document.title).toBe("Mon site");
    expect.soft(document.documentElement.lang).toBe("fr");
    expect(document.documentElement.dir).toBe("rtl");
  } finally {
    document.title = "";
    document.documentElement.removeAttribute("lang");
    document.documentElement.removeAttribute("dir");
  }
});

it("keeps the current Markdown and enhancements until the next page is ready", async () => {
  history.replaceState(null, "", "/docs/");
  document.title = "Home";
  vi.resetModules();
  const { default: App, loadCurrentPage } = await import("./entry.js");
  const blocks = await import("./render-block.js");
  const cleanup = vi.fn();
  vi.spyOn(blocks, "renderBlock").mockImplementation(el => {
    el.innerHTML = "<svg></svg>";
    return cleanup;
  });
  const loader = await import("virtual:tome/page-loader");
  const props = await loadCurrentPage();
  render(<App {...props} initialPage={{
    isMdx: false, frontmatter: { title: "Home" }, headings: [],
    html: '<div class="tome-mermaid" data-mermaid="test"></div><pre><code>run</code></pre><a href="/docs/guide">Next guide</a>',
  }} />);
  const diagram = document.querySelector(".tome-mermaid svg")!;
  const copy = screen.getByText("Copy");
  let finish!: () => void;
  const ready = new Promise<void>(resolve => { finish = resolve; });
  vi.mocked(loader.default).mockImplementationOnce(async () => {
    await ready;
    return { default: { frontmatter: { title: "Next" }, headings: [], html: "<p>Arrived</p>" } };
  });
  fireEvent.click(screen.getByText("Next guide"));
  expect(locationPath()).toBe("/docs/");
  expect(document.title).toBe("Home");
  expect(copy).toBeInTheDocument();
  expect(diagram).toBeInTheDocument();
  expect(cleanup).not.toHaveBeenCalled();
  finish();
  await screen.findByText("Arrived");
  expect(locationPath()).toBe("/docs/guide");
  // React runs these effects shortly after it shows the page.
  await waitFor(() => expect(document.title).toBe("Next | Docs"));
  expect(cleanup).toHaveBeenCalledOnce();
});

it("restores the project title after returning to the first page of a site without an index", async () => {
  const { routes } = await import("virtual:tome/routes");
  const index = routes.shift()!;
  document.title = "Mon site";
  try {
    await visit("/docs/");
    expect(location.pathname).toBe("/docs/guide");
    for (const id of ["install", "guide"]) {
      history.pushState(null, "", "/docs/" + id);
      await act(async () => { window.dispatchEvent(new PopStateEvent("popstate")); });
      expect(document.title).toBe(id === "guide" ? "Mon site" : "install | Docs");
    }
  } finally {
    document.title = "";
    routes.unshift(index);
  }
});

it("activates Google Fonts even when the inline load handler cannot run", async () => {
  const font = document.createElement("link");
  font.rel = "stylesheet";
  font.href = "https://fonts.googleapis.com/css2?family=Inter";
  font.media = "print";
  document.head.append(font);
  try {
    await visit("/docs/");
    expect(font.media).toBe("all");
  } finally {
    font.remove();
  }
});

it("scrolls to a decoded heading on a direct visit and reload", async () => {
  const path = "/docs/guide?lang=fr#caf%C3%A9";
  const app = await visit(path);
  await screen.findByText("Café");
  expect(locationPath()).toBe(path);
  expect(scroll).toHaveBeenLastCalledWith("café");
  app.unmount();
  scroll.mockClear();
  await visit(locationPath());
  await screen.findByText("Café");
  expect(locationPath()).toBe(path);
  expect(scroll).toHaveBeenCalledWith("café");
});

it("can scroll to a literal percent sign in a malformed fragment", async () => {
  await visit("/docs/guide#bad%");
  await screen.findByText("Malformed");
  expect(scroll).toHaveBeenCalledWith("bad%");
});

it("redirects legacy links at the site root and keeps the query", async () => {
  await visit("/docs/?mode=cli#guide");
  await screen.findByText("Install");
  expect(locationPath()).toBe("/docs/guide?mode=cli");
});

it("keeps a heading that matches a page id outside the root", async () => {
  await visit("/docs/guide#install");
  await screen.findByText("Install");
  expect(locationPath()).toBe("/docs/guide#install");
  expect(scroll).toHaveBeenCalledWith("install");
});

it("restores the page, query and heading on back and forward", async () => {
  const home = "/docs/?ref=nav#home";
  const guide = "/docs/guide?os=mac#install";
  await visit(home);
  fireEvent.click(await screen.findByText("Read guide"));
  await screen.findByText("Install");
  expect(locationPath()).toBe(guide);
  expect(scroll).toHaveBeenLastCalledWith("install");

  for (const [direction, path, heading] of [["back", home, "home"], ["forward", guide, "install"]] as const) {
    scroll.mockClear();
    await act(async () => {
      const popped = new Promise(resolve => window.addEventListener("popstate", resolve, { once: true }));
      history[direction]();
      await popped;
    });
    await waitFor(() => expect(scroll).toHaveBeenCalledWith(heading));
    expect(locationPath()).toBe(path);
  }
});

it("leaves an unknown URL on the 404 page", async () => {
  await visit("/docs/no-such-page");
  expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Page not found");
  expect(screen.queryByText("Read guide")).toBeNull();
  expect(document.title).toBe("Page not found | Docs");
  expect(locationPath()).toBe("/docs/no-such-page");
  fireEvent.click(document.querySelector("aside nav a")!);
  await screen.findByText("Read guide");
  await waitFor(() => expect(document.title).toBe("index | Docs"));
  await act(async () => {
    const popped = new Promise(resolve => window.addEventListener("popstate", resolve, { once: true }));
    history.back();
    await popped;
  });
  expect(locationPath()).toBe("/docs/no-such-page");
  expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Page not found");
  await waitFor(() => expect(document.title).toBe("Page not found | Docs"));
});

it("hydrates the existing article without pulling a reader back to the fragment", async () => {
  history.replaceState(null, "", "/docs/#home");
  const { default: App, loadCurrentPage, mount } = await import("./entry.js");
  const container = document.createElement("div");
  container.dataset.tomePage = "index";
  container.innerHTML = renderToString(<App {...await loadCurrentPage()} />);
  document.body.appendChild(container);
  const link = screen.getByText("Read guide");
  container.querySelector(".tome-scroller")!.scrollTop = 240;
  let root: Awaited<ReturnType<typeof mount>>;
  await act(async () => { root = await mount(container); });
  try {
    expect(screen.getByText("Read guide")).toBe(link);
    expect(scroll).not.toHaveBeenCalled();
    fireEvent.click(link);
    await screen.findByText("Install");
    expect(locationPath()).toBe("/docs/guide?os=mac#install");
  } finally {
    act(() => root.unmount());
    container.remove();
  }
});

it("keeps the static article if the initial module fails", async () => {
  history.replaceState(null, "", "/docs/guide");
  const { mount } = await import("./entry.js");
  const loader = await import("virtual:tome/page-loader");
  vi.mocked(loader.default).mockRejectedValueOnce(new Error("chunk missing"));
  vi.spyOn(console, "error").mockImplementation(() => {});
  const container = document.createElement("div");
  container.dataset.tomePage = "guide";
  container.innerHTML = "<p>Still readable</p>";
  const article = container.firstChild;
  await expect(mount(container)).rejects.toThrow("Failed to load page: guide");
  expect(container.firstChild).toBe(article);
});

it("loads the destination once when an open tab requests an old chunk", async () => {
  const app = await visit("/docs/");
  const link = await screen.findByText("Read guide");
  const loader = await import("virtual:tome/page-loader");
  const assign = vi.fn();
  const path = "/docs/guide?os=mac#install";
  vi.mocked(loader.default).mockRejectedValue(new Error("chunk missing"));
  const browser = window;
  try {
    vi.stubGlobal("window", new Proxy(browser, {
      get(target, key) {
        return key === "location" ? { ...target.location, assign } : Reflect.get(target, key);
      },
    }));
    fireEvent.click(link);
    await waitFor(() => expect(assign).toHaveBeenCalledWith(path));
    app.unmount();
    vi.spyOn(console, "error").mockImplementation(() => {});
    await visit(path);
    await screen.findByText("Page not found");
    expect(assign).toHaveBeenCalledTimes(1);
  } finally {
    vi.unstubAllGlobals();
    vi.mocked(loader.default).mockReset();
  }
});
