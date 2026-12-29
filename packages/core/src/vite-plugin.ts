import { basename, resolve, join } from "path";
import { readFileSync, existsSync, mkdirSync, writeFileSync, rmSync } from "fs";
import { createRequire } from "module";
import type { Plugin } from "vite";

const _require = createRequire(import.meta.url);
import { loadConfig, type TomeConfig, type TomePlugin } from "./config.js";
import { getSiteAddress } from "./site-address.js";
import { discoverPages, buildNavigation, versionPrefixFor, type PageRoute, type NavigationGroup, type I18nConfig } from "./routes.js";
import { collectPageLinks, type LinkCheckData } from "./link-checker.js";
import type { Root } from "hast";
import { visit } from "unist-util-visit";
import remarkRehype from "remark-rehype";
import rehypeSlug from "rehype-slug";
import { fetchRemoteContent, type ContentSource } from "./content-source.js";
import { createRemarkParser, processMarkdown, extractHeadingsFromSource, type ProcessedPage, type MarkdownPluginOptions, type MarkdownMathOptions } from "./markdown.js";
import { parseOpenApiSpec, type ApiManifest } from "./openapi.js";
import { parseAsyncApiSpec, type AsyncApiManifest } from "./asyncapi.js";
import { recmaSandbox } from "./recma-sandbox.js";
import { providerScript } from "./analytics-client.js";
import { getGitLastUpdated } from "./git-dates.js";
import { parseChangelog } from "./changelog.js";
import matter from "gray-matter";
import { buildChatIndex, collectPassages, pageScope } from "./chat-index.js";
import { serveChat } from "./chat-dev.js";
import { extractMdxText } from "./mdx-text.js";

// Offsets refer to the published Markdown, which can differ from the MDX source.
// Keep only boundaries and anchors, so the manifest stores the text just once.
const mcpParser = createRemarkParser().use(remarkRehype).use(rehypeSlug);
function headingOffsets(markdown: string) {
  const tree = mcpParser.runSync(mcpParser.parse(markdown));
  return tree.children.flatMap(node =>
    node.type === "element" && /^h[1-6]$/.test(node.tagName) && node.position
      ? [[node.position.start.offset, node.position.end.offset, node.properties.id]]
      : []
  );
}

function escapeHtml(text: string) {
  return String(text).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
}

function readMdxText(route: PageRoute, onTree?: (tree: Root) => void) {
  try {
    const source = readFileSync(route.absolutePath, "utf-8");
    const page = extractMdxText(source, onTree);
    // Route discovery may have inferred the title from an H1 containing JSX.
    const title = matter(source).data.title || page.title || basename(route.filePath, ".mdx");
    return { ...page, title };
  } catch (error) {
    throw new Error(`[tome] Failed to read MDX page ${route.filePath}: ${error instanceof Error ? error.message : error}`, { cause: error });
  }
}

// ── VIRTUAL MODULE IDS ───────────────────────────────────
const VIRTUAL_CONFIG = "virtual:tome/config";
const VIRTUAL_ROUTES = "virtual:tome/routes";
const VIRTUAL_PAGE_PREFIX = "virtual:tome/page/";
const VIRTUAL_PAGE_LOADER = "virtual:tome/page-loader";
const VIRTUAL_API = "virtual:tome/api";
const VIRTUAL_ANALYTICS = "virtual:tome/analytics";
const VIRTUAL_OVERRIDES = "virtual:tome/overrides";

const RESOLVED_CONFIG = "\0" + VIRTUAL_CONFIG;
const RESOLVED_ROUTES = "\0" + VIRTUAL_ROUTES;
const RESOLVED_PAGE_PREFIX = "\0" + VIRTUAL_PAGE_PREFIX;
const RESOLVED_PAGE_LOADER = "\0" + VIRTUAL_PAGE_LOADER;
const RESOLVED_API = "\0" + VIRTUAL_API;
const RESOLVED_ANALYTICS = "\0" + VIRTUAL_ANALYTICS;
const RESOLVED_OVERRIDES = "\0" + VIRTUAL_OVERRIDES;

function websiteSchema(config: TomeConfig, siteUrl: string) {
  return {
    "@context": "https://schema.org",
    "@type": "WebSite",
    name: config.name,
    url: siteUrl || undefined,
    description: config.branding?.powered !== false
      ? "Documentation site powered by Tome"
      : `Documentation for ${config.name}`,
    potentialAction: {
      "@type": "SearchAction",
      target: siteUrl ? `${siteUrl}/search?q={search_term_string}` : undefined,
      "query-input": "required name=search_term_string",
    },
  };
}

function generateSitemap(siteUrl: string, routes: PageRoute[]) {
  const entries = routes.map(({ urlPath }) => {
    const path = urlPath.split("/").map(encodeURIComponent).join("/");
    const loc = new URL(siteUrl + path).href.replaceAll("&", "&amp;").replaceAll("'", "&apos;");
    return `  <url><loc>${loc}</loc></url>`;
  });
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...entries,
    "</urlset>",
  ].join("\n");
}

function publicAsset(path: string, basePath: string) {
  if (path.startsWith("//") || /^(https?:\/\/|data:)/i.test(path)) return path;
  return basePath + "/" + path.replace(/^\.?\/+/, "");
}

const markdownParser = createRemarkParser();
const leadingBlankLines = /^(?:[ \t]*\r?\n)+/;

