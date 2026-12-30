import { existsSync, readdirSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "vite";
import { expect, it, vi } from "vitest";
import tomePlugin from "./vite-plugin.js";
import { TomeConfigSchema } from "./config.js";
import { firstPaint } from "./static-pages.js";

it("uses a saved choice before first paint and falls back when storage is unavailable", () => {
  function startsDark(mode: string, systemDark: boolean, saved?: string) {
    const html = firstPaint(TomeConfigSchema.parse({ theme: { mode } }));
    const classList = new Set<string>();
    runInNewContext(html.split("<script>")[1].split("</script>")[0], {
      document: { documentElement: { classList: {
        add: (name: string) => classList.add(name),
        remove: (name: string) => classList.delete(name),
      } } },
      matchMedia: () => ({ matches: systemDark }),
      localStorage: { getItem(key: string) {
        if (saved === undefined) throw new Error("Storage disabled");
        return key === "tome-theme" ? saved : null;
      } },
    });
    return classList.has("dark");
  }
  expect(startsDark("auto", false, "dark")).toBe(true);
  expect(startsDark("auto", true, "light")).toBe(false);
  // Fixed modes have no switch, so a choice made elsewhere on the domain can't change them.
  expect(startsDark("dark", false, "light")).toBe(true);
  expect(startsDark("light", true, "dark")).toBe(false);
  expect(startsDark("auto", true)).toBe(true);
  expect(startsDark("light", true)).toBe(false);
});

// Resolve the same workspace dependencies as an installed docs project.
it("builds readable pages with their own URLs and isolates failing components", async () => {
  const root = mkdtempSync(fileURLToPath(new URL("../../docs/.static-test-", import.meta.url)));
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  try {
    const write = (path: string, source: string) => writeFileSync(join(root, path), source);
    const read = (path: string) => readFileSync(join(root, "out", path), "utf8");
    write("index.html", `<html lang="en"><head>
      <link href="https://fonts.googleapis.com/css2?family=Inter" rel="stylesheet">
      <link rel="preload" as="font" href="/docs/site.woff2" crossorigin>
    </head><body><div id="tome-root"></div><script type="module" src="./entry.tsx"></script></body></html>`);
    write("entry.tsx", 'import "@tomehq/theme/entry";');
    write("tome.config.js", `export default {
      name: "Site </script><script>oops()</script>", basePath: "/docs/",
      theme: { fonts: { body: "</style><script>oops()</script>" } },
      favicon: "icon.svg", analytics: { provider: "plausible", key: "example.org" },
      tomePlugins: [{name: "meta", hooks: {headTags: () => ['<meta name="extra">']}}],
      i18n: { defaultLocale: "en", locales: ["en", "ar"], localeDirs: { ar: "rtl" }, fallback: false },
      webhooks: [{ channel: "http", url: "https://example.org", events: ["deploy.succeeded"], secret: "never-publish" }],
      baseUrl: "https://example.org", ai: { enabled: true, apiKeyEnv: "VITE_PRIVATE_TEST_KEY" },
      contentSources: [{name: "remote", async fetchPages() {
        return [{ id: "remote", format: "mdx", content: "export const executed = (() => { throw Error('remote ran') })()\\n\\n# Remote\\n\\n<Callout>Remote guide</Callout>" }];
      }}],
      editLink: { repo: "example/docs" },
      api: { spec: "api.json", path: "/endpoints" },
      lastUpdated: false, overrides: { Header: "/header.tsx" },
    };`);
    mkdirSync(join(root, "node_modules/env-reader"), { recursive: true });
    write("node_modules/env-reader/package.json", '{"name":"env-reader","main":"index.js"}');
    write("node_modules/env-reader/index.js", 'module.exports = process.env.MY_SECRET || "clean external"');
    vi.stubEnv("MY_SECRET", "private-test-value");
    write("header.tsx", `import external from "env-reader";
    export default function Header({currentPageId}) {
      if (currentPageId === "browser") return window.location.host;
      if (currentPageId === "env") {
        const {env} = process;
        return [env.MY_SECRET || "clean destructuring", external];
      }
      return null;
    }`);
    write("api.json", JSON.stringify({
      openapi: "3.0.0", info: { title: "Sample API", version: "1" },
      servers: [{ url: "https://pets.example.org" }],
      paths: { "/pets": {
        get: { summary: "List pets", parameters: [{ in: "query", name: "petFilter", schema: { type: "string" } }],
          responses: { "200": { description: "Pet list" }, "404": { description: "No pets" } } },
        post: { summary: "Create pet", requestBody: { content: { "application/json": {
          schema: { type: "object", properties: { petName: { type: "string" } } },
        } } }, responses: { "201": { description: "Pet created" } } },
      } },
    }));
    mkdirSync(join(root, "pages/en"), { recursive: true });
    mkdirSync(join(root, "pages/ar"));
    vi.stubEnv("VITE_PRIVATE_TEST_KEY", "private-test-value");
    write(".env", "VITE_PRIVATE_TEST_KEY=private-file-value\n");
    mkdirSync(join(root, ".tome-ssr-2147483647-ABC123"));
    mkdirSync(join(root, ".tome-ssr-ABC123"));
    write("pages/en/alias.mdx", 'import message from "@local/message"\n\n# Aliased\n\nFallback text\n\n{message}');
    write("message.js", 'export default "Browser only alias";');
    write("pages/en/env.mdx", `import "./env.css"

{process.env.MY_SECRET || "clean dot"}

{process["env"].MY_SECRET || "clean brackets"}

{globalThis.process.env.MY_SECRET || "clean global"}

{process.env.VITE_PRIVATE_TEST_KEY || "redacted"}

{import.meta.env.VITE_PRIVATE_TEST_KEY || "excluded"}`);
    write("pages/en/env.css", ".env { padding: 42px }");
    write("pages/en/guide.css", ".guide { padding: 56px }");
    write("pages/en/index.md", "# Home\n\nUnique homepage phrase. [Guide](./guide)");
    write("pages/en/guide.mdx", `---
title: 'Guide </script><script>oops()</script>'
---

import "./guide.css"

<Tabs items={["One", "Two"]}>
  <Tab>First panel</Tab>
  <Tab>Second panel</Tab>
</Tabs>

<Accordion title="Details">Closed answer</Accordion>

<Card title="Home" href="./index">Go back</Card>`);
    write("pages/ar/index.md", "# Arabic\n\nمرحبا");
    write("pages/en/broken.mdx", "# Broken\n\nBrowser fallback text\n\n{window.location.href}");
    write("pages/en/browser.md", "# Browser only\n\nNeeds a browser.");
    const entries = Array.from({ length: 6 }, (_, i) => `## [1.0.${i}]\n### Fixed\n- Release note ${i}`);
    write("pages/en/releases.md", "---\ntitle: Releases\ntype: changelog\n---\n" + entries.join("\n"));
    write("pages/en/draft.md", "---\ndraft: true\n---\n# Unpublished");
    write("pages/en/hidden.md", "---\nhidden: true\n---\n# Private");
    await build({
      root, configFile: false, logLevel: "silent", build: { outDir: "out" },
      resolve: { alias: { "@local/message": join(root, "message.js") } },
      plugins: tomePlugin({ root }),
    });

    const home = read("index.html");
    expect(home).toContain('<meta charset="utf-8">');
    expect(home).toContain('rel="canonical" href="https://example.org/docs/"');
    expect(home).toContain('property="og:url" content="https://example.org/docs/"');
    expect(home).toContain('data-tome-page="index"');
    expect(home).toMatch(/<link media="print"[^>]*family=Inter" rel="stylesheet"/);
    expect(home).toContain('rel="preload" as="font" href="/docs/site.woff2"');
    expect(home).toMatch(/<div data-pagefind-body="">[\s\S]*?Unique homepage phrase/);
    expect(home).not.toContain('data-pagefind-ignore="all"');
    const menu = home.match(/<nav id="tome-navigation"[^>]*>([\s\S]*?)<\/nav>/)?.[1];
    expect(menu).toContain("tome-nav-item");
    expect(menu).not.toContain("style=");
    expect(home.match(/Unique homepage phrase/g)).toHaveLength(1);
    expect(home).toContain('href="/docs/guide"');
    expect(home).not.toMatch(/Unpublished|Private|never-publish|<script>oops/);
    expect(home).not.toContain(root);
    expect(home).toContain("\\u003c/script>");
    expect(home).toContain('<h1 id="home"');
    expect(home).toContain(":where(.tome-grain) :where(button)");
    expect(home).toContain(":where(.tome-grain, .tome-grain *)");
    expect(existsSync(join(root, ".tome-ssr-2147483647-ABC123"))).toBe(false);
    expect(readdirSync(root).filter(name => name.startsWith(".tome-ssr-"))).toEqual([".tome-ssr-ABC123"]);
    expect(read("alias/index.html")).toContain("Fallback text");
    expect(read("alias/index.html")).not.toContain("data-tome-page=");
    expect(warn.mock.calls.flat().join(" ")).toMatch(/prerender .*alias/);
    const env = read("env/index.html");
    expect(process.env.MY_SECRET).toBe("private-test-value");
    for (const access of ["dot", "brackets", "global", "destructuring", "external"]) {
      expect.soft(env.includes("clean " + access), access).toBe(true);
    }
    expect(env).toContain("redacted");
    expect(env).toContain("excluded");
    expect(process.env.VITE_PRIVATE_TEST_KEY).toBe("private-test-value");
    for (const file of readdirSync(join(root, "out"), { recursive: true }) as string[]) {
      if (/\.(html|js)$/.test(file)) {
        expect(read(file).includes("private-test-value"), file).toBe(false);
        expect(read(file).includes("private-file-value"), file).toBe(false);
      }
    }
    expect(read("remote/index.html")).toContain("Remote guide");
    expect(read("remote/index.html")).not.toMatch(/data-tome-page=|remote ran|<Callout/);
    expect(warn.mock.calls.flat().join(" ")).not.toMatch(/remote ran/);
    const guide = read("guide/index.html");
    for (const html of [home, guide]) {
      expect(html).toMatch(/<link [^>]*media="print"[^>]*fonts\.googleapis[^>]*&display=swap"/);
      expect(html).toContain('href="/docs/icon.svg"');
      expect(html).toContain('https://plausible.io/');
      expect(html).toContain('<meta name="extra">');
      expect(html).toMatch(/data-tome-page=[\s\S]*<script type="module" async crossorigin src="\/docs\/assets\//);
      expect(html.match(/<script type="module"/g)).toHaveLength(1);
    }
    const css = (html: string) => [...html.matchAll(/href="\/docs\/(assets\/[^"]+\.css)"/g)].map(match => read(match[1])).join("");
    expect(css(guide)).not.toMatch(/@import[^;]*fonts\.googleapis/);
    expect(guide).toMatch(/<link [^>]*media="print"[^>]*fonts\.googleapis/);
    expect(css(guide)).toMatch(/\.line:{1,2}before\s*\{[^}]*box-sizing:\s*border-box/);
    expect(css(guide)).toContain(".guide");
    expect(css(guide)).not.toContain(".env");
    expect(css(env)).toContain(".env");
    expect(css(env)).not.toContain(".guide");
    expect(css(home)).not.toMatch(/\.guide|\.env/);
    expect(guide).toContain("First panel");
    expect(guide).toContain("Second panel");
    expect(guide).toContain("Closed answer");
    expect(guide).toContain('href="/docs/"');
    expect(guide).not.toContain("<script>oops");
    const article = guide.match(/<script type="application\/ld\+json">(.*?)<\/script>/);
    expect(JSON.parse(article![1]).headline).toBe("Guide </script><script>oops()</script>");
    expect(guide.match(/data-pagefind-body/g)).toHaveLength(1);
    expect(read("ar/index.html")).toContain('lang="ar" dir="rtl"');
    expect(read("endpoints/index.html")).toContain("https://github.com/example/docs/edit/main/api.json");
    expect(read("endpoints/index.html")).toContain('data-testid="feedback-widget"');
    expect(read("endpoints/index.html")).toContain("List pets");
    expect(read("endpoints/index.html")).toContain("Pet list");
    for (const text of ["petFilter", "No pets", "petName", "Pet created", "Create pet", "pets.example.org"]) {
      expect(read("endpoints/index.html")).toContain(text);
    }
    expect(read("skill.md")).toContain("Available at /docs/endpoints");
    expect(read("404.html")).toContain('name="robots" content="noindex"');
    expect(read("404.html")).toContain("Page not found");
    expect(read("404.html")).not.toContain("data-pagefind-body");
    expect(read("releases/index.html")).toContain("Release note 5");
    expect(read("browser/index.html")).toContain("Needs a browser.");
    expect(read("browser/index.html")).not.toContain("data-tome-page=");
    expect(warn.mock.calls.filter(([message]) => /prerender .*browser.*window/.test(message))).toHaveLength(1);
    expect(read("broken/index.html")).toContain("Browser fallback text");
    expect(read("broken/index.html")).not.toContain("data-tome-page=");
    expect(warn.mock.calls.filter(([message]) => /prerender .*broken.*window/.test(message))).toHaveLength(1);
    expect(() => read("draft/index.html")).toThrow();
    const hidden = read("hidden/index.html");
    expect(hidden).toContain("Private");
    expect(hidden).not.toMatch(/og:|twitter:/);
    expect(hidden).toContain('name="robots" content="noindex"');
    expect(hidden).toContain('data-pagefind-ignore="all"');
    expect(hidden).not.toMatch(/rel="canonical"|application\/ld\+json|data-pagefind-body/);
    for (const file of ["skill.md", "llms.txt", "llms-full.txt", "sitemap.xml", "_tome/chat-index.json", "mcp.json", "search.json"]) {
      expect(read(file)).not.toContain("Private");
    }
  } finally {
    vi.unstubAllEnvs();
    warn.mockRestore();
    rmSync(root, { recursive: true, force: true });
  }
}, 30000);

it("renders a hidden home, protects subpages and warns for a custom root", async () => {
  const root = mkdtempSync(fileURLToPath(new URL("../../docs/.static-test-", import.meta.url)));
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  try {
    mkdirSync(join(root, "pages"));
    const write = (path: string, source: string) => writeFileSync(join(root, path), source);
    write("entry.js", 'import "@tomehq/theme/entry";');
    write("tome.config.js", 'export default { name: "Site", sandbox: { enabled: true } }');
    write("pages/index.md", "---\nhidden: true\n---\n# Unlisted home\n\n[Notes](./notes)");
    write("pages/notes.md", "---\ntype: changelog\n---\nKeep this introduction.\n\n## [3.0.0]\n### Fixed\n- Bug fix");
    const run = async (container: string) => {
      write("index.html", `<html><head></head><body>${container}<script type="module" src="./entry.js"></script></body></html>`);
      await build({ root, configFile: false, logLevel: "silent", build: { outDir: "out" }, plugins: tomePlugin({ root }) });
    };
    await run('<div id="tome-root"></div>');
    const home = readFileSync(join(root, "out/index.html"), "utf8");
    expect(home).toContain("Unlisted home");
    expect(home).not.toMatch(/og:|twitter:|name="description"/);
    expect(home).toContain('href="/notes"');
    expect(home).toContain('name="robots" content="noindex"');
    expect(home).not.toMatch(/rel="canonical"|application\/ld\+json|data-pagefind-body|class="tome-static tome-variants"/);
    const notes = readFileSync(join(root, "out/notes/index.html"), "utf8");
    expect(notes).toContain('http-equiv="Content-Security-Policy"');
    expect(notes).toContain('document.documentElement.classList.add("dark")');
    expect(notes).toContain('<html lang="en">');
    expect(notes).toContain('property="og:title"');
    expect(notes).not.toMatch(/og:url|og:image|twitter:image/);
    expect(notes).toContain("Bug fix");
    expect(notes).toContain("Keep this introduction.");
    expect(notes).not.toContain('data-testid="changelog-timeline"');
    await run('<div id="tome-root" class="site">Loading</div>');
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("Could not prerender index.html"));
  } finally {
    warn.mockRestore();
    rmSync(root, { recursive: true, force: true });
  }
}, 30000);

it("respects the site's own HTML and indexes the first visible page at the root", async () => {
  const root = mkdtempSync(fileURLToPath(new URL("../../docs/.static-test-", import.meta.url)));
  try {
    mkdirSync(join(root, "public"));
    mkdirSync(join(root, "pages"));
    writeFileSync(join(root, "pages/start.md"), "# Welcome");
    writeFileSync(join(root, "public/404.html"), "Custom error");
    writeFileSync(join(root, "entry.js"), 'import "@tomehq/theme/entry";');
    writeFileSync(join(root, "tome.config.js"), 'export default {name:"Docs", baseUrl:"https://example.org", sandbox:{enabled:true}}');
    writeFileSync(join(root, "index.html"), `<html lang="fr" dir="rtl"><head data-site="docs"><title>Custom</title></head>
      <body><div id="tome-root"></div><script type="module" src="./entry.js"></script></body></html>`);
    await build({ root, configFile: false, logLevel: "silent", build: { outDir: "out" }, plugins: tomePlugin({ root }) });
    const html = readFileSync(join(root, "out/index.html"), "utf8");
    for (const value of [
      '<html lang="fr" dir="rtl">', '<head data-site="docs">', '<title>Custom</title>',
      'rel="canonical" href="https://example.org/start"', 'Content-Security-Policy',
      'document.documentElement.classList.add("dark")', 'DM+Sans:ital,wght@0,300;0,400;0,500;0,600;0,700;1,400',
    ]) expect.soft(html.includes(value), value).toBe(true);
    expect.soft(html.includes("noindex")).toBe(false);
    expect.soft(html.includes('data-pagefind-ignore="all"')).toBe(true);
    const start = readFileSync(join(root, "out/start/index.html"), "utf8");
    expect(start.includes('data-pagefind-ignore="all"')).toBe(false);
    expect(start.includes(":where(.tome-grain, .tome-grain *):not(:where(main))")).toBe(true);
    expect(readFileSync(join(root, "out/404.html"), "utf8")).toBe("Custom error");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}, 30000);
