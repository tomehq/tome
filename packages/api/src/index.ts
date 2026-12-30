import { docsUpdates } from "./routes/docs-updates.js";
import { processDocsUpdates } from "./docs-updates/queue.js";
import { Hono } from "hono";
import { cors } from "hono/cors";
import type { Env } from "./types.js";
import { auth } from "./middleware/auth.js";
import { requirePlan } from "./middleware/plan-gate.js";
import { rateLimit } from "./middleware/rate-limit.js";
import { deploy } from "./routes/deploy.js";
import { domains } from "./routes/domains.js";
import { billing } from "./routes/billing.js";
import { webhooks } from "./routes/webhooks.js";
import { cleanUpEvents, recordEvent } from "./events.js";
import { PLAN_LIMITS } from "./plan-limits.js";
import { generateAnalyticsScript } from "@tomehq/core/analytics-client";
import { analytics } from "./routes/analytics.js";
import { chat } from "./routes/chat.js";
import { addMcpAddress, hostedMcp, isMcpRequest } from "./mcp.js";
import { cleanUpChat, hostedChat } from "./chat.js";
import { authRoutes } from "./routes/auth.js";
import { parseSiteLabel, sitePrefix } from "./site-address.js";
import { cleanupHosting } from "./snapshots.js";
import { candidates, type Snapshot, isApiHost, PRIVATE_CACHE_CONTROL, resolveHostname, serveFromR2 } from "./serve.js";
import { siteAuth } from "./routes/site-auth.js";
import { github } from "./routes/github.js";
import { sso } from "./routes/sso.js";
import { roles } from "./routes/roles.js";
import { editor } from "./routes/editor.js";
import { validateSsoSession } from "./sso/session.js";
import { validateSessionToken } from "./password.js";
import { checkPageAccess } from "./middleware/rbac.js";

const app = new Hono<{ Bindings: Env }>();

