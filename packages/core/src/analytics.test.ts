import { runInNewContext } from "node:vm";
import { providerScript } from "./analytics-client.js";
import { describe, it, expect } from "vitest";
import {
  generateAnalyticsScript,
  generateSessionId,
  aggregateEvents,
  type PageViewEvent,
  type SearchEvent,
  type FeedbackEvent,
  type AnalyticsEvent,
} from "./analytics.js";

// ── generateAnalyticsScript ──────────────────────────

describe("generateAnalyticsScript", () => {
  it("returns a string containing the endpoint URL", () => {
    const script = generateAnalyticsScript({
      endpoint: "https://example.com/_analytics",
      siteId: "site-123",
    });
    expect(script).toContain("https://example.com/_analytics");
  });

  it("returns script that is less than 1KB", () => {
    const script = generateAnalyticsScript({
      endpoint: "https://example.com/_analytics",
      siteId: "site-123",
    });
    const sizeInBytes = Buffer.byteLength(script, "utf-8");
    expect(sizeInBytes).toBeLessThan(1024);
  });

  it("includes event listener for page load", () => {
    const script = generateAnalyticsScript({
      endpoint: "https://example.com/_analytics",
      siteId: "site-123",
    });
    expect(script).toContain("addEventListener");
    expect(script).toContain("load");
  });
});

// ── generateSessionId ────────────────────────────────

describe("generateSessionId", () => {
  it("returns consistent hash for same inputs", () => {
    const id1 = generateSessionId("2025-01-15", "Mozilla/5.0");
    const id2 = generateSessionId("2025-01-15", "Mozilla/5.0");
    expect(id1).toBe(id2);
  });

  it("returns different hash for different dates", () => {
    const id1 = generateSessionId("2025-01-15", "Mozilla/5.0");
    const id2 = generateSessionId("2025-01-16", "Mozilla/5.0");
    expect(id1).not.toBe(id2);
  });

  it("returns different hash for different user agents", () => {
    const id1 = generateSessionId("2025-01-15", "Mozilla/5.0");
    const id2 = generateSessionId("2025-01-15", "Chrome/120");
    expect(id1).not.toBe(id2);
  });
});

// ── aggregateEvents ──────────────────────────────────

