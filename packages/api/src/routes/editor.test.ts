import { describe, it, expect, vi, beforeAll, beforeEach, afterAll, afterEach } from "vitest";
import { Hono } from "hono";
import { editor } from "./editor.js";
import { auth } from "../middleware/auth.js";
import { createLocalEnv } from "../test-support/local-env.js";
import type { Env, User } from "../types.js";

// ── Helpers ──────────────────────────────────────────────

const mockUser: User = {
  id: "u1",
  email: "test@example.com",
  name: "Test User",
  avatar_url: null,
  api_token: "tome_test",
  stripe_customer_id: null,
  plan: "cloud",
  created_at: "2025-01-01",
  updated_at: "2025-01-01",
};

function mockDb(queryResults: Record<string, any> = {}) {
  return {
    prepare: vi.fn().mockImplementation((sql: string) => ({
      bind: vi.fn().mockReturnValue({
        first: vi.fn().mockImplementation(async () => {
          if (sql.includes("editor_pages") && sql.includes("SELECT")) {
            return queryResults.page || null;
          }
          if (sql.includes("projects") && sql.includes("SELECT")) {
            return queryResults.project || null;
          }
          return null;
        }),
        all: vi.fn().mockResolvedValue({ results: queryResults.pages || [] }),
        run: vi.fn().mockResolvedValue({ success: true }),
      }),
    })),
  } as unknown as D1Database;
}

function mockBucket() {
  return {
    put: vi.fn().mockResolvedValue(undefined),
    delete: vi.fn().mockResolvedValue(undefined),
  } as unknown as R2Bucket;
}

function makeApp(db: D1Database, bucket?: R2Bucket) {
  const app = new Hono<{ Bindings: Env; Variables: { user: User } }>();
  app.use("*", async (c, next) => {
    (c.env as any) = { TOME_DB: db, TOME_BUCKET: bucket || mockBucket() };
    c.set("user", mockUser);
    await next();
  });
  app.route("/api/editor", editor);
  return app;
}

// ── Tests ────────────────────────────────────────────────

describe("editor routes", () => {
  it("GET /pages requires projectSlug", async () => {
    const app = makeApp(mockDb());
    const res = await app.request("/api/editor/pages");
    expect(res.status).toBe(400);
  });

  it("GET /pages returns pages for project", async () => {
    const db = mockDb({
      project: { id: "p1" },
      pages: [
        { id: "pg1", path: "getting-started", title: "Getting Started", status: "published" },
        { id: "pg2", path: "quickstart", title: "Quickstart", status: "draft" },
      ],
    });
    const app = makeApp(db);
    const res = await app.request("/api/editor/pages?projectSlug=my-docs");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toHaveLength(2);
  });

  it("POST /pages creates a new page", async () => {
    const db = mockDb({ project: { id: "p1" } });
    const app = makeApp(db);
    const res = await app.request("/api/editor/pages", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ projectSlug: "my-docs", path: "new-page", title: "New Page" }),
    });
    expect(res.status).toBe(201);
    const body = await res.json();
    expect((body as any).path).toBe("new-page");
    expect((body as any).status).toBe("draft");
  });

  it("POST /pages rejects missing path", async () => {
    const db = mockDb({ project: { id: "p1" } });
    const app = makeApp(db);
    const res = await app.request("/api/editor/pages", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ projectSlug: "my-docs" }),
    });
    expect(res.status).toBe(400);
  });

  it("PUT /pages/:id saves draft", async () => {
    const db = mockDb({ page: { id: "pg1", project_id: "p1" } });
    const app = makeApp(db);
    const res = await app.request("/api/editor/pages/pg1", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ content: "# Updated content", title: "Updated" }),
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect((body as any).ok).toBe(true);
  });

  it("PUT /pages/:id returns 404 for unknown page", async () => {
    const db = mockDb({ page: null });
    const app = makeApp(db);
    const res = await app.request("/api/editor/pages/nonexistent", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ content: "test" }),
    });
    expect(res.status).toBe(404);
  });

  it("POST /pages/:id/publish writes to R2 for non-Git projects", async () => {
    const bucket = mockBucket();
    const db = mockDb({
      page: {
        id: "pg1", project_id: "p1", path: "quickstart",
        title: "Quickstart", content: "# Quickstart\nGet started.",
        frontmatter: "{}", project_slug: "my-docs", proj_id: "p1",
      },
    });
    const app = makeApp(db, bucket);
    const res = await app.request("/api/editor/pages/pg1/publish", { method: "POST" });
    expect(res.status).toBe(200);
    const body = await res.json() as any;
    expect(body.status).toBe("published");
    expect(body.method).toBe("direct");
    expect(bucket.put).toHaveBeenCalled();
  });

  it("DELETE /pages/:id removes page and versions", async () => {
    const db = mockDb({ page: { id: "pg1", path: "old-page", project_slug: "my-docs" } });
    const bucket = mockBucket();
    const app = makeApp(db, bucket);
    const res = await app.request("/api/editor/pages/pg1", { method: "DELETE" });
    expect(res.status).toBe(200);
    expect(bucket.delete).toHaveBeenCalled();
  });

  it("GET /pages/:id/versions returns 404 for unknown page", async () => {
    const db = mockDb({ page: null });
    const app = makeApp(db);
    const res = await app.request("/api/editor/pages/nonexistent/versions");
    expect(res.status).toBe(404);
  });
});

