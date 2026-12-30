// @vitest-environment node
import React from "react";
import { readFileSync } from "node:fs";
import { renderToString } from "react-dom/server";
import { expect, it } from "vitest";
import { Shell } from "./Shell.js";
import { sidebarIconPaths } from "./SidebarIcon.js";

it("renders the reader menus and sidebar icons without browser globals", () => {
  expect([typeof window, typeof document, typeof location]).toEqual(["undefined", "undefined", "undefined"]);
  const page = { id: "intro", urlPath: "/intro", title: "Introduction", icon: "book" };
  const html = renderToString(
    <Shell config={{ name: "Guide" }} navigation={[{ section: "Start", pages: [page] }]}
      routes={[page]} currentPageId={page.id} pageTitle={page.title}
      headings={[]} allPages={[page]} onNavigate={() => {}} />,
  );
  expect(html).toContain('aria-label="Copy page"');
  expect(html).toContain('aria-label="Page options"');
  expect(html).toContain(sidebarIconPaths.book);
});

it("documents every built-in sidebar icon and no unknown names", () => {
  const docs = readFileSync(new URL("../../docs/pages/v3/reference/frontmatter.md", import.meta.url), "utf8");
  const icons = docs.split("## Icons\n")[1].split("\n## ")[0];
  const names = Array.from(icons.matchAll(/`([^`]+)`/g), match => match[1]);
  expect(names.sort()).toEqual(Object.keys(sidebarIconPaths).sort());
});

it("links to the first visible page in the selected version and language without JavaScript", () => {
  const routes = [
    { id: "guide", urlPath: "/guide", version: "v2", locale: "en" },
    { id: "v1/start", urlPath: "/v1/start", version: "v1", locale: "en" },
    { id: "fr/guide", urlPath: "/fr/guide", version: "v2", locale: "fr", frontmatter: { hidden: true } },
    { id: "fr/v1/start", urlPath: "/fr/v1/start", version: "v1", locale: "fr" },
    { id: "fr/intro", urlPath: "/fr/intro", version: "v2", locale: "fr" },
  ];
  const html = renderToString(
    <Shell config={{ name: "Guide" }} navigation={[]} routes={routes}
      basePath="/docs" currentPageId="guide" pageTitle="Guide"
      versioning={{ current: "v2", versions: ["v2", "v1"] }} currentVersion="v2"
      i18n={{ defaultLocale: "en", locales: ["en", "fr"] }} currentLocale="en"
      headings={[]} allPages={[]} onNavigate={() => {}} />,
  );
  expect(html).toContain('href="/docs/v1/start">v1</a>');
  expect(html).toContain('href="/docs/fr/intro">fr</a>');
});

it("keeps version links on sites with one language and no locale folders", () => {
  const html = renderToString(
    <Shell config={{ name: "Guide" }} navigation={[]} routes={[
      { id: "index", urlPath: "/", version: "v2" },
      { id: "v1/index", urlPath: "/v1", version: "v1" },
    ]} currentPageId="index" pageTitle="Home"
      versioning={{ current: "v2", versions: ["v2", "v1"] }} currentVersion="v2"
      i18n={{ defaultLocale: "en", locales: ["en"] }}
      headings={[]} allPages={[]} onNavigate={() => {}} />,
  );
  expect(html).toContain('href="/v1">v1</a>');
  expect(html).not.toContain(">en</a>");
});
