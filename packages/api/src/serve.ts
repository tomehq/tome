import { isProjectSlug } from "./site-address.js";

/**
 * Hostname-aware static site serving from R2.
 *
 * Resolves incoming Host headers to project slugs and serves
 * the corresponding files from the TOME_BUCKET R2 bucket.
 */

// ── Host classification ────────────────────────────────────

const API_PATTERNS = [
  /\.workers\.dev$/,
  /^localhost(:\d+)?$/,
  /^127\.0\.0\.1(:\d+)?$/,
  /^api\.tome\.center$/,
];

/** Returns true if the hostname belongs to the API (not a hosted site). */
export function isApiHost(hostname: string): boolean {
  const bare = hostname.replace(/:\d+$/, "");
  return API_PATTERNS.some((p) => p.test(bare));
}

// ── Hostname → slug resolution ─────────────────────────────

/**
 * Resolve a platform label (including any preview suffix) or a verified custom domain.
 *
 * - `{slug}.tome.center` → extract slug from subdomain (no DB hit)
 * - Custom domain       → D1 lookup (domains + projects join)
 * - Returns `null` if no match
 */
export async function resolveHostname(
  hostname: string,
  db: D1Database,
): Promise<string | null> {
  const bare = hostname.replace(/:\d+$/, "");

  // Subdomain extraction for *.tome.center
  if (bare.endsWith(".tome.center")) {
    const sub = bare.slice(0, -(".tome.center".length));
    // Reject multi-level subdomains (e.g. "a.b.tome.center")
    if (!sub || sub.includes(".")) return null;
    return sub;
  }

  // Bare platform domain — no slug
  if (bare === "tome.center") return null;

  // Custom domain — D1 lookup
  const row = await db
    .prepare(
      `SELECT p.slug FROM domains d
       JOIN projects p ON d.project_id = p.id
       WHERE d.domain = ? AND d.verified = 1
       LIMIT 1`,
    )
    .bind(bare)
    .first<{ slug: string }>();

  return isProjectSlug(row?.slug) ? row.slug : null;
}

// ── R2 file serving ────────────────────────────────────────

const CONTENT_TYPES: Record<string, string> = {
  html: "text/html; charset=utf-8",
  css: "text/css; charset=utf-8",
  js: "application/javascript; charset=utf-8",
  mjs: "application/javascript; charset=utf-8",
  json: "application/json; charset=utf-8",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  svg: "image/svg+xml",
  ico: "image/x-icon",
  webp: "image/webp",
  woff: "font/woff",
  woff2: "font/woff2",
  ttf: "font/ttf",
  otf: "font/otf",
  eot: "application/vnd.ms-fontobject",
  pdf: "application/pdf",
  xml: "application/xml",
  txt: "text/plain; charset=utf-8",
  md: "text/markdown; charset=utf-8",
  wasm: "application/wasm",
  avif: "image/avif",
  map: "application/json",
  webmanifest: "application/manifest+json",
};

function guessContentType(path: string): string {
  const ext = path.split(".").pop()?.toLowerCase() ?? "";
  return CONTENT_TYPES[ext] ?? "application/octet-stream";
}

export const PRIVATE_CACHE_CONTROL = "private, no-store";

export function candidates(path: string, fallbacks = ["404.html", "index.html"]) {
  const clean = path.replace(/^\/+|\/+$/g, "") || "index.html";
  return [...new Set([clean, clean + "/index.html", clean + ".html", ...fallbacks])];
}

export interface Snapshot {
  deployment_id: string | null;
  snapshot: number;
  files: string;
  redirects: string | null;
}

function normalizePath(path: string) {
  return path.replace(/\/+$/, "") || "/";
}

// Tome also emits a meta-refresh sibling for each rule. Block that sibling
// too when a rule is unsafe, or the browser could still follow it.
function redirect(rules: string, path: string, origin: string, search: string, headers: Headers) {
  const destinations = new Map<string, { target: string; status: number }>();
  for (const line of rules.split("\n")) {
    const [from, target, status = "301", condition] = line.trim().split(/\s+/);
    if (!from.startsWith("/") || !target || condition || !/^(301|302|303|307|308)$/.test(status)) continue;
    if (from.includes("*") || target.includes("*") || /\/:\w/.test(from) || /[\/=]:\w/.test(target)) continue;
    const source = normalizePath(from);
    if (target.startsWith("/") && !target.startsWith("//") && normalizePath(target) === source) continue;
    for (const path of [source, source === "/" ? "/index.html" : source + ".html"]) {
      // The first matching rule wins, as on other hosts.
      if (!destinations.has(path)) destinations.set(path, { target, status: Number(status) });
    }
  }
  const seen = new Set<string>();
  let current = path;
  const blocked = () => new Response("Invalid redirect", { status: 404, headers });
  while (destinations.has(current)) {
    if (seen.has(current)) return blocked();
    seen.add(current);
    const to = destinations.get(current)!.target;
    if (!/^(?:\/(?!\/)|https?:\/\/)/i.test(to) || /[\\\x00-\x1f]/.test(to)) return blocked();
    let url: URL;
    try { url = new URL(to, origin); } catch { return blocked(); }
    if (url.pathname.startsWith("//")) return blocked();
    if (url.origin !== origin) break;
    current = normalizePath(url.pathname);
  }
  if (!seen.size) return null;
  const { target, status } = destinations.get(path)!;
  const url = new URL(target, origin);
  if (!url.search) url.search = search;
  headers.set("Location", target.startsWith("/") ? url.pathname + url.search + url.hash : url.href);
  return new Response(null, { status, headers });
}

export async function serveFromR2(
  prefix: string,
  path: string,
  bucket: R2Bucket,
  isPrivate = false,
  deployment?: Snapshot,
  origin = "https://localhost",
  search = "",
): Promise<Response> {
  const headers = new Headers();
  if (isPrivate) headers.set("Cache-Control", PRIVATE_CACHE_CONTROL);
  if (path.includes("..")) return new Response("Bad request", { status: 400, headers });
  const files = deployment?.snapshot ? JSON.parse(deployment.files) : null;
  const rules = files && deployment?.redirects;
  if (!isPrivate) headers.set("Cache-Control", "public, max-age=60, s-maxage=600");
  if (rules) {
    const result = redirect(rules, "/" + path.replace(/^\/+|\/+$/g, ""), origin, search, headers);
    if (result) return result;
  }
  // Sites on the old layout keep opening unknown paths in the app.
  const paths = files ? candidates(path) : candidates(path, ["index.html", "404.html"]);
  for (const file of paths) {
    if (files && !Object.hasOwn(files, file)) continue;
    const object = await bucket.get(files ? files[file] : prefix + "/" + file);
    if (!object) continue;
    const fallback = file !== paths[0] && file === "404.html";
    const metadata = object.httpMetadata?.contentType;
    headers.set("Content-Type", metadata && metadata !== "application/octet-stream" ? metadata : guessContentType(file));
    headers.set("ETag", object.etag);
    return new Response(object.body, { status: fallback ? 404 : 200, headers });
  }
  // A site without files can get its first deployment at any moment.
  if (!isPrivate) headers.delete("Cache-Control");
  return new Response("Not found", { status: 404, headers });
}
