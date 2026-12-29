import { accessSync, readFileSync, statSync } from "fs";
import { join } from "path";
import type { Root, RootContent } from "hast";
import { unified } from "unified";
import remarkMdx from "remark-mdx";
import remarkRehype from "remark-rehype";
import rehypeSlug from "rehype-slug";
import rehypeRaw from "rehype-raw";
import { EXIT, visit } from "unist-util-visit";
import { createMarkdownProcessor, createRemarkParser } from "./markdown.js";
import { versionPrefixFor, type PageRoute } from "./routes.js";
import type { TomeConfig } from "./config.js";

// ── TYPES ────────────────────────────────────────────────
export interface BrokenLink {
  /** Source file where the link was found */
  file: string;
  /** Line number (1-based) */
  line: number;
  /** The link target */
  href: string;
  /** Why this link is broken */
  reason: string;
}

export interface LinkCheckResult {
  /** Total internal links checked */
  totalLinks: number;
  /** Broken links found */
  broken: BrokenLink[];
  /** Whether the check passed (no broken links) */
  ok: boolean;
}

// ── LINK EXTRACTION ──────────────────────────────────────

interface PageLinks {
  links: Array<{ href: string; line: number }>;
  anchors: Set<string>;
}

export interface LinkCheckData {
  /** Absolute source path, shared by a page and its locale fallbacks. */
  pages: Map<string, PageLinks>;
  draftIds: Set<string>;
}

type JsxElement = Extract<RootContent, { type: "mdxJsxFlowElement" | "mdxJsxTextElement" }>;

function staticAttribute(node: JsxElement, name: string) {
  const attr = node.attributes.find(a => a.type === "mdxJsxAttribute" && a.name === name);
  if (attr?.type !== "mdxJsxAttribute" || !attr.value) return;
  if (typeof attr.value === "string") return attr.value;
  // Only inspect literal expressions. Never evaluate user code.
  const statement = attr.value.data?.estree?.body[0];
  if (statement?.type === "ExpressionStatement" && statement.expression.type === "Literal") {
    return statement.expression.value;
  }
}

const rawHtml = unified().use(rehypeRaw);

