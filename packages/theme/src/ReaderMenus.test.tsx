// @vitest-environment-options {"url":"https://docs.example.org/"}
import React from "react";
import { renderToString } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Shell } from "./Shell.js";

const intro = { id: "guide/intro", urlPath: "/guide/intro", title: "Introduction", icon: "book" };
const config = { name: "Handbook", theme: { mode: "light" } };
const versioning = { current: "v2", versions: ["v2", "v1"] };
const i18n = { defaultLocale: "en", locales: ["en", "ar"], localeNames: { ar: "العربية" }, localeDirs: { ar: "rtl" as const } };

function show(props: Partial<React.ComponentProps<typeof Shell>> = {}) {
  const onNavigate = vi.fn();
  render(<Shell config={config} navigation={[{ section: "Guide", pages: [intro] }]}
    routes={[intro]} currentPageId={intro.id} pageTitle={intro.title}
    headings={[]} allPages={[intro]} onNavigate={onNavigate} {...props} />);
  return onNavigate;
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("hydrates the page menu on a tablet and switches search and navigation at 960px", () => {
  const shell = <Shell config={config} navigation={[{ section: "Guide", pages: [intro] }]}
    routes={[intro]} currentPageId={intro.id} pageTitle={intro.title}
    pageHtml="<p>Already readable</p>" headings={[]} allPages={[intro]} onNavigate={vi.fn()} />;
  const container = document.body.appendChild(document.createElement("div"));
  container.innerHTML = renderToString(shell);
  const trigger = within(container).getByLabelText("Page options");
  const paragraph = within(container).getByText("Already readable");

  vi.stubGlobal("innerWidth", 959);
  const onRecoverableError = vi.fn();
  render(shell, { container, hydrate: true, onRecoverableError });
  expect(onRecoverableError).not.toHaveBeenCalled();
  expect(screen.getByLabelText("Page options")).toBe(trigger);
  expect(screen.getByText("Already readable")).toBe(paragraph);
  fireEvent.click(screen.getByLabelText("Open sidebar"));
  fireEvent.click(screen.getByText("Search..."));
  const panel = screen.getByPlaceholderText("Search documentation...").parentElement!.parentElement!;
  expect(panel).toHaveStyle({ maxWidth: "100%", height: "100%" });

  vi.stubGlobal("innerWidth", 960);
  fireEvent.resize(window);
  expect(panel).toHaveStyle({ maxWidth: "520px" });
  expect(screen.getByLabelText("Close sidebar")).toBeInTheDocument();
});

it.each([
  ["", "/", "/index.md"],
  ["/docs/", "/", "/docs/index.md"],
  ["", "/guide/intro", "/guide/intro.md"],
  ["/docs", "/ar/v1/guide/intro", "/docs/ar/v1/guide/intro.md"],
  ["/docs/", "/v1", "/docs/v1.md"],
])("links to Markdown and both chats under %s at %s", (basePath, urlPath, expected) => {
  show({ basePath, routes: [{ ...intro, urlPath }] });
  fireEvent.click(screen.getByRole("button", { name: "Page options" }));
  const url = "https://docs.example.org" + expected;
  const prompt = encodeURIComponent(`Read ${url} so I can ask questions about it.`);
  const items = screen.getAllByRole("menuitem");
  expect(items.map(item => item.getAttribute("href"))).toEqual([
    url, "https://chatgpt.com/?hints=search&q=" + prompt, "https://claude.ai/new?q=" + prompt,
  ]);
  for (const item of items) expect(item).toHaveAttribute("target", "_blank");
});

it("opens with the keyboard, wraps focus and returns it on Escape", async () => {
  const user = userEvent.setup();
  show();
  const trigger = screen.getByRole("button", { name: "Page options" });
  trigger.focus();
  await user.keyboard("{ArrowUp}");
  const items = screen.getAllByRole("menuitem");
  expect(items[2]).toHaveFocus();
  await user.keyboard("{ArrowDown}");
  expect(items[0]).toHaveFocus();
  await user.keyboard("{ArrowDown}");
  expect(items[1]).toHaveFocus();
  await user.keyboard("{Escape}");
  expect(screen.queryByRole("menu")).toBeNull();
  expect(trigger).toHaveFocus();
  await user.keyboard("{Enter}");
  expect(screen.getAllByRole("menuitem")[0]).toHaveFocus();
  await user.tab();
  expect(screen.queryByRole("menu")).toBeNull();
});

it.each(["success", "denied", "missing", "html"])("reports clipboard result for %s", async result => {
  const writeText = vi.fn().mockImplementation(async () => {
    if (result === "denied") throw new Error("Permission denied");
  });
  vi.stubGlobal("navigator", { clipboard: { writeText } });
  const body = "# Intro\n\n**Hello**\n";
  const fetch = vi.fn().mockResolvedValue(new Response(body, {
    status: result === "missing" ? 404 : 200,
    headers: { "content-type": result === "html" ? "text/html" : "text/markdown" },
  }));
  vi.stubGlobal("fetch", fetch);
  show({ basePath: "/docs/" });
  fireEvent.click(screen.getByRole("button", { name: "Copy page" }));
  const message = result === "success" ? "Copied!" : "Copy failed";
  expect(await screen.findByText(message, { selector: "button" })).toBeVisible();
  expect(screen.getByRole("status")).toHaveTextContent(message);
  expect(fetch).toHaveBeenCalledWith("https://docs.example.org/docs/guide/intro.md");
  if (result === "missing" || result === "html") expect(writeText).not.toHaveBeenCalled();
  else expect(writeText).toHaveBeenCalledWith(body);
});

it.each([
  { config: { ...config, pageMenu: false } },
  { routes: [{ ...intro, frontmatter: { hidden: true } }] },
  { isDraft: true },
  { routes: [{ ...intro, filePath: "__api-reference__" }] },
])("omits the page menu for %j", props => {
  show(props);
  expect(screen.queryByText("Copy page")).toBeNull();
  expect(screen.queryByLabelText("Page options")).toBeNull();
});

it("switches logos with the theme and renders decorative sidebar icons", () => {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  show({ basePath: "/docs/", config: { name: config.name, logo: { light: "/docs/light.svg", dark: "https://cdn.example/dark.svg" } } });
  const logo = screen.getByRole("img", { name: config.name });
  expect(logo.closest("a")).toHaveAttribute("href", "/docs/");
  expect(logo).toHaveAttribute("src", "/docs/light.svg");
  fireEvent.click(screen.getByLabelText("Switch to dark mode"));
  expect(logo).not.toBeVisible();
  const darkLogo = screen.getByRole("img", { name: config.name });
  expect(darkLogo).toBeVisible();
  expect(darkLogo).toHaveAttribute("src", "https://cdn.example/dark.svg");
  expect(screen.getByRole("link", { name: intro.title }).querySelector("svg")).toHaveAttribute("aria-hidden", "true");
});

it.each([320, 1200])("preserves both version and language or selects the start page at %ipx", width => {
  vi.stubGlobal("innerWidth", width);
  const routes = [intro, ...["v1/guide/intro", "ar/guide/intro", "v1/index", "ar/index", "ar/v1/index"].map(id => ({
    id, urlPath: "/" + id.replace(/\/index$/, ""),
    version: id.includes("v1/") ? "v1" : versioning.current, locale: id.startsWith("ar/") ? "ar" : i18n.defaultLocale,
  }))];
  function choose(kind: "Version" | "Language") {
    if (width === 320) {
      fireEvent.click(screen.getByLabelText("Open sidebar"));
      fireEvent.change(screen.getByRole("combobox", { name: kind }), { target: { value: kind === "Version" ? "v1" : "ar" } });
      expect(screen.queryByRole("dialog")).toBeNull();
    } else {
      fireEvent.click(screen.getByTestId(kind.toLowerCase() + "-switcher"));
      fireEvent.click(screen.getByText(kind === "Version" ? "v1" : "العربية"));
    }
  }
  const go = show({ versioning, i18n, routes });
  choose("Version");
  expect(go).toHaveBeenLastCalledWith("v1/guide/intro");
  choose("Language");
  expect(go).toHaveBeenLastCalledWith("ar/guide/intro");
  cleanup();
  const fromArabic = show({ versioning, i18n, routes, currentPageId: "ar/guide/intro", currentLocale: "ar" });
  choose("Version");
  expect(fromArabic).toHaveBeenCalledWith("ar/v1/index");
  cleanup();
  const fromOld = show({ versioning, i18n, routes, currentPageId: "v1/guide/intro", currentVersion: "v1" });
  choose("Language");
  expect(fromOld).toHaveBeenCalledWith("ar/v1/index");
});

it("opens the language start page when a translation is only a fallback", () => {
  const go = show({ i18n, routes: [
    intro,
    { id: "ar/index", urlPath: "/ar", locale: "ar", filePath: "ar/index.md" },
    { id: "ar/guide/intro", urlPath: "/ar/guide/intro", locale: "ar", filePath: "en/guide/intro.md" },
  ] });
  fireEvent.click(screen.getByTestId("language-switcher"));
  fireEvent.click(screen.getByText("العربية"));
  expect(go).toHaveBeenCalledWith("ar/index");
});

it("keeps focus in the phone menu and closes on Escape and page selection", async () => {
  vi.stubGlobal("innerWidth", 768);
  const user = userEvent.setup();
  const go = show({ config: { ...config, topNav: [{ label: "News", href: "https://example.org" }],
    socialLinks: [{ platform: "github", url: "https://github.com" }] } });
  const trigger = screen.getByLabelText("Open sidebar");
  await user.click(trigger);
  const menu = within(screen.getByRole("dialog"));
  expect(document.body.style.overflow).toBe("hidden");
  expect(menu.getByLabelText("Close navigation")).toHaveFocus();
  expect(menu.getByRole("link", { name: "News" })).toHaveAttribute("href", "https://example.org");
  expect(menu.getByRole("link", { name: "github" })).toHaveAttribute("href", "https://github.com");
  await user.tab({ shift: true });
  expect(menu.getByRole("link", { name: intro.title })).toHaveFocus();
  await user.tab();
  expect(menu.getByLabelText("Close navigation")).toHaveFocus();
  await user.keyboard("{Escape}");
  expect(document.body.style.overflow).toBe("");
  expect(trigger).toHaveFocus();
  await user.click(trigger);
  await user.click(screen.getByRole("link", { name: intro.title }));
  expect(go).toHaveBeenCalledWith(intro.id);
  expect(screen.queryByRole("dialog")).toBeNull();
});
