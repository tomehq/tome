import React from "react";
import { renderToString } from "react-dom/server";
import { fireEvent, render, within } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { Shell } from "./Shell.js";

function menu(count: number, currentPageId = "start") {
  const page = (id: string) => ({ id, title: id, urlPath: "/" + id });
  const navigation = [
    { section: "Home", pages: [page("start")] },
    { section: "English", pages: [{ section: "Guide", pages: [page("intro")] }] },
    { section: "Arabic", pages: [{ section: "Guide", pages: [page("ar/v1/intro"), page("ar/v1/end")] }] },
    { section: "More", pages: Array.from({ length: count - 4 }, (_, i) => page("extra-" + i)) },
  ];
  return <Shell config={{ name: "Docs", theme: { mode: "light" } }} basePath="/docs/" currentPageId={currentPageId}
    navigation={navigation} pageTitle={currentPageId} headings={[]} allPages={[]}
    onNavigate={vi.fn()} dir="rtl" currentLocale="ar" currentVersion="v1"
    versioning={{ current: "v2", versions: ["v1", "v2"] }}
    i18n={{ defaultLocale: "en", locales: ["en", "ar"] }} />;
}

it("shows all 200 links and only the current branch at 201, including links to closed sections", () => {
  const html = document.createElement("div");
  html.innerHTML = renderToString(menu(200));
  expect(html.querySelectorAll(".tome-nav-item")).toHaveLength(200);
  html.innerHTML = renderToString(menu(201, "ar/v1/end"));
  const nav = html.querySelector("#tome-navigation")!;
  expect(nav.querySelectorAll(".tome-nav-item")).toHaveLength(2);
  expect(nav.querySelector("[aria-current=page]")?.textContent).toBe("ar/v1/end");
  expect(nav.querySelector('a[href="/docs/intro"]')?.textContent).toBe("English");
  expect(nav.querySelector('a[href="/docs/extra-0"]')?.textContent).toBe("More");
  expect(nav.textContent).not.toContain("extra-1");
});

it("scrolls only the menu to the first occurrence of the current page", () => {
  const start = { id: "start", title: "Start", urlPath: "/start" };
  const app = (id: string) => React.cloneElement(menu(201, id), {
    navigation: [
      { section: "First", pages: [start] },
      { section: "Second", pages: [{ ...start }] },
    ],
  });
  const { container, rerender } = render(app("other"));
  const nav = container.querySelector<HTMLElement>("#tome-navigation")!;
  const article = container.querySelector<HTMLElement>(".tome-scroller")!;
  article.scrollTop = 120;
  const [first, second] = nav.querySelectorAll("a");
  nav.getBoundingClientRect = () => new DOMRect(0, 100, 240, 300);
  first.getBoundingClientRect = () => new DOMRect(0, 500, 200, 30);
  second.getBoundingClientRect = () => new DOMRect(0, 900, 200, 30);
  rerender(app("start"));
  expect(nav.scrollTop).toBe(130);
  expect(article.scrollTop).toBe(120);
});

it("keeps the current link visible when the menu changes height after hydration", () => {
  let resize: ResizeObserverCallback | undefined;
  vi.stubGlobal("ResizeObserver", class {
    constructor(callback: ResizeObserverCallback) { resize = callback; }
    observe() {}
    disconnect() {}
  });
  try {
    const { container } = render(menu(240, "extra-200"));
    const nav = container.querySelector<HTMLElement>("#tome-navigation")!;
    const current = nav.querySelector("[aria-current=page]")!;
    nav.getBoundingClientRect = () => new DOMRect(0, 100, 240, 300);
    current.getBoundingClientRect = () => new DOMRect(0, 390, 200, 30);
    resize?.([], {} as ResizeObserver);
    expect(nav.scrollTop).toBe(20);
  } finally {
    vi.unstubAllGlobals();
  }
});

it("opens the new page's ancestors on navigation and preserves the reader's other choices", () => {
  const { container, rerender } = render(menu(201));
  const nav = within(container.querySelector<HTMLElement>("#tome-navigation")!);
  const group = (name: string) => nav.getByRole("button", { name });
  expect(group("English").getAttribute("aria-expanded")).toBe("false");
  fireEvent.click(group("English"));
  fireEvent.click(group("Guide"));
  expect(nav.getByRole("link", { name: "intro" })).toBeTruthy();
  fireEvent.click(group("Home"));
  rerender(menu(201, "ar/v1/end"));
  expect(nav.getByRole("link", { current: "page" }).textContent).toBe("ar/v1/end");
  expect(group("English").getAttribute("aria-expanded")).toBe("true");
  expect(group("Home").getAttribute("aria-expanded")).toBe("false");
  fireEvent.click(group("Arabic"));
  rerender(menu(201));
  expect(nav.getByRole("link", { current: "page" }).textContent).toBe("start");
  expect(group("Arabic").getAttribute("aria-expanded")).toBe("false");
  expect(nav.getByRole("link", { name: "intro" })).toBeTruthy();
});

it("gives a custom sidebar the full menu, including groups outside the active branch", () => {
  function Sidebar({ navigation }: React.ComponentProps<typeof Shell>) {
    return <aside>{navigation.map(group => group.section + " " + group.pages.length).join(", ")}</aside>;
  }
  const page = menu(201, "ar/v1/end");
  const html = renderToString(React.cloneElement(page, { overrides: { Sidebar } }));
  expect(html).toContain("Home 1, English 1, Arabic 1, More 197");
  expect(html).not.toContain('id="tome-navigation"');
});
