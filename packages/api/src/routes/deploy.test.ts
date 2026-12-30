import { describe, it, expect, vi, beforeEach, onTestFinished } from "vitest";
import { Hono } from "hono";
import type { Env, User } from "../types.js";
import app from "../index.js";
import { generateSessionToken } from "../password.js";
import * as oidc from "../sso/oidc.js";
import { createSsoSession } from "../sso/session.js";
import { createLocalEnv } from "../test-support/local-env.js";
import { deploy } from "./deploy.js";

const communityUser: User = {
  id: "u1",
  email: "test@example.com",
  name: "Test",
  avatar_url: null,
  api_token: "tome_abc",
  stripe_customer_id: null,
  plan: "community",
  created_at: "2025-01-01",
  updated_at: "2025-01-01",
};

const cloudUser: User = { ...communityUser, plan: "cloud" };

function mockBucket() {
  return {
    head: vi.fn().mockResolvedValue(null),
    put: vi.fn().mockResolvedValue(undefined),
    get: vi.fn().mockResolvedValue(null),
  } as unknown as R2Bucket;
}

function mockDb(overrides: {
  deployCount?: number;
  storageTotal?: number;
  project?: Record<string, unknown> | null;
} = {}) {
  const deployCount = overrides.deployCount ?? 0;
  const storageTotal = overrides.storageTotal ?? 0;
  const project = overrides.project ?? null;

  return {
    prepare: vi.fn().mockImplementation((sql: string) => ({
      bind: vi.fn().mockReturnValue({
        first: vi.fn().mockImplementation(() => {
          if (sql.includes("published AS count FROM deployment_usage")) {
            return Promise.resolve({ count: deployCount });
          }
          if (sql.includes("SUM") && sql.includes("total_size")) {
            return Promise.resolve({ total: storageTotal });
          }
          if (sql.includes("SELECT") && sql.includes("projects")) {
            return Promise.resolve(project);
          }
          if (sql.includes("SELECT") && sql.includes("deployments")) {
            return Promise.resolve(null);
          }
          return Promise.resolve(null);
        }),
        all: vi.fn().mockResolvedValue({ results: [] }),
        run: vi.fn().mockResolvedValue({ success: true }),
      }),
    })),
    batch: vi.fn().mockResolvedValue([]),
  } as unknown as D1Database;
}

async function deploymentEnv() {
  const local = await createLocalEnv();
  onTestFinished(local.dispose);
  await local.env.TOME_DB.prepare("INSERT INTO users(id,email) VALUES ('u1','test@example.com')").run();
  return local.env;
}

function makeApp(user: User) {
  const app = new Hono<{ Bindings: Env; Variables: { user: User } }>();
  app.use("*", async (c, next) => {
    c.set("user", user);
    await next();
  });
  app.route("/", deploy);
  return app;
}

function makeEnv(db?: D1Database, bucket?: R2Bucket) {
  return {
    TOME_DB: db ?? mockDb(),
    TOME_BUCKET: bucket ?? mockBucket(),
  } as Env;
}

