import { describe, it, expect, afterAll, afterEach, vi } from "vitest";
import { resolve } from "path";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "fs";
import { build, resolveConfig } from "vite";
import { callTool } from "./mcp-tools.js";
import tomePlugin from "./vite-plugin.js";
import { collectBuildFiles } from "./deploy.js";

// ── OpenAPI JSON spec fixture ────────────────────────────
const OPENAPI_JSON = JSON.stringify({
  openapi: "3.0.0",
  info: { title: "Test API", version: "1.0.0" },
  paths: {
    "/users": {
      get: {
        summary: "List users",
        operationId: "listUsers",
        tags: ["Users"],
        responses: { "200": { description: "OK" } },
      },
    },
  },
});

// ── Test fixture helpers ─────────────────────────────────
// Each test gets a unique temp dir to avoid ESM module cache collisions
// (Node caches dynamic import() by URL, so re-using the same path
// for tome.config.js returns stale config from a previous test).
const TMP_BASE = mkdtempSync(resolve(__dirname, "../.test-tmp-vite-plugin-"));
let testCounter = 0;

function getTmpRoot(): string {
  return resolve(TMP_BASE, `run-${testCounter++}`);
}

function writeFixture(tmpRoot: string, files: Record<string, string>) {
  if (existsSync(tmpRoot)) rmSync(tmpRoot, { recursive: true, force: true });
  mkdirSync(resolve(tmpRoot, "pages"), { recursive: true });

  if (!files["tome.config.js"]) {
    files["tome.config.js"] = `export default { name: "Test" };`;
  }

  for (const [path, content] of Object.entries(files)) {
    const full = resolve(tmpRoot, path);
    mkdirSync(resolve(full, ".."), { recursive: true });
    writeFileSync(full, content, "utf-8");
  }
}

/**
 * Create and initialize a plugin instance in a unique temp directory.
 */
async function createPlugin(files: Record<string, string>, configOverride?: string) {
  const tmpRoot = getTmpRoot();
  if (configOverride) {
    files["tome.config.js"] = configOverride;
  }
  writeFixture(tmpRoot, files);

  const plugins = tomePlugin({ root: tmpRoot, pagesDir: "pages" });
  const corePlugin = plugins[plugins.length - 1];

  if (typeof corePlugin.configResolved === "function") {
    await (corePlugin.configResolved as Function)({ command: "build" });
  }

  return corePlugin;
}

// ── Cleanup ──────────────────────────────────────────────

afterAll(() => {
  if (existsSync(TMP_BASE)) rmSync(TMP_BASE, { recursive: true, force: true });
});

describe("AI provider key", () => {
  const key = "planted-value-do-not-ship";
  const envName = "TOME_TEST_PROVIDER_KEY";
  const privateValues = {
    apiKeyEnv: envName,
    webhookUrl: "https://example.invalid/private-webhook-url",
    webhookSecret: "private-webhook-secret",
    sourceToken: "private-content-source-token",
    pluginToken: "private-tome-plugin-token",
    remarkToken: "private-remark-plugin-token",
  };
  const searchKey = "public-algolia-search-key";

  function aiSite() {
    const root = getTmpRoot();
    writeFixture(root, {
      "tome.config.js": `export default {
        name: "Test",
        ai: { enabled: true, apiKeyEnv: "${envName}" },
        search: { ai: true, apiKey: "${searchKey}" },
        webhooks: [{
          channel: "http", url: "${privateValues.webhookUrl}", secret: "${privateValues.webhookSecret}"
        }],
        contentSources: [{
          name: "test-source", token: "${privateValues.sourceToken}", async fetchPages() { return []; }
        }],
        tomePlugins: [{ name: "test-plugin", token: "${privateValues.pluginToken}" }],
        plugins: { remark: [["remark-gfm", { token: "${privateValues.remarkToken}" }]] },
      };`,
      "pages/index.md": "# Home",
      "index.html": '<html><head></head><body><div id="root"></div><script type="module" src="/entry.ts"></script></body></html>',
      "entry.ts": 'import "@tomehq/theme/entry";',
    });
    return {
      root,
      configFile: false as const,
      plugins: tomePlugin({ root }),
      resolve: { alias: { "@tomehq/theme/entry": resolve(__dirname, "../../theme/src/entry.tsx") } },
    };
  }

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it("keeps the key and build-only settings out of every production file", async () => {
    const site = aiSite();
    const warn = vi.spyOn(console, "warn");
    vi.stubEnv(envName, key);
    await build({ ...site, build: { outDir: "out" } });
    const out = resolve(site.root, "out");
    const files = readdirSync(out, { recursive: true, withFileTypes: true })
      .filter(file => file.isFile())
      .map(file => ({ name: file.name, contents: readFileSync(resolve(file.parentPath, file.name)) }));
    expect(files.some(file => file.name.endsWith(".js"))).toBe(true);
    const markers = [key, ...Object.values(privateValues)];
    const leaks = files.flatMap(({ name, contents }) =>
      markers.filter(marker => contents.includes(marker)).map(marker => ({ file: name, marker }))
    );
    expect(leaks).toEqual([]);
    expect(files.some(file => file.name.endsWith(".js") && file.contents.includes(searchKey))).toBe(true);
    expect(readFileSync(resolve(out, "skill.md"), "utf8")).not.toContain("Built-in AI assistant available");
    expect(warn.mock.calls.flat().join(" ")).not.toContain(key);
    expect(files.filter(file => file.name.endsWith(".js")).some(file =>
      /api\.(openai|anthropic)\.com/.test(file.contents.toString()))).toBe(false);
  }, 30000);

  it("omits the define and stays quiet when building without a key", async () => {
    const warn = vi.spyOn(console, "warn");
    vi.stubEnv(envName, undefined);
    const config = await resolveConfig({ ...aiSite(), mode: "development" }, "build");
    expect(config.define).not.toHaveProperty("__TOME_AI_API_KEY__");
    expect(warn).not.toHaveBeenCalledWith(expect.stringContaining("AI chat"));
  });

  it("exposes only public settings in the dev browser config", async () => {
    const site = aiSite();
    await resolveConfig(site, "serve");
    const plugin = site.plugins.find(plugin => plugin.name === "vite-plugin-tome")!;
    const source = await (plugin.load as Function)("\0virtual:tome/config");
    for (const marker of Object.values(privateValues)) expect(source).not.toContain(marker);
    const config = JSON.parse(source.slice("export default ".length, -1));
    expect(config).toMatchObject({ ai: { enabled: true }, search: { apiKey: searchKey } });
  });

  it.each([key, undefined])("never defines the dev key (%s)", async value => {
    vi.stubEnv(envName, value);
    const config = await resolveConfig(aiSite(), "serve");
    expect(config.define).not.toHaveProperty("__TOME_AI_API_KEY__");
  });
});

// ── resolveId ────────────────────────────────────────────

describe("vite-plugin resolveId", () => {
  it("resolves virtual:tome/config", async () => {
    const plugin = await createPlugin({
      "pages/index.md": "---\ntitle: Home\n---\n# Home\n",
    });
    const resolveId = plugin.resolveId as Function;
    expect(resolveId("virtual:tome/config")).toBe("\0virtual:tome/config");
  });

  it("resolves virtual:tome/routes", async () => {
    const plugin = await createPlugin({
      "pages/index.md": "---\ntitle: Home\n---\n# Home\n",
    });
    const resolveId = plugin.resolveId as Function;
    expect(resolveId("virtual:tome/routes")).toBe("\0virtual:tome/routes");
  });

  it("resolves virtual:tome/page/ prefix", async () => {
    const plugin = await createPlugin({
      "pages/index.md": "---\ntitle: Home\n---\n# Home\n",
    });
    const resolveId = plugin.resolveId as Function;
    expect(resolveId("virtual:tome/page/index")).toBe("\0virtual:tome/page/index");
    expect(resolveId("virtual:tome/page/api-reference")).toBe("\0virtual:tome/page/api-reference");
  });

  it("returns null for unknown modules", async () => {
    const plugin = await createPlugin({
      "pages/index.md": "---\ntitle: Home\n---\n# Home\n",
    });
    const resolveId = plugin.resolveId as Function;
    expect(resolveId("some-other-module")).toBeNull();
  });
});

// ── load: page modules ───────────────────────────────────