export function collectPageLinks(tree: Root, lineOffset = 0): PageLinks {
  const links: PageLinks["links"] = [];
  const anchors = new Set<string>();
  let hasRaw = false;
  visit(tree, "raw", () => { hasRaw = true; return EXIT; });
  const parsed = hasRaw ? rawHtml.runSync(tree) : tree;

  visit(parsed, node => {
    let href: unknown;
    let id: unknown;
    if (node.type === "element") {
      ({ href, id } = node.properties);
    } else if (node.type === "mdxJsxFlowElement" || node.type === "mdxJsxTextElement") {
      href = staticAttribute(node, "href");
      id = staticAttribute(node, "id");
    } else return;

    if (typeof id === "string") anchors.add(id);
    if (typeof href !== "string") return;
    const target = href.trim();
    if (!target || /^(?:#|\/\/|[a-z][\w+.-]*:)/i.test(target)) return;
    links.push({ href: target, line: (node.position?.start.line ?? 1) + lineOffset });
  });
  return { links, anchors };
}

// Standalone checks and sites with no page imports have no Rollup tree.
const mdxParser = createRemarkParser()
  .use(remarkMdx)
  .use(remarkRehype, {
    passThrough: ["mdxJsxFlowElement", "mdxJsxTextElement", "mdxFlowExpression", "mdxTextExpression", "mdxjsEsm"],
  })
  .use(rehypeSlug);

function parsePage(source: string, isMdx = false) {
  const parser = isMdx ? mdxParser : createMarkdownProcessor();
  return collectPageLinks(parser.runSync(parser.parse(source)));
}

export function extractInternalLinks(source: string) {
  return parsePage(source).links;
}

// ── NAVIGATION LINK EXTRACTION ───────────────────────────

/**
 * Extract all page IDs referenced in navigation config.
 */
function extractNavigationPageIds(
  navigation: TomeConfig["navigation"]
): string[] {
  const ids: string[] = [];

  function walk(pages: Array<string | { group: string; pages: Array<unknown> }>) {
    for (const entry of pages) {
      if (typeof entry === "string") {
        ids.push(entry);
      } else if (entry && typeof entry === "object" && "pages" in entry) {
        walk(entry.pages as Array<string | { group: string; pages: Array<unknown> }>);
      }
    }
  }

  for (const group of navigation) {
    walk(group.pages);
  }

  return ids;
}

// ── LINK RESOLUTION ──────────────────────────────────────

function decode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

// Like the theme, resolve links from the site root and prefer IDs over URL paths.
function resolveLink(href: string, basePath = "") {
  const url = new URL(href, "https://tome.invalid/");
  const base = basePath.replace(/\/+$/, "");
  const path = url.pathname === base || url.pathname.startsWith(base + "/")
    ? url.pathname.slice(base.length)
    : url.pathname;
  const file = decode(path).replace(/^\//, "");
  const pageId = file.replace(/\/+$/, "")
    .replace(/\/index\.html$/, "")
    .replace(/\.(?:html|mdx?)$/, "") || "index";
  return { pageId, file, anchor: decode(url.hash.slice(1)) };
}

function isStaticFile(file: string, outDir?: string) {
  if (!outDir) return /\.(?:png|jpe?g|gif|webp|svg|ico|avif|pdf|zip|mp4|mp3)$/i.test(file);
  if (file.includes("\0") || file.split(/[\\/]/).includes("..")) return false;
  return statSync(join(outDir, file), { throwIfNoEntry: false })?.isFile() ?? false;
}

/** Check page links and navigation. Pass the build directory to verify static files. */
export function checkLinks(
  routes: PageRoute[],
  config: TomeConfig,
  outDir?: string,
  build?: LinkCheckData,
): LinkCheckResult {
  const broken: BrokenLink[] = [];
  let totalLinks = 0;
  const byId = new Map(routes.map(route => [route.id, route]));
  const byPath = new Map(routes.map(route => [route.urlPath.replace(/\/+$/, ""), route]));
  const pages = new Map<string, PageLinks>();
  for (const route of routes) {
    if (route.filePath === "__api-reference__") continue;
    const rendered = build?.pages.get(route.absolutePath);
    // A buildEnd hook may have removed a source after rendering.
    if (rendered) accessSync(route.absolutePath);
    pages.set(route.id, rendered ?? parsePage(readFileSync(route.absolutePath, "utf-8"), route.isMdx));
  }

  for (const [id, page] of pages) {
    const source = byId.get(id)!;
    const file = source.filePath;
    const prefix = source.isMdx ? "" : versionPrefixFor(source, config);
    for (const link of page.links) {
      totalLinks++;
      const target = resolveLink(link.href.replace(/^\.\//, prefix), config.basePath);
      const route = byId.get(target.pageId) ?? byPath.get("/" + target.pageId);
      if (!route) {
        if (isStaticFile(target.file, outDir)) continue;
        broken.push({ file, ...link, reason: `Page "${target.pageId}" does not exist` });
        continue;
      }

      const destination = pages.get(route.id);
      if (target.anchor && destination && !destination.anchors.has(target.anchor)) {
        broken.push({
          file, ...link,
          reason: `Anchor "#${target.anchor}" not found on page "${target.pageId}"`,
        });
      }
    }
  }

  // Check navigation config references
  if (config.navigation.length > 0) {
    const navPageIds = extractNavigationPageIds(config.navigation);
    for (const navId of navPageIds) {
      if (build?.draftIds.has(navId)) continue;
      totalLinks++;
      if (!byId.has(navId)) {
        broken.push({
          file: "tome.config.js",
          line: 0,
          href: navId,
          reason: `Navigation references page "${navId}" which does not exist`,
        });
      }
    }
  }

  return {
    totalLinks,
    broken,
    ok: broken.length === 0,
  };
}

/**
 * Format broken link check results for console output.
 */
export function formatLinkCheckResults(result: LinkCheckResult): string {
  if (result.ok) {
    return `✓ ${result.totalLinks} internal links checked — all valid`;
  }

  const lines: string[] = [
    `✗ ${result.broken.length} broken link${result.broken.length === 1 ? "" : "s"} found (${result.totalLinks} total checked):`,
    "",
  ];

  for (const link of result.broken) {
    const location = link.line > 0 ? `${link.file}:${link.line}` : link.file;
    lines.push(`  ${location}`);
    lines.push(`    → ${link.href}`);
    lines.push(`    ${link.reason}`);
    lines.push("");
  }

  return lines.join("\n");
}
