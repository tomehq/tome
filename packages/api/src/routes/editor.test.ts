import { URL } from "node:url";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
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
    batch: vi.fn().mockResolvedValue([{ meta: { changes: 1 } }, { meta: { changes: 1 } }]),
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
        run: vi.fn().mockResolvedValue({ success: true, meta: { changes: 1 } }),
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
      project: { project_id: "p1" },
      pages: [
        { id: "pg1", path: "getting-started", title: "Getting Started", status: "published" },
        { id: "pg2", path: "quickstart", title: "Quickstart", status: "draft" },
      ],
    });
    const app = makeApp(db);
    const res = await app.request("/api/editor/pages?projectSlug=my-docs");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect((body as any).pages).toHaveLength(2);
  });

  it("POST /pages creates a new page", async () => {
    const db = mockDb({ project: { project_id: "p1" }, page: { path: "pages/new-page.md", status: "draft", source: "" } });
    const app = makeApp(db);
    const res = await app.request("/api/editor/pages", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ projectSlug: "my-docs", path: "new-page.md", title: "New Page" }),
    });
    expect(res.status).toBe(201);
    const body = await res.json();
    expect((body as any).path).toBe("pages/new-page.md");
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
    const db = mockDb({ page: { id: "pg1", project_id: "p1", revision: 0 } });
    const app = makeApp(db);
    const res = await app.request("/api/editor/pages/pg1", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ source: "# Updated content", revision: 0 }),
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

  it("POST /pages/:id/publish requires GitHub and leaves R2 alone", async () => {
    const bucket = mockBucket();
    const db = mockDb({
      page: {
        id: "pg1", project_id: "p1", path: "pages/quickstart.md",
        title: "Quickstart", content: "# Quickstart\nGet started.",
        frontmatter: "{}", project_slug: "my-docs", proj_id: "p1",
      },
    });
    const app = makeApp(db, bucket);
    const res = await app.request("/api/editor/pages/pg1/publish", { method: "POST" });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "Connect a GitHub repository to publish, or download this file." });
    expect(bucket.put).not.toHaveBeenCalled();
  });

  it("DELETE /pages/:id removes page and versions", async () => {
    const db = mockDb({ page: { id: "pg1", path: "old-page", project_slug: "my-docs" } });
    const bucket = mockBucket();
    const app = makeApp(db, bucket);
    const res = await app.request("/api/editor/pages/pg1", { method: "DELETE" });
    expect(res.status).toBe(200);
    expect(bucket.delete).not.toHaveBeenCalled();
  });

  it("GET /pages/:id/versions returns 404 for unknown page", async () => {
    const db = mockDb({ page: null });
    const app = makeApp(db);
    const res = await app.request("/api/editor/pages/nonexistent/versions");
    expect(res.status).toBe(404);
  });
});