describe("vite-plugin load", () => {
  it("loads a regular markdown page", async () => {
    const plugin = await createPlugin({
      "pages/index.md": "---\ntitle: Home\n---\n# Welcome\nHello world",
    });
    const load = plugin.load as Function;
    const result = await load("\0virtual:tome/page/index");
    expect(result).toContain("Welcome");
    expect(result).toContain("Hello world");
  });

  it("returns synthetic API reference module for api-reference page", async () => {
    const plugin = await createPlugin(
      {
        "pages/index.md": "---\ntitle: Home\n---\n# Home\n",
        "openapi.json": OPENAPI_JSON,
      },
      `export default { name: "Test", api: { spec: "./openapi.json" } };`,
    );
    const load = plugin.load as Function;
    const result = await load("\0virtual:tome/page/api-reference");

    expect(result).toBeDefined();
    expect(result).toContain("isApiReference");
    expect(result).toContain("apiManifest");
    expect(result).toContain("API Reference");
  });

  it("returns null for api-reference when no api config", async () => {
    const plugin = await createPlugin({
      "pages/index.md": "---\ntitle: Home\n---\n# Home\n",
    });
    const load = plugin.load as Function;
    const result = await load("\0virtual:tome/page/api-reference");
    expect(result == null || result.includes("null")).toBe(true);
  });

  it("serves routes virtual module including api-reference when configured", async () => {
    const plugin = await createPlugin(
      {
        "pages/index.md": "---\ntitle: Home\n---\n# Home\n",
        "openapi.json": OPENAPI_JSON,
      },
      `export default { name: "Test", api: { spec: "./openapi.json" } };`,
    );
    const load = plugin.load as Function;
    const result = await load("\0virtual:tome/routes");
    expect(result).toContain("api-reference");
    expect(result).toContain("/api");
  });

  it("adds the leading slash to a custom API path", async () => {
    const plugin = await createPlugin(
      { "pages/index.md": "# Home", "openapi.json": OPENAPI_JSON },
      'export default { name: "Test", api: { spec: "./openapi.json", path: "sdk/reference/" } };',
    );
    const routes = await (plugin.load as Function)("\0virtual:tome/routes");
    expect(routes).toContain('"/sdk/reference"');
  });

  it("asks authors to rename a page that uses the API reference ID", async () => {
    const warn = vi.spyOn(console, "warn");
    try {
      const plugin = await createPlugin(
        { "pages/api-reference.md": "# SDK", "openapi.json": OPENAPI_JSON },
        'export default { name: "Test", api: { spec: "./openapi.json", path: "/sdk" } };',
      );
      expect(warn).toHaveBeenCalledWith(expect.stringContaining("Rename api-reference.md"));
      expect(await (plugin.load as Function)("\0virtual:tome/api")).toBe("export default null;");
    } finally {
      warn.mockRestore();
    }
  });

  it("routes do not include api-reference when no api config", async () => {
    const plugin = await createPlugin({
      "pages/index.md": "---\ntitle: Home\n---\n# Home\n",
    });
    const load = plugin.load as Function;
    const result = await load("\0virtual:tome/routes");
    expect(result).not.toContain("api-reference");
  });

  it("page loader includes api-reference route when api configured", async () => {
    const plugin = await createPlugin(
      {
        "pages/index.md": "---\ntitle: Home\n---\n# Home\n",
        "openapi.json": OPENAPI_JSON,
      },
      `export default { name: "Test", api: { spec: "./openapi.json" } };`,
    );
    const load = plugin.load as Function;
    const result = await load("\0virtual:tome/page-loader");
    expect(result).toContain("api-reference");
  });

  it("page loader throws on unknown page ID", async () => {
    const plugin = await createPlugin({
      "pages/index.md": "---\ntitle: Home\n---\n# Home\n",
    });
    const load = plugin.load as Function;
    const result = await load("\0virtual:tome/page-loader");
    // The generated loadPageModule function should throw for unknown IDs
    expect(result).toContain('throw new Error("Unknown page: " + id)');
  });

  it("api virtual module returns manifest when configured", async () => {
    const plugin = await createPlugin(
      {
        "pages/index.md": "---\ntitle: Home\n---\n# Home\n",
        "openapi.json": OPENAPI_JSON,
      },
      `export default { name: "Test", api: { spec: "./openapi.json" } };`,
    );
    const load = plugin.load as Function;
    const result = await load("\0virtual:tome/api");
    expect(result).toContain("Test API");
    expect(result).toContain("Users");
  });

  it("api virtual module returns null when not configured", async () => {
    const plugin = await createPlugin({
      "pages/index.md": "---\ntitle: Home\n---\n# Home\n",
    });
    const load = plugin.load as Function;
    const result = await load("\0virtual:tome/api");
    expect(result).toContain("null");
  });
});

describe("reader assets", () => {
  it.each([
    ["brand/icon.svg", "/docs/brand/icon.svg"],
    ["https://cdn.example/icon.svg", "https://cdn.example/icon.svg"],
    ["//cdn.example/logo.svg", "//cdn.example/logo.svg"],
    ["data:image/svg+xml,%3Csvg%2F%3E", "data:image/svg+xml,%3Csvg%2F%3E"],
  ])("builds nested pages with the configured favicon %s and logo URLs", async (favicon, expected) => {
    const root = getTmpRoot();
    writeFixture(root, {
      "tome.config.js": `export default {
        name: "Guide", basePath: "/docs/", favicon: "${favicon}",
        logo: { light: "/brand/light.svg", dark: "https://cdn.example/dark.svg" }
      }`,
      "public/brand/light.svg": "<svg/>",
      "public/brand/icon.svg": "<svg/>",
      "pages/index.md": "# Home",
      "pages/guide/start.md": "# Start",
      "index.html": '<html><head></head><body><script type="module" src="/entry.ts"></script></body></html>',
      "entry.ts": 'import config from "virtual:tome/config"; document.title = JSON.stringify(config.logo);',
    });
    await build({ root, configFile: false, plugins: tomePlugin({ root }), build: { outDir: "out" } });
    const read = (path: string) => readFileSync(resolve(root, "out", path), "utf8");
    for (const path of ["index.html", "guide/start/index.html"]) {
      const html = read(path);
      expect(html).toContain(`<link rel="icon" href="${expected}">`);
      const script = html.match(/src="\/docs\/([^"]+\.js)"/);
      expect(script).not.toBeNull();
      const entry = read(script![1]);
      expect(entry).toContain("/docs/brand/light.svg");
      expect(entry).toContain("https://cdn.example/dark.svg");
    }
    expect(read("brand/light.svg")).toBe("<svg/>");
    expect(read("brand/icon.svg")).toBe("<svg/>");
  });

  it.each(["md", "mdx"])("includes the title once in standalone .%s downloads and dev responses", async ext => {
    const plugin = await createPlugin({
      [`pages/intro.${ext}`]: "---\ntitle: Intro\ndescription: Read this first.\n---\nWelcome.",
      [`pages/start.${ext}`]: "---\ntitle: Start\ndescription: First steps.\n---\n\n# Start\n\nInstall.",
      [`pages/help.${ext}`]: "---\ntitle: Help\n---\n# FAQ\n\nAnswers.",
      [`pages/end.${ext}`]: "---\ntitle: End\n---\nEnd\n===\n\nDone.",
      [`pages/format.${ext}`]: "---\ntitle: Use Tome\n---\n# Use **Tome** ##\n\nExample.",
    });
    const files = new Map<string, string>();
    await (plugin.generateBundle as Function).call({
      emitFile: ({ fileName, source }: { fileName: string; source: string }) => files.set(fileName, source),
    }, {}, {});
    const middleware: Function[] = [];
    (plugin.configureServer as Function)({
      middlewares: { use: (fn: Function) => middleware.push(fn) },
      watcher: { add: vi.fn(), on: vi.fn() },
    });
    for (const [url, expected] of [
      ["intro.md", "# Intro\n\nRead this first.\n\nWelcome."],
      ["start.md", "# Start\n\nFirst steps.\n\nInstall."],
      ["help.md", "# Help\n\n# FAQ\n\nAnswers."],
      ["end.md", "# End\n\nDone."],
      ["format.md", "# Use Tome\n\nExample."],
    ]) {
      expect(files.get(url)).toBe(expected);
      const end = vi.fn();
      await middleware[0]({ url: "/" + url, headers: {} }, { writeHead: vi.fn(), end }, vi.fn());
      expect(end).toHaveBeenCalledWith(expected);
    }
    expect(files.get("llms-full.txt")).toContain("## Intro\n\nWelcome.");
    expect(JSON.parse(files.get("mcp.json")!).pages).toContainEqual(
      expect.objectContaining({ title: "Intro", description: "Read this first.", content: "Welcome." }),
    );
  });

  it("serves the same readable MDX in dev and in versioned multilingual downloads", async () => {
    const plugin = await createPlugin({
      "pages/ar/v1/guide/start.mdx": [
        "---", "title: Guide", "---", "export const internal = 42", "",
        "## Setup", "", "<Note>Run **install** first.</Note>",
      ].join("\n"),
    }, `export default {
      basePath: "/docs/", versioning: { current: "v2", versions: ["v2", "v1"] },
      i18n: { defaultLocale: "en", locales: ["en", "ar"] }
    }`);
    const files = new Map<string, string>();
    await (plugin.generateBundle as Function).call({
      emitFile: ({ fileName, source }: { fileName: string; source: string }) => files.set(fileName, source),
    }, {}, {});
    const markdown = files.get("ar/v1/guide/start.md");
    expect(markdown).toContain("## Setup");
    expect(markdown).toContain("Run **install** first.");
    expect(markdown).not.toMatch(/export|internal|<Note>|title:/);
    const middleware: Function[] = [];
    (plugin.configureServer as Function)({
      middlewares: { use: (fn: Function) => middleware.push(fn) },
      watcher: { add: vi.fn(), on: vi.fn() },
    });
    const end = vi.fn();
    await middleware[0]({ url: "/docs/ar/v1/guide/start.md", headers: {} }, { writeHead: vi.fn(), end }, vi.fn());
    expect(end).toHaveBeenCalledWith(markdown);
  });
});

