import React from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";

vi.mock("virtual:tome/config", () => ({
  default: { name: "Docs", basePath: "/docs/", theme: { mode: "light" } },
}));
vi.mock("virtual:tome/routes", () => ({
  routes: [
    { id: "index", urlPath: "/" },
    { id: "setup", urlPath: "/setup" },
    { id: "details", urlPath: "/details" },
  ].map(route => ({ ...route, frontmatter: { title: route.id } })),
  navigation: [], versions: null, i18n: null,
}));
vi.mock("virtual:tome/page-loader", () => ({
  default: async (id: string) => {
    const pages: Record<string, string> = {
      index: '<a href="/docs/setup/#details">Jump</a><a href="/docs/setup/?from=home#details">With query</a>',
      setup: '<h2 id="details">Setup details</h2>',
      details: "<p>Legacy destination</p>",
    };
    if (!(id in pages)) throw new Error("Unknown page: " + id);
    return { default: { html: pages[id], headings: [], frontmatter: { title: id } } };
  },
}));

beforeEach(() => {
  vi.resetModules();
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.spyOn(Element.prototype, "scrollIntoView");
  vi.spyOn(window, "scrollTo").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  history.replaceState(null, "", "/");
});

async function openPage(path: string) {
  history.replaceState(null, "", path);
  const { default: App } = await import("./entry.js");
  await act(async () => { render(<App />); });
}

it.each([
  ["Jump", "/docs/setup#details"],
  ["With query", "/docs/setup?from=home#details"],
])("loads the page and scrolls to the rendered section for %s", async (label, expected) => {
  await openPage("/docs/");
  fireEvent.click(await screen.findByText(label));
  const heading = await screen.findByText("Setup details");
  expect(location.pathname + location.search + location.hash).toBe(expected);
  await waitFor(() => expect(vi.mocked(Element.prototype.scrollIntoView).mock.contexts).toContain(heading));
});

it("keeps the query and heading on direct loads even when the heading is also a route", async () => {
  await openPage("/docs/setup/?from=bookmark#details");
  const heading = await screen.findByText("Setup details");
  expect(location.pathname + location.search + location.hash).toBe("/docs/setup?from=bookmark#details");
  await waitFor(() => expect(vi.mocked(Element.prototype.scrollIntoView).mock.contexts).toContain(heading));
});

it("restores the query and encoded heading on history navigation", async () => {
  await openPage("/docs/");
  await screen.findByText("Jump");
  history.pushState(null, "", "/docs/setup?from=history#%64etails");
  fireEvent(window, new PopStateEvent("popstate"));
  const heading = await screen.findByText("Setup details");
  expect(location.search + location.hash).toBe("?from=history#%64etails");
  await waitFor(() => expect(vi.mocked(Element.prototype.scrollIntoView).mock.contexts).toContain(heading));
});

it("keeps the page usable with an invalid fragment", async () => {
  await openPage("/docs/setup/#%E0%A4%A");
  await screen.findByText("Setup details");
  expect(location.hash).toBe("#%E0%A4%A");
  expect(Element.prototype.scrollIntoView).not.toHaveBeenCalled();
});

it("still resolves legacy hash routes at the documentation root", async () => {
  await openPage("/docs/#details");
  await screen.findByText("Legacy destination");
  expect(location.pathname + location.hash).toBe("/docs/details");
});