// ── Site-serving middleware (runs before everything) ─────
// Intercepts requests to hosted sites based on the Host header.
// API hosts (*.workers.dev, localhost, api.tome.center) pass through.
// Platform hosts (www.tome.center, tome.center) proxy to origin (Vercel).
app.use("*", async (c, next) => {
  const host = c.req.header("host") ?? "";
  if (isApiHost(host)) return next();

  // Platform hostnames — proxy to origin (Vercel landing page).
  const bare = host.replace(/:\d+$/, "");
  if (bare === "www.tome.center" || bare === "tome.center") {
    return fetch(c.req.raw);
  }

  const label = await resolveHostname(host, c.env.TOME_DB);
  const site = label && parseSiteLabel(label);
  if (!site) return c.text("Site not found", 404);
  const { slug, branchSlug } = site;

  if (c.req.path === "/mcp" && isMcpRequest(c.req.raw)) {
    return hostedMcp(c.req.raw, c.env, slug, !!branchSlug);
  }

  if (c.req.path === "/_tome/chat" && (c.req.method === "GET" || c.req.method === "POST")) {
    return hostedChat(c.req.raw, c.env, slug, !!branchSlug, work => c.executionCtx.waitUntil(work));
  }

  // Single query for all access control fields (SSO, password, project ID)
  const row = await c.env.TOME_DB.prepare(
    `SELECT d.snapshot, d.redirects, d.id AS deployment_id,
       (SELECT json_group_object(path, object_key) FROM deployment_files
        WHERE deployment_id = d.id AND path IN (SELECT value FROM json_each(?))) AS files,
       d.analytics_disabled, u.plan, u.email AS creator_email,
       p.id, p.password_required, p.sso_enabled, s.id AS oidc_config_id
     FROM projects p JOIN users u ON u.id = p.user_id
     LEFT JOIN sso_configs s ON s.id = p.sso_config_id AND s.sso_type = 'oidc'
     LEFT JOIN deployments d ON d.project_id = p.id AND d.status = 'live'
       AND ${branchSlug ? "d.branch_slug = ? AND d.expires_at > ?" : "d.id = p.active_deployment_id AND d.branch_slug IS NULL"}
     WHERE p.slug = ? LIMIT 1`
  ).bind(JSON.stringify(candidates(c.req.path)), ...(branchSlug ? [branchSlug, new Date().toISOString()] : []), slug)
    .first<Snapshot & {
      id: string;
      plan: string;
      creator_email: string;
      analytics_disabled: number | null;
      password_required: number;
      sso_enabled: number;
      oidc_config_id: string | null;
    }>();

  if (!row) return c.text("Site not found", 404);

  const isPrivate = !!branchSlug || row.password_required === 1 || row.sso_enabled === 1;
  if (isPrivate) c.header("Cache-Control", PRIVATE_CACHE_CONTROL);

  if (branchSlug && !row.deployment_id) return c.text("Site not found", 404);

  // Allow SSO/auth endpoints through
  if (c.req.path.startsWith("/api/")) {
    await next();
    if (isPrivate) c.header("Cache-Control", PRIVATE_CACHE_CONTROL);
    return;
  }

  const prefix = sitePrefix(slug, branchSlug ? row.deployment_id! : undefined);
  const { id, plan, deployment_id, analytics_disabled } = row;
  async function serveSite() {
    const enabled = !branchSlug && deployment_id && !analytics_disabled && PLAN_LIMITS[plan]?.analytics;
    if (c.req.path === "/_tome/events") {
      if (!enabled) return c.body(null, 403);
      return recordEvent(c, { id, plan, slug });
    }
    const response = await serveFromR2(prefix, c.req.path, c.env.TOME_BUCKET, isPrivate, row!,
      "https://" + bare, new URL(c.req.url).search);
    if (!enabled || !response.ok || !response.headers.get("Content-Type")?.startsWith("text/html")) return response;

    // Only the hosting Worker adds the same-origin client. Respect an explicit provider.
    const script = generateAnalyticsScript({ endpoint: "/_tome/events" });
    let thirdParty = false;
    return new HTMLRewriter()
      .on("script[data-tome-provider]", { element() { thirdParty = true; } })
      .on("script[data-tome-custom]", { element(tag) { tag.remove(); } })
      .on("head", { element(head) {
        head.onEndTag(end => {
          if (!thirdParty) end.before(script, { html: true });
        });
      } })
      .transform(response);
  }

  // SSO check (takes priority over password protection)
  if (row.sso_enabled === 1) {
    const cookieHeader = c.req.header("cookie") ?? "";
    const ssoMatch = cookieHeader.match(/(?:^|;\s*)tome_sso_session=([^;]*)/);
    const ssoToken = ssoMatch ? ssoMatch[1] : null;

    if (ssoToken && row.oidc_config_id) {
      const ssoResult = await validateSsoSession(c.env.SSO_SESSION_SECRET, ssoToken, slug, row.oidc_config_id);
      if (ssoResult) {
        // Only enforce RBAC if there are role assignments for this project
        const roleCount = await c.env.TOME_DB.prepare(
          "SELECT COUNT(*) as cnt FROM project_roles WHERE project_id = ?"
        ).bind(row.id).first<{ cnt: number }>();

        if (roleCount && roleCount.cnt > 0 && row.creator_email.trim().toLowerCase() !== ssoResult.email.trim().toLowerCase()) {
          const allowed = await checkPageAccess(
            c.env.TOME_DB,
            row.id,
            ssoResult.email,
          );
          if (!allowed) {
            return c.text("Access denied: insufficient role", 403);
          }
        }

        return serveSite();
      }
    }

    return c.redirect(`/api/sso/sites/${slug}/initiate`);
  }

  // Password protection check
  if (row.password_required === 1) {
    const cookieHeader = c.req.header("cookie") ?? "";
    const match = cookieHeader.match(/(?:^|;\s*)tome_site_session=([^;]*)/);
    const sessionToken = match ? match[1] : null;

    if (!sessionToken) {
      return c.redirect(`/api/sites/${slug}/password`);
    }
    const tokenSlug = await validateSessionToken(sessionToken, c.env.SSO_SESSION_SECRET);
    if (tokenSlug !== slug) {
      return c.redirect(`/api/sites/${slug}/password`);
    }
  }

  const response = await serveSite();
  if (!isPrivate && row.deployment_id && (c.req.path === "/llms.txt" || c.req.path === "/skill.md")) {
    return addMcpAddress(response, c.env, slug, row.deployment_id, new URL(c.req.url).origin);
  }
  return response;
});

// Legacy builds can preflight from a custom domain. recordEvent verifies its origin.
app.use("/api/analytics/event", cors({
  origin: "*",
  allowMethods: ["POST", "OPTIONS"],
  allowHeaders: ["Content-Type"],
  maxAge: 86400,
}));