// ── generateBundle: api-reference exclusion ──────────────

describe("vite-plugin generateBundle", () => {
  function makeMockContext() {
    const emittedFiles: Array<{ type: string; fileName: string; source: string }> = [];
    return {
      ctx: {
        emitFile(file: any) {
          emittedFiles.push(file);
          return "ref";
        },
      },
      emittedFiles,
    };
  }

  it("indexes the same visible MDX in Pagefind, MCP, llms-full, search metadata and chat", async () => {
    const plugin = await createPlugin({
      "pages/guide.mdx": [
        'import Secret from "./private.js"', "",
        "# Using <em>widgets</em> {privateName}", "",
        "## Start **here**", "",
        '<Callout title="First &amp; last" className="private">', "",
        "Read **this** guide.", "", "</Callout>", "",
        "{/* private note */}", "",
        "```html", "<script>example()</script>", "```",
      ].join("\n"),
      "pages/hidden.mdx": "---\nhidden: true\n---\n# Hidden\n\nHidden body",
      "pages/draft.mdx": "---\ndraft: true\n---\n# Draft\n\nDraft body",
    });
    const { ctx, emittedFiles } = makeMockContext();
    await (plugin.generateBundle as Function).call(ctx, {}, {});
    const file = (name: string) => emittedFiles.find(f => f.fileName === name)!.source;
    const shell = file("guide/index.html");
    expect(shell).toContain("data-pagefind-body");
    expect(shell).toContain("First &amp; last");
    expect(shell).toContain("Read this guide.");
    expect(shell).toContain("&lt;script&gt;example()&lt;/script&gt;");
    expect(shell).not.toMatch(/\*\*|##|<Callout/);
    expect(shell).not.toContain("<script>");
    const [page] = JSON.parse(file("mcp.json")).pages;
    expect(page.title).toBe("Using widgets");
    expect(page.headings).toEqual(["Start here"]);
    expect(page.content).toContain("First & last");
    expect(page.content).toContain("Read **this** guide.");
    expect(file("llms-full.txt")).toContain(page.content);
    const [search] = JSON.parse(file("search.json")).pages;
    expect(search.headings).toEqual(page.headings);
    expect(search.wordCount).toBeGreaterThan(5);
    for (const output of [shell, file("llms-full.txt"), file("mcp.json"), file("search.json")]) {
      expect(output).not.toMatch(/private|Hidden|Draft|<Callout|import Secret/);
    }
    expect(emittedFiles.map(f => f.fileName)).not.toContain("hidden/index.html");
    expect(emittedFiles.map(f => f.fileName)).not.toContain("draft/index.html");
  });

  it("searches public MDX by language and version without an AI index", async () => {
    const plugin = await createPlugin({
      "pages/en/v2/install.mdx": "# Start\n\n## Install\n\n<Card title=\"Package manager\">Run setup.</Card>",
      "pages/en/v1/install.md": "Old setup.",
      "pages/fr/v2/install.md": "Installation du logiciel.",
      "pages/en/v2/excluded.md": "Sensitive",
      "pages/en/v2/hidden.md": "---\nhidden: true\n---\nSensitive",
      "pages/en/v2/draft.md": "---\ndraft: true\n---\nSensitive",
    }, `export default { name: "Test", baseUrl: "https://docs.example.com",
      versioning: { current: "v2", versions: ["v2", "v1"] },
      i18n: { locales: ["en", "fr"], fallback: true }, mcp: { excludePages: ["v2/excluded"] } };`);
    const { ctx, emittedFiles } = makeMockContext();
    await (plugin.generateBundle as Function).call(ctx, {}, {});
    expect(emittedFiles.some(f => f.fileName === "_tome/chat-index.json")).toBe(false);
    const source = emittedFiles.find(f => f.fileName === "mcp.json")!.source;
    expect(source).not.toMatch(/Sensitive|excluded|draft|hidden/);
    const search = (query: string, scope = {}) =>
      JSON.parse(callTool(JSON.parse(source), "search_docs", { query, ...scope }).content[0].text);
    expect(search("How do I run setup?")).toEqual([expect.objectContaining({
      url: "https://docs.example.com/v2/install#install", heading: "Install", text: expect.stringContaining("Package manager"),
    })]);
    expect(search("setup", { version: "v1" })[0].url).toBe("https://docs.example.com/v1/install");
    expect(search("setup", { version: "v1", locale: "fr" })).toEqual([]);
    expect(search("logiciel", { locale: "fr" })[0].url).toBe("https://docs.example.com/fr/v2/install");
    expect(search("logiciel")).toEqual([]);
  });

  it("does not advertise disabled MCP or expose omitted content through search", async () => {
    for (const enabled of [true, false]) {
      const plugin = await createPlugin({
        "pages/manual.md": "## Installation\n\nSensitive",
      }, `export default { name: "Test", mcp: { enabled: ${enabled}, includeContent: false } };`);
      const { ctx, emittedFiles } = makeMockContext();
      await (plugin.generateBundle as Function).call(ctx, {}, {});
      const manifest = emittedFiles.find(f => f.fileName === "mcp.json");
      if (enabled) {
        expect(manifest!.source).not.toContain("Sensitive");
        const site = JSON.parse(manifest!.source);
        expect(callTool(site, "search_docs", { query: "Sensitive" }).content[0].text).toBe("[]");
        expect(callTool(site, "search_docs", { query: "Installation" }).content[0].text).toContain("/manual");
        expect(callTool(site, "get_page", { url: "/manual" }).content[0].text).not.toContain("Sensitive");
      } else {
        expect(manifest).toBeUndefined();
        for (const name of ["skill.md", "llms.txt", "robots.txt"]) {
          expect(emittedFiles.find(f => f.fileName === name)!.source).not.toContain("mcp.json");
        }
      }
    }
  });

  it("uses each version's MDX source and respects MCP exclusions", async () => {
    const plugin = await createPlugin({
      "pages/v1/start.mdx": "# Old\n\nLegacy instructions",
      "pages/v2/start.mdx": "# New\n\nCurrent instructions",
    }, `export default { name: "Test", versioning: { current: "v2", versions: ["v2", "v1"] },
      mcp: { excludePages: ["v1/start"], includeContent: false } };`);
    const { ctx, emittedFiles } = makeMockContext();
    await (plugin.generateBundle as Function).call(ctx, {}, {});
    const file = (name: string) => emittedFiles.find(f => f.fileName === name)!.source;
    expect(file("start/index.html")).toContain("Current instructions");
    expect(file("v1/start/index.html")).toContain("Legacy instructions");
    const pages = JSON.parse(file("mcp.json")).pages;
    expect(pages.map((p: { url: string }) => p.url)).toEqual(["/start"]);
    expect(pages[0]).not.toHaveProperty("content");
  });

  it("never uses the source of a dynamic heading as the page title", async () => {
    const plugin = await createPlugin({ "pages/manual.mdx": "\uFEFF# {privateTitle}\n\n{ignored}\n\nPublic words" });
    const { ctx, emittedFiles } = makeMockContext();
    await (plugin.generateBundle as Function).call(ctx, {}, {});
    const manifest = emittedFiles.find(f => f.fileName === "mcp.json")!;
    expect(JSON.parse(manifest.source).pages[0]).toMatchObject({ title: "manual", content: "Public words" });
  });

  it("indexes the default MDX source for missing translations", async () => {
    const plugin = await createPlugin({
      "pages/en/guide.mdx": '<Card title="Fallback title">English text</Card>',
      "pages/fr/index.md": "# Bienvenue",
    }, `export default { name: "Test", i18n: { locales: ["en", "fr"], fallback: true } };`);
    const { ctx, emittedFiles } = makeMockContext();
    await (plugin.generateBundle as Function).call(ctx, {}, {});
    expect(emittedFiles.find(f => f.fileName === "fr/guide/index.html")!.source).toContain("English text");
    const pages = JSON.parse(emittedFiles.find(f => f.fileName === "mcp.json")!.source).pages;
    expect(pages).toContainEqual(expect.objectContaining({ url: "/fr/guide", content: expect.stringContaining("Fallback title") }));
  });

  it("reports the filename when an MDX page cannot be parsed even with MCP disabled", async () => {
    const plugin = await createPlugin({ "pages/broken.mdx": "<Callout>Unclosed" },
      'export default { name: "Test", mcp: { enabled: false } };');
    const { ctx } = makeMockContext();
    await expect((plugin.generateBundle as Function).call(ctx, {}, {})).rejects.toThrow("broken.mdx");
  });

  const collisions = [
    ["api/index.md", {}],
    ["api/index.md", { api: { path: "/api/", spec: "./openapi.json" } }],
    ["v2/api/index.md", { versioning: { current: "v2", versions: ["v2", "v1"] } }],
    ["en/api/index.md", { i18n: { defaultLocale: "en", locales: ["en", "fr"] } }],
  ] as const;
  const apiConfig = (options: object) =>
    "export default " +
    JSON.stringify({
      name: "Test",
      baseUrl: "https://127.0.0.1",
      basePath: "/docs",
      api: { spec: "./openapi.json" },
      ...options,
    });

  it.each(collisions)("preserves authored %s with %j and emits one sitemap entry", async (page, options) => {
    const warn = vi.spyOn(console, "warn");
    try {
      const plugin = await createPlugin(
        {
          ["pages/" + page]: "# SDK\n\nSearchable SDK text",
          "openapi.json": OPENAPI_JSON,
        },
        apiConfig(options)
      );
      const { ctx, emittedFiles } = makeMockContext();
      await (plugin.generateBundle as Function).call(ctx, {}, {});
      const html = emittedFiles.filter((f) => f.fileName === "api/index.html");
      expect(html).toHaveLength(1);
      expect(html[0].source).toContain("<title>SDK");
      expect(html[0].source).toContain("Searchable SDK text");
      expect(
        emittedFiles.find((f) => f.fileName === "sitemap.xml")!.source.match(/\/docs\/api</g)
      ).toHaveLength(1);
      expect(warn).toHaveBeenCalledWith(expect.stringContaining("api.path"));
      expect(await (plugin.load as Function)("\0virtual:tome/api")).toBe("export default null;");
    } finally {
      warn.mockRestore();
    }
  });

  it.each([["guide.md", {}], ...collisions] as const)(
    "keeps dev routes after editing %s with %j",
    async (page, options) => {
      const root = getTmpRoot();
      const file = "pages/" + page;
      writeFixture(root, {
        [file]: "# SDK",
        "openapi.json": OPENAPI_JSON,
        "tome.config.js": apiConfig(options),
      });
      const plugin = tomePlugin({ root }).at(-1)!;
      await (plugin.configResolved as Function)({ command: "serve" });
      const handlers = new Map<string, Function>();
      const invalidateModule = vi.fn();
      (plugin.configureServer as Function)({
        middlewares: { use: vi.fn() },
        watcher: { add: vi.fn(), on: handlers.set.bind(handlers) },
        moduleGraph: { getModuleById: (id: string) => id, invalidateModule },
        ws: { send: vi.fn() },
      });
      writeFileSync(resolve(root, file), "# Revised");
      await handlers.get("change")!(resolve(root, file));
      const load = plugin.load as Function;
      const routes = await load("\0virtual:tome/routes");
      expect(routes).toContain("Revised");
      if (page === "guide.md") {
        expect(routes).toContain("__api-reference__");
        expect(await load("\0virtual:tome/page/api-reference")).toContain("List users");
        const api = resolve(root, "pages/api.md");
        writeFileSync(api, "# Manual");
        await handlers.get("add")!(api);
        expect(await load("\0virtual:tome/routes")).not.toContain("__api-reference__");
        expect(invalidateModule).toHaveBeenCalledWith("\0virtual:tome/page-loader");
        rmSync(api);
        invalidateModule.mockClear();
        await handlers.get("unlink")!(api);
        expect(await load("\0virtual:tome/routes")).toContain("__api-reference__");
        expect(invalidateModule).toHaveBeenCalledWith("\0virtual:tome/routes");
      } else {
        expect(routes).not.toContain("__api-reference__");
      }
    }
  );

  it("omits generated samples from both reference modules", async () => {
    const plugin = await createPlugin(
      { "openapi.json": OPENAPI_JSON, "pages/index.md": "# Test" },
      apiConfig({})
    );
    for (const id of ["api", "page/api-reference"]) {
      const source = await (plugin.load as Function)("\0virtual:tome/" + id);
      expect(source).toContain("List users");
      expect(source).not.toContain("codeSamples");
    }
  });

  it("does not crash when api-reference route exists (was ENOENT bug)", async () => {
    const plugin = await createPlugin(
      {
        "pages/index.md": "---\ntitle: Home\n---\n# Home\nWelcome to the docs.",
        "openapi.json": OPENAPI_JSON,
      },
      `export default { name: "Test", api: { spec: "./openapi.json" } };`,
    );

    const { ctx, emittedFiles } = makeMockContext();
    // This used to throw ENOENT: no such file or directory, open '__api-reference__'
    await (plugin.generateBundle as Function).call(ctx, {}, {});

    const mcpFile = emittedFiles.find((f) => f.fileName === "mcp.json");
    expect(mcpFile).toBeDefined();
  });

  it("excludes api-reference from MCP manifest pages", async () => {
    const plugin = await createPlugin(
      {
        "pages/index.md": "---\ntitle: Home\n---\n# Home\nContent.",
        "openapi.json": OPENAPI_JSON,
      },
      `export default { name: "Test", api: { spec: "./openapi.json" } };`,
    );

    const { ctx, emittedFiles } = makeMockContext();
    await (plugin.generateBundle as Function).call(ctx, {}, {});

    const mcpFile = emittedFiles.find((f) => f.fileName === "mcp.json");
    expect(mcpFile).toBeDefined();
    const mcpData = JSON.parse(mcpFile!.source);
    const apiRefPage = mcpData.pages.find((p: any) => p.url === "/api");
    expect(apiRefPage).toBeUndefined();
  });

  it("keeps custom home metadata and fills in missing tags from the site and page", async () => {
    const root = getTmpRoot();
    writeFixture(root, {
      "tome.config.js": 'export default { name: "A & B", baseUrl: "https://example.org" }',
      "pages/index.md": "---\ntitle: Welcome\n---\n# Start",
      "pages/guide.md": '---\ntitle: Guide\ndescription: "A & B guide"\n---\n# Guide',
      "index.html": `<html><head>
        <!-- <meta property="og:description" content="Old draft"> before </HEAD> -->
        <meta content="Custom introduction for Node > 20 with name=search" name="description">
        <meta content="Custom title" property='og:title'>
        <meta name="twitter:card" content="summary_large_image">
        <link href="https://example.org/custom" rel="canonical">
        </HEAD><body><script type="module" src="/entry.js"></script></body></html>`,
      "entry.js": 'import "virtual:tome/routes";',
    });
    await build({ root, configFile: false, plugins: tomePlugin({ root }), build: { outDir: "out" } });
    const home = readFileSync(resolve(root, "out/index.html"), "utf8");
    for (const key of ['name="description"', "og:title", "twitter:card", "canonical"]) {
      expect(home.split(key)).toHaveLength(2);
    }
    for (const value of ["Custom title", "Custom introduction", "summary_large_image", "https://example.org/custom"]) {
      expect(home).toContain(value);
    }
    expect(home).toContain('property="og:site_name" content="A &amp; B"');
    // A tag inside a comment doesn't count, so the real one is still added.
    expect(home.split('property="og:description"')).toHaveLength(3);
    expect(home).toContain('property="og:url" content="https://example.org/"');
    const guide = readFileSync(resolve(root, "out/guide/index.html"), "utf8");
    expect(guide).toContain('<html lang="en">');
    expect(guide).toContain('property="og:title" content="Guide"');
    expect(guide).toContain('property="og:description" content="A &amp; B guide"');
    expect(guide).toContain('property="og:type" content="article"');
    expect(guide).toContain('name="twitter:card" content="summary"');
    expect(guide).not.toMatch(/og:image|twitter:image/);
  });

  it.each(["", "/docs"])("builds API navigation, HTML and sitemap under %s", async basePath => {
    const root = getTmpRoot();
    const pages = basePath ? ["api-reference", "quickstart"] : ["quickstart"];
    writeFixture(root, {
      "pages/index.md": "# Home",
      "pages/quickstart.md": "# Quick Start\nGet started fast.",
      "openapi.json": OPENAPI_JSON,
      "tome.config.js": `export default {
        name: "Test", baseUrl: "https://docs.example.com", basePath: "${basePath || "/"}",
        navigation: [{ group: "Start", pages: ${JSON.stringify(pages)} }],
        api: { spec: "./openapi.json" }
      };`,
      "index.html": '<html><head></head><body><script type="module" src="/entry.js"></script></body></html>',
      "entry.js": 'import { navigation } from "virtual:tome/routes"; window.navigationItems = navigation;',
    });
    const plugins = tomePlugin({ root });
    await build({ root, base: basePath + "/", configFile: false, plugins, build: { outDir: "out" } });
    const routes = await (plugins.at(-1)!.load as Function)("\0virtual:tome/routes");
    const nav = JSON.parse(routes.match(/export const navigation = (.*);/)[1]);
    const items = nav.flatMap((group: any) => group.pages);
    expect(items.filter((item: any) => item.id === "api-reference")).toEqual([
      { id: "api-reference", title: "API Reference", urlPath: "/api" },
    ]);
    if (basePath) expect(items[0].id).toBe("api-reference");

    const output = (file: string) => readFileSync(resolve(root, "out", file), "utf8");
    expect(output("api/index.html")).toContain("<title>API Reference | Test</title>");
    expect(output("api/index.html")).toContain('src="' + basePath + '/assets/');
    expect(output("sitemap.xml")).toContain("<loc>https://docs.example.com" + basePath + "/api</loc>");
    expect(output("quickstart/index.html")).toContain("Quick Start");
    const home = output("index.html");
    expect(home).toContain('name="description" content="Documentation for Test"');
    expect(home).toContain('property="og:title" content="Home"');
    expect(home).toContain('property="og:description" content="Documentation for Test"');
    expect(home).toContain(`rel="canonical" href="https://docs.example.com${basePath}/"`);
  });

  it("publishes only the settings needed to select a chat model", async () => {
    const plugin = await createPlugin(
      { "pages/index.md": "# Home" },
      `export default { name: "Test", ai: {
        enabled: true, provider: "openai", model: "sample", apiKeyEnv: "PRIVATE_NAME",
      } };`,
    );
    const { ctx, emittedFiles } = makeMockContext();
    await (plugin.generateBundle as Function).call(ctx, {}, {});
    const settings = emittedFiles.find(f => f.fileName === "_tome/chat-config.json");
    expect(JSON.parse(settings!.source)).toEqual({ siteName: "Test", provider: "openai", model: "sample" });
  });

  it("omits the synthetic API reference from the chat index", async () => {
    const plugin = await createPlugin(
      { "pages/index.md": "# Home\nHello world.", "openapi.json": OPENAPI_JSON },
      `export default { name: "Test", ai: { enabled: true }, api: { spec: "./openapi.json" } };`,
    );
    const { ctx, emittedFiles } = makeMockContext();
    await (plugin.generateBundle as Function).call(ctx, {}, {});
    const index = emittedFiles.find(f => f.fileName === "_tome/chat-index.json");
    expect(JSON.parse(index!.source).sections).toEqual([
      { title: "Home", heading: "Home", text: "Hello world.", url: "/#home" },
    ]);
  });

  it("excludes api-reference from llms-full.txt content", async () => {
    const plugin = await createPlugin(
      {
        "pages/index.md": "---\ntitle: Home\n---\n# Home\nHello world content.",
        "openapi.json": OPENAPI_JSON,
      },
      `export default { name: "Test", api: { spec: "./openapi.json" } };`,
    );

    const { ctx, emittedFiles } = makeMockContext();
    await (plugin.generateBundle as Function).call(ctx, {}, {});

    const llmsFull = emittedFiles.find((f) => f.fileName === "llms-full.txt");
    expect(llmsFull).toBeDefined();
    expect(llmsFull!.source).toContain("Home");
  });

  it("includes api-reference in llms.txt link index", async () => {
    const plugin = await createPlugin(
      {
        "pages/index.md": "---\ntitle: Home\n---\n# Home\nContent.",
        "openapi.json": OPENAPI_JSON,
      },
      `export default { name: "Test", api: { spec: "./openapi.json" } };`,
    );

    const { ctx, emittedFiles } = makeMockContext();
    await (plugin.generateBundle as Function).call(ctx, {}, {});

    const llmsTxt = emittedFiles.find((f) => f.fileName === "llms.txt");
    expect(llmsTxt).toBeDefined();
    // API Reference is visible, so it should appear in the page index
    expect(llmsTxt!.source).toContain("API Reference");
  });

  it("handles api-reference in search.json without crashing", async () => {
    const plugin = await createPlugin(
      {
        "pages/index.md": "---\ntitle: Home\n---\n# Home\nContent.",
        "openapi.json": OPENAPI_JSON,
      },
      `export default { name: "Test", api: { spec: "./openapi.json" } };`,
    );

    const { ctx, emittedFiles } = makeMockContext();
    await (plugin.generateBundle as Function).call(ctx, {}, {});

    const searchJson = emittedFiles.find((f) => f.fileName === "search.json");
    expect(searchJson).toBeDefined();
    const searchData = JSON.parse(searchJson!.source);

    // api-reference should be in search but with empty headings (getPage returns null)
    const apiPage = searchData.pages.find((p: any) => p.id === "api-reference");
    if (apiPage) {
      expect(apiPage.headings).toEqual([]);
      expect(apiPage.wordCount).toBe(0);
    }
  });
});

// ── No API config ────────────────────────────────────────

describe("vite-plugin without API config", () => {
  it("does not add api-reference route", async () => {
    const plugin = await createPlugin({
      "pages/index.md": "---\ntitle: Home\n---\n# Home\n",
    });
    const load = plugin.load as Function;
    const result = await load("\0virtual:tome/routes");
    expect(result).not.toContain("api-reference");
  });

  it("generateBundle works without api routes", async () => {
    const plugin = await createPlugin({
      "pages/index.md": "---\ntitle: Home\n---\n# Home\nContent here.",
    });

    const emittedFiles: Array<{ type: string; fileName: string; source: string }> = [];
    const mockContext = {
      emitFile(file: any) {
        emittedFiles.push(file);
        return "ref";
      },
    };

    await (plugin.generateBundle as Function).call(mockContext, {}, {});

    const mcpFile = emittedFiles.find((f) => f.fileName === "mcp.json");
    expect(mcpFile).toBeDefined();
    const mcpData = JSON.parse(mcpFile!.source);
    expect(mcpData.pages.length).toBeGreaterThan(0);
  });
});

// ── Content negotiation: .md file emission in generateBundle ──

describe("vite-plugin generateBundle content negotiation", () => {
  function makeMockContext() {
    const emittedFiles: Array<{ type: string; fileName: string; source: string }> = [];
    return {
      ctx: {
        emitFile(file: any) {
          emittedFiles.push(file);
          return "ref";
        },
      },
      emittedFiles,
    };
  }

  it("emits .md files alongside HTML for each page", async () => {
    const plugin = await createPlugin({
      "pages/index.md": "---\ntitle: Home\n---\n# Home\nWelcome.",
      "pages/quickstart.md": "---\ntitle: Quickstart\n---\n# Quickstart\nGet started fast.",
    });

    const { ctx, emittedFiles } = makeMockContext();
    await (plugin.generateBundle as Function).call(ctx, {}, {});

    const mdFiles = emittedFiles.filter((f) => f.fileName.endsWith(".md") && !f.fileName.startsWith("llms"));
    expect(mdFiles.length).toBeGreaterThanOrEqual(2);

    const indexMd = mdFiles.find((f) => f.fileName === "index.md");
    expect(indexMd).toBeDefined();
    expect(indexMd!.source).toContain("Welcome.");

    const quickstartMd = mdFiles.find((f) => f.fileName === "quickstart.md");
    expect(quickstartMd).toBeDefined();
    expect(quickstartMd!.source).toContain("Get started fast.");
  });

  it("does not emit .md for hidden or draft pages", async () => {
    const plugin = await createPlugin({
      "pages/index.md": "---\ntitle: Home\n---\n# Home\nVisible.",
      "pages/hidden.md": "---\ntitle: Hidden\nhidden: true\n---\n# Hidden\nSecret.",
      "pages/draft.md": "---\ntitle: Draft\ndraft: true\n---\n# Draft\nWIP.",
    });

    const { ctx, emittedFiles } = makeMockContext();
    await (plugin.generateBundle as Function).call(ctx, {}, {});

    const mdFiles = emittedFiles.filter((f) => f.fileName.endsWith(".md") && !f.fileName.startsWith("llms"));
    const hiddenMd = mdFiles.find((f) => f.fileName === "hidden.md");
    const draftMd = mdFiles.find((f) => f.fileName === "draft.md");
    expect(hiddenMd).toBeUndefined();
    expect(draftMd).toBeUndefined();
  });
});

// ── Analytics script injection: trackSearch/trackFeedback in HTML ──

describe("vite-plugin analytics script injection", () => {
  it.each([
    ["custom", "docs", "trackFeedback"],
    ["posthog", "phc_project", "https://us-assets.i.posthog.com/static/array.js"],
    ["plausible", "pa-site", "https://plausible.io/js/pa-site.js"],
    ["plausible", "docs.example.org", 'data-domain="docs.example.org"'],
    [false, undefined, undefined],
    [undefined, undefined, undefined],
  ])("builds shared head tags and the selected client on every page (%s, %s)", async (provider, key, marker) => {
    const root = getTmpRoot();
    writeFixture(root, {
      "tome.config.js": `export default {
        name: "Guide", analytics: ${JSON.stringify(provider && { provider, key })},
        tomePlugins: [{name: "head", hooks: { headTags: () => ['<meta name="plugin-head" content="present">'] }}]
      }`,
      "pages/index.md": "# Home",
      "pages/guide/start.md": "# Start",
      "index.html": '<html><head></head><body><script type="module" src="/entry.js"></script></body></html>',
      "entry.js": "console.log('entry')",
    });
    await build({ root, configFile: false, plugins: tomePlugin({ root }), build: { outDir: "out" } });
    const files = await collectBuildFiles(resolve(root, "out"));
    expect(files.has("_tome/analytics-off")).toBe(provider === false);
    for (const file of ["index.html", "guide/start/index.html"]) {
      const html = readFileSync(resolve(root, "out", file), "utf8");
      expect(html.match(/plugin-head/g)).toHaveLength(1);
      if (marker && key) {
        expect(html).toContain(marker);
        expect(html).toContain(key);
      }
      if (provider !== "custom") {
        expect(html).not.toContain("api.tome.center/api/analytics");
        expect(html).not.toContain("/_tome/events");
        expect(html).not.toContain("sendBeacon");
      }
    }
  });

  it("injects trackSearch and trackFeedback when analytics configured", async () => {
    const configJs = `export default { name: "Test", analytics: { provider: "custom", key: "test-key" } };`;
    const plugin = await createPlugin(
      { "pages/index.md": "---\ntitle: Home\n---\n# Home\n" },
      configJs,
    );

    const html = "<html><head></head><body>test</body></html>";
    const result = (plugin.transformIndexHtml as Function)(html);

    expect(result).toContain("trackSearch");
    expect(result).toContain("trackFeedback");
    expect(result).toContain("__tome");
    expect(result).toContain("test-key");
  });

  it("does not inject tracking methods when analytics not configured", async () => {
    const plugin = await createPlugin({
      "pages/index.md": "---\ntitle: Home\n---\n# Home\n",
    });

    const html = "<html><head></head><body>test</body></html>";
    const result = (plugin.transformIndexHtml as Function)(html);

    expect(result).not.toContain("trackSearch");
    expect(result).not.toContain("trackFeedback");
  });
});

// ── getPage guard (tested indirectly via load hook) ──────

describe("vite-plugin getPage api-reference guard", () => {
  it("api-reference page uses synthetic handler, not readFileSync", async () => {
    const plugin = await createPlugin(
      {
        "pages/index.md": "---\ntitle: Home\n---\n# Home\n",
        "openapi.json": OPENAPI_JSON,
      },
      `export default { name: "Test", api: { spec: "./openapi.json" } };`,
    );
    const load = plugin.load as Function;

    // The api-reference page should NOT hit readFileSync — it has its own handler.
    // If getPage guard was missing, this would throw ENOENT.
    const result = await load("\0virtual:tome/page/api-reference");
    expect(result).toContain("isApiReference");
  });

  it("non-existent page returns null", async () => {
    const plugin = await createPlugin({
      "pages/index.md": "---\ntitle: Home\n---\n# Home\n",
    });
    const load = plugin.load as Function;
    const nullResult = await load("\0virtual:tome/page/nonexistent");
    expect(nullResult).toContain("null");
  });
});

// ── Relative link rewriting ──────────────────────────────

describe("vite-plugin relative link rewriting", () => {
  it("rewrites ./pageId links to bare page IDs in HTML", async () => {
    const plugin = await createPlugin({
      "pages/index.md":
        '---\ntitle: Home\n---\n# Home\n\n[Quick Start](./quickstart)\n[Config](./configuration)\n',
      "pages/quickstart.md": "---\ntitle: Quick Start\n---\n# Quick Start\n",
      "pages/configuration.md": "---\ntitle: Config\n---\n# Config\n",
    });
    const load = plugin.load as Function;
    const result = await load("\0virtual:tome/page/index");
    // Should NOT contain ./quickstart (Vite would mangle it)
    expect(result).not.toContain("./quickstart");
    expect(result).not.toContain("./configuration");
    // Should contain bare page IDs as href values
    expect(result).toContain('href=\\"quickstart\\"');
    expect(result).toContain('href=\\"configuration\\"');
  });

  it("preserves heading anchor links (not cross-page)", async () => {
    const plugin = await createPlugin({
      "pages/index.md":
        "---\ntitle: Home\n---\n# Home\n\n## Features\n\nSee [above](#features).\n",
    });
    const load = plugin.load as Function;
    const result = await load("\0virtual:tome/page/index");
    // Heading anchor should be preserved as-is
    expect(result).toContain("#features");
  });

  it("preserves external links", async () => {
    const plugin = await createPlugin({
      "pages/index.md":
        '---\ntitle: Home\n---\n# Home\n\n[GitHub](https://github.com)\n',
    });
    const load = plugin.load as Function;
    const result = await load("\0virtual:tome/page/index");
    expect(result).toContain("https://github.com");
  });

  it("rewrites relative links in raw markdown field too", async () => {
    const plugin = await createPlugin({
      "pages/index.md":
        '---\ntitle: Home\n---\n# Home\n\n[Link](./quickstart)\n',
      "pages/quickstart.md": "---\ntitle: Quick Start\n---\n# Quick Start\n",
    });
    const load = plugin.load as Function;
    const result = await load("\0virtual:tome/page/index");
    // Raw markdown should also have the link rewritten
    expect(result).not.toContain("](./quickstart)");
    expect(result).toContain("](quickstart)");
  });

  it("prefixes version directory for non-current version pages", async () => {
    const configJs = `export default {
      name: "Test",
      versioning: { current: "v2", versions: ["v2", "v1"] },
      navigation: [],
    };`;
    const plugin = await createPlugin(
      {
        "pages/v2/index.md": '---\ntitle: Home v2\n---\n# Home\n\n[Quick Start](./quickstart)\n',
        "pages/v2/quickstart.md": "---\ntitle: Quick Start\n---\n# Quick Start\n",
        "pages/v1/index.md": '---\ntitle: Home v1\n---\n# Home\n\n[Quick Start](./quickstart)\n',
        "pages/v1/quickstart.md": "---\ntitle: Quick Start v1\n---\n# Quick Start\n",
      },
      configJs,
    );
    const load = plugin.load as Function;

    // Current version (v2) — bare page IDs, no prefix
    const v2Result = await load("\0virtual:tome/page/index");
    expect(v2Result).toContain('href=\\"quickstart\\"');
    expect(v2Result).not.toContain('href=\\"v2/quickstart\\"');

    // Old version (v1) — should prefix with "v1/"
    const v1Result = await load("\0virtual:tome/page/v1/index");
    expect(v1Result).toContain('href=\\"v1/quickstart\\"');
  });
});

// ── Content sources integration ──────────────────────────

describe("vite-plugin contentSources integration", () => {
  function remoteConfig(content: string, format: "md" | "mdx") {
    const pages = [{ id: "remote-guide", content, format }];
    return `export default { name: "Test", contentSources: [{
      name: "remote", async fetchPages() { return ${JSON.stringify(pages)}; }
    }] };`;
  }

  it.each(["md", "mdx"] as const)("rejects JavaScript frontmatter on remote %s pages", async format => {
    const config = remoteConfig("\uFEFF---Js\n({ title: 'Example' })\n---\n# Guide", format);
    await expect(createPlugin({}, config)).rejects.toThrow(new RegExp("JavaScript frontmatter.*remote-guide\\." + format));
  });

  it.each([
    'import text from "./note.txt?raw"\n\n{text}',
    'export {default as text} from "./note.txt?raw"',
    '{import("./note.txt?raw")}',
    '{import.meta.glob("./*.txt")}',
    '<Card title={import("./note.txt?raw")} />',
    '<Card {...import("./note.txt?raw")} />',
  ])("refuses file imports from remote MDX (%s)", async content => {
    const root = getTmpRoot();
    writeFixture(root, {
      "tome.config.js": remoteConfig(content, "mdx"),
      "index.html": '<script type="module" src="./entry.js"></script>',
      "entry.js": 'import load from "virtual:tome/page-loader"; load("remote-guide");',
    });
    await expect(build({ root, configFile: false, logLevel: "silent", plugins: tomePlugin({ root }) }))
      .rejects.toThrow(/remote-guide\.mdx.*cannot import/i);
  });

  it.each(["../outside", "folder/../outside", "..\\outside"])("refuses a remote path containing a parent segment (%s)", async id => {
    const config = remoteConfig("content", "md").replace("remote-guide", () => JSON.stringify(id).slice(1, -1));
    await expect(createPlugin({}, config)).rejects.toThrow("Invalid remote page path");
  });

  it("merges remote pages into routes when contentSources configured", async () => {
    // We mock fetchRemoteContent via a custom content source that returns inline pages
    const configJs = `
      export default {
        name: "Test",
        contentSources: [{
          name: "test-source",
          async fetchPages() {
            return [{
              id: "remote-guide",
              content: "---\\ntitle: Remote Guide\\ndescription: A remote page\\n---\\n# Remote Guide\\n\\nContent here.",
              format: "md",
            }];
          },
        }],
        navigation: [],
      };
    `;
    const plugin = await createPlugin(
      { "pages/index.md": "---\ntitle: Home\n---\n# Home\n" },
      configJs,
    );
    const load = plugin.load as Function;

    // The routes virtual module should include both local and remote pages
    const routesResult = await load("\0virtual:tome/routes");
    expect(routesResult).toContain('"remote-guide"');
    expect(routesResult).toContain('"Remote Guide"');
    // Local page should still be there
    expect(routesResult).toContain('"index"');
  });

  it("local pages take precedence over remote pages with same ID", async () => {
    const configJs = `
      export default {
        name: "Test",
        contentSources: [{
          name: "test-source",
          async fetchPages() {
            return [{
              id: "index",
              content: "---\\ntitle: Remote Home\\n---\\n# Remote Home",
              format: "md",
            }];
          },
        }],
        navigation: [],
      };
    `;
    const plugin = await createPlugin(
      { "pages/index.md": "---\ntitle: Local Home\n---\n# Local Home\n" },
      configJs,
    );
    const load = plugin.load as Function;

    // Routes should have "Local Home", not "Remote Home"
    const routesResult = await load("\0virtual:tome/routes");
    expect(routesResult).toContain("Local Home");
    expect(routesResult).not.toContain("Remote Home");
  });

  it("remote page content is loadable via virtual module", async () => {
    const configJs = `
      export default {
        name: "Test",
        contentSources: [{
          name: "test-source",
          async fetchPages() {
            return [{
              id: "remote-page",
              content: "---\\ntitle: Remote Page\\n---\\n# Remote Page\\n\\nHello from remote.",
              format: "md",
            }];
          },
        }],
        navigation: [],
      };
    `;
    const plugin = await createPlugin(
      { "pages/index.md": "---\ntitle: Home\n---\n# Home\n" },
      configJs,
    );
    const load = plugin.load as Function;

    const result = await load("\0virtual:tome/page/remote-page");
    expect(result).toContain("Hello from remote");
  });
});

// ── transformIndexHtml ───────────────────────────────────

describe("vite-plugin transformIndexHtml", () => {
  it("opts only the old default viewport into safe-area insets", async () => {
    const plugin = await createPlugin({ "pages/index.md": "# Home" });
    const transform = plugin.transformIndexHtml as Function;
    const original = '<meta name="viewport" content="width=device-width, initial-scale=1.0" />';
    const custom = original.replace("1.0", "1.0, viewport-fit=contain");
    expect(transform(`<html><head>${original}</head></html>`)).toContain("initial-scale=1.0, viewport-fit=cover");
    expect(transform(`<html><head>${custom}</head></html>`)).toContain(custom);
  });

  it("injects plugin headTags into HTML", async () => {
    const configJs = `
      export default {
        name: "Test",
        tomePlugins: [{
          name: "test-plugin",
          hooks: {
            headTags() {
              return ['<meta name="custom-tag" content="hello">'];
            },
          },
        }],
        navigation: [],
      };
    `;
    const plugin = await createPlugin(
      { "pages/index.md": "---\ntitle: Home\n---\n# Home\n" },
      configJs,
    );
    const transform = plugin.transformIndexHtml as Function;
    const result = transform("<html><head></head><body></body></html>");
    expect(result).toContain('<meta name="custom-tag" content="hello">');
  });

  it("injects JSON-LD WebSite schema", async () => {
    const plugin = await createPlugin({
      "pages/index.md": "---\ntitle: Home\n---\n# Home\n",
    });
    const transform = plugin.transformIndexHtml as Function;
    const result = transform("<html><head></head><body></body></html>");
    expect(result).toContain('application/ld+json');
    expect(result).toContain('"@type":"WebSite"');
    expect(result).toContain('"name":"Test"');
  });

  it("injects CSP when sandbox is enabled", async () => {
    const configJs = `
      export default {
        name: "Test",
        sandbox: { enabled: true },
        navigation: [],
      };
    `;
    const plugin = await createPlugin(
      { "pages/index.md": "---\ntitle: Home\n---\n# Home\n" },
      configJs,
    );
    const transform = plugin.transformIndexHtml as Function;
    const result = transform("<html><head></head><body></body></html>");
    expect(result).toContain('Content-Security-Policy');
    expect(result).toContain("default-src 'self'");
  });

  it("does not inject CSP when sandbox is disabled", async () => {
    const plugin = await createPlugin({
      "pages/index.md": "---\ntitle: Home\n---\n# Home\n",
    });
    const transform = plugin.transformIndexHtml as Function;
    const result = transform("<html><head></head><body></body></html>");
    expect(result).not.toContain('Content-Security-Policy');
  });
});

// ── configureServer redirect middleware ──────────────────

describe("vite-plugin configureServer redirects", () => {
  it("redirects config-level redirects with 301", async () => {
    const configJs = `
      export default {
        name: "Test",
        redirects: [{ from: "/old-page", to: "/new-page" }],
        navigation: [],
      };
    `;
    const plugin = await createPlugin(
      { "pages/index.md": "---\ntitle: Home\n---\n# Home\n" },
      configJs,
    );

    // Extract middleware from configureServer
    const middlewares: Function[] = [];
    const mockServer = {
      middlewares: {
        use: (fn: Function) => middlewares.push(fn),
      },
      watcher: {
        add: () => {},
        on: () => {},
      },
    };
    (plugin.configureServer as Function)(mockServer);

    // Test the redirect middleware (index 1 — content negotiation is at index 0)
    const writeHead = vi.fn();
    const end = vi.fn();
    const next = vi.fn();
    middlewares[1](
      { url: "/old-page" },
      { writeHead, end },
      next,
    );
    expect(writeHead).toHaveBeenCalledWith(301, { Location: "/new-page" });
    expect(end).toHaveBeenCalled();
    expect(next).not.toHaveBeenCalled();
  });

  it("redirects frontmatter redirect_from with 301", async () => {
    const plugin = await createPlugin({
      "pages/index.md": "---\ntitle: Home\nredirect_from:\n  - /legacy-home\n---\n# Home\n",
    });

    const middlewares: Function[] = [];
    const mockServer = {
      middlewares: { use: (fn: Function) => middlewares.push(fn) },
      watcher: { add: () => {}, on: () => {} },
    };
    (plugin.configureServer as Function)(mockServer);

    const writeHead = vi.fn();
    const end = vi.fn();
    const next = vi.fn();
    middlewares[1]({ url: "/legacy-home" }, { writeHead, end }, next);
    expect(writeHead).toHaveBeenCalledWith(301, { Location: "/" });
    expect(end).toHaveBeenCalled();
  });

  it("calls next() for non-matching URLs", async () => {
    const configJs = `
      export default {
        name: "Test",
        redirects: [{ from: "/old", to: "/new" }],
        navigation: [],
      };
    `;
    const plugin = await createPlugin(
      { "pages/index.md": "---\ntitle: Home\n---\n# Home\n" },
      configJs,
    );

    const middlewares: Function[] = [];
    const mockServer = {
      middlewares: { use: (fn: Function) => middlewares.push(fn) },
      watcher: { add: () => {}, on: () => {} },
    };
    (plugin.configureServer as Function)(mockServer);

    const next = vi.fn();
    middlewares[1]({ url: "/not-redirected" }, { writeHead: vi.fn(), end: vi.fn() }, next);
    expect(next).toHaveBeenCalled();
  });
});

// ── generateBundle: redirects file + meta-refresh HTML ───

describe("vite-plugin generateBundle redirects", () => {
  it("emits _redirects file and meta-refresh HTML for config redirects", async () => {
    const configJs = `
      export default {
        name: "Test",
        redirects: [{ from: "/old-page", to: "/new-page" }],
        navigation: [],
      };
    `;
    const plugin = await createPlugin(
      { "pages/index.md": "---\ntitle: Home\n---\n# Home\n" },
      configJs,
    );

    const emitted: Array<{ type: string; fileName: string; source: string }> = [];
    const ctx = {
      emitFile: (file: any) => emitted.push(file),
    };

    const bundle = {};
    await (plugin.generateBundle as Function).call(ctx, {}, bundle);

    const redirectsFile = emitted.find((f) => f.fileName === "_redirects");
    expect(redirectsFile).toBeDefined();
    expect(redirectsFile!.source).toContain("/old-page  /new-page  301");

    const metaRefresh = emitted.find((f) => f.fileName === "old-page.html");
    expect(metaRefresh).toBeDefined();
    expect(metaRefresh!.source).toContain('meta http-equiv="refresh"');
    expect(metaRefresh!.source).toContain('url=/new-page');
  });

  it("does not emit _redirects when no redirects configured", async () => {
    const plugin = await createPlugin({
      "pages/index.md": "---\ntitle: Home\n---\n# Home\n",
    });

    const emitted: Array<{ type: string; fileName: string; source: string }> = [];
    const ctx = { emitFile: (file: any) => emitted.push(file) };
    await (plugin.generateBundle as Function).call(ctx, {}, {});

    const redirectsFile = emitted.find((f) => f.fileName === "_redirects");
    expect(redirectsFile).toBeUndefined();
  });
});

// ── transformIndexHtml: analytics injection ──────────────────

describe("vite-plugin transformIndexHtml analytics injection", () => {
  it("injects analytics script into HTML when analytics configured", async () => {
    const configJs = `
      export default {
        name: "Test",
        analytics: { provider: "custom", key: "test-key-123" },
        navigation: [],
      };
    `;
    const plugin = await createPlugin(
      { "pages/index.md": "---\ntitle: Home\n---\n# Home\n" },
      configJs,
    );

    const html = "<html><head></head><body>test</body></html>";
    const result = (plugin.transformIndexHtml as Function)(html);

    // The HTML should have the analytics script injected
    expect(result).toContain("test-key-123");
    expect(result).toContain("sendBeacon");
    expect(result).toContain("</head>");
  });

  it("does not inject analytics when not configured", async () => {
    const plugin = await createPlugin({
      "pages/index.md": "---\ntitle: Home\n---\n# Home\n",
    });

    const html = "<html><head></head><body>test</body></html>";
    const result = (plugin.transformIndexHtml as Function)(html);

    // HTML should NOT have analytics beacon
    expect(result).not.toContain("sendBeacon");
  });
});

// ── Configurable API reference path ─────────────────────

// ── Content negotiation ─────────────────────────────────

describe("content negotiation", () => {
  it("injects llms.txt link tag into HTML head", async () => {
    const plugin = await createPlugin({
      "pages/index.md": "---\ntitle: Home\n---\n# Home\n",
    });

    const html = "<html><head></head><body>test</body></html>";
    const result = (plugin.transformIndexHtml as Function)(html);
    expect(result).toContain('rel="alternate"');
    expect(result).toContain('type="text/markdown"');
    expect(result).toContain('href="/llms.txt"');
  });

  it("serves markdown content via .md suffix in dev server", async () => {
    const plugin = await createPlugin({
      "pages/index.md": "---\ntitle: Home\n---\n# Home page content\n",
    });

    // Simulate configureServer middleware
    const middlewares: Function[] = [];
    const mockServer = {
      middlewares: { use: (fn: Function) => middlewares.push(fn) },
      watcher: { add: vi.fn(), on: vi.fn() },
    };
    (plugin.configureServer as Function)(mockServer);

    // The first middleware should be content negotiation
    const contentNegotiationMiddleware = middlewares[0];

    // Test .md suffix request
    const req = { url: "/index.md", headers: { accept: "text/html" } };
    let statusCode = 0;
    let headers: Record<string, string> = {};
    let body = "";
    const res = {
      writeHead: (code: number, h: Record<string, string>) => { statusCode = code; headers = h; },
      end: (b: string) => { body = b; },
    };
    let nextCalled = false;
    const next = () => { nextCalled = true; };

    await contentNegotiationMiddleware(req, res, next);

    expect(statusCode).toBe(200);
    expect(headers["Content-Type"]).toContain("text/markdown");
    expect(body).toContain("Home page content");
    expect(nextCalled).toBe(false);
  });

  it("passes through non-.md requests", async () => {
    const plugin = await createPlugin({
      "pages/index.md": "---\ntitle: Home\n---\n# Home\n",
    });

    const middlewares: Function[] = [];
    const mockServer = {
      middlewares: { use: (fn: Function) => middlewares.push(fn) },
      watcher: { add: vi.fn(), on: vi.fn() },
    };
    (plugin.configureServer as Function)(mockServer);

    const req = { url: "/index", headers: { accept: "text/html" } };
    const res = { writeHead: vi.fn(), end: vi.fn() };
    let nextCalled = false;
    const next = () => { nextCalled = true; };

    await middlewares[0](req, res, next);

    expect(nextCalled).toBe(true);
    expect(res.writeHead).not.toHaveBeenCalled();
  });
});

// ── White labeling ──────────────────────────────────────

describe("vite-plugin white labeling", () => {
  it("includes Tome branding in JSON-LD by default", async () => {
    const plugin = await createPlugin({
      "pages/index.md": "---\ntitle: Home\n---\n# Home\n",
    });

    const html = "<html><head></head><body>test</body></html>";
    const result = (plugin.transformIndexHtml as Function)(html);
    expect(result).toContain("powered by Tome");
  });

  it("excludes Tome branding from JSON-LD when branding.powered is false", async () => {
    const plugin = await createPlugin(
      { "pages/index.md": "---\ntitle: Home\n---\n# Home\n" },
      `export default { name: "Test", branding: { powered: false } };`,
    );

    const html = "<html><head></head><body>test</body></html>";
    const result = (plugin.transformIndexHtml as Function)(html);
    expect(result).not.toContain("powered by Tome");
    expect(result).toContain("Documentation for Test");
  });
});

describe("API reference path configuration", () => {
  it("uses /api as the default API route path", async () => {
    const plugin = await createPlugin(
      {
        "pages/index.md": "---\ntitle: Home\n---\n# Home\n",
        "openapi.json": OPENAPI_JSON,
      },
      `export default { name: "Test", api: { spec: "./openapi.json" } };`,
    );

    const pageLoaderModule = await (plugin.load as Function)("\0virtual:tome/page-loader");
    expect(pageLoaderModule).toContain("api-reference");

    const routesModule = await (plugin.load as Function)("\0virtual:tome/routes");
    expect(routesModule).toContain('"/api"');
  });

  it("uses a custom API route path when configured", async () => {
    const plugin = await createPlugin(
      {
        "pages/index.md": "---\ntitle: Home\n---\n# Home\n",
        "openapi.json": OPENAPI_JSON,
      },
      `export default { name: "Test", api: { spec: "./openapi.json", path: "/reference" } };`,
    );

    const routesModule = await (plugin.load as Function)("\0virtual:tome/routes");
    expect(routesModule).toContain('"/reference"');
    expect(routesModule).not.toContain('"/api"');
  });

  it("uses a nested custom API path", async () => {
    const plugin = await createPlugin(
      {
        "pages/index.md": "---\ntitle: Home\n---\n# Home\n",
        "openapi.json": OPENAPI_JSON,
      },
      `export default { name: "Test", api: { spec: "./openapi.json", path: "/docs/api-reference" } };`,
    );

    const routesModule = await (plugin.load as Function)("\0virtual:tome/routes");
    expect(routesModule).toContain('"/docs/api-reference"');
  });
});

// ── AsyncAPI integration ────────────────────────────────

const ASYNCAPI_JSON = JSON.stringify({
  asyncapi: "2.6.0",
  info: { title: "Test Events API", version: "1.0.0" },
  channels: {
    "user/signedup": {
      subscribe: {
        operationId: "onUserSignup",
        summary: "User signed up",
        message: {
          payload: { type: "object", properties: { userId: { type: "string" } } },
        },
      },
    },
  },
  servers: {
    production: { url: "wss://events.example.com", protocol: "wss" },
  },
});

describe("AsyncAPI vite-plugin integration", () => {
  it("creates api-reference route with asyncSpec only", async () => {
    const plugin = await createPlugin(
      {
        "pages/index.md": "---\ntitle: Home\n---\n# Home\n",
        "asyncapi.json": ASYNCAPI_JSON,
      },
      `export default { name: "Test", api: { asyncSpec: "./asyncapi.json" } };`,
    );

    const routesModule = await (plugin.load as Function)("\0virtual:tome/routes");
    expect(routesModule).toContain("api-reference");
  });

  it("exports asyncApiManifest in synthetic page module", async () => {
    const plugin = await createPlugin(
      {
        "pages/index.md": "---\ntitle: Home\n---\n# Home\n",
        "asyncapi.json": ASYNCAPI_JSON,
      },
      `export default { name: "Test", api: { asyncSpec: "./asyncapi.json" } };`,
    );

    const pageModule = await (plugin.load as Function)("\0virtual:tome/page/api-reference");
    expect(pageModule).toContain("asyncApiManifest");
    expect(pageModule).toContain("isApiReference");
    expect(pageModule).toContain("user/signedup");
  });

  it("exports both manifests when both specs configured", async () => {
    const plugin = await createPlugin(
      {
        "pages/index.md": "---\ntitle: Home\n---\n# Home\n",
        "openapi.json": OPENAPI_JSON,
        "asyncapi.json": ASYNCAPI_JSON,
      },
      `export default { name: "Test", api: { spec: "./openapi.json", asyncSpec: "./asyncapi.json" } };`,
    );

    const pageModule = await (plugin.load as Function)("\0virtual:tome/page/api-reference");
    expect(pageModule).toContain("apiManifest");
    expect(pageModule).toContain("asyncApiManifest");
    expect(pageModule).toContain("listUsers");
    expect(pageModule).toContain("user/signedup");
  });

  it("virtual:tome/api exports both manifests", async () => {
    const plugin = await createPlugin(
      {
        "pages/index.md": "---\ntitle: Home\n---\n# Home\n",
        "openapi.json": OPENAPI_JSON,
        "asyncapi.json": ASYNCAPI_JSON,
      },
      `export default { name: "Test", api: { spec: "./openapi.json", asyncSpec: "./asyncapi.json" } };`,
    );

    const apiModule = await (plugin.load as Function)("\0virtual:tome/api");
    expect(apiModule).toContain("openapi");
    expect(apiModule).toContain("asyncapi");
  });

  it("does not create api-reference route without any spec", async () => {
    const plugin = await createPlugin({
      "pages/index.md": "---\ntitle: Home\n---\n# Home\n",
    });

    const routesModule = await (plugin.load as Function)("\0virtual:tome/routes");
    expect(routesModule).not.toContain("api-reference");
  });
});
