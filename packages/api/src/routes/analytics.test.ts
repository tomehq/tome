import { describe, it, expect, vi, onTestFinished } from "vitest";
import { Hono } from "hono";
import api from "../index.js";
import { createLocalEnv } from "../test-support/local-env.js";
import { analytics } from "./analytics.js";
import type { Env, User } from "../types.js";

// ── Helpers ──────────────────────────────────────────────

function mockDb(opts: { firstResult?: any; allResult?: any[] } = {}) {
  return {
    prepare: vi.fn().mockReturnValue({
      bind: vi.fn().mockReturnValue({
        run: vi.fn().mockResolvedValue({ meta: { changes: 1 } }),
        first: vi.fn().mockResolvedValue(opts.firstResult ?? { count: 0 }),
        all: vi.fn().mockResolvedValue({ results: opts.allResult ?? [] }),
      }),
    }),
  } as unknown as D1Database;
}

function makeApp(db?: D1Database) {
  const app = new Hono<{ Bindings: Env; Variables: { user: User } }>();
  app.use("*", async (c, next) => {
    (c.env as any) = { TOME_DB: db ?? mockDb(), SSO_SESSION_SECRET: "test" };
    c.set("user", { id: "owner" } as User);
    await next();
  });
  app.route("/", analytics);
  return app;
}

// ── POST /event ──────────────────────────────────────────

describe("POST /event", () => {
  it("returns 400 when siteId is missing", async () => {
    const app = makeApp();
    const res = await app.request("/event", {
      method: "POST",
      headers: { Host: "api.tome.center", "Content-Type": "application/json", Origin: "https://site1.tome.center" },
      body: JSON.stringify({ type: "pageview" }),
    });
    expect(res.status).toBe(400);
    const body = await res.json() as Record<string, unknown>;
    expect(body.error).toContain("siteId");
  });

  it("returns 400 when type is missing", async () => {
    const app = makeApp();
    const res = await app.request("/event", {
      method: "POST",
      headers: { Host: "api.tome.center", "Content-Type": "application/json", Origin: "https://site1.tome.center" },
      body: JSON.stringify({ siteId: "site1" }),
    });
    expect(res.status).toBe(400);
  });

  it("inserts event into DB and returns ok", async () => {
    const db = mockDb({ firstResult: { slug: "site1", id: "p", plan: "cloud" } });
    const app = makeApp(db);
    const res = await app.request("/event", {
      method: "POST",
      headers: { Host: "api.tome.center", "Content-Type": "application/json", Origin: "https://site1.tome.center" },
      body: JSON.stringify({
        siteId: "site1",
        type: "pageview",
        url: "/docs/quickstart",
        referrer: "https://google.com",
        sessionId: "sess1",
      }),
    });
    expect(res.status).toBe(200);
    const body = await res.json() as Record<string, unknown>;
    expect(body.ok).toBe(true);
    expect(db.prepare).toHaveBeenCalledWith(
      expect.stringContaining("INSERT INTO analytics_events")
    );
  });

  it("handles optional fields as null", async () => {
    const db = mockDb({ firstResult: { slug: "site1", id: "p", plan: "cloud" } });
    const app = makeApp(db);
    const res = await app.request("/event", {
      method: "POST",
      headers: { Host: "api.tome.center", "Content-Type": "application/json", Origin: "https://site1.tome.center" },
      body: JSON.stringify({ siteId: "site1", type: "pageview" }),
    });
    expect(res.status).toBe(200);
  });
});

// ── GET /summary ─────────────────────────────────────────