function standaloneMarkdown({ frontmatter, page }: PageRoute & { page: { markdown: string } }) {
  const { title, description } = frontmatter;
  let body = page.markdown.replace(leadingBlankLines, "");
  // Parse only the opening block so formatted and underlined headings work too.
  const firstBlock = body.split(/\r?\n[ \t]*\r?\n/, 1)[0];
  const first = markdownParser.parse(firstBlock).children[0];
  if (first?.type === "heading" && first.depth === 1) {
    let text = "";
    visit(first, node => {
      if (node.type === "text" || node.type === "inlineCode") text += node.value;
    });
    const end = first.position!.end.offset;
    const source = body.slice(0, end).replace(/^ *#\s+/, "").trim();
    if (text.trim() === title || source === title) body = body.slice(end).replace(leadingBlankLines, "");
  }
  return [`# ${title}`, description, body].filter(Boolean).join("\n\n");
}

function faviconTag(config: TomeConfig, basePath: string) {
  if (!config.favicon) return "";
  return `<link rel="icon" href="${escapeHtml(publicAsset(config.favicon, basePath))}">`;
}

function getBrowserConfig(config: TomeConfig) {
  const { webhooks, contentSources, tomePlugins, plugins, ai, ...browserConfig } = config;
  const { basePath } = getSiteAddress(config);
  const { logo } = config;
  if (logo) {
    browserConfig.logo = typeof logo === "string" ? publicAsset(logo, basePath) : {
      light: publicAsset(logo.light, basePath),
      dark: publicAsset(logo.dark, basePath),
    };
  }
  if (!ai) return browserConfig;

  const { apiKeyEnv, ...publicAi } = ai;
  return { ...browserConfig, ai: publicAi };
}

// ── TOME PLUGIN HOOK RUNNER ──────────────────────────────
function runPluginHook<T>(plugins: TomePlugin[], hook: keyof NonNullable<TomePlugin['hooks']>, arg?: T): T {
  let result = arg as T;
  for (const plugin of plugins) {
    const fn = plugin.hooks?.[hook] as ((a: any) => any) | undefined;
    if (fn) {
      const ret = fn(result);
      if (ret !== undefined) result = ret;
    }
  }
  return result;
}

async function runPluginHookAsync(plugins: TomePlugin[], hook: 'buildStart' | 'buildEnd', arg?: string): Promise<void> {
  for (const plugin of plugins) {
    const fn = plugin.hooks?.[hook];
    if (fn) {
      await (fn as any)(arg);
    }
  }
}

function collectHeadTags(plugins: TomePlugin[]): string[] {
  const tags: string[] = [];
  for (const plugin of plugins) {
    if (plugin.hooks?.headTags) {
      tags.push(...plugin.hooks.headTags());
    }
  }
  return tags;
}

// ── PLUGIN ───────────────────────────────────────────────
export interface TomePluginOptions {
  /** Root directory of the Tome project (default: process.cwd()) */
  root?: string;
  /** Pages directory relative to root (default: "pages") */
  pagesDir?: string;
  /** Collect links during rendering for the CLI's post-build check. */
  linkCheck?: LinkCheckData;
  /** The resolved site, including remote pages and the generated API reference. */
  onSiteResolved?: (config: TomeConfig, routes: PageRoute[]) => void;
}

export default function tomePlugin(options: TomePluginOptions = {}): Plugin[] {
  const { linkCheck } = options;
  const root = options.root || process.cwd();
  const pagesDir = resolve(root, options.pagesDir || "pages");

  let config: TomeConfig;
  let routes: PageRoute[] = [];
  let navigation: NavigationGroup[] = [];
  let apiManifest: ApiManifest | null = null;
  let asyncApiManifest: AsyncApiManifest | null = null;
  let isDevMode = false;

  // Cache processed pages (HTML only — MDX pages are loaded directly by Vite)
  const pageCache = new Map<string, ProcessedPage>();
  let devIndex: ReturnType<typeof loadDevIndex> | undefined;
  const passages = new Map<string, ReturnType<typeof collectPassages>>();
  // TOM-54: Cache git last-updated dates per page
  const gitDates = new Map<string, string>();
  // TOM-57: Resolved markdown plugins
  let resolvedPlugins: MarkdownPluginOptions | undefined;

  function pageHead() {
    return [providerScript(config.analytics || undefined), ...collectHeadTags(config.tomePlugins ?? [])]
      .filter(Boolean).join("\n");
  }

  function siteRoutes() {
    return isDevMode ? routes : routes.filter(r => !r.frontmatter.draft);
  }

  async function loadAll() {
    config = await loadConfig(root);

    // Run configResolved hook for Tome plugins
    const tomePlugins: TomePlugin[] = (config as any).tomePlugins || [];
    config = runPluginHook(tomePlugins, 'configResolved', config);

    // TOM-57: Resolve custom markdown plugins from config
    resolvedPlugins = undefined;
    if (config.plugins) {
      const resolved: MarkdownPluginOptions = {};

      if (config.plugins.remark && config.plugins.remark.length > 0) {
        resolved.remarkPlugins = [];
        for (const entry of config.plugins.remark) {
          try {
            const [name, options] = Array.isArray(entry) ? entry : [entry, undefined];
            const mod = await import(name as string);
            const plugin = mod.default || mod;
            resolved.remarkPlugins.push(options ? [plugin, options] : [plugin]);
          } catch (err) {
            console.warn(`[tome] Failed to load remark plugin: ${err instanceof Error ? err.message : String(err)}`);
          }
        }
      }

      if (config.plugins.rehype && config.plugins.rehype.length > 0) {
        resolved.rehypePlugins = [];
        for (const entry of config.plugins.rehype) {
          try {
            const [name, options] = Array.isArray(entry) ? entry : [entry, undefined];
            const mod = await import(name as string);
            const plugin = mod.default || mod;
            resolved.rehypePlugins.push(options ? [plugin, options] : [plugin]);
          } catch (err) {
            console.warn(`[tome] Failed to load rehype plugin: ${err instanceof Error ? err.message : String(err)}`);
          }
        }
      }

      if ((resolved.remarkPlugins && resolved.remarkPlugins.length > 0) ||
          (resolved.rehypePlugins && resolved.rehypePlugins.length > 0)) {
        resolvedPlugins = resolved;
      }
    }

    // Add built-in snippets remark plugin if snippets directory exists
    const snippetsDir = resolve(root, config.snippetsDir || "snippets");
    if (existsSync(snippetsDir)) {
      const { default: remarkSnippets } = await import("./remark-snippets.js");
      if (!resolvedPlugins) resolvedPlugins = {};
      if (!resolvedPlugins.remarkPlugins) resolvedPlugins.remarkPlugins = [];
      // Prepend snippets plugin so it runs before user plugins
      resolvedPlugins.remarkPlugins.unshift([remarkSnippets, { snippetsDir }]);
    }

    // Build i18n config if configured with multiple locales
    const i18nConfig: I18nConfig | undefined = config.i18n && config.i18n.locales.length > 1
      ? {
          defaultLocale: config.i18n.defaultLocale,
          locales: config.i18n.locales,
          localeNames: config.i18n.localeNames,
          fallback: config.i18n.fallback,
        }
      : undefined;
    routes = await discoverPages(pagesDir, config.versioning ?? undefined, i18nConfig);

    // ── Content Sources: fetch remote pages and merge with local ──
    const contentSources: ContentSource[] = config.contentSources || [];
    if (contentSources.length > 0) {
      const remotePages = await fetchRemoteContent(contentSources);
      const remoteDir = resolve(root, ".tome", "remote");

      // Clean previous remote content
      if (existsSync(remoteDir)) {
        rmSync(remoteDir, { recursive: true, force: true });
      }

      // Track local page IDs so local pages take precedence on conflicts
      const localIds = new Set(routes.map((r) => r.id));

      for (const page of remotePages) {
        if (localIds.has(page.id)) continue; // local wins

        // Write remote page to temp directory so existing pipeline can process it
        const fileName = (page.id || "index") + "." + page.format;
        const filePath = join(remoteDir, fileName);
        const fileDir = join(remoteDir, ...fileName.split("/").slice(0, -1));
        mkdirSync(fileDir, { recursive: true });
        writeFileSync(filePath, page.content, "utf-8");

        // Build route entry matching the PageRoute interface
        let id = page.id;
        if (id.endsWith("/index") || id === "index") {
          id = id.replace(/\/?index$/, "") || "index";
        }
        const urlPath = id === "" || id === "index" ? "/" : `/${id}`;

        // Extract title from frontmatter or first heading
        let title = "Untitled";
        try {
          const { data, content } = matter(page.content);
          if (data.title) {
            title = data.title;
          } else {
            const m = content.match(/^#\s+(.+)$/m);
            if (m) title = m[1].trim();
          }

          routes.push({
            id: id || "index",
            filePath: `__remote__/${fileName}`,
            absolutePath: filePath,
            urlPath,
            frontmatter: {
              title,
              description: data.description,
              icon: data.icon,
              sidebarTitle: data.sidebarTitle,
              hidden: data.hidden ?? false,
              tags: data.tags,
              badge: data.badge,
              draft: data.draft ?? false,
            } as any,
            isMdx: page.format === "mdx",
          });
        } catch {
          routes.push({
            id: id || "index",
            filePath: `__remote__/${fileName}`,
            absolutePath: filePath,
            urlPath,
            frontmatter: { title, hidden: false } as any,
            isMdx: page.format === "mdx",
          });
        }
      }
    }

    // Run routesResolved hook for Tome plugins
    routes = runPluginHook(tomePlugins, 'routesResolved', routes);

    pageCache.clear();
    passages.clear();
    devIndex = undefined;
    if (linkCheck) {
      linkCheck.pages.clear();
      linkCheck.draftIds.clear();
      for (const route of routes) {
        if (route.frontmatter.draft) linkCheck.draftIds.add(route.id);
      }
    }

    // TOM-19: Parse OpenAPI spec if configured
    apiManifest = null;
    if (config.api?.spec) {
      const specPath = resolve(root, config.api.spec);
      try {
        apiManifest = await parseOpenApiSpec(specPath, config.api);
        // The reference generates samples from the current inputs in the browser.
        for (const endpoint of apiManifest.endpoints) {
          delete endpoint.codeSamples;
          // A single media type is already stored on the request body.
          const body = endpoint.requestBody;
          if (body?.content?.length === 1) delete body.content;
        }
      } catch (err) {
        console.warn(`[tome] Failed to parse OpenAPI spec: ${err instanceof Error ? err.message : String(err)}`);
      }
    }

    // TOM-66: Parse AsyncAPI spec if configured
    asyncApiManifest = null;
    if (config.api?.asyncSpec) {
      const asyncSpecPath = resolve(root, config.api.asyncSpec);
      try {
        asyncApiManifest = await parseAsyncApiSpec(asyncSpecPath);
      } catch (err) {
        console.warn(`[tome] Failed to parse AsyncAPI spec: ${err instanceof Error ? err.message : String(err)}`);
      }
    }

    // TOM-54: Compute git last-updated dates
    gitDates.clear();
    if (config.lastUpdated !== false) {
      for (const route of routes) {
        // Use frontmatter override first, then git
        if (route.frontmatter.lastUpdated) {
          gitDates.set(route.id, route.frontmatter.lastUpdated);
        } else {
          const date = getGitLastUpdated(route.absolutePath);
          if (date) gitDates.set(route.id, date);
        }
      }
    }

    buildSiteNavigation();
  }

  function buildSiteNavigation() {
    // Add synthetic API reference route (OpenAPI and/or AsyncAPI)
    if (apiManifest || asyncApiManifest) {
      const path = config.api?.path ?? "/api";
      const pages = siteRoutes();
      const existing = pages.find(r => r.id === "api-reference") ?? pages.find(r => r.urlPath === path);
      if (existing) {
        const reason = existing.id === "api-reference"
          ? `Rename ${existing.filePath}. The API reference uses the page ID "api-reference".`
          : `${existing.filePath} already uses ${path}. Set api.path to an unused route.`;
        console.warn(`[tome] Skipping the API reference. ${reason}`);
        apiManifest = null;
        asyncApiManifest = null;
      } else {
        routes.push({
          id: "api-reference",
          filePath: "__api-reference__",
          absolutePath: "__api-reference__",
          urlPath: path,
          frontmatter: { title: "API Reference", hidden: false },
          isMdx: false,
        });
      }
    }
    navigation = buildNavigation(siteRoutes(), config);
  }

  async function getPage(id: string): Promise<ProcessedPage | null> {
    if (pageCache.has(id)) return pageCache.get(id)!;

    const route = routes.find((r) => r.id === id);
    if (!route || route.filePath === "__api-reference__") return null;

    const source = readFileSync(route.absolutePath, "utf-8");
    const mathOpts: MarkdownMathOptions = { math: config.math === true };
    const indexChat = config.ai?.enabled;
    const collect = (linkCheck || indexChat) && !route.isMdx
      ? (tree: Root, offset: number) => {
          if (indexChat) passages.set(route.absolutePath, collectPassages(tree));
          linkCheck?.pages.set(route.absolutePath, collectPageLinks(tree, offset));
        }
      : undefined;
    const processed = await processMarkdown(source, route.absolutePath, resolvedPlugins, mathOpts, collect);

    // Resolve relative `./pageId` links to bare page IDs.
    // Vite's import analysis scans module source for "./" and "/" patterns and rewrites
    // them as if they are module imports, corrupting href values inside JSON-stringified
    // HTML. Using bare page IDs (e.g. "quickstart") avoids this — the Shell's content
    // link interceptor resolves them to the correct URL at runtime.
    // For versioned pages, prefix with the version directory so the Shell can resolve
    // cross-version links correctly (e.g. "v2/quickstart").
    const versionPrefix = versionPrefixFor(route, config);
    processed.html = processed.html.replace(
      /href="\.\/([^"]+)"/g,
      (_match, relPath) => `href="${versionPrefix}${relPath}"`
    );
    processed.raw = processed.raw.replace(
      /\]\(\.\/([^)]+)\)/g,
      (_match, relPath) => `](${versionPrefix}${relPath})`
    );

    pageCache.set(id, processed);
    return processed;
  }

  // ── MDX METADATA EXTRACTOR ─────────────────────────────
  // For MDX pages we extract frontmatter + headings from raw source,
  // letting @mdx-js/rollup handle the JSX compilation separately.
  function getMdxMeta(route: PageRoute) {
    const source = readFileSync(route.absolutePath, "utf-8");
    const { data, content } = matter(source);

    let title = data.title as string | undefined;
    if (!title) {
      const m = content.match(/^#\s+(.+)$/m);
      title = m ? m[1].trim() : "Untitled";
    }

    return {
      frontmatter: {
        title,
        description: data.description as string | undefined,
        icon: data.icon as string | undefined,
        sidebarTitle: data.sidebarTitle as string | undefined,
        hidden: (data.hidden as boolean | undefined) ?? false,
        tags: data.tags as string[] | undefined,
        toc: (data.toc as boolean | undefined) ?? true,
        lastUpdated: data.lastUpdated as string | undefined,
        type: data.type as string | undefined,
        draft: (data.draft as boolean | undefined) ?? false,
      },
      headings: extractHeadingsFromSource(content),
    };
  }

  async function readPageContent(route: PageRoute) {
    if (route.isMdx) {
      const page = readMdxText(route, config.ai?.enabled
        ? tree => passages.set(route.absolutePath, collectPassages(tree))
        : undefined);
      return { ...route, frontmatter: { ...route.frontmatter, title: page.title }, page };
    }
    const processed = route.filePath === "__api-reference__" ? null : await getPage(route.id);
    const markdown = processed?.raw ?? "";
    const headings = processed?.headings.map(h => h.text) ?? [];
    return { ...route, page: { markdown, text: markdown.trim(), headings } };
  }

  async function visiblePages() {
    return Promise.all(routes
      .filter(r => !r.frontmatter.hidden && !r.frontmatter.draft)
      .map(readPageContent));
  }

  async function loadDevIndex() {
    const pages = await visiblePages();
    return buildChatIndex(config, getSiteAddress(config).basePath, pages.filter(r => r.page.markdown), passages);
  }

  // ── CORE PLUGIN ────────────────────────────────────────
  const corePlugin: Plugin = {
    name: "vite-plugin-tome",
    enforce: "pre",

    async config() {
      const cfg = await loadConfig(root);
      const result: Record<string, unknown> = {};

      if (cfg.basePath) {
        result.base = cfg.basePath;
      }

      // Inject version at build time
      let tomeVersion = "0.0.0";
      try {
        const pluginDir = new URL(".", import.meta.url);
        // Walk up from src/ or dist/ to find package.json
        const corePkgPath = new URL("../package.json", pluginDir);
        tomeVersion = JSON.parse(readFileSync(corePkgPath, "utf-8")).version ?? "0.0.0";
      } catch { /* fallback */ }
      const defines: Record<string, string> = {
        "__TOME_VERSION__": JSON.stringify(tomeVersion),
      };

      if (cfg.ai?.enabled && cfg.ai.provider === "custom") {
        console.warn('[tome] AI provider "custom" is unsupported. Choose "anthropic" or "openai" to use chat.');
      }
      result.define = defines;

      return result;
    },

    async configResolved(resolvedConfig: any) {
      isDevMode = resolvedConfig?.command === "serve";
      await loadAll();
      // Vite otherwise exposes variables prefixed with VITE_ to browser modules.
      if (config.ai && resolvedConfig?.env) delete resolvedConfig.env[config.ai.apiKeyEnv];
      options.onSiteResolved?.(config, siteRoutes());
    },

    // Sandbox CSP: inject Content-Security-Policy meta tag when sandbox is enabled
    transformIndexHtml(html) {
      let result = html;

      result = result.replace("</head>", () => pageHead() + "\n</head>");

      // Content negotiation: link to llms.txt for AI agent discovery
      const { basePath, siteUrl } = getSiteAddress(config);
      const llmsLink = `<link rel="alternate" type="text/markdown" href="${basePath}/llms.txt" title="LLM-optimized documentation" />`;
      result = result.replace('</head>', () => `${llmsLink}\n${faviconTag(config, basePath)}\n</head>`);

      // Inject WebSite JSON-LD schema into the main index.html
      result = result.replace(
        "</head>",
        `<script type="application/ld+json">${JSON.stringify(websiteSchema(config, siteUrl))}</script>\n</head>`
      );

      if (!config?.sandbox?.enabled) return result;
      const scriptSrc = ["'self'", "'unsafe-inline'"];
      const connectSrc = ["'self'", "https://cdn.jsdelivr.net"];
      if (config.analytics && config.analytics.key && config.analytics.provider === "plausible") {
        scriptSrc.push("https://plausible.io");
        connectSrc.push("https://plausible.io");
      } else if (config.analytics && config.analytics.key && config.analytics.provider === "posthog") {
        scriptSrc.push("https://us-assets.i.posthog.com");
        connectSrc.push("https://us.i.posthog.com", "https://us-assets.i.posthog.com");
      }
      const csp = [
        `default-src 'self'`,
        `script-src ${scriptSrc.join(" ")}`,
        `style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://cdn.jsdelivr.net`,
        `font-src 'self' https://fonts.gstatic.com`,
        `img-src 'self' data: https:`,
        `connect-src ${connectSrc.join(" ")}`,
      ].join("; ");
      return result.replace(
        "<head>",
        `<head>\n    <meta http-equiv="Content-Security-Policy" content="${csp}">`
      );
    },

    configureServer(srv) {
      // Content negotiation middleware — serve raw markdown for .md suffix or Accept: text/markdown
      srv.middlewares.use(async (req, res, next) => {
        if (!req.url || !config) return next();
        const urlPath = req.url.split("?")[0];

        if (config.ai?.enabled && urlPath === getSiteAddress(config).basePath + "/_tome/chat") {
          return serveChat(req, res, config, () => devIndex ??= loadDevIndex());
        }
        // Check for .md suffix
        const isMdRequest = urlPath.endsWith(".md");
        // Check Accept header for text/markdown or text/plain
        const acceptHeader = req.headers.accept || "";
        const wantsMarkdown = acceptHeader.includes("text/markdown") || acceptHeader.includes("text/plain");

        if (isMdRequest || wantsMarkdown) {
          const { basePath } = getSiteAddress(config);
          if (urlPath !== basePath && !urlPath.startsWith(basePath + "/")) return next();
          const path = urlPath.slice(basePath.length);
          const pagePath = isMdRequest ? path.slice(0, -3) : path.replace(/\/$/, "");
          const normalizedPath = !pagePath || pagePath === "/index" ? "/" : pagePath;
          const route = routes.find(r => r.urlPath === normalizedPath);
          if (route && !route.frontmatter.hidden && !route.frontmatter.draft && route.filePath !== "__api-reference__") {
            try {
              const markdown = standaloneMarkdown(await readPageContent(route));
              res.writeHead(200, { "Content-Type": "text/markdown; charset=utf-8" });
              res.end(markdown);
              return;
            } catch (error) {
              return next(error);
            }
          }
        }

        next();
      });

      // Redirect middleware — matches config-level and frontmatter-level redirects
      srv.middlewares.use((req, res, next) => {
        if (!req.url || !config) return next();
        const urlPath = req.url.split("?")[0];

        // Check config-level redirects
        const configRedirect = config.redirects?.find((r) => r.from === urlPath);
        if (configRedirect) {
          res.writeHead(301, { Location: configRedirect.to });
          res.end();
          return;
        }

        // Check frontmatter-level redirect_from
        for (const route of routes) {
          if (route.frontmatter.redirect_from) {
            for (const from of route.frontmatter.redirect_from) {
              if (from === urlPath) {
                res.writeHead(301, { Location: route.urlPath });
                res.end();
                return;
              }
            }
          }
        }

        next();
      });

      // Watch pages directory for changes
      srv.watcher.add(pagesDir);
      // Watch snippets directory for HMR
      const snippetsDirPath = resolve(root, config.snippetsDir || "snippets");
      if (existsSync(snippetsDirPath)) {
        srv.watcher.add(snippetsDirPath);
      }

      srv.watcher.on("change", async (file) => {
        if (file.startsWith(pagesDir) && /\.(md|mdx)$/.test(file)) {
          // Invalidate cache for changed page
          const rel = file.slice(pagesDir.length + 1);
          const id = rel.replace(/\.(md|mdx)$/, "").replace(/\/?index$/, "") || "index";
          for (const route of routes) {
            if (route.absolutePath === file) pageCache.delete(route.id);
          }

          // Reload routes in case frontmatter changed
          const i18nCfg: I18nConfig | undefined = config.i18n && config.i18n.locales.length > 1
            ? { defaultLocale: config.i18n.defaultLocale, locales: config.i18n.locales, localeNames: config.i18n.localeNames, fallback: config.i18n.fallback }
            : undefined;
          routes = await discoverPages(pagesDir, config.versioning ?? undefined, i18nCfg);
          buildSiteNavigation();
          devIndex = undefined;

          // Trigger HMR
          const mod = srv.moduleGraph.getModuleById(RESOLVED_ROUTES);
          if (mod) srv.moduleGraph.invalidateModule(mod);

          const pageMod = srv.moduleGraph.getModuleById(RESOLVED_PAGE_PREFIX + id);
          if (pageMod) srv.moduleGraph.invalidateModule(pageMod);

          srv.ws.send({ type: "full-reload" });
        }

        // Watch config changes
        if (file.includes("tome.config")) {
          await loadAll();
          srv.ws.send({ type: "full-reload" });
        }
      });

      async function pagesChanged(file: string) {
        if (!file.startsWith(pagesDir) || !/\.(md|mdx)$/.test(file)) return;
        await loadAll();
        // Adding or removing a page can also replace the generated reference.
        for (const id of [RESOLVED_ROUTES, RESOLVED_PAGE_LOADER, RESOLVED_API, RESOLVED_PAGE_PREFIX + "api-reference"]) {
          const mod = srv.moduleGraph.getModuleById(id);
          if (mod) srv.moduleGraph.invalidateModule(mod);
        }
        srv.ws.send({ type: "full-reload" });
      }
      srv.watcher.on("add", pagesChanged);
      srv.watcher.on("unlink", pagesChanged);
    },

    resolveId(id) {
      if (id === VIRTUAL_CONFIG) return RESOLVED_CONFIG;
      if (id === VIRTUAL_ROUTES) return RESOLVED_ROUTES;
      if (id === VIRTUAL_PAGE_LOADER) return RESOLVED_PAGE_LOADER;
      if (id === VIRTUAL_API) return RESOLVED_API;
      if (id === VIRTUAL_ANALYTICS) return RESOLVED_ANALYTICS;
      if (id === VIRTUAL_OVERRIDES) return RESOLVED_OVERRIDES;
      if (id.startsWith(VIRTUAL_PAGE_PREFIX)) return "\0" + id;
      return null;
    },

    async load(id) {
      // Serve config as virtual module
      if (id === RESOLVED_CONFIG) {
        return `export default ${JSON.stringify(getBrowserConfig(config))};`;
      }

      // Serve route manifest as virtual module
      if (id === RESOLVED_ROUTES) {
        const routeData = siteRoutes().map((r) => ({
          id: r.id,
          filePath: r.filePath,
          urlPath: r.urlPath,
          frontmatter: r.frontmatter,
          isMdx: r.isMdx,
          ...(r.version ? { version: r.version } : {}),
          ...(r.locale ? { locale: r.locale } : {}),
          ...(gitDates.has(r.id) ? { lastUpdated: gitDates.get(r.id) } : {}),
        }));
        const versioningData = config.versioning
          ? { current: config.versioning.current, versions: config.versioning.versions }
          : null;
        const i18nData = config.i18n && config.i18n.locales.length > 1
          ? {
              defaultLocale: config.i18n.defaultLocale,
              locales: config.i18n.locales,
              localeNames: config.i18n.localeNames || {},
              localeDirs: config.i18n.localeDirs || {},
            }
          : null;
        return `
          export const routes = ${JSON.stringify(routeData)};
          export const navigation = ${JSON.stringify(navigation)};
          export const versions = ${JSON.stringify(versioningData)};
          export const i18n = ${JSON.stringify(i18nData)};
        `;
      }

      // TOM-19 + TOM-66: Serve API manifests as virtual module
      if (id === RESOLVED_API) {
        if (!apiManifest && !asyncApiManifest) return `export default null;`;
        return `export default ${JSON.stringify({ openapi: apiManifest, asyncapi: asyncApiManifest })};`;
      }

      // TOM-24: Serve analytics config as virtual module
      if (id === RESOLVED_ANALYTICS) {
        const analyticsConfig = config.analytics
          ? { provider: config.analytics.provider, key: config.analytics.key }
          : null;
        return `export default ${JSON.stringify(analyticsConfig)};`;
      }

      // Page loader — enumerates all pages with explicit imports so Vite can bundle them
      if (id === RESOLVED_PAGE_LOADER) {
        const entries = siteRoutes().map((r) => {
          // Validate route ID contains only safe path characters to prevent code injection
          if (!/^[\w.\/\-]+$/.test(r.id)) {
            throw new Error(`Invalid route id: ${r.id}`);
          }
          const importPath = `virtual:tome/page/${r.id}`;
          return `  ${JSON.stringify(r.id)}: () => import(${JSON.stringify(importPath)})`;
        });
        return `
          const loaders = {\n${entries.join(",\n")}\n          };
          export default function loadPageModule(id) {
            const loader = loaders[id];
            if (!loader) throw new Error("Unknown page: " + id);
            return loader();
          }
        `;
      }

      // Serve component overrides as virtual module
      if (id === RESOLVED_OVERRIDES) {
        const overrides = (config as any).overrides || {};
        const imports: string[] = [];
        const exportNames: string[] = [];

        const slots = ["Header", "Footer", "Sidebar", "Toc", "PageFooter"] as const;
        for (const slot of slots) {
          if (overrides[slot]) {
            imports.push(`import ${slot} from ${JSON.stringify(overrides[slot])};`);
            exportNames.push(slot);
          }
        }

        return `${imports.join("\n")}
export default { ${exportNames.join(", ")} };
`;
      }

      // Serve individual processed pages
      if (id.startsWith(RESOLVED_PAGE_PREFIX)) {
        const pageId = id.slice(RESOLVED_PAGE_PREFIX.length);

        // TOM-19 + TOM-66: Synthetic API reference page (OpenAPI and/or AsyncAPI)
        if (pageId === "api-reference" && (apiManifest || asyncApiManifest)) {
          const headings = [
            ...(apiManifest?.tags || []).map((t) => ({ depth: 2, text: t.name, id: t.name.toLowerCase().replace(/\s+/g, "-") })),
            ...(asyncApiManifest?.tags || []).map((t) => ({ depth: 2, text: t.name, id: `async-${t.name.toLowerCase().replace(/\s+/g, "-")}` })),
          ];
          return `
            export const isApiReference = true;
            export const apiManifest = ${JSON.stringify(apiManifest)};
            export const asyncApiManifest = ${JSON.stringify(asyncApiManifest)};
            export default ${JSON.stringify({
              html: "",
              headings,
              frontmatter: { title: "API Reference" },
            })};
          `;
        }

        const route = routes.find((r) => r.id === pageId);
        if (!route) return `export default null;`;

        if (route.isMdx) {
          // TOM-8: MDX pages — emit virtual module that re-exports from the real file.
          // @mdx-js/rollup will transform the .mdx file to a React component.
          const meta = getMdxMeta(route);
          return [
            `export { default } from ${JSON.stringify(route.absolutePath)};`,
            `export const meta = ${JSON.stringify(meta)};`,
          ].join("\n");
        }

        // Regular .md pages — return processed HTML
        const page = await getPage(pageId);
        if (!page) return `export default null;`;

        // TOM-49: Changelog page type — also export parsed changelog entries
        if (route.frontmatter.type === "changelog") {
          const source = readFileSync(route.absolutePath, "utf-8");
          const { content } = matter(source);
          const changelogEntries = parseChangelog(content);
          return `
            export const isChangelog = true;
            export const changelogEntries = ${JSON.stringify(changelogEntries)};
            export default ${JSON.stringify(page)};
          `;
        }

        return `export default ${JSON.stringify(page)};`;
      }

      return null;
    },

    // Generate MCP manifest + analytics injection at build time
    async generateBundle(_outputOptions, bundle) {
      // Run buildStart hook for Tome plugins
      const tomePluginsForBuild: TomePlugin[] = (config as any).tomePlugins || [];
      await runPluginHookAsync(tomePluginsForBuild, 'buildStart');

      // The hosting Worker reads this marker from the active deployment's manifest.
      if (config.analytics === false) {
        this.emitFile({ type: "asset", fileName: "_tome/analytics-off", source: "off" });
      }

      const { basePath: bp, siteUrl, hasBaseUrl } = getSiteAddress(config);
      const searchEndpoint = `${bp}/_pagefind/pagefind.js`;
      const visibleRoutes = await visiblePages();

      const mcpEnabled = config.mcp?.enabled !== false;
      if (mcpEnabled) {
        const excluded = new Set(config.mcp?.excludePages);
        const excludedFiles = new Set(visibleRoutes.filter(r => excluded.has(r.id)).map(r => r.absolutePath));
        const manifest = {
          name: config.name,
          version: "1.0.0",
          searchEndpoint,
          ...(hasBaseUrl && { origin: new URL(siteUrl).origin }),
          currentVersion: config.versioning?.current,
          defaultLocale: config.i18n?.defaultLocale,
          pages: visibleRoutes
            .filter((r) => r.filePath !== "__api-reference__")
            .filter((r) => !excludedFiles.has(r.absolutePath))
            .map((r) => ({
              ...pageScope(r, config),
              url: bp + r.urlPath,
              title: r.frontmatter.title,
              description: r.frontmatter.description || "",
              headings: r.page.headings,
              tags: r.frontmatter.tags || [],
              ...(config.mcp?.includeContent !== false ? { content: r.page.markdown, offsets: headingOffsets(r.page.markdown) } : {}),
            })),
        };

        this.emitFile({
          type: "asset",
          fileName: "mcp.json",
          source: JSON.stringify(manifest),
        });
      }

      if (hasBaseUrl) {
        this.emitFile({
          type: "asset",
          fileName: "sitemap.xml",
          source: generateSitemap(siteUrl, visibleRoutes),
        });
      }

      // llms.txt — page index with titles, descriptions, URLs
      const llmsTxtLines = [
        `# ${config.name}`,
        "",
        config.branding?.powered !== false
          ? "> Documentation site powered by Tome"
          : `> ${config.name} documentation`,
        "",
        ...visibleRoutes.map((r) => {
          const url = siteUrl + r.urlPath;
          const desc = r.frontmatter.description ? ` - ${r.frontmatter.description}` : "";
          return `- [${r.frontmatter.title}](${url})${desc}`;
        }),
      ];

      this.emitFile({
        type: "asset",
        fileName: "llms.txt",
        source: llmsTxtLines.join("\n"),
      });

      // llms-full.txt — Markdown for all visible pages
      const fullParts: string[] = [`# ${config.name}\n`];
      const contentRoutes = visibleRoutes.filter(({ page }) => page.markdown);
      for (const r of contentRoutes) {
        fullParts.push(`## ${r.frontmatter.title}\n\n${r.page.markdown.trim()}\n`);
      }

      this.emitFile({
        type: "asset",
        fileName: "llms-full.txt",
        source: fullParts.join("\n---\n\n"),
      });

      if (config.ai?.enabled) {
        const { provider, model } = config.ai;
        this.emitFile({
          type: "asset", fileName: "_tome/chat-config.json",
          source: JSON.stringify({ siteName: config.name, provider, model }),
        });
        const index = buildChatIndex(config, siteUrl, contentRoutes, passages);
        this.emitFile({ type: "asset", fileName: "_tome/chat-index.json", source: JSON.stringify(index) });
      }

      // ── Per-page .md files for content negotiation ────────
      for (const r of visibleRoutes) {
        if (r.filePath === "__api-reference__") continue;
        this.emitFile({
          type: "asset",
          fileName: r.urlPath === "/" ? "index.md" : r.urlPath.slice(1) + ".md",
          source: standaloneMarkdown(r),
        });
      }

      // ── Redirect generation ───────────────────────────────
      const allRedirects: Array<{ from: string; to: string }> = [
        ...(config.redirects || []),
      ];

      // Collect frontmatter-level redirect_from
      for (const r of routes) {
        if (r.frontmatter.redirect_from) {
          for (const from of r.frontmatter.redirect_from) {
            allRedirects.push({ from, to: bp + r.urlPath });
          }
        }
      }

      if (allRedirects.length > 0) {
        // _redirects file (Netlify/Vercel/Cloudflare-compatible)
        const redirectLines = allRedirects.map((r) => `${r.from}  ${r.to}  301`);
        this.emitFile({
          type: "asset",
          fileName: "_redirects",
          source: redirectLines.join("\n"),
        });

        // Emit meta-refresh HTML files for each redirect source path
        // (ensures redirects work on any static hosting platform)
        for (const r of allRedirects) {
          const filePath = r.from.replace(/^\//, "") || "index";
          this.emitFile({
            type: "asset",
            fileName: `${filePath}.html`,
            source: `<!DOCTYPE html><html><head>${faviconTag(config, bp)}<meta http-equiv="refresh" content="0;url=${r.to}"><link rel="canonical" href="${r.to}"></head><body><a href="${r.to}">Moved here</a></body></html>`,
          });
        }
      }

      // ── Per-page HTML shells for Pagefind indexing + static hosting ──
      // Each page gets a lightweight HTML file that:
      // 1. Contains page text in data-pagefind-body for search indexing
      // 2. Loads the SPA entry point so client-side routing takes over

      // Find the main entry JS + CSS assets from the bundle
      let entryJs = "";
      let entryCss = "";
      if (bundle) {
        for (const fileName of Object.keys(bundle)) {
          const chunk = bundle[fileName];
          if (chunk.type === "chunk" && chunk.isEntry) {
            entryJs = fileName;
          }
          if (chunk.type === "asset" && fileName.endsWith(".css")) {
            entryCss = fileName;
          }
        }
      }

      const sharedHead = pageHead();
      for (const route of visibleRoutes) {
        // Skip root index — Vite already generates it
        if (route.urlPath === "/" || route.urlPath === "") continue;

        const title = escapeHtml(route.frontmatter.title || "Untitled");
        const description = escapeHtml(route.frontmatter.description || "");
        const canonical = siteUrl + route.urlPath;
        const textContent = escapeHtml(route.page.text);

        // Build the HTML shell
        const htmlParts = [
          `<!DOCTYPE html>`,
          `<html lang="en">`,
          `<head>`,
          `<meta charset="utf-8">`,
          `<meta name="viewport" content="width=device-width, initial-scale=1.0">`,
          `<title>${title} | ${escapeHtml(config.name)}</title>`,
          faviconTag(config, bp),
          description ? `<meta name="description" content="${description}">` : "",
          `<link rel="canonical" href="${canonical}">`,
          entryCss ? `<link rel="stylesheet" href="${bp}/${entryCss}">` : "",
          entryJs ? `<script type="module" src="${bp}/${entryJs}"></script>` : "",
          sharedHead,
          `</head>`,
          `<body>`,
          `<div id="tome-root"></div>`,
          textContent ? `<div data-pagefind-body style="display:none"><h1>${title}</h1>\n${textContent}</div>` : "",
          `</body>`,
          `</html>`,
        ].filter(Boolean).join("\n");

        // Emit at urlPath as directory index (e.g., "quickstart/index.html")
        const filePath = route.urlPath.replace(/^\//, "");
        this.emitFile({
          type: "asset",
          fileName: `${filePath}/index.html`,
          source: htmlParts,
        });
      }

      // ── JSON-LD schema markup injection ──────────────────────
      // Inject JSON-LD into all HTML assets in the bundle
      for (const fileName of Object.keys(bundle || {})) {
        const chunk = bundle[fileName];
        if (
          chunk.type === "asset" &&
          fileName.endsWith(".html") &&
          typeof chunk.source === "string"
        ) {
          // Determine page-specific schema based on route match
          const routeMatch = routes.find((r) => {
            const routeFile = r.urlPath.replace(/^\//, "");
            return fileName === `${routeFile}/index.html` || (fileName === "index.html" && (r.urlPath === "/" || r.urlPath === ""));
          });

          const schemas: any[] = [];

          if (fileName === "index.html") {
            schemas.push(websiteSchema(config, siteUrl));
          }

          if (routeMatch) {
            const articleUrl = siteUrl + routeMatch.urlPath;
            schemas.push({
              "@context": "https://schema.org",
              "@type": "TechArticle",
              headline: routeMatch.frontmatter.title,
              description: routeMatch.frontmatter.description || undefined,
              url: articleUrl,
              isPartOf: {
                "@type": "WebSite",
                name: config.name,
                url: siteUrl || undefined,
              },
            });
          }

          if (schemas.length > 0) {
            const jsonLdTags = schemas
              .map((s) => `<script type="application/ld+json">${JSON.stringify(s)}</script>`)
              .join("\n");
            chunk.source = chunk.source.replace("</head>", `${jsonLdTags}\n</head>`);
          }
        }
      }

      // ── skill.md generation ──────────────────────────────────
      // Agent-readable file describing the site's capabilities and structure
      const skillParts: string[] = [
        `# ${config.name}`,
        "",
        `> Documentation site powered by [Tome](https://tome.dev)`,
        "",
        "## Overview",
        "",
        `This is the documentation for **${config.name}**. It is a static documentation site with full-text search, structured data, and machine-readable formats.`,
        "",
        "## Available Resources",
        "",
        "| Resource | Path | Description |",
        "|----------|------|-------------|",
        `| llms.txt | ${bp}/llms.txt | Lightweight page index with titles, descriptions, and URLs |`,
        `| llms-full.txt | ${bp}/llms-full.txt | Full raw markdown content of all pages |`,
        ...(mcpEnabled ? [`| MCP manifest | ${bp}/mcp.json | Machine-readable page metadata with headings and tags |`] : []),
        `| skill.md | ${bp}/skill.md | This file — agent capabilities and site structure |`,
        `| robots.txt | ${bp}/robots.txt | Crawler directives with AI agent permissions |`,
        `| Search API | ${bp}/search.json | Pagefind search index metadata for programmatic search |`,
        "",
        "## Site Structure",
        "",
        "### Pages",
        "",
        ...visibleRoutes.map((r) => {
          const url = siteUrl + r.urlPath;
          const desc = r.frontmatter.description ? ` — ${r.frontmatter.description}` : "";
          return `- **[${r.frontmatter.title}](${url})**${desc}`;
        }),
        "",
        "## How to Use This Site",
        "",
        "### For AI Agents",
        "",
        `1. **Quick overview**: Read \`${bp}/llms.txt\` for a page index with titles and URLs`,
        `2. **Full content**: Read \`${bp}/llms-full.txt\` for complete raw markdown of all pages`,
        ...(mcpEnabled ? [`3. **Structured data**: Parse \`${bp}/mcp.json\` for machine-readable metadata including headings, tags, and content`] : []),
        `${mcpEnabled ? 4 : 3}. **Search**: Use Pagefind search at \`${searchEndpoint}\` or check \`${bp}/search.json\` for index metadata`,
        "",
        "### Capabilities",
        "",
        `- **Search provider**: ${config.search?.provider || "local (Pagefind)"}`,
        ...(apiManifest || asyncApiManifest ? [`- **API reference**: Available at ${bp}${config.api?.path || "/api"}`] : []),
        ...(config.versioning ? [`- **Versioned docs**: ${config.versioning.versions.join(", ")} (current: ${config.versioning.current})`] : []),
        ...(config.i18n && config.i18n.locales.length > 1 ? [`- **Internationalization**: ${config.i18n.locales.join(", ")}`] : []),
        "",
      ];

      this.emitFile({
        type: "asset",
        fileName: "skill.md",
        source: skillParts.join("\n"),
      });

      // ── robots.txt generation ────────────────────────────────
      // Explicitly allows AI crawlers and points to machine-readable resources
      const robotsLines = [
        "# Tome Documentation Site",
        "# https://tome.dev",
        "",
        "User-agent: *",
        "Allow: /",
        "",
        "# AI Crawlers — explicitly allowed",
        "User-agent: GPTBot",
        "Allow: /",
        "",
        "User-agent: ClaudeBot",
        "Allow: /",
        "",
        "User-agent: Claude-Web",
        "Allow: /",
        "",
        "User-agent: Amazonbot",
        "Allow: /",
        "",
        "User-agent: anthropic-ai",
        "Allow: /",
        "",
        "User-agent: Bytespider",
        "Allow: /",
        "",
        "User-agent: CCBot",
        "Allow: /",
        "",
        "User-agent: cohere-ai",
        "Allow: /",
        "",
        "User-agent: PerplexityBot",
        "Allow: /",
        "",
        "# Machine-readable resources",
        ...(hasBaseUrl ? [`Sitemap: ${siteUrl}/sitemap.xml`] : []),
        "",
        "# AI/LLM Resources",
        `# llms.txt: ${siteUrl}/llms.txt`,
        `# llms-full.txt: ${siteUrl}/llms-full.txt`,
        `# skill.md: ${siteUrl}/skill.md`,
        ...(mcpEnabled ? [`# MCP manifest: ${siteUrl}/mcp.json`] : []),
        "",
      ];

      this.emitFile({
        type: "asset",
        fileName: "robots.txt",
        source: robotsLines.join("\n"),
      });

      // ── search.json — structured search API metadata ─────────
      // Exposes page index as a simple JSON file so agents can
      // programmatically search without loading JavaScript
      const searchIndex = {
        version: 1,
        generator: "tome",
        site: config.name,
        totalPages: visibleRoutes.length,
        searchEndpoint,
        pages: visibleRoutes.map((r) => ({
          id: r.id,
          url: siteUrl + r.urlPath,
          title: r.frontmatter.title,
          description: r.frontmatter.description || "",
          headings: r.page.headings,
          tags: r.frontmatter.tags || [],
          wordCount: r.page.text.split(/\s+/).filter(Boolean).length,
        })),
      };

      this.emitFile({
        type: "asset",
        fileName: "search.json",
        source: JSON.stringify(searchIndex, null, 2),
      });

      // Run buildEnd hook for Tome plugins
      const outputDir = typeof _outputOptions?.dir === 'string' ? _outputOptions.dir : 'dist';
      await runPluginHookAsync(tomePluginsForBuild, 'buildEnd', outputDir);
    },
  };

  // ── MDX PLUGIN (TOM-8) ─────────────────────────────────
  // Dynamically load @mdx-js/rollup so it's optional at startup
  let mdxPlugin: Plugin | null = null;
  try {
    const { default: createMdxPlugin } = _require("@mdx-js/rollup");
    const remarkGfm = _require("remark-gfm").default;
    const remarkFrontmatter = _require("remark-frontmatter").default;
    // Sandbox: recma plugin that blocks dangerous JS patterns in MDX.
    // We wrap the plugin so it reads config lazily at transform time
    // (config is assigned in configResolved, after plugin construction).
    const lazySandbox = () => (tree: any, file: any) => {
      if (!(config as any)?.sandbox?.enabled) return;
      return recmaSandbox({ allowedExpressions: (config as any).sandbox.allowedExpressions ?? [] })(tree, file);
    };
    const recmaPlugins: any[] = [[lazySandbox]];

    // Remark plugin: transform ```mermaid code blocks into JSX placeholder divs
    // so the client-side mermaid renderer in entry.tsx can pick them up.
    // Uses mdxJsxFlowElement (native MDX AST node) — no rehype-raw needed.
    const walkTree = (node: any, fn: (n: any, i: number, parent: any) => void, parent?: any, index?: number) => {
      fn(node, index ?? 0, parent);
      if (node.children) {
        for (let i = 0; i < node.children.length; i++) {
          walkTree(node.children[i], fn, node, i);
        }
      }
    };
    const remarkMermaid = () => (tree: any) => {
      walkTree(tree, (node: any, index: number, parent: any) => {
        if (node.type === "code" && node.lang === "mermaid" && parent && typeof index === "number") {
          const encoded = Buffer.from((node.value || "").trim()).toString("base64");
          parent.children[index] = {
            type: "mdxJsxFlowElement",
            name: "div",
            attributes: [
              { type: "mdxJsxAttribute", name: "className", value: "tome-mermaid" },
              { type: "mdxJsxAttribute", name: "data-mermaid", value: encoded },
            ],
            children: [],
            data: { _mdxExplicitJsx: true },
          };
        }
      });
    };

    // Remark plugin: transform math blocks into JSX for client-side KaTeX rendering.
    // remark-math + rehype-katex are ESM-only so we can't _require() them.
    // Instead, emit placeholder elements that entry.tsx renders with KaTeX CDN.
    const remarkMathToJsx = () => (tree: any) => {
      walkTree(tree, (node: any, index: number, parent: any) => {
        if (!parent || typeof index !== "number") return;
        // Block math: ```math or $$ fenced
        if (node.type === "code" && node.lang === "math") {
          const encoded = Buffer.from((node.value || "").trim()).toString("base64");
          parent.children[index] = {
            type: "mdxJsxFlowElement",
            name: "div",
            attributes: [
              { type: "mdxJsxAttribute", name: "className", value: "tome-math tome-math-block" },
              { type: "mdxJsxAttribute", name: "data-math", value: encoded },
            ],
            children: [],
            data: { _mdxExplicitJsx: true },
          };
        }
      });
    };

    // Build remark/rehype plugin arrays
    const remarkPlugins: any[] = [remarkGfm, [remarkFrontmatter, ["yaml"]], remarkMermaid, remarkMathToJsx];
    const rehypePlugins: any[] = [rehypeSlug];
    if (linkCheck) {
      rehypePlugins.push(() => (tree: Root, file: { path: string }) => {
        linkCheck.pages.set(file.path, collectPageLinks(tree));
      });
    }

    mdxPlugin = createMdxPlugin({
      remarkPlugins,
      rehypePlugins,
      recmaPlugins,
    }) as Plugin;
  } catch {
    // @mdx-js/rollup not available — MDX files will fall back to HTML processing
  }

  return mdxPlugin ? [mdxPlugin, corePlugin] : [corePlugin];
}