describe("deploy routes", () => {
  describe("POST /start", () => {
    it("rejects missing slug or files", async () => {
      const app = makeApp(communityUser);
      const env = makeEnv();
      const res = await app.request("/start", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      }, env);
      expect(res.status).toBe(400);
    });

    it("creates a deployment for first-time deploy", async () => {
      const app = makeApp(communityUser);
      const env = await deploymentEnv();
      const res = await app.request("/start", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          slug: "my-docs",
          files: { "index.html": "abc123", "style.css": "def456" },
        }),
      }, env);
      expect(res.status).toBe(200);
      const body = await res.json() as any;
      expect(body.deploymentId).toBeTruthy();
      expect(body.needed).toHaveLength(2);
      expect(body.total).toBe(2);
      expect(body.skipped).toBe(0);
    });

    it("enforces monthly deployment limit for community plan", async () => {
      const db = mockDb({ deployCount: 10 });
      const app = makeApp(communityUser);
      const env = makeEnv(db);
      const res = await app.request("/start", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          slug: "my-docs",
          files: { "index.html": "abc" },
        }),
      }, env);
      expect(res.status).toBe(403);
      const body = await res.json() as any;
      expect(body.error).toContain("Monthly deployment limit reached");
      expect(body.limit).toBe(10);
      expect(body.requiredPlan).toBe("cloud");
    });

    it("allows cloud plan unlimited deployments", async () => {
      const app = makeApp(cloudUser);
      const env = await deploymentEnv();
      await env.TOME_DB.prepare("INSERT INTO projects(id,slug,user_id,name) VALUES ('p','docs','u1','docs')").run();
      await env.TOME_DB.prepare(`WITH RECURSIVE n(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM n WHERE i<100)
        INSERT INTO deployments(id,project_id,user_id) SELECT i,'p','u1' FROM n`).run();
      const res = await app.request("/start", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          slug: "my-docs",
          files: { "index.html": "abc" },
        }),
      }, env);
      expect(res.status).toBe(200);
    });

    it("enforces storage limit for community plan", async () => {
      // 100 MB limit in bytes
      const db = mockDb({ storageTotal: 105 * 1024 * 1024, project: null });
      const app = makeApp(communityUser);
      const env = makeEnv(db);
      const res = await app.request("/start", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          slug: "my-docs",
          files: { "index.html": "abc" },
        }),
      }, env);
      expect(res.status).toBe(403);
      const body = await res.json() as any;
      expect(body.error).toContain("Storage limit reached");
      expect(body.limitMB).toBe(100);
    });
  });

  describe("POST /upload", () => {
    it("rejects missing deployment headers", async () => {
      const app = makeApp(communityUser);
      const env = makeEnv();
      const res = await app.request("/upload", {
        method: "POST",
        body: "file-content",
      }, env);
      expect(res.status).toBe(400);
      const body = await res.json() as any;
      expect(body.error).toContain("Missing deployment headers");
    });
  });

  describe("POST /finalize", () => {
    it("rejects missing deploymentId", async () => {
      const app = makeApp(communityUser);
      const env = makeEnv();
      const res = await app.request("/finalize", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      }, env);
      expect(res.status).toBe(400);
    });

    it("returns 404 for unknown deployment", async () => {
      const app = makeApp(communityUser);
      const env = makeEnv();
      const res = await app.request("/finalize", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ deploymentId: "nonexistent" }),
      }, env);
      expect(res.status).toBe(404);
    });
  });

  describe("GET /projects", () => {
    it("returns user projects", async () => {
      const db = mockDb();
      const app = makeApp(communityUser);
      const env = makeEnv(db);
      const res = await app.request("/projects", {}, env);
      expect(res.status).toBe(200);
      const body = await res.json() as any;
      expect(Array.isArray(body)).toBe(true);
    });
  });

  describe("GET /projects/:slug/deployments", () => {
    it("returns deployment history", async () => {
      const db = mockDb();
      const app = makeApp(communityUser);
      const env = makeEnv(db);
      const res = await app.request("/projects/my-docs/deployments", {}, env);
      expect(res.status).toBe(200);
      const body = await res.json() as any;
      expect(Array.isArray(body)).toBe(true);
    });
  });
});

