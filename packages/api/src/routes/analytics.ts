import type { AnalyticsSummary } from "../analytics-summary.js";
import { Hono } from "hono";
import { recordEvent } from "../events.js";
import type { Env, User } from "../types.js";

const analytics = new Hono<{ Bindings: Env; Variables: { user: User } }>();

analytics.post("/event", c => recordEvent(c));

// ── GET /summary — return aggregated summary (auth required) ──
analytics.get("/summary", async (c) => {
  const siteId = c.req.query("siteId");
  const range = c.req.query("range") ?? "30d";

  if (!siteId) {
    return c.json({ error: "Missing siteId query parameter" }, 400);
  }

  // Events use slugs, which can be reused after a project is deleted.
  const days = Math.max(1, Math.min(parseInt(range) || 30, 365));
  const project = await c.env.TOME_DB.prepare(
    "SELECT MAX(created_at, datetime('now', ?)) AS cutoff FROM projects WHERE slug = ? AND user_id = ?"
  ).bind(`${-days} days`, siteId, c.get("user").id).first<{ cutoff: string }>();
  if (!project) {
    return c.json({ error: "Project not found" }, 404);
  }
  const { cutoff } = project;

  // Total page views
  const pvCount = await c.env.TOME_DB.prepare(
    "SELECT COUNT(*) as count FROM analytics_events WHERE site_id = ? AND type = 'pageview' AND created_at >= ?"
  )
    .bind(siteId, cutoff)
    .first<{ count: number }>();

  // Unique visitors (by session_id)
  const uvCount = await c.env.TOME_DB.prepare(
    "SELECT COUNT(DISTINCT session_id) as count FROM analytics_events WHERE site_id = ? AND type = 'pageview' AND created_at >= ?"
  )
    .bind(siteId, cutoff)
    .first<{ count: number }>();

  // Top pages
  const { results: topPages } = await c.env.TOME_DB.prepare(
    "SELECT COALESCE(url, '/') AS url, COUNT(*) as views FROM analytics_events WHERE site_id = ? AND type = 'pageview' AND created_at >= ? GROUP BY COALESCE(url, '/') ORDER BY views DESC LIMIT 10"
  )
    .bind(siteId, cutoff)
    .all<AnalyticsSummary["topPages"][number]>();

  // Top referrers
  const { results: topReferrers } = await c.env.TOME_DB.prepare(
    "SELECT referrer, COUNT(*) as count FROM analytics_events WHERE site_id = ? AND type = 'pageview' AND referrer IS NOT NULL AND referrer != '' AND created_at >= ? GROUP BY referrer ORDER BY count DESC LIMIT 10"
  )
    .bind(siteId, cutoff)
    .all<AnalyticsSummary["topReferrers"][number]>();

  // Top search queries
  const { results: topSearchQueries } = await c.env.TOME_DB.prepare(
    "SELECT query, COUNT(*) as count FROM analytics_events WHERE site_id = ? AND type = 'search' AND query IS NOT NULL AND created_at >= ? GROUP BY query ORDER BY count DESC LIMIT 10"
  )
    .bind(siteId, cutoff)
    .all<AnalyticsSummary["topSearchQueries"][number]>();

  const searchCount = await c.env.TOME_DB.prepare(
    "SELECT COUNT(*) AS count FROM analytics_events WHERE site_id = ? AND type = 'search' AND query IS NOT NULL AND created_at >= ?"
  ).bind(siteId, cutoff).first<{ count: number }>();

  const { results: zeroResultQueries } = await c.env.TOME_DB.prepare(
    `SELECT query, COUNT(*) AS count FROM analytics_events
     WHERE site_id = ? AND type = 'search' AND results_count = 0 AND query IS NOT NULL AND created_at >= ?
     GROUP BY query ORDER BY count DESC, query LIMIT 10`
  ).bind(siteId, cutoff).all<AnalyticsSummary["zeroResultQueries"][number]>();

  const ratings = await c.env.TOME_DB.prepare(
    `SELECT COUNT(*) FILTER (WHERE rating = 'up') AS thumbsUp,
            COUNT(*) FILTER (WHERE rating = 'down') AS thumbsDown
     FROM analytics_events WHERE site_id = ? AND type = 'feedback' AND created_at >= ?`
  ).bind(siteId, cutoff).first<{ thumbsUp: number; thumbsDown: number }>();

  const { results: feedback } = await c.env.TOME_DB.prepare(
    `SELECT id, page_id AS pageId, rating, comment, strftime('%Y-%m-%dT%H:%M:%SZ', created_at) AS createdAt
     FROM analytics_events
     WHERE site_id = ? AND type = 'feedback' AND rating IS NOT NULL AND created_at >= ?
     ORDER BY created_at DESC, rowid DESC LIMIT 50`
  ).bind(siteId, cutoff).all<AnalyticsSummary["feedback"][number]>();

  // Views by day
  const { results: viewsByDay } = await c.env.TOME_DB.prepare(
    "SELECT DATE(created_at) as date, COUNT(*) as views FROM analytics_events WHERE site_id = ? AND type = 'pageview' AND created_at >= ? GROUP BY DATE(created_at) ORDER BY date ASC"
  )
    .bind(siteId, cutoff)
    .all<AnalyticsSummary["viewsByDay"][number]>();

  return c.json({
    totalPageViews: pvCount?.count ?? 0,
    uniqueVisitors: uvCount?.count ?? 0,
    topPages: topPages ?? [],
    topReferrers: topReferrers ?? [],
    topSearchQueries: topSearchQueries ?? [],
    totalSearches: searchCount?.count ?? 0,
    zeroResultQueries,
    thumbsUp: ratings?.thumbsUp ?? 0,
    thumbsDown: ratings?.thumbsDown ?? 0,
    feedback,
    viewsByDay: viewsByDay ?? [],
  } satisfies AnalyticsSummary);
});

export { analytics };
