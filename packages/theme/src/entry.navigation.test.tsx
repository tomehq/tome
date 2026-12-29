import React from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";

vi.mock("virtual:tome/config", () => ({
  default: { name: "Docs", basePath: "/docs/", theme: { mode: "light" } },
}));
vi.mock("virtual:tome/routes", () => ({
  routes: ["index", "guide", "install"].map(id => ({
    id, urlPath: id === "index" ? "/" : "/" + id, frontmatter: { title: id },
  })),
  navigation: [], versions: null, i18n: null,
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
  const { default: App } = await import("./entry.js");
  return render(<App />);
}

function locationPath() {
  return location.pathname + location.search + location.hash;
}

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
