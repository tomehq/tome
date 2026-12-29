/**
 * Pure routing utilities for History API navigation.
 * Extracted from entry.tsx so they can be unit-tested independently.
 */

export interface MinimalRoute {
  id: string;
  urlPath: string;
  filePath?: string;
  locale?: string;
  version?: string;
  frontmatter?: { hidden?: boolean; draft?: boolean };
}

export interface NavigationOptions {
  search?: string;
  hash?: string;
}

export function isSiteRoot(pathname: string, basePath: string): boolean {
  return pathname.replace(/\/+$/, "") === basePath.replace(/\/$/, "");
}

export function siteRelativePath(pathname: string, basePath: string): string | null {
  const base = basePath.replace(/\/$/, "");
  if (pathname === base || pathname.startsWith(base + "/")) return pathname.slice(base.length);
  return null;
}

function pathToId(pathname: string, basePath: string): string {
  let path = siteRelativePath(pathname, basePath) ?? pathname;
  try {
    path = decodeURIComponent(path);
  } catch {
    // Keep the original path when a page name contains a malformed escape.
  }
  return path.replace(/\/+$/, "")
    .replace(/\/index\.html$/, "")
    .replace(/\.(?:html|mdx?)$/, "")
    .replace(/^\//, "") || "index";
}

export function parseInternalHref(href: string, basePath: string, routes: MinimalRoute[] = []) {
  let url: URL;
  try {
    url = new URL(href, "https://tome.invalid/");
  } catch {
    return { id: "index", search: "", hash: "" };
  }
  const id = pathToId(url.pathname, basePath);
  return { id: matchRoute(id, routes) ?? id, search: url.search, hash: url.hash };
}

export function pathnameToPageId(
  pathname: string,
  basePath: string,
  routes: MinimalRoute[],
): string | null {
  return matchRoute(pathToId(pathname, basePath), routes);
}

export function matchRoute(id: string, routes: MinimalRoute[]): string | null {
  // Match by ID first (most common: urlPath matches ID)
  const routeById = routes.find((r) => r.id === id);
  if (routeById) return id;
  // Match by urlPath (for synthetic routes where ID differs from URL, e.g. api-reference at /events-api)
  const urlPath = "/" + id;
  const urlPathWithSlash = urlPath + "/";
  const routeByUrl = routes.find((r) => r.urlPath === urlPath || r.urlPath === urlPathWithSlash);
  return routeByUrl ? routeByUrl.id : null;
}

/**
 * Get the full URL path for a page ID (basePath + urlPath).
 */
export function pageIdToPath(
  id: string,
  basePath: string,
  routes: MinimalRoute[],
): string {
  const route = routes.find((r) => r.id === id);
  if (route) return basePath + route.urlPath;
  return basePath + "/" + id;
}

/** Match the published URL because version and locale start pages have different IDs. */
export function switchPageId(
  routes: MinimalRoute[] | undefined,
  currentPath: string,
  from: string,
  to: string,
  { version, locale }: { version?: string; locale?: string } = {},
): string {
  const suffix = currentPath === from ? "" : currentPath.startsWith(from + "/")
    ? currentPath.slice(from.length) : currentPath;
  const target = to + (suffix === "/" ? "" : suffix) || "/";
  if (!routes) return target.slice(1) || "index";

  const visible = routes.filter(r => !r.frontmatter?.draft && !r.frontmatter?.hidden &&
    (!version || r.version === version) && (!locale || r.locale === locale));
  const available = (url: string) => visible.find(r => r.urlPath === url);
  const page = available(target);
  // A fallback route points at another language's source file.
  if (page && (!page.locale || !page.filePath || page.filePath.startsWith(page.locale + "/"))) {
    return page.id;
  }
  return (available(to || "/") ?? page ?? visible[0])?.id ?? "index";
}
