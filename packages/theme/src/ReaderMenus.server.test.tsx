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
