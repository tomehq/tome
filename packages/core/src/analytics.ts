import { createHash } from "node:crypto";

// ── EVENT TYPES ───────────────────────────────────────

export interface PageViewEvent {
  type: "pageview";
  url: string;
  referrer: string;
  timestamp: number;
  sessionId: string;
  siteId: string;
  userAgent: string;
  screenWidth: number;
}

export interface SearchEvent {
  type: "search";
  query: string;
  resultsCount: number;
  timestamp: number;
  sessionId: string;
  siteId: string;
}

export interface FeedbackEvent {
  type: "feedback";
  pageId: string;
  rating: "up" | "down";
  comment?: string;
  timestamp: number;
  sessionId: string;
  siteId: string;
}

export type AnalyticsEvent = PageViewEvent | SearchEvent | FeedbackEvent;

// ── AGGREGATION ───────────────────────────────────────

export interface AnalyticsSummary {
  totalPageViews: number;
  uniqueVisitors: number;
  topPages: Array<{ url: string; views: number }>;
  topReferrers: Array<{ referrer: string; count: number }>;
  topSearchQueries: Array<{ query: string; count: number }>;
  viewsByDay: Array<{ date: string; views: number }>;
  totalSearches: number;
  zeroResultQueries: Array<{ query: string; count: number }>;
  totalFeedback: number;
  feedbackByRating: { up: number; down: number };
}

export { generateAnalyticsScript } from "./analytics-client.js";

// ── AGGREGATION ───────────────────────────────────────

/**
 * Aggregate raw events into a summary.
 */
export function aggregateEvents(events: AnalyticsEvent[]): AnalyticsSummary {
  const pageViews = events.filter(
    (e): e is PageViewEvent => e.type === "pageview",
  );
  const searchEvents = events.filter(
    (e): e is SearchEvent => e.type === "search",
  );
  const feedbackEvents = events.filter(
    (e): e is FeedbackEvent => e.type === "feedback",
  );

  // Total page views
  const totalPageViews = pageViews.length;

  // Unique visitors by sessionId
  const uniqueSessions = new Set(pageViews.map((e) => e.sessionId));
  const uniqueVisitors = uniqueSessions.size;

  // Top pages by view count
  const pageCounts = new Map<string, number>();
  for (const e of pageViews) {
    pageCounts.set(e.url, (pageCounts.get(e.url) || 0) + 1);
  }
  const topPages = Array.from(pageCounts.entries())
    .map(([url, views]) => ({ url, views }))
    .sort((a, b) => b.views - a.views);

  // Top referrers by count
  const referrerCounts = new Map<string, number>();
  for (const e of pageViews) {
    if (e.referrer) {
      referrerCounts.set(
        e.referrer,
        (referrerCounts.get(e.referrer) || 0) + 1,
      );
    }
  }
  const topReferrers = Array.from(referrerCounts.entries())
    .map(([referrer, count]) => ({ referrer, count }))
    .sort((a, b) => b.count - a.count);

  // Top search queries
  const queryCounts = new Map<string, number>();
  for (const e of searchEvents) {
    queryCounts.set(e.query, (queryCounts.get(e.query) || 0) + 1);
  }
  const topSearchQueries = Array.from(queryCounts.entries())
    .map(([query, count]) => ({ query, count }))
    .sort((a, b) => b.count - a.count);

  // Views by day
  const dayCounts = new Map<string, number>();
  for (const e of pageViews) {
    const date = new Date(e.timestamp).toISOString().slice(0, 10);
    dayCounts.set(date, (dayCounts.get(date) || 0) + 1);
  }
  const viewsByDay = Array.from(dayCounts.entries())
    .map(([date, views]) => ({ date, views }))
    .sort((a, b) => a.date.localeCompare(b.date));

  // Zero-result search queries
  const zeroResultCounts = new Map<string, number>();
  for (const e of searchEvents) {
    if (e.resultsCount === 0) {
      zeroResultCounts.set(e.query, (zeroResultCounts.get(e.query) || 0) + 1);
    }
  }
  const zeroResultQueries = Array.from(zeroResultCounts.entries())
    .map(([query, count]) => ({ query, count }))
    .sort((a, b) => b.count - a.count);

  // Feedback aggregation
  const feedbackByRating = { up: 0, down: 0 };
  for (const e of feedbackEvents) {
    if (e.rating === "up") feedbackByRating.up++;
    else if (e.rating === "down") feedbackByRating.down++;
  }

  return {
    totalPageViews,
    uniqueVisitors,
    topPages,
    topReferrers,
    topSearchQueries,
    viewsByDay,
    totalSearches: searchEvents.length,
    zeroResultQueries,
    totalFeedback: feedbackEvents.length,
    feedbackByRating,
  };
}

// ── SESSION ID ────────────────────────────────────────

/**
 * Generate a unique session ID (no cookies - based on daily rotation).
 * Uses a hash of date + user-agent to approximate unique visitors.
 */
export function generateSessionId(date: string, userAgent: string): string {
  const hash = createHash("sha256")
    .update(date + userAgent)
    .digest("hex");
  return hash.slice(0, 16);
}
