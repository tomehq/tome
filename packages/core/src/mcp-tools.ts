import { searchChatIndex, type ChatSection, type ChatSearchOptions } from "./chat.js";

export interface McpPage {
  url: string;
  title: string;
  description: string;
  headings: string[];
  tags: string[];
  content?: string;
  version?: string;
  locale?: string;
  fallback?: boolean;
  offsets?: [start: number, end: number, anchor: string][];
}

export interface McpManifest {
  name: string;
  version: string;
  origin?: string;
  currentVersion?: string;
  defaultLocale?: string;
  pages: McpPage[];
}

function pagePath(input: string, origin?: string) {
  try {
    const base = origin || "https://local.invalid";
    const url = new URL(input, base);
    if (url.origin !== base || url.username || url.password) return null;
    return decodeURI(url.pathname).replace(/\/+$/, "").replace(/\.md$/, "") || "/";
  } catch {
    return null;
  }
}

export function getPage(pages: McpPage[], url: string, origin?: string): McpPage | null {
  const path = pagePath(url, origin);
  if (!path) return null;
  return pages.find(page => pagePath(page.url, origin) === path) ?? null;
}

export function listPages(pages: McpPage[]) {
  return pages.map(({ url, title, description, tags, version, locale }) =>
    ({ url, title, description, tags, version, locale }));
}

function sections(page: McpPage): ChatSection[] {
  const { title, url, version, locale, description, headings, tags, content = "" } = page;
  const result: ChatSection[] = [];
  function add(heading: string, anchor: string, text: string) {
    // Bound individual passages so a long page can't exceed the search budget.
    for (let i = 0; i < text.length || i === 0; i += 2000) {
      result.push({ title, heading, version, locale, url: anchor ? url + "#" + anchor : url,
        text: text.slice(i, i + 2000).trim() });
    }
  }
  const metadata = [description, ...tags].filter(Boolean);
  // Older manifests and metadata-only builds have no section boundaries.
  if (!page.offsets) {
    add("", "", [...metadata, ...headings, content].join("\n"));
    return result;
  }
  const intro = content.slice(0, page.offsets[0]?.[0]).trim();
  if (intro || metadata.length || !page.offsets.length) add("", "", [...metadata, intro].join("\n"));
  for (const [i, [start, end, anchor]] of page.offsets.entries()) {
    const heading = content.slice(start, end).replace(/^#+\s*|\n[-=]+$/g, "").trim();
    add(heading, anchor, content.slice(end, page.offsets[i + 1]?.[0]).trim());
  }
  return result;
}

export function searchPages(pages: McpPage[], query: string, options: ChatSearchOptions = {}) {
  const scope = pages.filter(p => !p.fallback && p.version === options.version && p.locale === options.locale);
  const index = { sections: scope.flatMap(sections) };
  const matches = searchChatIndex(index, query, options);
  const seen = new Set<string>();
  return matches.filter(({ url }) => {
    if (seen.has(url)) return false;
    seen.add(url);
    return true;
  }).slice(0, 8).map(section => ({ ...section, text: section.text.slice(0, 480) }));
}

export const tools = [
  {
    name: "search_docs",
    description: "Search documentation sections. Defaults to the current version and default language.",
    inputSchema: {
      type: "object" as const, required: ["query"],
      properties: { query: { type: "string", maxLength: 512 }, version: { type: "string" }, locale: { type: "string" } },
    },
  },
  {
    name: "get_page",
    description: "Read a documentation page by URL or path. Includes Markdown when available.",
    inputSchema: { type: "object" as const, required: ["url"], properties: { url: { type: "string" } } },
  },
  {
    name: "list_pages",
    description: "List up to 50 pages. Increase offset by the number returned to continue.",
    inputSchema: { type: "object" as const, properties: { offset: { type: "integer", minimum: 0 } } },
  },
].map(tool => ({ ...tool, annotations: { readOnlyHint: true, openWorldHint: false } }));

function failure(text: string) {
  return { isError: true, content: [{ type: "text" as const, text }] };
}

function data(value: unknown) {
  return { content: [{ type: "text" as const, text: JSON.stringify(value) }] };
}

export function callTool(manifest: McpManifest, name: string, args: Record<string, unknown> = {}) {
  const { origin = "", pages } = manifest;
  switch (name) {
    case "search_docs": {
      const { query, version = manifest.currentVersion, locale = manifest.defaultLocale } = args;
      if (typeof query !== "string" || !query.trim() || query.length > 512 ||
          (version !== undefined && typeof version !== "string") ||
          (locale !== undefined && typeof locale !== "string")) return failure("Invalid search parameters");
      return data(searchPages(pages, query, { version, locale })
        .map(hit => ({ ...hit, url: origin + hit.url })));
    }
    case "get_page": {
      if (typeof args.url !== "string" || !args.url.trim()) return failure("Missing page URL");
      const page = getPage(pages, args.url, origin);
      if (!page) return failure("Page not found");
      const { url, title, description, headings, tags, content, version, locale } = page;
      return data({ url: origin + url, title, description, headings, tags, content, version, locale });
    }
    case "list_pages": {
      const { offset = 0 } = args;
      if (typeof offset !== "number" || !Number.isSafeInteger(offset) || offset < 0) return failure("Invalid offset");
      return data(listPages(pages.slice(offset, offset + 50)).map(page => ({ ...page, url: origin + page.url })));
    }
    default: return failure("Unknown tool");
  }
}
