import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { searchChatIndex, type ChatIndex } from "./chat.js";
import { createChatHandler } from "./chat-handler.js";
import { detectCurrentVersion } from "../../theme/src/entry-helpers.js";
import tomePlugin from "./vite-plugin.js";

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "tome-chat-"));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

async function build(pages: Record<string, string>, options = {}) {
  for (const [file, source] of Object.entries(pages)) {
    const path = join(root, "pages", file);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, source);
  }
  const config = { name: "Test", ai: { enabled: true }, basePath: "/docs/", ...options };
  writeFileSync(join(root, "tome.config.js"), "export default " + JSON.stringify(config));
  const plugins = tomePlugin({ root });
  const plugin = plugins.find(p => p.name === "vite-plugin-tome")!;
  await (plugin.configResolved as Function)({ command: "build" });
  const assets = new Map<string, string>();
  await (plugin.generateBundle as Function).call({
    emitFile: (file: { fileName: string; source: string }) => assets.set(file.fileName, file.source),
  }, {}, {});
  const raw = assets.get("_tome/chat-index.json");
  const index: ChatIndex | undefined = raw && JSON.parse(raw);
  return { plugins, assets, index };
}

it("emits no index when disabled", async () => {
  const { assets } = await build({ "index.md": "Welcome" }, { ai: { enabled: false } });
  expect(assets.has("_tome/chat-index.json")).toBe(false);
});

it("uses the IDs in rendered Markdown and MDX, including repeated formatted headings", async () => {
  const source = [
    "---", "title: Guide", "---", "Before any heading.",
    "# Installation", "Start here.",
    "## Café with `basePath`", "First.",
    "## Café with `basePath`", "Second.",
    "##### 深い", "Last.",
  ].join("\n");
  const mdx = source + '\n\n<aside>Visible</aside>\n\n{/* secret */}';
  const { plugins, index } = await build({ "one.md": source, "two.mdx": mdx }, {
    baseUrl: "https://example.org/docs",
  });

  const { processMarkdown } = await import("./markdown.js");
  const markdown = await processMarkdown(source);
  const rollup = plugins.find(p => p.name === "@mdx-js/rollup")!;
  const compiled = await (rollup.transform as Function)(mdx, join(root, "pages/two.mdx"));
  // Render the actual Rollup output with the docs app's React runtime.
  symlinkSync(resolve(import.meta.dirname, "../../docs/node_modules"), join(root, "node_modules"), "dir");
  const entry = join(root, "render.mjs");
  writeFileSync(entry, compiled.code);
  const load = createRequire(entry);
  const Component = load(entry).default;
  const html: string = load("react-dom/server").renderToStaticMarkup(load("react").createElement(Component));

  for (const [page, rendered] of [["one", markdown.html], ["two", html]]) {
    const ids = Array.from(rendered.matchAll(/<h[1-6] id="([^"]+)"/g), m => m[1]);
    expect(ids).toHaveLength(4);
    const url = "https://example.org/docs/" + page;
    const sections = index!.sections.filter(s => s.url.startsWith(url));
    expect(sections[0]).toEqual({ title: "Guide", heading: "", url, text: "Before any heading." });
    expect(sections.slice(1).map(s => s.url)).toEqual(ids.map(id => url + "#" + id));
    expect(sections[2].heading).toBe("Café with basePath");
  }
  expect(JSON.stringify(index)).toContain("Visible");
  expect(JSON.stringify(index)).not.toContain("secret");
});

it("uses the same visible pages for chat and llms-full.txt", async () => {
  const { assets } = await build({
    "public.md": "Welcome",
    "draft.md": "---\ndraft: true\n---\nsecret draft",
    "hidden.mdx": "---\nhidden: true\n---\nsecret hidden",
    "staff.md": "---\naccess: viewer\n---\nStaff guide",
  });
  for (const name of ["_tome/chat-index.json", "llms-full.txt"]) {
    expect(assets.get(name)).toContain("Welcome");
    expect(assets.get(name)).toContain("Staff guide");
    expect(assets.get(name)).not.toContain("secret");
  }
});

it("keeps the whole code block and repeats the section address across splits", async () => {
  const code = "## inside a fence\n\n" + "example ".repeat(300) + "end";
  const { index } = await build({
    "guide.md": ["## Sample", "Intro", "```text\n" + code + "\n```", "After"].join("\n\n"),
  });
  expect(index!.sections.map(s => s.text)).toEqual(["Intro", code, "After"]);
  for (const section of index!.sections) {
    expect(section).toMatchObject({ url: "/docs/guide#sample", heading: "Sample" });
  }
});

it("keeps every row of an oversized table searchable with its header", async () => {
  const rows = Array.from({ length: 150 }, (_, i) => "field" + i + " | " + "description ".repeat(5).trim());
  const table = ["Name | Details", "--- | ---", ...rows].join("\n");
  const { index } = await build({ "guide.md": "## Options\n\n" + table });
  const parts = index!.sections.map(s => s.text.split("\n"));
  expect(parts.length).toBeGreaterThan(1);
  for (const part of parts) expect(part[0]).toBe("Name | Details");
  expect(parts.flatMap(part => part.slice(1))).toEqual(rows);
  for (const section of index!.sections) {
    expect(section.url).toBe("/docs/guide#options");
    const field = section.text.split("\n")[1].split(" ")[0];
    expect(searchChatIndex(index!, field)).toEqual([section]);
  }
});