// ── Global middleware ────────────────────────────────────
app.use("*", cors({
  origin: (origin) => {
    if (!origin) return "*"; // Allow non-browser requests (CLI, cURL)
    const allowedOrigins = [
      "https://tome.center",
      "https://www.tome.center",
    ];
    const allowedPatterns = [
      /^https:\/\/.*\.tome\.center$/,
      /^https:\/\/.*\.vercel\.app$/,
      /^http:\/\/localhost(:\d+)?$/,
      /^http:\/\/127\.0\.0\.1(:\d+)?$/,
    ];
    if (allowedOrigins.includes(origin)) return origin;
    if (allowedPatterns.some((p) => p.test(origin))) return origin;
    return null as unknown as string;
  },
  allowMethods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
  allowHeaders: ["Content-Type", "Authorization", "X-Deployment-Id", "X-File-Path", "X-File-Hash"],
  maxAge: 86400,
}));

// ── Health check (no auth) ───────────────────────────────
app.get("/health", (c) =>
  c.json({ status: "ok", timestamp: new Date().toISOString() })
);

// ── Public routes (no auth, with rate limiting) ─────────
app.use("/api/auth/token", rateLimit({ maxRequests: 20, windowMs: 60_000 }));
app.use("/api/auth/oauth/callback", rateLimit({ maxRequests: 20, windowMs: 60_000 }));
app.use("/api/auth/providers", rateLimit({ maxRequests: 60, windowMs: 60_000 }));
app.post("/api/sites/*", rateLimit({ maxRequests: 20, windowMs: 60_000 }));

app.route("/api/webhooks", webhooks);

// GitHub App webhook (public, uses HMAC signature verification)
app.use("/api/github/webhook", rateLimit({ maxRequests: 100, windowMs: 60_000 }));

// SSO site-level routes (public, rate limited)
app.use("/api/sso/sites/*", rateLimit({ maxRequests: 30, windowMs: 60_000 }));

// Analytics: event ingestion is public, summary requires auth + Cloud plan
app.use("/api/analytics/summary", auth);
app.use("/api/analytics/summary", requirePlan("cloud"));
app.route("/api/analytics", analytics);

// ── Authenticated routes ─────────────────────────────────
// Auth middleware only on protected routes (not on /token, /providers, /oauth/callback)
app.use("/api/deploy/*", auth);
app.use("/api/domains/*", auth);
app.use("/api/billing/*", auth);
app.use("/api/auth/me", auth);
app.use("/api/github/connect", auth);
app.use("/api/github/status/*", auth);
app.use("/api/sso/config", auth);
app.use("/api/sso/config/*", auth);
app.post("/api/sso/config", requirePlan("team"));
app.use("/api/roles", auth);
app.use("/api/roles/*", auth);
app.use("/api/editor/*", auth);
app.use("/api/docs-updates/*", auth);
app.use("/api/editor/*", async (c, next) => {
  c.header("Cache-Control", "no-store");
  await next();
});
app.use("/api/chat/*", auth);
app.use("/api/chat/*", async (c, next) => {
  c.header("Cache-Control", "no-store");
  await next();
});

app.route("/api/deploy", deploy);
app.route("/api/domains", domains);
app.route("/api/billing", billing);
app.route("/api/auth", authRoutes);
app.route("/api/sites", siteAuth);
app.route("/api/github", github);
app.route("/api/sso", sso);
app.route("/api/roles", roles);
app.route("/api/editor", editor);
app.route("/api/docs-updates", docsUpdates);
app.route("/api/chat", chat);

// ── Global error handler ─────────────────────────────────
app.onError((err, c) => {
  console.error("Unhandled error:", err);
  return c.json(
    { error: err.message || "Internal server error" },
    500
  );
});

// ── 404 fallback ─────────────────────────────────────────
app.notFound((c) =>
  c.json({ error: "Not found" }, 404)
);

export default Object.assign(app, {
  // Cloudflare runs each cron in wrangler.toml separately, so a failed job can't stop another.
  async scheduled(event: ScheduledController, env: Env, _ctx: ExecutionContext) {
    const daily = event.cron === "0 0 * * *";
    // The Worker may stop as soon as this rejects, so let every job finish first.
    const jobs = await Promise.allSettled(daily
      ? [cleanUpChat(env.TOME_DB), cleanUpEvents(env.TOME_DB)]
      : [cleanupHosting(env), processDocsUpdates(env)]);
    const errors = jobs.flatMap(job => job.status === "rejected" ? [job.reason] : []);
    if (errors.length) throw new AggregateError(errors, `Scheduled jobs failed: ${errors.join("; ")}`);
  },
});