describe("deployment isolation with local D1 and R2", () => {
  let env: Env;
  const preview = { preview: true, branch: "Feature/docs", branchSlug: "untrusted/path" };
  const previewHost = "docs--feature-docs.tome.center";

  beforeEach(async () => {
    const local = await createLocalEnv();
    onTestFinished(local.dispose);
    env = local.env;
    await env.TOME_DB.prepare(
      `INSERT INTO users (id, email, api_token) VALUES
       ('a', 'a@example.test', 'alice'), ('b', 'b@example.test', 'bob')`
    ).run();
  });

  function request(path: string, init: RequestInit, token = "alice") {
    return app.request("/api/deploy/" + path, {
      ...init,
      headers: { Host: "api.tome.center", Authorization: "Bearer " + token, ...init.headers },
    }, env);
  }

  function start(options: Record<string, unknown> = {}) {
    return request("start", {
      method: "POST",
      body: JSON.stringify({ slug: "docs", files: { "index.html": "hash" }, ...options }),
    });
  }

  async function begin(options: Record<string, unknown> = {}) {
    const response = await start(options);
    expect(response.status).toBe(200);
    return await response.json() as { deploymentId: string; needed: string[]; previewUrl?: string };
  }

  function upload(id: string, body: string, token?: string) {
    return request("upload", {
      method: "POST",
      headers: { "X-Deployment-Id": id, "X-File-Path": "index.html", "X-File-Hash": "hash" },
      body,
    }, token);
  }

  function finalize(deploymentId: string, token?: string, preview = false) {
    return request("finalize", {
      method: "POST",
      body: JSON.stringify({ deploymentId, preview }),
    }, token);
  }

  async function publish(content: string, options: Record<string, unknown> = {}) {
    const { deploymentId } = await begin(options);
    expect((await upload(deploymentId, content)).status).toBe(200);
    const response = await finalize(deploymentId, "alice", options.preview === true);
    expect(response.status).toBe(200);
    return await response.json() as { deploymentId: string; previewUrl?: string };
  }

  it("deploys with the original token before and after verification, keeping shared pages separate", async () => {
    const db = env.TOME_DB;
    await db.batch([
      "UPDATE users SET needs_email_check = 1, plan = CASE WHEN id = 'b' THEN 'team' ELSE 'community' END",
      "INSERT INTO projects (id,user_id,slug,name) VALUES ('s','b','shared','Shared')",
      "INSERT INTO project_roles (id,project_id,email,role) VALUES ('role','s','a@example.test','editor')",
    ].map(sql => db.prepare(sql)));
    const shared = (token: string) => app.request("/api/editor/pages?projectSlug=shared", {
      headers: { Host: "api.tome.center", Authorization: "Bearer " + token },
    }, env);
    await publish("Before");
    expect((await shared("alice")).status).toBe(404);
    onTestFinished(() => { vi.restoreAllMocks(); });
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(Response.json({ access_token: "fake" }))
      .mockResolvedValueOnce(Response.json({ email: "a@example.test", verified_email: true }));
    const callback = await app.request("/api/auth/oauth/callback", {
      method: "POST", headers: { Host: "api.tome.center" }, body: JSON.stringify({ provider: "google", code: "code" }),
    }, env);
    const { token } = await callback.json() as { token: string };
    expect(token).toMatch(/^tome_/);
    await publish("After");
    expect(await (await visit("docs.tome.center")).text()).toBe("After");
    expect((await shared("alice")).status).toBe(404);
    expect((await shared(token)).status).toBe(200);
    const personal = await (await request("projects", {})).json();
    expect(personal).toEqual([expect.objectContaining({ slug: "docs" })]);
    expect(JSON.stringify(personal)).not.toContain(token);
    const both = await (await request("projects", {}, token)).json();
    expect(both).toEqual(expect.arrayContaining([
      expect.objectContaining({ slug: "docs" }), { slug: "shared", name: "Shared", shared: true },
    ]));
    expect(await db.prepare("SELECT id FROM users WHERE api_token = ?").bind("alice").first("id")).toBe("a");
  });

  function visit(Host: string) {
    return app.request("/", { headers: { Host } }, env);
  }

  it.each(["victim/assets", ""])("rejects slug %j before writing any project, deployment or file", async (slug) => {
    const response = await start({ slug });
    expect.soft(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: expect.stringMatching(/^Invalid project slug\./) });
    expect.soft(await env.TOME_DB.prepare("SELECT id FROM projects").first()).toBeNull();
    expect.soft(await env.TOME_DB.prepare("SELECT id FROM deployments").first()).toBeNull();
    expect((await env.TOME_BUCKET.list()).objects).toHaveLength(0);
  });

  it.each(["upload", "finalize", "status"])("hides other users' deployments on %s", async (operation) => {
    const { deploymentId } = await begin();
    for (const id of [deploymentId, "missing"]) {
      const response = operation === "upload" ? await upload(id, "changed", "bob")
        : operation === "finalize" ? await finalize(id, "bob")
        : await request("status/" + id, {}, "bob");
      expect(response.status).toBe(404);
      expect(await response.json()).toEqual({ error: "Deployment not found" });
    }
    expect((await env.TOME_BUCKET.list()).objects).toHaveLength(0);
    expect(await env.TOME_DB.prepare("SELECT status FROM deployments").first("status")).toBe("uploading");
  });

  it("serves the owner's preview separately and keeps production active", async () => {
    const production = await publish("production");
    expect(await (await visit("docs.tome.center")).text()).toBe("production");

    const result = await publish("preview", preview);
    expect.soft(await (await visit("docs.tome.center")).text()).toBe("production");
    expect.soft(await env.TOME_DB.prepare("SELECT active_deployment_id FROM projects")
      .first("active_deployment_id")).toBe(production.deploymentId);
    expect.soft(result.previewUrl).toBe("https://" + previewHost);
    const response = await visit(previewHost);
    expect.soft(response.status).toBe(200);
    expect.soft(await response.text()).toBe("preview");
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    const status = await request("status/" + result.deploymentId, {});
    expect(await status.json()).toMatchObject({ url: result.previewUrl });
  });

  it("returns the preview URL only for preview starts", async () => {
    expect(await begin()).not.toHaveProperty("previewUrl");
    expect((await begin(preview)).previewUrl).toBe("https://" + previewHost);
  });

  it("keeps the live preview available during an abandoned upload", async () => {
    await publish("live", preview);
    const abandoned = await begin(preview);
    expect((await upload(abandoned.deploymentId, "unfinished")).status).toBe(200);
    const response = await visit(previewHost);
    expect(response.status).toBe(200);
    expect(await response.text()).toBe("live");
  });

  it("serves the last finalized preview and removes only the replaced files", async () => {
    const a = await begin(preview);
    const b = await begin(preview);
    expect((await upload(b.deploymentId, "B")).status).toBe(200);
    expect((await upload(a.deploymentId, "A")).status).toBe(200);
    expect((await finalize(a.deploymentId)).status).toBe(200);
    expect(await (await visit(previewHost)).text()).toBe("A");
    expect((await finalize(b.deploymentId)).status).toBe(200);
    expect(await (await visit(previewHost)).text()).toBe("B");
    expect((await env.TOME_BUCKET.list()).objects.map((o) => o.key))
      .toEqual([`previews/docs/${b.deploymentId}/index.html`]);
  });

  it("keeps the published files when finalize is retried concurrently", async () => {
    const { deploymentId } = await begin(preview);
    expect((await upload(deploymentId, "preview")).status).toBe(200);
    const responses = await Promise.all([finalize(deploymentId), finalize(deploymentId)]);
    expect(responses.map((response) => response.status).sort()).toEqual([200, 400]);
    expect(await (await visit(previewHost)).text()).toBe("preview");
  });

  it("deletes a single preview's files without removing production or another branch", async () => {
    await publish("production");
    const { deploymentId } = await publish("remove", preview);
    await publish("keep", { ...preview, branch: "keep" });
    const response = await request("projects/docs/deployments/" + deploymentId, { method: "DELETE" });
    expect(response.status).toBe(200);
    expect((await visit(previewHost)).status).toBe(404);
    expect(await (await visit("docs--keep.tome.center")).text()).toBe("keep");
    expect(await (await visit("docs.tome.center")).text()).toBe("production");
    expect((await env.TOME_BUCKET.list()).objects).toHaveLength(2);
  });

  it("does not route a verified legacy domain to another project's preview", async () => {
    await publish("preview", { preview: true, slug: "a", branch: "b" });
    await env.TOME_DB.prepare(
      "INSERT INTO projects (id, user_id, slug, name) VALUES ('old', 'b', 'a--b', 'legacy')"
    ).run();
    await env.TOME_DB.prepare(
      "INSERT INTO domains (id, project_id, domain, verified) VALUES ('domain', 'old', 'legacy.example', 1)"
    ).run();
    expect(await (await visit("a--b.tome.center")).text()).toBe("preview");
    expect((await visit("legacy.example")).status).toBe(404);
  });

  it("rejects deletion of an invalid legacy slug without touching files", async () => {
    await env.TOME_DB.prepare(
      "INSERT INTO projects (id, user_id, slug, name) VALUES ('old', 'a', 'victim/assets', 'legacy')"
    ).run();
    const key = "sites/victim/assets/logo.svg";
    await env.TOME_BUCKET.put(key, "original");
    const response = await request("projects/victim%2Fassets", { method: "DELETE" });
    expect(response.status).toBe(400);
    expect(await (await env.TOME_BUCKET.get(key))?.text()).toBe("original");
  });

  it("counts live previews toward storage only until they expire", async () => {
    const { deploymentId } = await publish("preview", preview);
    await env.TOME_DB.prepare("UPDATE deployments SET total_size = 104857600 WHERE id = ?")
      .bind(deploymentId).run();
    expect((await start()).status).toBe(403);
    await env.TOME_DB.prepare("UPDATE deployments SET expires_at = '2020-01-01T00:00:00Z' WHERE id = ?")
      .bind(deploymentId).run();
    expect((await start()).status).toBe(200);
  });

  async function enableSso(type: "oidc" | "saml") {
    await env.TOME_DB.prepare(
      `INSERT INTO sso_configs (id, project_id, sso_type, enabled)
       SELECT 'config', id, ?, 1 FROM projects WHERE slug = 'docs'`
    ).bind(type).run();
    await env.TOME_DB.prepare(
      "UPDATE projects SET password_required = 0, sso_enabled = 1, sso_config_id = 'config' WHERE slug = 'docs'"
    ).run();
  }

  it("tells the owner whether a site is public, password protected or behind SSO", async () => {
    const project = async () => (await (await request("projects", {})).json() as unknown[])[0];
    await publish("page");
    expect(await project()).toMatchObject({ passwordRequired: false, ssoEnabled: false });
    await enableSso("oidc");
    expect(await project()).toMatchObject({ passwordRequired: false, ssoEnabled: true });
  });

  it("keeps SAML sites private even with a signed session", async () => {
    await publish("private");
    await enableSso("saml");
    const Host = "docs.tome.center";
    const token = await createSsoSession(env.SSO_SESSION_SECRET, {
      slug: "docs", configId: "config", email: "a@example.test",
    });
    for (const Cookie of ["", "tome_sso_session=" + token]) {
      const response = await app.request("/", { headers: { Host, Cookie } }, env);
      expect(response.status).toBe(302);
      expect(response.headers.get("Location")).toBe("/api/sso/sites/docs/initiate");
      expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    }
    const login = await app.request("/api/sso/sites/docs/initiate", { headers: { Host } }, env);
    expect(login.status).toBe(403);
    expect(await login.json()).toMatchObject({ error: expect.stringContaining("SAML sign-in is disabled") });
  });

  it.each(["community", "cloud"])("allows reading and removing SSO after downgrade to %s, but blocks saving", async plan => {
    await publish("private page");
    const headers = { Host: "api.tome.center", Authorization: "Bearer alice" };
    const save = () => app.request("/api/sso/config", {
      method: "POST", headers,
      body: JSON.stringify({
        projectSlug: "docs", ssoType: "oidc", oidcIssuer: "https://id.example",
        oidcClientId: "client", oidcClientSecret: "secret",
      }),
    }, env);
    await env.TOME_DB.prepare("UPDATE users SET plan = 'team' WHERE id = 'a'").run();
    const created = await save();
    expect(created.status).toBe(200);
    const { configId } = await created.json() as { configId: string };
    await env.TOME_DB.prepare("UPDATE users SET plan = ? WHERE id = 'a'").bind(plan).run();
    const blocked = await save();
    expect(blocked.status).toBe(403);
    expect(await blocked.json()).toMatchObject({ currentPlan: plan, requiredPlan: "team" });
    const path = "/api/sso/config/docs";
    expect(await (await app.request(path, { headers }, env)).json()).toMatchObject({ id: configId });
    expect((await app.request(path, { method: "DELETE", headers }, env)).status).toBe(200);
    expect((await app.request(path, { headers }, env)).status).toBe(404);
    expect(await env.TOME_DB.prepare("SELECT id FROM sso_configs WHERE id = ?").bind(configId).first()).toBeNull();
  });

  it("serves a private page after the OIDC callback with the migrated schema", async () => {
    await publish("private page");
    // Node has no HTMLRewriter to add the analytics script. analytics-worker.test.ts covers that.
    await env.TOME_DB.prepare("UPDATE deployments SET analytics_disabled = 1").run();
    await enableSso("saml");
    await env.TOME_DB.prepare("UPDATE users SET plan = 'team' WHERE id = 'a'").run();
    const Host = "docs.tome.center";
    const config = await app.request("/api/sso/config", {
      method: "POST",
      headers: { Host: "api.tome.center", Authorization: "Bearer alice" },
      body: JSON.stringify({
        projectSlug: "docs", ssoType: "oidc", oidcIssuer: "https://id.example",
        oidcClientId: "client", oidcClientSecret: "secret", allowedDomains: ["example.test"],
      }),
    }, env);
    expect(config.status).toBe(200);
    expect((await visit(Host)).status).toBe(302);

    onTestFinished(() => { vi.restoreAllMocks(); });
    vi.spyOn(oidc, "discoverOidcEndpoints").mockResolvedValue({
      authorization_endpoint: "https://id.example/auth", token_endpoint: "https://id.example/token",
      userinfo_endpoint: "https://id.example/me", jwks_uri: "https://id.example/keys",
    });
    vi.spyOn(oidc, "exchangeCode").mockResolvedValue({
      id_token: "id", access_token: "access", token_type: "Bearer",
    });
    vi.spyOn(oidc, "validateIdToken").mockResolvedValue({ sub: "reader", email: "a@example.test" });

    const login = await app.request("/api/sso/sites/docs/initiate", { headers: { Host } }, env);
    expect(login.status).toBe(302);
    const params = new URL(login.headers.get("Location")!).searchParams;
    const callback = "/api/sso/sites/docs/oidc/callback";
    expect(params.get("redirect_uri")).toBe("https://" + Host + callback);
    const result = await app.request(callback + "?code=code&state=" + params.get("state"), {
      headers: { Host, Cookie: login.headers.get("Set-Cookie")!.split(";")[0] },
    }, env);
    expect(result.status).toBe(302);
    const page = await app.request("/", {
      headers: { Host, Cookie: result.headers.get("Set-Cookie")!.split(";")[0] },
    }, env);
    expect(page.status).toBe(200);
    expect(await page.text()).toBe("private page");
    expect(page.headers.get("Cache-Control")).toBe("private, no-store");
  });

  it("only allows shared caching of public production files", async () => {
    const Host = "docs.tome.center";
    await publish("page");
    expect((await visit(Host)).headers.get("Cache-Control")).toBe("public, max-age=60, s-maxage=600");
    await env.TOME_DB.prepare("UPDATE projects SET password_required = 1").run();
    const password = await generateSessionToken("docs", env.SSO_SESSION_SECRET);
    const protectedPage = await app.request("/", {
      headers: { Host, Cookie: "tome_site_session=" + password },
    }, env);
    expect(await protectedPage.text()).toBe("page");
    expect.soft(protectedPage.headers.get("Cache-Control")).toBe("private, no-store");

    await enableSso("oidc");
    const sso = await createSsoSession(env.SSO_SESSION_SECRET, { slug: "docs", configId: "config", email: "reader@example.test" });
    const ssoPage = await app.request("/", { headers: { Host, Cookie: "tome_sso_session=" + sso } }, env);
    expect(ssoPage.status).toBe(200);
    expect(await ssoPage.text()).toBe("page");
    expect(ssoPage.headers.get("Cache-Control")).toBe("private, no-store");

    await env.TOME_DB.prepare(
      `INSERT INTO project_roles (id, project_id, email, role)
       SELECT 'role', id, 'other@example.test', 'viewer' FROM projects WHERE slug = 'docs'`
    ).run();
    const read = () => app.request("/", { headers: { Host, Cookie: "tome_sso_session=" + sso } }, env);
    expect((await read()).status).toBe(403);
    const creator = await createSsoSession(env.SSO_SESSION_SECRET, { slug: "docs", configId: "config", email: "A@example.test" });
    const ownerPage = await app.request("/", { headers: { Host, Cookie: "tome_sso_session=" + creator } }, env);
    expect(await ownerPage.text()).toBe("page");
    await env.TOME_DB.prepare("UPDATE project_roles SET email = 'reader@example.test'").run();
    expect(await (await read()).text()).toBe("page");
  });

  it("stores the branch metadata and defaults to seven days", async () => {
    const week = 7 * 24 * 60 * 60 * 1000;
    const earliest = Date.now() + week;
    const branch = "Feature/".repeat(10) + "docs";
    const result = await publish("long preview", { ...preview, branch, prNumber: 7, commitSha: "abcdef" });
    const latest = Date.now() + week;
    const row = await env.TOME_DB.prepare(
      "SELECT branch, branch_slug, pr_number, commit_sha, expires_at FROM deployments WHERE id = ?"
    ).bind(result.deploymentId).first<{ branch_slug: string; expires_at: string }>();
    expect(row).toMatchObject({ branch, pr_number: 7, commit_sha: "abcdef" });
    expect(Date.parse(row!.expires_at)).toBeGreaterThanOrEqual(earliest);
    expect(Date.parse(row!.expires_at)).toBeLessThanOrEqual(latest);
    const host = "docs--" + row!.branch_slug + ".tome.center";
    expect(result.previewUrl).toBe("https://" + host);
    expect(host.split(".")[0].length).toBeLessThanOrEqual(63);
    expect(await (await visit(host)).text()).toBe("long preview");
  });

  it("never deduplicates a preview against production", async () => {
    await publish("production");
    expect((await begin(preview)).needed).toEqual(["index.html"]);
  });

  it("keeps a preview isolated even if finalize says production", async () => {
    const { deploymentId } = await begin(preview);
    expect((await upload(deploymentId, "preview")).status).toBe(200);
    expect((await visit(previewHost)).status).toBe(404);
    const response = await finalize(deploymentId);
    expect(await response.json()).toMatchObject({ previewUrl: "https://" + previewHost });
    expect(await env.TOME_BUCKET.head("sites/docs/index.html")).toBeNull();
  });

  it("rejects invalid preview inputs before creating a project", async () => {
    for (const options of [
      { expiresAt: "not-a-date" }, { expiresAt: "2025-02-30" }, { branch: "" },
      { slug: "a".repeat(61) }, { preview: "true" },
    ]) {
      const response = await start({ ...preview, ...options });
      expect(response.status).toBe(400);
    }
    expect(await env.TOME_DB.prepare("SELECT id FROM projects").first()).toBeNull();
  });

  it("stops serving an expired preview even when a previous preview was live", async () => {
    await publish("first", preview);
    expect((await visit(previewHost)).status).toBe(200);
    await publish("expired", { ...preview, expiresAt: "2020-01-01T00:00:00Z" });
    const expired = await visit(previewHost);
    expect(expired.status).toBe(404);
    expect(expired.headers.get("Cache-Control")).toBe("private, no-store");
  });

  it("applies the project's password and SSO gates to previews", async () => {
    await publish("private", preview);
    await env.TOME_DB.prepare("UPDATE projects SET password_required = 1").run();
    const password = await visit(previewHost);
    expect(password.status).toBe(302);
    expect(password.headers.get("Cache-Control")).toBe("private, no-store");
    expect(password.headers.get("Location")).toBe("/api/sites/docs/password");
    const form = await app.request("/api/sites/docs/password", { headers: { Host: previewHost } }, env);
    expect(form.status).toBe(200);
    expect(form.headers.get("Cache-Control")).toBe("private, no-store");
    const session = await generateSessionToken("docs", env.SSO_SESSION_SECRET);
    const authenticated = await app.request("/", {
      headers: { Host: previewHost, Cookie: "tome_site_session=" + session },
    }, env);
    expect(await authenticated.text()).toBe("private");

    await env.TOME_DB.prepare("UPDATE projects SET sso_enabled = 1").run();
    const sso = await visit(previewHost);
    expect(sso.status).toBe(302);
    expect(sso.headers.get("Cache-Control")).toBe("private, no-store");
    expect(sso.headers.get("Location")).toBe("/api/sso/sites/docs/initiate");
  });

  it("deletes all dependent rows and preserves the other project's data", async () => {
    const db = env.TOME_DB;
    async function addProject(slug: string) {
      await db.batch([
        db.prepare("INSERT INTO projects (id, user_id, slug, name) VALUES (?, 'a', ?, ?)")
          .bind(slug, slug, slug),
        db.prepare("INSERT INTO editor_pages (id, project_id, path) VALUES (?, ?, '/intro')")
          .bind(slug + "-page", slug),
        db.prepare("INSERT INTO editor_versions (id, page_id, content) VALUES (?, ?, 'intro')")
          .bind(slug + "-version", slug + "-page"),
        db.prepare("INSERT INTO project_roles (id, project_id, email, role) VALUES (?, ?, 'b@example.test', 'viewer')")
          .bind(slug + "-role", slug),
        db.prepare("INSERT INTO sso_configs (id, project_id, sso_type) VALUES (?, ?, 'oidc')")
          .bind(slug + "-sso", slug),
        db.prepare("UPDATE projects SET sso_config_id = ?, sso_enabled = 1 WHERE id = ?")
          .bind(slug + "-sso", slug),
        db.prepare("INSERT INTO domains (id, project_id, domain) VALUES (?, ?, ?)")
          .bind(slug + "-domain", slug, slug + ".example.test"),
        db.prepare("INSERT INTO deployments (id, project_id, user_id) VALUES (?, ?, 'a')")
          .bind(slug + "-deploy", slug),
        db.prepare("INSERT INTO analytics_events (id, site_id, type, comment) VALUES (?, ?, 'feedback', 'Private')")
          .bind(slug + "-feedback", slug),
      ]);
    }

    const tables = ["projects", "editor_pages", "editor_versions", "project_roles", "sso_configs", "domains", "deployments", "analytics_events"];
    const remainingRows = () => Promise.all(tables.map(async (table) => {
      const { results } = await db.prepare(`SELECT * FROM ${table}`).all();
      return results;
    }));
    await addProject("other");
    const otherRows = await remainingRows();
    await addProject("docs");
    const response = await request("projects/docs", { method: "DELETE" });
    expect(response.status).toBe(200);
    expect(await remainingRows()).toEqual(otherRows);
  });

  it("deletes project files from both prefixes and leaves other projects alone", async () => {
    await publish("live");
    const { deploymentId } = await publish("test", preview);
    await env.TOME_BUCKET.put("previews/docs-other/test/index.html", "other");
    expect(await env.TOME_BUCKET.head(`previews/docs/${deploymentId}/index.html`)).toBeTruthy();
    expect((await request("projects/docs", { method: "DELETE" })).status).toBe(200);
    expect((await env.TOME_BUCKET.list()).objects.map((o) => o.key))
      .toEqual(["previews/docs-other/test/index.html"]);
  });
});