describe("GET /summary", () => {
  it("returns the same 404 for a different owner's project and a missing project", async () => {
    const { env, dispose } = await createLocalEnv();
    try {
      const db = env.TOME_DB;
      await db.prepare(`INSERT INTO users (id, email, plan, api_token) VALUES
        ('a', 'a@example.test', 'cloud', 'tome_a'), ('b', 'b@example.test', 'team', 'tome_b')`).run();
      await db.prepare("INSERT INTO projects (id, user_id, slug, name) VALUES ('p', 'a', 'docs', 'Docs')").run();
      await db.prepare(`INSERT INTO analytics_events (id, site_id, type, created_at)
        VALUES ('e', 'docs', 'pageview', datetime('now')),
               ('old', 'docs', 'pageview', datetime('now', '-1 day'))`).run();

      const summary = (token: string, site: string) => api.request(
        "/api/analytics/summary?siteId=" + site,
        { headers: { host: "api.tome.center", authorization: "Bearer " + token } }, env,
      );
      const owner = await summary("tome_a", "docs");
      expect(owner.status).toBe(200);
      expect(await owner.json()).toMatchObject({ totalPageViews: 1 });
      for (const slug of ["docs", "missing"]) {
        const response = await summary("tome_b", slug);
        expect(response.status).toBe(404);
        expect(await response.json()).toEqual({ error: "Project not found" });
      }
    } finally {
      await dispose();
    }
  });

  it("returns 400 when siteId is missing", async () => {
    const app = makeApp();
    const res = await app.request("/summary");
    expect(res.status).toBe(400);
    const body = await res.json() as Record<string, unknown>;
    expect(body.error).toContain("siteId");
  });

  it("returns aggregated summary for valid siteId", async () => {
    const db = mockDb({
      firstResult: { count: 42 },
      allResult: [{ url: "/docs/quickstart", views: 10 }],
    });
    const app = makeApp(db);
    const res = await app.request("/summary?siteId=site1");
    expect(res.status).toBe(200);
    const body = await res.json() as Record<string, unknown>;
    expect(body.totalPageViews).toBe(42);
    expect(body.uniqueVisitors).toBe(42);
    expect(body.topPages).toEqual([{ url: "/docs/quickstart", views: 10 }]);
    expect(body.topReferrers).toEqual([{ url: "/docs/quickstart", views: 10 }]);
    expect(body.topSearchQueries).toEqual([{ url: "/docs/quickstart", views: 10 }]);
    expect(body.viewsByDay).toEqual([{ url: "/docs/quickstart", views: 10 }]);
  });

  it("accepts custom range parameter", async () => {
    const db = mockDb();
    const app = makeApp(db);
    const res = await app.request("/summary?siteId=site1&range=7d");
    expect(res.status).toBe(200);
  });

  it("defaults to 30d range when not specified", async () => {
    const db = mockDb();
    const app = makeApp(db);
    const res = await app.request("/summary?siteId=site1");
    expect(res.status).toBe(200);
    // Verify DB was called (range parsing works)
    expect(db.prepare).toHaveBeenCalled();
  });

  it("returns zeroed summary when no data exists", async () => {
    const db = mockDb({ firstResult: null, allResult: [] });
    const app = makeApp(db);
    const res = await app.request("/summary?siteId=site1");
    expect(res.status).toBe(200);
    const body = await res.json() as Record<string, unknown>;
    expect(body.totalPageViews).toBe(0);
    expect(body.uniqueVisitors).toBe(0);
    expect(body.topPages).toEqual([]);
  });
});