describe("aggregateEvents", () => {
  const makePageView = (
    overrides: Partial<PageViewEvent> = {},
  ): PageViewEvent => ({
    type: "pageview",
    url: "/docs/intro",
    referrer: "https://google.com",
    timestamp: Date.parse("2025-01-15T10:00:00Z"),
    sessionId: "session-1",
    siteId: "site-123",
    userAgent: "Mozilla/5.0",
    screenWidth: 1920,
    ...overrides,
  });

  const makeSearchEvent = (
    overrides: Partial<SearchEvent> = {},
  ): SearchEvent => ({
    type: "search",
    query: "getting started",
    resultsCount: 5,
    timestamp: Date.parse("2025-01-15T10:00:00Z"),
    sessionId: "session-1",
    siteId: "site-123",
    ...overrides,
  });

  it("counts total page views correctly", () => {
    const events: AnalyticsEvent[] = [
      makePageView(),
      makePageView({ url: "/docs/api" }),
      makePageView({ url: "/docs/guide" }),
    ];

    const summary = aggregateEvents(events);
    expect(summary.totalPageViews).toBe(3);
  });

  it("counts unique visitors by sessionId", () => {
    const events: AnalyticsEvent[] = [
      makePageView({ sessionId: "a" }),
      makePageView({ sessionId: "a", url: "/page2" }),
      makePageView({ sessionId: "b" }),
      makePageView({ sessionId: "c" }),
    ];

    const summary = aggregateEvents(events);
    expect(summary.uniqueVisitors).toBe(3);
  });

  it("ranks top pages by view count", () => {
    const events: AnalyticsEvent[] = [
      makePageView({ url: "/docs/intro" }),
      makePageView({ url: "/docs/intro" }),
      makePageView({ url: "/docs/intro" }),
      makePageView({ url: "/docs/api" }),
      makePageView({ url: "/docs/api" }),
      makePageView({ url: "/docs/guide" }),
    ];

    const summary = aggregateEvents(events);
    expect(summary.topPages[0]).toEqual({ url: "/docs/intro", views: 3 });
    expect(summary.topPages[1]).toEqual({ url: "/docs/api", views: 2 });
    expect(summary.topPages[2]).toEqual({ url: "/docs/guide", views: 1 });
  });

  it("ranks top referrers by count", () => {
    const events: AnalyticsEvent[] = [
      makePageView({ referrer: "https://google.com" }),
      makePageView({ referrer: "https://google.com" }),
      makePageView({ referrer: "https://google.com" }),
      makePageView({ referrer: "https://twitter.com" }),
      makePageView({ referrer: "https://twitter.com" }),
      makePageView({ referrer: "https://github.com" }),
    ];

    const summary = aggregateEvents(events);
    expect(summary.topReferrers[0]).toEqual({
      referrer: "https://google.com",
      count: 3,
    });
    expect(summary.topReferrers[1]).toEqual({
      referrer: "https://twitter.com",
      count: 2,
    });
    expect(summary.topReferrers[2]).toEqual({
      referrer: "https://github.com",
      count: 1,
    });
  });

  it("aggregates search events into top queries", () => {
    const events: AnalyticsEvent[] = [
      makeSearchEvent({ query: "api reference" }),
      makeSearchEvent({ query: "api reference" }),
      makeSearchEvent({ query: "api reference" }),
      makeSearchEvent({ query: "getting started" }),
      makeSearchEvent({ query: "getting started" }),
      makeSearchEvent({ query: "deploy" }),
    ];

    const summary = aggregateEvents(events);
    expect(summary.topSearchQueries[0]).toEqual({
      query: "api reference",
      count: 3,
    });
    expect(summary.topSearchQueries[1]).toEqual({
      query: "getting started",
      count: 2,
    });
    expect(summary.topSearchQueries[2]).toEqual({
      query: "deploy",
      count: 1,
    });
  });

  it("groups views by day", () => {
    const events: AnalyticsEvent[] = [
      makePageView({ timestamp: Date.parse("2025-01-15T10:00:00Z") }),
      makePageView({ timestamp: Date.parse("2025-01-15T14:00:00Z") }),
      makePageView({ timestamp: Date.parse("2025-01-16T09:00:00Z") }),
    ];

    const summary = aggregateEvents(events);
    expect(summary.viewsByDay).toEqual([
      { date: "2025-01-15", views: 2 },
      { date: "2025-01-16", views: 1 },
    ]);
  });

  it("handles empty events array", () => {
    const summary = aggregateEvents([]);
    expect(summary.totalPageViews).toBe(0);
    expect(summary.uniqueVisitors).toBe(0);
    expect(summary.topPages).toEqual([]);
    expect(summary.topReferrers).toEqual([]);
    expect(summary.topSearchQueries).toEqual([]);
    expect(summary.viewsByDay).toEqual([]);
    expect(summary.totalSearches).toBe(0);
    expect(summary.zeroResultQueries).toEqual([]);
    expect(summary.totalFeedback).toBe(0);
    expect(summary.feedbackByRating).toEqual({ up: 0, down: 0 });
  });
});

// ── Search analytics ──────────────────────────────────

