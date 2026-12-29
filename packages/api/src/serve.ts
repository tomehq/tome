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
  map: "application/json",
  webmanifest: "application/manifest+json",
};

function guessContentType(path: string): string {
  const ext = path.split(".").pop()?.toLowerCase() ?? "";
  return CONTENT_TYPES[ext] ?? "application/octet-stream";
}

export const PRIVATE_CACHE_CONTROL = "private, no-store";

export async function serveFromR2(
  prefix: string,
  path: string,
  bucket: R2Bucket,
  isPrivate = false,
): Promise<Response> {
  const headers = new Headers();
  if (isPrivate) headers.set("Cache-Control", PRIVATE_CACHE_CONTROL);

  const clean = path.replace(/^\/+/, "") || "index.html";
  if (clean.includes("..")) {
    return new Response("Bad request", { status: 400, headers });
  }

  async function serveFile(file: string, status = 200) {
    const object = await bucket.get(`${prefix}/${file}`);
    if (!object) return null;

    headers.set("Content-Type", object.httpMetadata?.contentType ?? guessContentType(file));
    headers.set("ETag", object.etag);
    if (!isPrivate) headers.set("Cache-Control", "public, max-age=60, s-maxage=600");
    return new Response(object.body, { status, headers });
  }

  const exact = await serveFile(clean);
  if (exact) return exact;

  if (!clean.includes(".")) {
    const directory = await serveFile(`${clean}/index.html`);
    if (directory) return directory;
  }

  if (clean !== "index.html") {
    const root = await serveFile("index.html");
    if (root) return root;
  }

  return await serveFile("404.html", 404) ?? new Response("Not found", { status: 404, headers });
}