it("migrates colliding old names and retains draft bodies, blob SHAs and versions", () => {
  const db = new DatabaseSync(":memory:");
  const migrate = (name: string) => db.exec(readFileSync(new URL("../../migrations/" + name + ".sql", import.meta.url), "utf8"));
  try {
    db.exec(`CREATE TABLE projects (id TEXT PRIMARY KEY, github_repo TEXT, github_branch TEXT);
      CREATE TABLE users (id TEXT PRIMARY KEY);
      INSERT INTO projects VALUES ('p', 'acme/docs', 'docs');`);
    migrate("0008_editor");
    migrate("0011_editor_github_blob_sha");
    db.exec(`INSERT INTO editor_pages (id, project_id, path, content, status, github_blob_sha)
      VALUES ('a', 'p', 'x', 'draft text', 'published', 'base'), ('b', 'p', 'pages/x.md', 'other', 'draft', NULL);
      INSERT INTO editor_versions (id, page_id, content) VALUES ('v', 'a', 'previous');`);
    migrate("0015_editor_files");
    expect(db.prepare("SELECT * FROM editor_pages ORDER BY id").all()).toMatchObject([
      { path: "pages/x.md", content: "draft text", status: "draft", github_blob_sha: "base", needs_review: 1, repository: "acme/docs", branch: "docs" },
      { path: "pages/pages/x.md.md", content: "other", status: "draft" },
    ]);
    expect(db.prepare("SELECT * FROM editor_versions").get()).toMatchObject({ page_id: "a", content: "previous", full_source: 0 });
  } finally {
    db.close();
  }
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
      "DELETE FROM project_roles",
      "DELETE FROM projects",
      "DELETE FROM users",
      `INSERT INTO users (id, email, api_token, github_user_id)
       VALUES ('u1', 'owner@example.test', '${TOKEN}', ${GITHUB_ID})`,
      `INSERT INTO projects (id, user_id, slug, name, github_repo, github_installation_id, github_branch)
       VALUES ('p1', 'u1', 'my-docs', 'my-docs', '${REPO}', ${INSTALLATION_ID}, 'main')`,
      `INSERT INTO editor_pages (id, project_id, path, title, content)
       VALUES ('pg1', 'p1', 'pages/guides/quick start.md', 'Quickstart', 'Get started.')`,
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
  function stubGitHub(permission?: string, fileResponse?: Response | Response[], writeResponse?: Response, fileApi?: (url: URL, init: RequestInit) => Response) {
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
      if (fileApi) return fileApi(new URL(url), init);
      if (path.endsWith("/git/ref/heads/main")) return Response.json({ object: { sha: "root" } });
      if (path.endsWith("/trees/root")) return Response.json({ tree: [{ type: "tree", path: "pages", sha: "dir" }] });
      if (path.endsWith("/trees/dir")) return Response.json({ tree: [{ type: "tree", path: "guides", sha: "guides" }] });
      if (path.endsWith("/trees/guides")) {
        const reply = Array.isArray(fileResponse) ? fileResponse.shift() : fileResponse?.clone();
        if (!reply || reply.status === 404) return Response.json({ tree: [] });
        if (!reply.ok) return reply;
        const entry = await reply.json() as { type?: string; sha?: string };
        return Response.json({ tree: [{ type: entry.type === "file" ? "blob" : "tree",
          mode: "100644", path: "quick start.md", sha: entry.sha }] });
      }
      if (path.includes("/git/blobs/")) return Response.json({ encoding: "base64", content: btoa("Original file") });
      if (method === "PUT") {
        if (writeResponse) return writeResponse;
        return Response.json({ content: { sha: "file-sha" }, commit: { sha: "commit-sha" } }, { status: 201 });
      }
      return Response.json({ message: "Not Found", status: "404" }, { status: 404 });
    });
    return { commits: () => requests.filter((r) => r.method === "PUT") };
  }

  function editorRequest(method: "POST" | "DELETE" | "PUT" | "GET", path: string, body?: Record<string, unknown>, token = TOKEN) {
    const app = new Hono<{ Bindings: Env; Variables: { user: User } }>();
    app.use("/api/editor/*", auth);
    app.route("/api/editor", editor);
    return app.request(`/api/editor${path}`, {
      method,
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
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

  it("refuses a member publish when only the creator has GitHub write access", async () => {
    await env.TOME_DB.batch([
      "UPDATE users SET plan = 'team' WHERE id = 'u1'",
      "INSERT INTO users(id,email,api_token,github_user_id) VALUES ('member','member@example.test','tome_member',5002)",
      "INSERT INTO project_roles(id,project_id,email,role) VALUES ('role','p1','member@example.test','editor')",
    ].map(sql => env.TOME_DB.prepare(sql)));
    const github = stubGitHub("write", undefined, undefined, url => {
      if (url.pathname === "/user/5002") return Response.json({ id: 5002, login: "member" });
      if (url.pathname.endsWith("/collaborators/member/permission")) {
        return Response.json({ permission: "read", user: { id: 5002, login: "member" } });
      }
      throw new Error("Unexpected request " + url.pathname);
    });
    const denied = await editorRequest("POST", "/pages/pg1/publish", { revision: 0 }, "tome_member");
    expect(denied.status).toBe(403);
    expect(await denied.text()).toContain("GitHub did not confirm write access");
    expect(github.commits()).toEqual([]);
    stubGitHub("write");
    expect((await publish()).status).toBe(200);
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

    expect((await editorRequest("PUT", "/pages/pg1", { source: "New content", revision: 1 })).status).toBe(200);
    const res = await editorRequest("POST", "/pages/pg1/publish", { revision: 2 });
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

  it("explains branch protection and keeps the draft when a branch rule blocks creation", async () => {
    const message = "Could not update file: Changes must be made through a pull request";
    const github = stubGitHub("write", undefined, Response.json({ message }, { status: 409 }));
    const before = await pageRow();

    const res = await publish();

    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({
      error: "GitHub branch protection blocked this commit. Open a pull request instead.",
    });
    expect(console.error).not.toHaveBeenCalled();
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
  describe("repository files", () => {
    const original = "\uFEFF---\r\ntitle: 'Test' # keep\r\n---\r\n\r\n{x} Hello world";
    const filename = "docs/pages/Guide.mdx";
    const open = () => editorRequest("POST", "/pages", { projectSlug: "my-docs", path: "Guide.mdx", folder: "docs/pages", open: true });
    const list = () => editorRequest("GET", "/pages?projectSlug=my-docs");
    function repository() {
      const state = { sha: "original", text: original, denied: false, deniedPR: false };
      const posts: Array<{ path: string; body: Record<string, string> }> = [];
      const dir = (path: string) => ({ type: "tree", mode: "040000", sha: path, path });
      const blob = (path: string) => ({ type: "blob", mode: "100644", sha: state.sha, path });
      const github = stubGitHub("write", undefined, undefined, (url, init) => {
        const path = url.pathname.split("/repos/acme/docs/")[1];
        if (path === "git/ref/heads/main") return Response.json({ object: { sha: "root" } });
        if (path === "git/trees/root") return Response.json(url.search
          ? { truncated: true, tree: [blob("incomplete.md")] } : { tree: [dir("docs")] });
        if (path === "git/trees/docs") return Response.json({ tree: [blob("tome.config.ts"), dir("pages"),
          ...(url.search ? [blob("pages/Guide.mdx"), blob("pages/guide.mdx"), blob("pages/app.js"),
            { ...blob("pages/link.md"), mode: "120000" }] : [])] });
        if (path === "git/trees/pages") return Response.json({ tree: [blob("Guide.mdx")] });
        if (path === "git/blobs/" + state.sha) return Response.json({ encoding: "base64", content: Buffer.from(state.text).toString("base64") });
        if (init.method === "PUT") return state.denied ? new Response(null, { status: 403 })
          : Response.json({ content: { sha: "new" }, commit: { sha: "commit" } });
        if (init.method === "POST") {
          posts.push({ path, body: JSON.parse(String(init.body)) });
          if (path === "git/refs") return Response.json({});
          if (path === "pulls" && state.deniedPR) return new Response(null, { status: 403 });
          if (path === "pulls") return Response.json({ html_url: "https://github.com/acme/docs/pull/7" });
        }
        throw new Error("Unexpected request " + path);
      });
      return { state, posts, ...github };
    }

    it("rejects stale publish and clears the author after an outside push", async () => {
      const github = repository();
      const { id } = await (await open()).json() as { id: string };
      const path = "/pages/" + id;
      expect((await editorRequest("PUT", path, { source: "Edited", revision: 0 })).status).toBe(200);
      const outdated = await editorRequest("POST", path + "/publish", { revision: 0 });
      expect(outdated.status).toBe(409);
      expect(await outdated.json()).toMatchObject({ stale: true, error: expect.stringContaining("owner@example.test") });
      expect(github.commits()).toEqual([]);
      expect((await editorRequest("POST", path + "/publish", { revision: 1 })).status).toBe(200);
      github.state.sha = "external";
      github.state.text = "From GitHub";
      expect(await (await open()).json()).toMatchObject({ revision: 3, source: "From GitHub" });
      const stale = await editorRequest("PUT", path, { source: "Late", revision: 2 });
      expect(stale.status).toBe(409);
      expect(await stale.json()).toMatchObject({ stale: true, error: expect.not.stringContaining("owner@example.test") });
    });

    it("discards without reading a file that grew past 1 MiB", async () => {
      const github = repository();
      const { id } = await (await open()).json() as { id: string };
      const path = "/pages/" + id;
      expect((await editorRequest("PUT", path, { source: "Edited", revision: 0 })).status).toBe(200);
      github.state.text = "x".repeat(1024 * 1024 + 1);
      expect((await editorRequest("DELETE", path + "?revision=1")).status).toBe(200);
      expect((await editorRequest("GET", path)).status).toBe(409);
      expect((await open()).status).toBe(413);
      github.state.text = "Small again";
      expect(await (await open()).json()).toMatchObject({ id, status: "published", source: "Small again" });
    });

    it("retains comments through publishing, discarding edits and reopening", async () => {
      const github = repository();
      const page = await (await open()).json() as { id: string };
      const path = "/pages/" + page.id;
      expect((await editorRequest("POST", path + "/comments", { id: "note", text: "Look here" })).status).toBe(201);
      expect((await editorRequest("POST", path + "/publish", { revision: 0 })).status).toBe(200);
      expect((await editorRequest("PUT", path, { revision: 1, source: "New draft" })).status).toBe(200);
      expect((await editorRequest("DELETE", path + "?revision=2")).status).toBe(200);
      expect(await (await open()).json()).toMatchObject({ id: page.id, source: github.state.text, status: "published" });
      expect(await (await editorRequest("GET", path + "/comments")).json()).toMatchObject([{ text: "Look here" }]);
    });

    it("lists a truncated tree with case-sensitive paths, opens exact text, skips no-ops, commits a one-word edit", async () => {
      const github = repository();
      const listing = await (await list()).json() as { pages: { path: string }[] };
      expect(listing.pages.map(p => p.path)).toEqual(["pages/guides/quick start.md", filename, "docs/pages/guide.mdx"]);
      expect(JSON.stringify(listing)).not.toContain("fake-installation-token");
      const page = await (await open()).json() as { id: string; source: string };
      expect(page.source).toBe(original);
      const url = "/pages/" + page.id;
      const noop = await editorRequest("POST", url + "/publish", { revision: 0 });
      expect(await noop.json()).toMatchObject({ unchanged: true });
      expect(github.commits()).toHaveLength(0);
      const source = original.replace("world", "reader");
      expect((await editorRequest("PUT", url, { source, revision: 1 })).status).toBe(200);
      expect((await editorRequest("PUT", url, { source: "stale", revision: 1 })).status).toBe(409);
      expect(await (await open()).json()).toMatchObject({ id: page.id, source, status: "draft", revision: 2 });
      expect((await editorRequest("POST", url + "/publish", { revision: 2 })).status).toBe(200);
      expect(github.commits()).toHaveLength(1);
      expect(github.commits()[0].path).toBe("/repos/acme/docs/contents/" + filename);
      expect(JSON.parse(github.commits()[0].body)).toMatchObject({
        branch: "main", sha: "original", content: Buffer.from(source).toString("base64"),
      });
    });

    it("requires a fresh comparison before a conflict PR and never changes main", async () => {
      const github = repository();
      const { id } = await (await open()).json() as { id: string };
      const path = "/pages/" + id;
      await editorRequest("PUT", path, { revision: 0, source: "Mine" });
      github.state.sha = "outside";
      github.state.text = "Theirs";
      const conflict = await editorRequest("POST", path + "/publish", { revision: 1 });
      expect(conflict.status).toBe(409);
      expect(await conflict.json()).toMatchObject({ conflict: { sha: "outside", source: "Theirs" } });
      const pull = (reviewed: string) => editorRequest("POST", path + "/publish", { revision: 1, pull: true, reviewed });
      expect((await pull("older")).status).toBe(409);
      expect(github.commits()).toHaveLength(0);
      expect(await (await pull("outside")).json()).toEqual({ ok: true, pullRequest: "https://github.com/acme/docs/pull/7" });
      const commit = JSON.parse(github.commits()[0].body);
      expect(commit.branch).toMatch(/^tome\/edit-/);
      expect(commit.sha).toBe("outside");
      expect(github.posts).toMatchObject([
        { path: "git/refs", body: { ref: "refs/heads/" + commit.branch, sha: "root" } },
        { path: "pulls", body: { base: "main", head: commit.branch } },
      ]);
      expect(await (await editorRequest("GET", path)).json()).toMatchObject({ status: "draft", source: "Mine" });
    });

    it("reports missing PR permission and leaves the draft and base branch intact", async () => {
      const github = repository();
      github.state.deniedPR = true;
      const { id } = await (await open()).json() as { id: string };
      await editorRequest("PUT", "/pages/" + id, { revision: 0, source: "Mine" });
      const res = await editorRequest("POST", "/pages/" + id + "/publish", { revision: 1, pull: true });
      expect(res.status).toBe(403);
      expect(await res.json()).toMatchObject({ error: expect.stringContaining("Pull requests") });
      expect(JSON.parse(github.commits()[0].body).branch).not.toBe("main");
      expect(await (await editorRequest("GET", "/pages/" + id)).json()).toMatchObject({ status: "draft", source: "Mine" });
    });

    it("explains missing Contents permission", async () => {
      const github = repository();
      github.state.denied = true;
      const { id } = await (await open()).json() as { id: string };
      await editorRequest("PUT", "/pages/" + id, { revision: 0, source: "Mine" });
      const res = await editorRequest("POST", "/pages/" + id + "/publish", { revision: 1 });
      expect(res.status).toBe(403);
      expect(await res.json()).toMatchObject({ error: expect.stringContaining("Contents") });
    });

    it("checks UTF-8 bytes on open and save, including the exact limit", async () => {
      const github = repository();
      const limit = "é".repeat(512 * 1024);
      github.state.text = limit + "x";
      expect((await open()).status).toBe(413);
      github.state.text = "Small";
      const { id } = await (await open()).json() as { id: string };
      const put = (source: string) => editorRequest("PUT", "/pages/" + id, { source, revision: 0 });
      const rejected = await put(limit + "x");
      expect(rejected.status).toBe(413);
      expect(await rejected.json()).toMatchObject({ error: expect.stringContaining("1 MiB") });
      expect((await put(limit)).status).toBe(200);
    });

    it("replaces frequent autosaves and keeps the starting draft and publication", async () => {
      const github = repository();
      const { id } = await (await open()).json() as { id: string };
      const path = "/pages/" + id;
      const save = async (revision: number, session: string) => {
        expect((await editorRequest("PUT", path + "?session=" + session, { revision, source: "Edit " + revision })).status).toBe(200);
      };
      const history = async () => (await env.TOME_DB.prepare(
        "SELECT content FROM editor_versions WHERE page_id = ? ORDER BY rowid",
      ).bind(id).all()).results.map(row => row.content);
      await save(0, "a");
      await save(1, "a");
      expect(await history()).toEqual([github.state.text, "Edit 1"]);
      await save(2, "b");
      await save(3, "b");
      expect(await history()).toEqual([github.state.text, "Edit 1", "Edit 3"]);
      expect((await editorRequest("POST", path + "/publish", { revision: 4 })).status).toBe(200);
      await save(5, "b");
      await save(6, "b");
      expect(await history()).toEqual([github.state.text, "Edit 1", "Edit 3", "Edit 6"]);
    });

    it("bounds autosave history and serves only the selected page’s snapshots", async () => {
      repository();
      const { id } = await (await open()).json() as { id: string };
      const path = "/pages/" + id;
      for (let revision = 0; revision < 32; revision++) {
        await env.TOME_DB.prepare("UPDATE editor_versions SET window_start = window_start - 600 WHERE page_id = ?")
          .bind(id).run();
        expect((await editorRequest("PUT", path, { source: "Text " + revision, revision })).status).toBe(200);
      }
      const versions = await (await editorRequest("GET", path + "/versions")).json() as { id: string }[];
      expect(versions).toHaveLength(30);
      expect(await (await editorRequest("GET", path + "/versions/" + versions[29].id)).json()).toEqual({ source: original });
      expect(await (await editorRequest("GET", path + "/versions/" + versions[0].id)).json()).toEqual({ source: "Text 31" });
      expect((await editorRequest("GET", "/pages/pg1/versions/" + versions[0].id)).status).toBe(404);
    });

    it.each(["../x.md", "a/./x.md", "%2e%2e/x.md", "a\\x.md", "a.js", "a.md/../x.md", "a.md/"])("rejects %s", async path => {
      const github = repository();
      const res = await editorRequest("POST", "/pages", { projectSlug: "my-docs", path });
      expect(res.status).toBe(400);
      expect(github.commits()).toHaveLength(0);
    });

    it("denies another owner's project and pages on every operation", async () => {
      const github = repository();
      await env.TOME_DB.prepare("INSERT INTO users(id,email,api_token) VALUES ('other','other@example.test','other')").run();
      await env.TOME_DB.prepare("UPDATE projects SET user_id = 'other'").run();
      for (const response of await Promise.all([list(), open(), publish(), editorRequest("GET", "/pages/pg1"),
        editorRequest("PUT", "/pages/pg1", { source: "x", revision: 0 }), editorRequest("GET", "/pages/pg1/versions"),
        editorRequest("GET", "/pages/pg1/versions/v"), editorRequest("DELETE", "/pages/pg1")])) {
        expect(response.status).toBe(404);
      }
      expect(github.commits()).toHaveLength(0);
    });
  });
});
