import { describe, it, expect, vi, beforeAll, beforeEach, afterAll, afterEach } from "vitest";
import { Hono } from "hono";
import app from "../index.js";
import { github } from "./github.js";
import { auth } from "../middleware/auth.js";
import { createLocalEnv } from "../test-support/local-env.js";
import type { Env, User } from "../types.js";

// ── Helpers ──────────────────────────────────────────────

const WEBHOOK_SECRET = "test-webhook-secret";
const REPO = "acme/docs";
const REPO_INSTALLATION_ID = 777;
const OWNER = { id: "u1", token: "tome_test123", githubId: 5001 };
const OTHER = { id: "u2", token: "tome_other456", githubId: 5002 };

let env: Env;
let dispose: () => Promise<void>;

beforeAll(async () => {
  const local = await createLocalEnv();
  dispose = local.dispose;
  env = {
    ...local.env,
    GITHUB_APP_ID: "12345",
    GITHUB_APP_PRIVATE_KEY: await generatePrivateKey(),
    GITHUB_APP_WEBHOOK_SECRET: WEBHOOK_SECRET,
  };
});

afterAll(() => dispose());

beforeEach(async () => {
  // GitHub failures are logged on purpose. Keep them out of the test output.
  vi.spyOn(console, "error").mockImplementation(() => {});
  await env.TOME_DB.batch([
    env.TOME_DB.prepare("DELETE FROM deployments"),
    env.TOME_DB.prepare("DELETE FROM projects"),
    env.TOME_DB.prepare("DELETE FROM users"),
  ]);
  for (const user of [OWNER, OTHER]) {
    await env.TOME_DB.prepare("INSERT INTO users (id, email, api_token, github_user_id) VALUES (?, ?, ?, ?)")
      .bind(user.id, `${user.id}@example.test`, user.token, user.githubId).run();
  }
  await env.TOME_DB.prepare("INSERT INTO projects (id, user_id, slug, name) VALUES ('p1', ?, 'my-docs', 'my-docs')")
    .bind(OWNER.id).run();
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

interface GitHubStubOptions {
  /** Repository permission by GitHub account id. GitHub answers 404 for any other account. */
  permissions?: Record<number, string>;
  dispatch?: () => Response;
  comment?: () => Response;
}

/** Answers with the response shapes in GitHub's REST docs and records each request. */
function stubGitHub({
  permissions = {},
  dispatch = () => new Response(null, { status: 204 }),
  comment = () => Response.json({ id: 1 }, { status: 201 }),
}: GitHubStubOptions = {}) {
  const requests: Array<{ method: string; path: string; body: string }> = [];

  vi.stubGlobal("fetch", async (url: string, init: RequestInit = {}) => {
    const path = new URL(url).pathname;
    requests.push({ method: init.method ?? "GET", path, body: String(init.body ?? "") });

    if (path === `/repos/${REPO}/installation`) {
      return Response.json({ id: REPO_INSTALLATION_ID, account: { login: "acme" }, target_type: "Organization" });
    }
    if (/^\/app\/installations\/\d+\/access_tokens$/.test(path)) {
      return Response.json({ token: "fake-installation-token", expires_at: "2030-01-01T00:00:00Z" }, { status: 201 });
    }
    const accountId = Number(path.match(/^\/user\/(\d+)$/)?.[1]);
    if (accountId) {
      return Response.json({ id: accountId, login: `user-${accountId}`, type: "User" });
    }
    const memberId = Number(path.match(/\/collaborators\/user-(\d+)\/permission$/)?.[1]);
    if (permissions[memberId]) {
      const permission = permissions[memberId];
      return Response.json({ permission, role_name: permission, user: { id: memberId, login: `user-${memberId}` } });
    }
    if (path.endsWith("/dispatches")) return dispatch();
    if (path.endsWith("/comments") || path.endsWith("/comments/1")) return comment();
    return Response.json({ message: "Not Found", status: "404" }, { status: 404 });
  });

  return {
    requests,
    dispatches: () => requests.filter((r) => r.path.endsWith("/dispatches")),
    comments: () => requests.filter((r) => r.path.endsWith("/comments")),
  };
}

function request(path: string, init: RequestInit = {}, bindings: Env = env) {
  const app = new Hono<{ Bindings: Env; Variables: { user: User } }>();
  app.use("/api/github/connect", auth);
  app.use("/api/github/status/*", auth);
  app.route("/api/github", github);
  return app.request(`/api/github${path}`, {
    ...init,
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${OWNER.token}`, ...init.headers },
  }, bindings);
}

function connect(body: Record<string, unknown> = {}) {
  return request("/connect", {
    method: "POST",
    body: JSON.stringify({ slug: "my-docs", repository: REPO, ...body }),
  });
}

function connection(projectId = "p1") {
  return env.TOME_DB.prepare("SELECT github_repo, github_installation_id, github_branch FROM projects WHERE id = ?")
    .bind(projectId).first();
}

/** Writes a connection directly to the database, as rows saved before the access check exist. */
async function insertConnectedProject(id: string, userId: string, slug: string) {
  await env.TOME_DB.prepare(
    `INSERT INTO projects (id, user_id, slug, name, github_repo, github_installation_id, github_branch)
     VALUES (?, ?, ?, ?, ?, ?, 'main')`,
  ).bind(id, userId, slug, slug, REPO, REPO_INSTALLATION_ID).run();
}

async function signPayload(payload: string, secret: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const mac = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payload));
  const hex = Array.from(new Uint8Array(mac))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
  return `sha256=${hex}`;
}

async function sendWebhook(event: string, payload: Record<string, unknown>) {
  const body = JSON.stringify(payload);
  const res = await request("/webhook", {
    method: "POST",
    headers: { "x-github-event": event, "x-hub-signature-256": await signPayload(body, WEBHOOK_SECRET) },
    body,
  });
  return { status: res.status, body: await res.json() as any };
}

const repository = { id: 123, full_name: REPO, default_branch: "main" };
const installation = { id: REPO_INSTALLATION_ID };

function push() {
  return sendWebhook("push", { ref: "refs/heads/main", repository, installation });
}

function openPullRequest(headRepo: { id: number } | null = repository, ref = "new-guide") {
  return sendWebhook("pull_request", {
    action: "opened",
    number: 7,
    pull_request: {
      head: { ref, sha: "abc", repo: headRepo },
      base: { ref: "main", repo: repository },
      title: "New guide",
    },
    repository,
    installation,
  });
}

// ── Webhook tests ───────────────────────────────────────

describe("GitHub webhook handler", () => {
  it("rejects requests without valid signature", async () => {
    const res = await request("/webhook", {
      method: "POST",
      headers: { "x-github-event": "push", "x-hub-signature-256": "sha256=invalid" },
      body: JSON.stringify({ ref: "refs/heads/main" }),
    });
    expect(res.status).toBe(401);
  });

  it("accepts requests with valid signature", async () => {
    const { status } = await sendWebhook("push", {
      ref: "refs/heads/main",
      repository: { full_name: "test/repo", default_branch: "main" },
      installation: { id: 999 },
    });
    expect(status).toBe(200);
  });

  it("ignores unhandled events", async () => {
    const { status, body } = await sendWebhook("installation", { action: "created" });
    expect(status).toBe(200);
    expect(body.message).toContain("Ignored");
  });

  it("returns 503 when GitHub App not configured", async () => {
    const res = await request("/webhook", {
      method: "POST",
      headers: { "x-github-event": "push" },
      body: "{}",
    }, { ...env, GITHUB_APP_WEBHOOK_SECRET: "" });
    expect(res.status).toBe(503);
  });
});

describe("builds started by a webhook", () => {
  it.each([{ id: 456 }, null])("ignores a PR from a fork or missing head repository (%j)", async (headRepo) => {
    await insertConnectedProject("p2", OWNER.id, "acme-docs");
    const github = stubGitHub({ permissions: { [OWNER.githubId]: "write" } });

    const { status } = await openPullRequest(headRepo, "main");

    expect(status).toBe(200);
    expect(github.requests).toHaveLength(0);
  });

  it.each([
    { ref: "refs/heads/main", deleted: true, branch: "main" },
    { ref: "refs/tags/main", deleted: false, branch: "refs/tags/main" },
    { ref: "refs/heads/Main", deleted: false, branch: "main" },
  ])("ignores $ref with deleted=$deleted for branch $branch", async ({ ref, deleted, branch }) => {
    await insertConnectedProject("p2", OWNER.id, "acme-docs");
    await env.TOME_DB.prepare("UPDATE projects SET github_branch = ? WHERE id = 'p2'").bind(branch).run();
    const github = stubGitHub({ permissions: { [OWNER.githubId]: "write" } });

    const { status } = await sendWebhook("push", { ref, deleted, repository, installation });

    expect(status).toBe(200);
    expect(github.requests).toHaveLength(0);
  });

  it("matches a repository regardless of case", async () => {
    await insertConnectedProject("p2", OWNER.id, "acme-docs");
    await env.TOME_DB.prepare("UPDATE projects SET github_repo = 'Acme/Docs' WHERE id = 'p2'").run();
    const github = stubGitHub({ permissions: { [OWNER.githubId]: "write" } });

    await push();

    expect(github.dispatches()).toHaveLength(1);
  });

  it("limits the installation token to the connected repository", async () => {
    await insertConnectedProject("p2", OWNER.id, "acme-docs");
    const github = stubGitHub({ permissions: { [OWNER.githubId]: "write" } });

    await push();

    const tokenRequest = github.requests.find((r) => r.path.endsWith("/access_tokens"));
    expect(tokenRequest?.body).toBe(JSON.stringify({ repositories: ["docs"] }));
  });

  it("starts a push build without sending the user's API token", async () => {
    await insertConnectedProject("p2", OWNER.id, "acme-docs");
    const github = stubGitHub({ permissions: { [OWNER.githubId]: "write" } });

    const { status, body } = await push();

    expect(status).toBe(200);
    expect(github.dispatches()).toHaveLength(1);
    const [dispatch] = github.dispatches();
    expect(dispatch.path).toBe(`/repos/${REPO}/actions/workflows/tome-deploy.yml/dispatches`);
    expect.soft(JSON.parse(dispatch.body)).toEqual({ ref: "main", inputs: { project_slug: "acme-docs" } });
    expect(github.requests.map((r) => r.body).join()).not.toContain(OWNER.token);
    expect(body).toEqual({ ok: true, builds: [{ slug: "acme-docs", dispatched: true }] });
  });

  it("starts a preview build and comments the URL without sending the user's API token", async () => {
    await insertConnectedProject("p2", OWNER.id, "acme-docs");
    const github = stubGitHub({ permissions: { [OWNER.githubId]: "admin" } });

    const { body } = await openPullRequest();

    expect(github.dispatches()).toHaveLength(1);
    expect.soft(JSON.parse(github.dispatches()[0].body)).toEqual({
      ref: "new-guide",
      inputs: { project_slug: "acme-docs", preview: "true", pr_number: "7" },
    });
    expect(github.requests.map((r) => r.body).join()).not.toContain(OWNER.token);
    expect(github.comments().map((r) => r.path)).toEqual([`/repos/${REPO}/issues/7/comments`]);
    expect(JSON.parse(github.comments()[0].body).body).toContain("https://acme-docs--new-guide.tome.center");
    expect(body).toEqual({ ok: true, builds: [{ slug: "acme-docs", dispatched: true }] });
  });

  it("logs and skips the comment if the branch cannot form a preview URL", async () => {
    await insertConnectedProject("p2", OWNER.id, "acme-docs");
    const github = stubGitHub({ permissions: { [OWNER.githubId]: "write" } });

    const { body } = await openPullRequest(repository, "___");

    expect(body).toEqual({ ok: true, builds: [{ slug: "acme-docs", dispatched: true }] });
    expect(github.comments()).toEqual([]);
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining("preview URL"));
  });

  it("still reports a preview build as started when GitHub refuses the comment", async () => {
    await insertConnectedProject("p2", OWNER.id, "acme-docs");
    const github = stubGitHub({
      permissions: { [OWNER.githubId]: "write" },
      comment: () => Response.json({ message: "Resource not accessible by integration" }, { status: 403 }),
    });

    const { status, body } = await openPullRequest();

    expect(status).toBe(200);
    expect(github.comments()).toHaveLength(1);
    expect(body).toEqual({ ok: true, builds: [{ slug: "acme-docs", dispatched: true }] });
  });

  it.each([
    ["push", "read", push], ["push", "no", push],
    ["pull request", "read", openPullRequest], ["pull request", "no", openPullRequest],
  ])("sends nothing on a %s when the project owner has %s access", async (_event, permission, send) => {
    await insertConnectedProject("p2", OTHER.id, "attacker-docs");
    const github = stubGitHub({ permissions: permission === "no" ? {} : { [OTHER.githubId]: permission } });

    const { body } = await send();

    expect.soft(github.dispatches()).toEqual([]);
    expect.soft(github.comments()).toEqual([]);
    expect(body).toMatchObject({ ok: false, builds: [{ slug: "attacker-docs", dispatched: false }] });
  });

  it("sends nothing for an owner who has not signed in with GitHub", async () => {
    await insertConnectedProject("p2", OWNER.id, "acme-docs");
    await env.TOME_DB.prepare("UPDATE users SET github_user_id = NULL").run();
    const github = stubGitHub({ permissions: { [OWNER.githubId]: "admin" } });

    const { body } = await push();

    expect.soft(github.requests).toEqual([]);
    expect(body.builds[0].reason).toContain("Sign in to Tome with GitHub");
  });

  it.each([["push", push], ["pull request", openPullRequest]])(
    "builds only the permitted owner's project on a %s when several share a repo and branch",
    async (_event, send) => {
      // The unverified connection is older, so a query for one row returns it first.
      await insertConnectedProject("p2", OTHER.id, "attacker-docs");
      await insertConnectedProject("p3", OWNER.id, "acme-docs");
      const github = stubGitHub({ permissions: { [OWNER.githubId]: "write", [OTHER.githubId]: "read" } });

      const { body } = await send();

      expect(github.dispatches().map((r) => JSON.parse(r.body).inputs.project_slug)).toEqual(["acme-docs"]);
      expect(body.builds).toEqual([
        { slug: "attacker-docs", dispatched: false, reason: expect.stringContaining(REPO) },
        { slug: "acme-docs", dispatched: true },
      ]);
    },
  );

  it.each([
    ["push", 422, "Required input 'tome_token' not provided", push],
    ["push", 403, "Resource not accessible by integration", push],
    ["pull request", 422, "Unexpected inputs provided: [\"preview\"]", openPullRequest],
    ["pull request", 404, "Not Found", openPullRequest],
  ])("reports GitHub's reason when a %s build fails with %i", async (_event, status, message, send) => {
    await insertConnectedProject("p2", OWNER.id, "acme-docs");
    const github = stubGitHub({
      permissions: { [OWNER.githubId]: "write" },
      dispatch: () => Response.json({ message, status: String(status) }, { status }),
    });

    const { body } = await send();

    expect(github.dispatches()).toHaveLength(1);
    expect.soft(body).toMatchObject({ ok: false, builds: [{ slug: "acme-docs", dispatched: false }] });
    expect.soft(body.builds?.[0].reason).toContain(`${status}: ${message}`);
    if (send === openPullRequest) {
      expect(github.comments()).toHaveLength(1);
      expect(github.comments()[0].body).toContain("Preview failed");
    } else expect(github.comments()).toEqual([]);
  });

  it("updates one comment through failure, reopen, publish and close", async () => {
    await insertConnectedProject("p2", OWNER.id, "acme-docs");
    const git = stubGitHub({ permissions: { [OWNER.githubId]: "write" } });
    const pr = (action: string, sha: string) => sendWebhook("pull_request", {
      action, number: 7, repository, pull_request: {
        head: { ref: "guide", sha, repo: repository }, base: { ref: "main", repo: repository },
      },
    });
    const failure = (sha: string) => sendWebhook("workflow_run", {
      action: "completed", repository, workflow_run: { event: "workflow_dispatch", conclusion: "failure",
        path: ".github/workflows/tome-deploy.yml", display_title: "Tome preview acme-docs #7",
        head_branch: "guide", head_sha: sha },
    });
    await pr("opened", "abc");
    await pr("synchronize", "def");
    await failure("abc");
    const edits = () => git.requests.filter(r => r.method === "PATCH");
    expect(edits()).toHaveLength(1);
    await failure("def");
    expect(edits().at(-1)?.body).toContain("Preview failed");
    await pr("closed", "def");
    await pr("reopened", "def");
    expect(git.dispatches()).toHaveLength(3);
    const post = (route: string, body: string, headers = {}) => app.request("/api/deploy/" + route, {
      method: "POST", body, headers: { Host: "localhost", Authorization: "Bearer " + OWNER.token, ...headers },
    }, env);
    const stale = await post("start", JSON.stringify({ slug: "acme-docs", preview: true,
      branch: "guide", commitSha: "abc", files: { "index.html": "index" } }));
    expect(stale.status).toBe(409);
    const started = await post("start", JSON.stringify({ slug: "acme-docs", preview: true,
      branch: "guide", commitSha: "def", files: { "index.html": "index" } }));
    const { deploymentId } = await started.json() as { deploymentId: string };
    expect((await post("upload", "docs", { "X-File-Path": "index.html",
      "X-File-Hash": "index", "X-Deployment-Id": deploymentId })).status).toBe(200);
    expect((await post("finalize", JSON.stringify({ deploymentId }))).status).toBe(200);
    await failure("def");
    expect(edits().at(-1)?.body).toContain("Preview ready at https://acme-docs--guide.tome.center");
    expect(edits().at(-1)?.body).toContain("def");
    await pr("closed", "def");
    expect(git.comments()).toHaveLength(1);
    expect(edits().every(r => r.path === "/repos/acme/docs/issues/comments/1")).toBe(true);
    expect((await env.TOME_BUCKET.list()).objects).toHaveLength(0);
    expect(await env.TOME_DB.prepare("SELECT status FROM deployments").first("status")).toBe("expired");
  });
});

// ── Connect/Disconnect tests ────────────────────────────

describe("GitHub connect/disconnect", () => {
  it.each(["write", "admin"])("connects a repository when the user has %s access", async (permission) => {
    const github = stubGitHub({ permissions: { [OWNER.githubId]: permission } });

    const res = await connect();

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, repository: REPO, branch: "main" });
    expect(await connection()).toEqual({
      github_repo: REPO,
      github_installation_id: REPO_INSTALLATION_ID,
      github_branch: "main",
    });
    expect(github.requests.map((r) => `${r.method} ${r.path}`)).toEqual([
      `GET /repos/${REPO}/installation`,
      `POST /app/installations/${REPO_INSTALLATION_ID}/access_tokens`,
      `GET /user/${OWNER.githubId}`,
      `GET /repos/${REPO}/collaborators/user-${OWNER.githubId}/permission`,
    ]);
  });

  it("connects with custom branch", async () => {
    stubGitHub({ permissions: { [OWNER.githubId]: "write" } });

    const res = await connect({ repository: `https://github.com/${REPO}`, branch: "develop" });

    expect(res.status).toBe(200);
    expect((await res.json() as any).branch).toBe("develop");
    expect(await connection()).toMatchObject({ github_repo: REPO, github_branch: "develop" });
  });

  it("ignores an installationId in the request body", async () => {
    const github = stubGitHub({ permissions: { [OWNER.githubId]: "write" } });

    const res = await connect({ installationId: 99999 });

    expect(res.status).toBe(200);
    expect(await connection()).toMatchObject({ github_installation_id: REPO_INSTALLATION_ID });
    expect(github.requests.some((r) => r.path.includes("99999"))).toBe(false);
  });

  it.each(["read", "none", "no"])("refuses to connect a repository when the user has %s access", async (permission) => {
    stubGitHub({ permissions: permission === "no" ? {} : { [OWNER.githubId]: permission } });

    const res = await connect({ installationId: REPO_INSTALLATION_ID });

    expect.soft(res.status).toBe(403);
    expect(await connection()).toMatchObject({ github_repo: null, github_installation_id: null });
  });

  it("asks a user without a GitHub id to sign in with GitHub first", async () => {
    await env.TOME_DB.prepare("UPDATE users SET github_user_id = NULL").run();
    const github = stubGitHub({ permissions: { [OWNER.githubId]: "admin" } });

    const res = await connect({ installationId: REPO_INSTALLATION_ID });

    expect.soft(res.status).toBe(403);
    expect.soft((await res.json() as any).error).toContain("Sign in to Tome with GitHub");
    expect(github.requests).toEqual([]);
    expect(await connection()).toMatchObject({ github_repo: null });
  });

  it("rejects invalid repository format", async () => {
    const res = await connect({ repository: "not a valid repo" });
    expect(res.status).toBe(400);
  });

  it("rejects when project not found", async () => {
    const res = await connect({ slug: "nonexistent" });
    expect(res.status).toBe(404);
  });

  it("disconnects a repository", async () => {
    await insertConnectedProject("p2", OWNER.id, "acme-docs");

    const res = await request("/connect", { method: "DELETE", body: JSON.stringify({ slug: "acme-docs" }) });

    expect(res.status).toBe(200);
    expect((await res.json() as any).ok).toBe(true);
    expect(await connection("p2")).toEqual({ github_repo: null, github_installation_id: null, github_branch: null });
  });
});

// ── Status endpoint tests ───────────────────────────────

describe("GitHub status", () => {
  it("returns connected status when repo is linked", async () => {
    await insertConnectedProject("p2", OWNER.id, "acme-docs");

    const res = await request("/status/acme-docs");

    expect(res.status).toBe(200);
    const body = await res.json() as any;
    expect(body.connected).toBe(true);
    expect(body.repository).toBe(REPO);
  });

  it("returns disconnected status when no repo linked", async () => {
    const res = await request("/status/my-docs");
    expect(res.status).toBe(200);
    expect((await res.json() as any).connected).toBe(false);
  });
});
