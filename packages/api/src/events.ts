import type { Context } from "hono";
import type { Env } from "./types.js";
import { PLAN_LIMITS } from "./plan-limits.js";
import { isApiHost, resolveHostname } from "./serve.js";
import { isProjectSlug } from "./site-address.js";

type Site = { id: string; slug: string; plan: string };
const maxBytes = 16 * 1024;

function validText(value: unknown, max: number): value is string {
  return typeof value === "string" && value.length <= max && value.trim().length > 0;
}

function parseEvent(body: Record<string, unknown>, origin: string) {
  const { type, url, referrer, query, resultsCount, pageId, rating, comment } = body;
  switch (type) {
    case "pageview": {
      if (url != null && !validText(url, 2048)) return;
      if (referrer != null && referrer !== "" && !validText(referrer, 2048)) return;
      try {
        const page = new URL(url ?? "/", origin);
        if (page.origin !== origin) return;
        const from = referrer ? new URL(referrer) : null;
        if (from && !["http:", "https:"].includes(from.protocol)) return;
        return { type, url: page.pathname, referrer: from && from.origin !== origin ? from.origin : null };
      } catch {
        return;
      }
    }
    case "search":
      if (!validText(query, 512) || typeof resultsCount !== "number"
        || !Number.isSafeInteger(resultsCount) || resultsCount < 0 || resultsCount > 1_000_000) return;
      return { type, query: query.trim(), resultsCount };
    case "feedback":
      if (!validText(pageId, 1024) || (rating !== "up" && rating !== "down")) return;
      if (comment != null && (typeof comment !== "string" || comment.length > 2000)) return;
      return { type, pageId, rating, comment: comment?.trim() || null };
  }
}

async function visitorId(request: Request, secret: string, projectId: string) {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"],
  );
  const message = JSON.stringify([
    "tome.analytics.v1", new Date().toISOString().slice(0, 10), projectId,
    request.headers.get("CF-Connecting-IP"), request.headers.get("User-Agent"),
  ]);
  const digest = await crypto.subtle.sign("HMAC", key, encoder.encode(message));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
}

/** Keep 12 months of events. Uses idx_analytics_created from migration 0001. */
export async function cleanUpEvents(db: D1Database) {
  await db.prepare("DELETE FROM analytics_events WHERE created_at < datetime('now', '-12 months')").run();
}

export async function recordEvent<T extends { Bindings: Env }>(c: Context<T>, hosted?: Site) {
  const request = c.req.raw;
  if (request.method !== "POST") return c.body(null, 405);
  const reader = request.body?.getReader();
  if (!reader) return c.json({ error: "Missing body" }, 400);
  const decoder = new TextDecoder();
  let bytes = 0;
  let text = "";
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    bytes += value.byteLength;
    if (bytes > maxBytes) {
      await reader.cancel();
      return c.json({ error: "Event too large" }, 413);
    }
    text += decoder.decode(value, { stream: true });
  }
  let body;
  try {
    body = JSON.parse(text + decoder.decode());
  } catch {
    return c.json({ error: "Invalid JSON" }, 400);
  }
  if (!body || typeof body !== "object" || !body.type || (!hosted && !validText(body.siteId, 256))) {
    return c.json({ error: "Missing siteId or type" }, 400);
  }

  const db = c.env.TOME_DB;
  const origin = c.req.header("Origin");
  if (!origin || !URL.canParse(origin) || new URL(origin).origin !== origin || !/^https?:/.test(origin)) {
    return c.json({ error: "Invalid origin" }, 403);
  }
  const source = new URL(origin);
  let site = hosted;
  if (site) {
    if (source.host !== c.req.header("host") || source.protocol !== new URL(request.url).protocol) {
      return c.json({ error: "Cross-origin event" }, 403);
    }
  } else {
    // Old scripts post to the API host. Resolve their HTTPS Origin, never their public key.
    if (!isApiHost(c.req.header("host") ?? "")) return c.body(null, 403);
    const slug = await resolveHostname(source.host, db);
    if (source.protocol !== "https:" || !isProjectSlug(slug)) return c.body(null, 403);
    site = await db.prepare(
      `SELECT p.id, p.slug, u.plan FROM projects p
       JOIN users u ON u.id = p.user_id
       JOIN deployments d ON d.id = p.active_deployment_id
       WHERE p.slug = ? AND p.password_required = 0 AND p.sso_enabled = 0
         AND d.analytics_disabled = 0`
    ).bind(slug).first<Site>() ?? undefined;
  }
  if (!site || !PLAN_LIMITS[site.plan]?.analytics) return c.body(null, 403);
  const event = parseEvent(body, origin);
  if (!event) return c.json({ error: "Invalid event" }, 400);

  const visitor = await visitorId(request, c.env.SSO_SESSION_SECRET, site.id);
  // One atomic check and insert, shared across isolates and both endpoints.
  const result = await db.prepare(
    `INSERT INTO analytics_events
       (id, site_id, session_id, type, url, referrer, query, results_count, page_id, rating, comment)
     SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
     FROM projects p JOIN deployments d ON d.id = p.active_deployment_id
     WHERE p.id = ? AND d.analytics_disabled = 0
       AND (SELECT COUNT(*) FROM analytics_events
         WHERE site_id = ? AND session_id = ? AND created_at > datetime('now', '-60 seconds')) < 60`
  ).bind(
    crypto.randomUUID(), site.slug, visitor, event.type, event.url ?? null, event.referrer ?? null,
    event.query ?? null, event.resultsCount ?? null, event.pageId ?? null, event.rating ?? null,
    event.comment ?? null, site.id, site.slug, visitor,
  ).run();
  if (!result.meta.changes) return c.json({ error: "Too many events" }, 429);
  return c.json({ ok: true });
}