describe("hosted analytics with D1", () => {
  async function setup() {
    const { env, dispose } = await createLocalEnv();
    onTestFinished(dispose);
    const db = env.TOME_DB;
    await db.prepare(`INSERT INTO users (id, email, plan, api_token) VALUES
      ('a', 'a@example.test', 'cloud', 'tome_a'), ('b', 'b@example.test', 'community', 'tome_b')`).run();
    await db.prepare(`INSERT INTO projects (id, user_id, slug, name) VALUES
      ('p', 'a', 'docs', 'Docs'), ('other', 'a', 'other', 'Other'), ('free', 'b', 'free', 'Free')`).run();
    await db.batch([
      db.prepare("INSERT INTO deployments (id, project_id, user_id, status) SELECT 'live-' || id, id, user_id, 'live' FROM projects"),
      db.prepare("UPDATE projects SET active_deployment_id = 'live-' || id"),
    ]);
    await db.prepare("INSERT INTO domains (id, project_id, domain, verified) VALUES ('d','p','docs.example.test',1)").run();

    function send(event: unknown, host = "docs.tome.center", ip = "192.0.2.1", origin = "https://" + host) {
      const path = host === "api.tome.center" ? "/api/analytics/event" : "/_tome/events";
      return api.request("https://" + host + path, {
        method: "POST", headers: { host, origin, "CF-Connecting-IP": ip, "User-Agent": "Same browser" },
        body: JSON.stringify(event),
      }, env);
    }
    async function summary(slug = "docs") {
      const res = await api.request("/api/analytics/summary?siteId=" + slug, {
        headers: { host: "api.tome.center", authorization: "Bearer tome_a" },
      }, env);
      expect(res.status).toBe(200);
      return res.json();
    }
    return { db, send, summary };
  }

  it("counts two addresses, deduplicates a daily visitor across domains and ignores body identifiers", async () => {
    const { db, send, summary } = await setup();
    const view = { type: "pageview", siteId: "other", url: "/intro?secret=yes#part",
      referrer: "https://example.com/private?q=1", sessionId: "forged" };
    expect((await send(view)).status).toBe(200);
    expect((await send({ ...view, sessionId: "another" }, "docs.example.test")).status).toBe(200);
    expect((await send(view, "docs.tome.center", "192.0.2.2")).status).toBe(200);
    expect(await summary()).toMatchObject({
      totalPageViews: 3, uniqueVisitors: 2, topPages: [{ url: "/intro", views: 3 }],
      topReferrers: [{ referrer: "https://example.com", count: 3 }],
    });
    expect(await summary("other")).toMatchObject({ totalPageViews: 0 });
    const rows = (await db.prepare("SELECT * FROM analytics_events").all()).results;
    for (const row of rows) {
      expect(row.session_id).toMatch(/^[0-9a-f]{64}$/);
      expect(row.user_agent).toBeNull();
      expect(JSON.stringify(row)).not.toContain("192.0.2.");
    }
  });

  it("rejects free sites, cross-origin writes, unknown legacy senders and invalid payloads", async () => {
    const { db, send } = await setup();
    const view = { type: "pageview", siteId: "docs" };
    expect((await send(view, "free.tome.center")).status).toBe(403);
    expect((await send(view, "docs.tome.center", undefined, "https://other.tome.center")).status).toBe(403);
    expect((await send(view, "api.tome.center", undefined, "https://unknown.test")).status).toBe(403);
    expect((await send(view, "api.tome.center", undefined, "https://free.tome.center")).status).toBe(403);
    expect((await send({ type: "other" })).status).toBe(400);
    expect((await send({ type: "feedback", rating: "bad", pageId: "abc" })).status).toBe(400);
    expect((await send({ type: "search", query: "x".repeat(513), resultsCount: 0 })).status).toBe(400);
    expect((await send({ ...view, padding: "x".repeat(16384) })).status).toBe(413);
    expect(await db.prepare("SELECT COUNT(*) AS n FROM analytics_events").first()).toEqual({ n: 0 });
  });

  it("returns search counts, misses and feedback, including verified legacy events", async () => {
    const { send, summary } = await setup();
    for (const resultsCount of [2, 0]) {
      expect((await send({ type: "search", query: "install", resultsCount })).status).toBe(200);
    }
    const feedback = { pageId: "guide/install", rating: "down", comment: "Missing a step" };
    expect((await send({ type: "feedback", siteId: "other", ...feedback },
      "api.tome.center", undefined, "https://docs.example.test")).status).toBe(200);
    expect(await summary()).toMatchObject({
      totalSearches: 2, topSearchQueries: [{ query: "install", count: 2 }],
      zeroResultQueries: [{ query: "install", count: 1 }], thumbsDown: 1, thumbsUp: 0,
      feedback: [{ ...feedback, createdAt: expect.stringMatching(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/) }],
    });
    expect(await summary("other")).toMatchObject({ feedback: [] });
  });

  it("expires events across sites after 12 months in the daily job", async () => {
    const { db } = await setup();
    await db.prepare(`INSERT INTO analytics_events (id, site_id, type) VALUES
      ('old','other','search'), ('recent','docs','feedback')`).run();
    await db.prepare(`UPDATE analytics_events SET created_at =
      datetime('now', CASE id WHEN 'old' THEN '-13 months' ELSE '-11 months' END)`).run();
    await api.scheduled({ cron: "0 0 * * *" } as ScheduledController, { TOME_DB: db } as Env, {} as ExecutionContext);
    expect((await db.prepare("SELECT id FROM analytics_events").all()).results)
      .toEqual([{ id: "recent" }]);
  });

  it("finishes expiring events before it reports a failed chat cleanup", async () => {
    const { db } = await setup();
    let expired = false;
    const failing = {
      batch: async () => { throw new Error("chat tables are locked"); },
      prepare: (sql: string) => sql.startsWith("DELETE FROM analytics_events")
        ? { run: async () => { await db.prepare(sql).run(); expired = true; } }
        : db.prepare(sql),
    } as unknown as D1Database;
    await expect(api.scheduled({ cron: "0 0 * * *" } as ScheduledController,
      { TOME_DB: failing } as Env, {} as ExecutionContext)).rejects.toThrow("chat tables are locked");
    expect(expired).toBe(true);
  });

  it("limits all event types together per visitor", async () => {
    const { send, db } = await setup();
    expect((await send({ type: "pageview" })).status).toBe(200);
    await db.prepare(`WITH RECURSIVE seq(n) AS (VALUES(1) UNION ALL SELECT n+1 FROM seq WHERE n<59)
      INSERT INTO analytics_events (id, site_id, type, session_id)
      SELECT n, site_id, type, session_id FROM seq CROSS JOIN analytics_events`).run();
    expect((await send({ type: "search", query: "abc", resultsCount: 1 })).status).toBe(429);
    expect((await send({ type: "pageview" }, "docs.tome.center", "192.0.2.2")).status).toBe(200);
  });
});