describe("editor pages with local D1 and R2", () => {
  const REPO = "acme/docs";
  const INSTALLATION_ID = 777;
  const TOKEN = "tome_test";
  const GITHUB_ID = 5001;
  let env: Env;
  let dispose: () => Promise<void>;

  beforeAll(async () => {
    const local = await createLocalEnv();
    dispose = local.dispose;
    env = { ...local.env, GITHUB_APP_ID: "12345", GITHUB_APP_PRIVATE_KEY: await generatePrivateKey() };
  });

  afterAll(() => dispose());

  beforeEach(async () => {
    // GitHub failures are logged on purpose. Keep them out of the test output.
    vi.spyOn(console, "error").mockImplementation(() => {});
    await env.TOME_DB.batch([
      "DELETE FROM editor_versions",
      "DELETE FROM editor_pages",
      "DELETE FROM projects",
      "DELETE FROM users",
      `INSERT INTO users (id, email, api_token, github_user_id)
       VALUES ('u1', 'owner@example.test', '${TOKEN}', ${GITHUB_ID})`,
      `INSERT INTO projects (id, user_id, slug, name, github_repo, github_installation_id, github_branch)
       VALUES ('p1', 'u1', 'my-docs', 'my-docs', '${REPO}', ${INSTALLATION_ID}, 'main')`,
      `INSERT INTO editor_pages (id, project_id, path, title, content)
       VALUES ('pg1', 'p1', 'guides/quick start', 'Quickstart', 'Get started.')`,
    ].map((sql) => env.TOME_DB.prepare(sql)));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  async function generatePrivateKey(): Promise<string> {
    const { privateKey } = await crypto.subtle.generateKey(
      { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
      true,
      ["sign", "verify"],
    ) as CryptoKeyPair;
    const der = await crypto.subtle.exportKey("pkcs8", privateKey) as ArrayBuffer;
    return btoa(String.fromCharCode(...new Uint8Array(der)));
  }

  /** Answers with the response shapes in GitHub's REST docs and records each request. */
  function stubGitHub(permission?: string, fileResponse?: Response | Response[], writeResponse?: Response) {
    const requests: Array<{ method: string; path: string; body: string }> = [];
    vi.stubGlobal("fetch", async (url: string, init: RequestInit = {}) => {
      const path = new URL(url).pathname;
      const method = init.method ?? "GET";
      requests.push({ method, path, body: String(init.body ?? "") });

      if (path === `/repos/${REPO}/installation`) return Response.json({ id: INSTALLATION_ID });
      if (path === `/app/installations/${INSTALLATION_ID}/access_tokens`) {
        return Response.json({ token: "fake-installation-token" }, { status: 201 });
      }
      if (path === `/user/${GITHUB_ID}`) return Response.json({ id: GITHUB_ID, login: "owner" });
      if (path === `/repos/${REPO}/collaborators/owner/permission` && permission) {
        return Response.json({ permission, role_name: permission, user: { id: GITHUB_ID, login: "owner" } });
      }
      if (method === "GET" && path.startsWith(`/repos/${REPO}/contents/`) && fileResponse) {
        return Array.isArray(fileResponse) ? fileResponse.shift() : fileResponse.clone();
      }
      if (method === "PUT") {
        if (writeResponse) return writeResponse;
        return Response.json({ content: { sha: "file-sha" }, commit: { sha: "commit-sha" } }, { status: 201 });
      }
      return Response.json({ message: "Not Found", status: "404" }, { status: 404 });
    });
    return { commits: () => requests.filter((r) => r.method === "PUT") };
  }

  function editorRequest(method: "POST" | "DELETE", path: string, body?: Record<string, unknown>) {
    const app = new Hono<{ Bindings: Env; Variables: { user: User } }>();
    app.use("/api/editor/*", auth);
    app.route("/api/editor", editor);
    return app.request(`/api/editor${path}`, {
      method,
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${TOKEN}` },
      ...(body ? { body: JSON.stringify(body) } : {}),
    }, env);
  }

  const publish = () => editorRequest("POST", "/pages/pg1/publish");
  const pageRow = () => env.TOME_DB.prepare("SELECT * FROM editor_pages WHERE id = 'pg1'").first();
  const pageStatus = () => env.TOME_DB.prepare("SELECT status FROM editor_pages WHERE id = 'pg1'").first("status");

  describe("legacy project with a slash in its slug", () => {
    const key = "sites/victim/assets/pages/guides/quick start.md";

    beforeEach(async () => {
      await env.TOME_DB.prepare("UPDATE projects SET slug = 'victim/assets', github_repo = NULL").run();
      await env.TOME_BUCKET.put(key, "original");
    });

    afterEach(async () => {
      await env.TOME_BUCKET.delete(key);
    });

    it("refuses direct publish without overwriting another site's file", async () => {
      const res = await publish();

      expect.soft(res.status).toBe(400);
      expect.soft(await pageStatus()).toBe("draft");
      expect(await (await env.TOME_BUCKET.get(key))?.text()).toBe("original");
    });

    it("removes the page from D1 without deleting another site's file", async () => {
      const res = await editorRequest("DELETE", "/pages/pg1");

      expect(res.status).toBe(200);
      expect(await pageStatus()).toBeNull();
      expect(await (await env.TOME_BUCKET.get(key))?.text()).toBe("original");
    });
  });

  it("commits the page to GitHub and does not write to R2 when the user has write access", async () => {
    const github = stubGitHub("write");

    const res = await publish();

    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ status: "published", method: "github", commitSha: "commit-sha" });
    expect(github.commits().map((r) => r.path)).toEqual([
      `/repos/${REPO}/contents/pages/guides/quick%20start.md`,
    ]);
    const commit = JSON.parse(github.commits()[0].body);
    expect(commit.branch).toBe("main");
    expect(commit).not.toHaveProperty("sha");
    expect(await pageRow()).toMatchObject({ github_blob_sha: "file-sha" });
    expect(atob(commit.content)).toContain("Get started.");
    expect(await pageStatus()).toBe("published");
    expect((await env.TOME_BUCKET.list()).objects).toEqual([]);
  });

  it("uses the previous blob SHA for an update and stores the new blob SHA", async () => {
    stubGitHub("write");
    expect((await publish()).status).toBe(200);
    const github = stubGitHub("write", Response.json({ type: "file", sha: "file-sha" }),
      Response.json({ content: { sha: "new-blob" }, commit: { sha: "new-commit" } }));

    const res = await publish();
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ commitSha: "new-commit" });
    expect(JSON.parse(github.commits()[0].body).sha).toBe("file-sha");
    expect(await pageRow()).toMatchObject({ status: "published", github_blob_sha: "new-blob" });
  });

  it("publishes without a commit SHA when GitHub returns only the blob", async () => {
    stubGitHub("write", undefined, Response.json({ content: { sha: "file-sha" } }, { status: 201 }));

    const res = await publish();

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({ ok: true, status: "published", method: "github" });
    expect(body).not.toHaveProperty("commitSha");
    expect(await pageRow()).toMatchObject({ status: "published", github_blob_sha: "file-sha" });
  });

  it.each([
    { reason: "existing file", stored: null, entry: { type: "file", sha: "manual" }, message: "This editor did not create it" },
    { reason: "external edit", stored: "old", entry: { type: "file", sha: "manual" }, message: "changed in GitHub since you last published" },
    { reason: "directory", stored: null, entry: [], message: "another path" },
  ])("leaves the row unchanged and sends no PUT for $reason", async ({ stored, entry, message }) => {
    await env.TOME_DB.prepare(
      "UPDATE editor_pages SET updated_at = '2025-01-01', status = ?, github_blob_sha = ? WHERE id = 'pg1'",
    ).bind(stored ? "published" : "draft", stored).run();
    const before = await pageRow();
    const github = stubGitHub("write", Response.json(entry));

    const res = await publish();

    expect.soft(github.commits()).toEqual([]);
    expect.soft(await pageRow()).toEqual(before);
    expect.soft(res.status).toBe(409);
    expect((await res.json() as { error: string }).error).toContain(message);
  });

  it("keeps the draft when GitHub rejects a concurrent write", async () => {
    const github = stubGitHub("write", [
      new Response(null, { status: 404 }),
      Response.json({ type: "file", sha: "someone-else" }),
    ], new Response(null, { status: 409 }));
    const before = await pageRow();

    const res = await publish();

    expect(res.status).toBe(409);
    expect(github.commits()).toHaveLength(1);
    expect(await pageRow()).toEqual(before);
  });

  it("returns a generic error and keeps the draft when a branch rule blocks creation", async () => {
    const message = "Could not update file: Changes must be made through a pull request";
    const github = stubGitHub("write", undefined, Response.json({ message }, { status: 409 }));
    const before = await pageRow();

    const res = await publish();

    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({
      error: "GitHub did not accept the change. Check your repository connection and the rules for the branch.",
    });
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining(message));
    expect(github.commits()).toHaveLength(1);
    expect(await pageRow()).toEqual(before);
  });

  it("keeps the draft when GitHub returns only a commit SHA without a blob SHA", async () => {
    stubGitHub("write", undefined, Response.json({ commit: { sha: "commit-sha" } }, { status: 201 }));
    const before = await pageRow();

    expect((await publish()).status).toBe(500);
    expect(await pageRow()).toEqual(before);
  });

  it("keeps the draft and sends no write when GitHub cannot read the file", async () => {
    const github = stubGitHub("write", new Response(null, { status: 503 }));

    const res = await publish();

    expect(res.status).toBe(500);
    expect(github.commits()).toEqual([]);
    expect(await pageStatus()).toBe("draft");
    expect((await env.TOME_BUCKET.list()).objects).toEqual([]);
  });

  it.each(["read", "none", undefined])("refuses to publish when the user's permission is %s", async (permission) => {
    const github = stubGitHub(permission);

    const res = await publish();

    expect.soft(res.status).toBe(403);
    expect.soft(github.commits()).toEqual([]);
    expect(await pageStatus()).toBe("draft");
    expect((await env.TOME_BUCKET.list()).objects).toEqual([]);
  });

  it("asks a user without a GitHub id to sign in with GitHub first", async () => {
    await env.TOME_DB.prepare("UPDATE users SET github_user_id = NULL").run();
    const github = stubGitHub("admin");

    const res = await publish();

    expect.soft(res.status).toBe(403);
    expect.soft((await res.json() as any).error).toContain("Sign in to Tome with GitHub");
    expect(github.commits()).toEqual([]);
  });

  it("does not let a page path reach another repository", async () => {
    const path = "../../../../acme/private-repo/contents/readme";
    await env.TOME_DB.prepare("UPDATE editor_pages SET path = ?").bind(path).run();
    const github = stubGitHub("write");

    const published = await publish();
    const created = await editorRequest("POST", "/pages", { projectSlug: "my-docs", path });

    expect.soft(github.commits()).toEqual([]);
    expect.soft(published.status).toBe(400);
    expect(created.status).toBe(400);
  });
});