it("splits code by line when its address puts it over budget", async () => {
  const lines = Array.from({ length: 100 }, (_, i) => ("  line" + i).padEnd(79, "."));
  const { index } = await build({ "guide.md": ["## Sample", "```text", ...lines, "```"].join("\n") });
  expect(index!.sections.length).toBeGreaterThan(1);
  expect(index!.sections.map(s => s.text).join("\n")).toBe(lines.join("\n"));
  for (const section of index!.sections) {
    expect(section.url).toBe("/docs/guide#sample");
    expect(searchChatIndex(index!, section.text.trim().split(".")[0])).toEqual([section]);
  }
});

it("keeps both ends of a single oversized line searchable without breaking Unicode", async () => {
  const line = "start " + "🐢".repeat(4500) + " finish";
  const { index } = await build({ "guide.md": "```text\n" + line + "\n```" });
  expect(index!.sections.map(s => s.text).join("")).toBe(line);
  for (const section of index!.sections) expect(section.text).not.toMatch(/[\uD800-\uDFFF]/u);
  expect(searchChatIndex(index!, "start")).toEqual([index!.sections[0]]);
  expect(searchChatIndex(index!, "finish")).toEqual([index!.sections.at(-1)]);
});

it("uses the published version paths", async () => {
  const { index } = await build({ "v1/start.md": "Old", "v2/start.mdx": "New" }, {
    versioning: { current: "v2", versions: ["v2", "v1"] },
  });
  expect(index!.currentVersion).toBe("v2");
  expect(index!.sections.map(s => [s.version, s.url])).toEqual([["v2", "/docs/start"], ["v1", "/docs/v1/start"]]);
});

it("keeps nested versions separate and never labels fallback text as a translation", async () => {
  const { index } = await build({
    "en/v1/start.md": "Old",
    "en/v2/start.md": "New",
    "fr/v1/start.md": "Ancien",
  }, {
    i18n: { defaultLocale: "en", locales: ["en", "fr"], fallback: true },
    versioning: { current: "v2", versions: ["v2", "v1"] },
  });
  expect(index!.sections.map(s => [s.locale, s.version, s.url])).toEqual([
    ["en", "v1", "/docs/v1/start"],
    ["en", "v2", "/docs/v2/start"],
    ["fr", "v1", "/docs/fr/v1/start"],
  ]);
});

it("answers with the browser's locale and version from the published route manifest", async () => {
  const { index, plugins } = await build({
    "fr/v1/start.md": "Installer ancien. [Suite](./fr/v1/start)",
    "fr/v2/start.md": "Installer nouveau",
    "en/v1/start.md": "Installer English",
  }, {
    i18n: { defaultLocale: "en", locales: ["en", "fr"] },
    versioning: { current: "v2", versions: ["v2", "v1"] },
  });
  const plugin = plugins.find(p => p.name === "vite-plugin-tome")!;
  const manifest = await (plugin.load as Function)("\0virtual:tome/routes");
  const { routes, versions } = await import("data:text/javascript," + encodeURIComponent(manifest));
  const route = routes.find((r: { urlPath: string }) => r.urlPath === "/fr/v1/start");
  expect(route).toMatchObject({ id: "fr/v1/start", filePath: "fr/v1/start.md" });
  const page = await (plugin.load as Function)("\0virtual:tome/page/" + route.id);
  const rendered = await import("data:text/javascript," + encodeURIComponent(page));
  expect(rendered.default.html).toContain('href="fr/v1/start"');
  const scope = { page: route.urlPath, version: detectCurrentVersion(route, versions), locale: route.locale };
  const handler = createChatHandler({
    siteName: "Manual", apiKey: "test", provider: "openai", loadIndex: () => index!,
  });
  const reply = 'data: {"choices":[{"delta":{"content":"Oui"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n';
  vi.stubGlobal("fetch", async () => new Response(reply));
  try {
    const response = await handler(new Request("https://example.org/_tome/chat", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...scope, messages: [{ role: "user", content: "Installer" }] }),
    }));
    const events = (await response.text()).trim().split("\n").map(line => JSON.parse(line));
    expect(events[0].sources.map((source: { url: string }) => source.url)).toEqual(["/docs/fr/v1/start"]);
    expect(events.at(-1)).toEqual({ type: "done" });
  } finally {
    vi.unstubAllGlobals();
  }
});

it("uses the published locale paths", async () => {
  const { index } = await build({ "fr/start.md": "Bonjour", "en/start.mdx": "Hi" }, {
    i18n: { defaultLocale: "en", locales: ["en", "fr"] },
  });
  expect(index!.defaultLocale).toBe("en");
  expect(index!.sections.map(s => [s.locale, s.url])).toEqual([["en", "/docs/start"], ["fr", "/docs/fr/start"]]);
});