describe("search analytics", () => {
  it("script includes trackSearch method", () => {
    const script = generateAnalyticsScript({
      endpoint: "https://example.com/_analytics",
      siteId: "site-123",
    });
    expect(script).toContain("trackSearch");
    expect(script).toContain("__tome");
  });

  it("script includes trackFeedback method", () => {
    const script = generateAnalyticsScript({
      endpoint: "https://example.com/_analytics",
      siteId: "site-123",
    });
    expect(script).toContain("trackFeedback");
  });

  it("counts total searches", () => {
    const events: AnalyticsEvent[] = [
      { type: "search", query: "install", resultsCount: 3, timestamp: 1, sessionId: "s1", siteId: "x" },
      { type: "search", query: "deploy", resultsCount: 0, timestamp: 2, sessionId: "s1", siteId: "x" },
      { type: "search", query: "install", resultsCount: 3, timestamp: 3, sessionId: "s2", siteId: "x" },
    ];
    const summary = aggregateEvents(events);
    expect(summary.totalSearches).toBe(3);
  });

  it("computes zero-result queries", () => {
    const events: AnalyticsEvent[] = [
      { type: "search", query: "install", resultsCount: 3, timestamp: 1, sessionId: "s1", siteId: "x" },
      { type: "search", query: "nonexistent", resultsCount: 0, timestamp: 2, sessionId: "s1", siteId: "x" },
      { type: "search", query: "nonexistent", resultsCount: 0, timestamp: 3, sessionId: "s2", siteId: "x" },
      { type: "search", query: "missing", resultsCount: 0, timestamp: 4, sessionId: "s1", siteId: "x" },
    ];
    const summary = aggregateEvents(events);
    expect(summary.zeroResultQueries).toEqual([
      { query: "nonexistent", count: 2 },
      { query: "missing", count: 1 },
    ]);
  });
});

// ── Feedback analytics ────────────────────────────────

describe("feedback analytics", () => {
  it("counts total feedback events", () => {
    const events: AnalyticsEvent[] = [
      { type: "feedback", pageId: "intro", rating: "up", timestamp: 1, sessionId: "s1", siteId: "x" },
      { type: "feedback", pageId: "api", rating: "down", comment: "confusing", timestamp: 2, sessionId: "s1", siteId: "x" },
    ];
    const summary = aggregateEvents(events);
    expect(summary.totalFeedback).toBe(2);
  });

  it("aggregates feedback by rating", () => {
    const events: AnalyticsEvent[] = [
      { type: "feedback", pageId: "intro", rating: "up", timestamp: 1, sessionId: "s1", siteId: "x" },
      { type: "feedback", pageId: "api", rating: "down", timestamp: 2, sessionId: "s1", siteId: "x" },
      { type: "feedback", pageId: "guide", rating: "up", timestamp: 3, sessionId: "s2", siteId: "x" },
    ];
    const summary = aggregateEvents(events);
    expect(summary.feedbackByRating).toEqual({ up: 2, down: 1 });
  });
});

describe("client navigation", () => {
  it.each(["custom", "posthog"])("counts the initial path, pushes and returns exactly once with %s", provider => {
    const tag = providerScript({ provider, key: "project" });
    const script = tag.slice(tag.indexOf(">") + 1, tag.indexOf("</script>"));
    const location = { pathname: "/first", get href() { return "https://docs.test" + this.pathname; } };
    const events: string[] = [];
    const handlers: Record<string, () => void> = {};
    const history = { pushState(_: null, __: string, url: string) { location.pathname = url.split("#")[0]; } };
    const window = { posthog: [] as [string, string, { $current_url: string }][] };
    runInNewContext(script, {
      document: { referrer: "" }, window, history, location,
      addEventListener(name: string, callback: () => void) { handlers[name] = callback; },
      navigator: { sendBeacon(_: string, body: string) { events.push(JSON.parse(body).url); return true; } },
    });
    location.pathname = "/first/";
    handlers.load();
    history.pushState(null, "", "/first#section");
    history.pushState(null, "", "/next");
    handlers.popstate();
    location.pathname = "/first";
    handlers.popstate();
    if (provider === "posthog") {
      for (const [command, name, properties] of window.posthog) {
        expect([command, name]).toEqual(["capture", "$pageview"]);
        events.push(new URL(properties.$current_url).pathname);
      }
    }
    expect(events).toEqual(["/first", "/next", "/first"]);
  });
});
