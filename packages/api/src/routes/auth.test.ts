import { describe, it, expect, vi, beforeAll, beforeEach, afterAll, afterEach } from "vitest";
import { Hono } from "hono";
import type { Env, User } from "../types.js";
import { auth } from "../middleware/auth.js";
import { createLocalEnv } from "../test-support/local-env.js";
import { authRoutes } from "./auth.js";

const testUser: User = {
  id: "u1",
  email: "test@example.com",
  name: "Test User",
  avatar_url: null,
  api_token: "tome_abc123",
  stripe_customer_id: null,
  plan: "community",
  created_at: "2025-01-01",
  updated_at: "2025-01-01",
};

function mockDb(options: { user?: User | null } = {}) {
  const user = options.user === undefined ? testUser : options.user;
  return {
    prepare: vi.fn().mockReturnValue({
      bind: vi.fn().mockReturnValue({
        first: vi.fn().mockResolvedValue(user),
        all: vi.fn().mockResolvedValue({ results: user ? [user] : [] }),
        run: vi.fn().mockResolvedValue({ success: true }),
      }),
    }),
  } as unknown as D1Database;
}

function makeEnv(db: D1Database, overrides: Partial<Env> = {}) {
  return {
    TOME_DB: db,
    GITHUB_CLIENT_ID: "gh_test",
    GITHUB_CLIENT_SECRET: "gh_secret",
    GOOGLE_CLIENT_ID: "",
    GOOGLE_CLIENT_SECRET: "",
    ...overrides,
  } as Env;
}

function makeApp() {
  const app = new Hono<{ Bindings: Env; Variables: { user: User } }>();
  app.use("/me", auth);
  app.route("/", authRoutes);
  return app;
}

describe("auth routes", () => {
  describe("GET /providers", () => {
    it("returns GitHub when GITHUB_CLIENT_ID is set", async () => {
      const app = makeApp();
      const env = makeEnv(mockDb(), { GITHUB_CLIENT_ID: "gh_test" } as Partial<Env>);
      const res = await app.request("/providers", {}, env);
      expect(res.status).toBe(200);
      const body = await res.json() as any;
      expect(body.providers).toHaveLength(1);
      expect(body.providers[0].id).toBe("github");
      expect(body.providers[0].authorizeUrl).toContain("github.com/login/oauth/authorize");
    });

    it("returns both providers when both are configured", async () => {
      const app = makeApp();
      const env = makeEnv(mockDb(), {
        GITHUB_CLIENT_ID: "gh_test",
        GOOGLE_CLIENT_ID: "ggl_test",
      } as Partial<Env>);
      const res = await app.request("/providers", {}, env);
      const body = await res.json() as any;
      expect(body.providers).toHaveLength(2);
      expect(body.providers.map((p: any) => p.id)).toEqual(["github", "google"]);
    });

    it("returns empty providers when none configured", async () => {
      const app = makeApp();
      const env = makeEnv(mockDb(), {
        GITHUB_CLIENT_ID: "",
        GOOGLE_CLIENT_ID: "",
      } as Partial<Env>);
      const res = await app.request("/providers", {}, env);
      const body = await res.json() as any;
      expect(body.providers).toHaveLength(0);
    });
  });

  describe("POST /token", () => {
    it("validates a valid token", async () => {
      const app = makeApp();
      const env = makeEnv(mockDb());
      const res = await app.request("/token", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token: "tome_abc123" }),
      }, env);
      expect(res.status).toBe(200);
      const body = await res.json() as any;
      expect(body.token).toBe("tome_abc123");
      expect(body.email).toBe("test@example.com");
    });

    it("rejects missing token with 400", async () => {
      const app = makeApp();
      const env = makeEnv(mockDb());
      const res = await app.request("/token", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      }, env);
      expect(res.status).toBe(400);
    });

    it("rejects invalid format token with 400", async () => {
      const app = makeApp();
      const env = makeEnv(mockDb());
      const res = await app.request("/token", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token: "not_a_tome_token" }),
      }, env);
      expect(res.status).toBe(400);
      const body = await res.json() as any;
      expect(body.error).toContain("Invalid token format");
    });

    it("rejects valid format but unknown token with 401", async () => {
      const app = makeApp();
      const env = makeEnv(mockDb({ user: null }));
      const res = await app.request("/token", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token: "tome_unknown" }),
      }, env);
      expect(res.status).toBe(401);
    });
  });

  describe("GET /me", () => {
    it("returns user info when authenticated", async () => {
      const app = makeApp();
      const env = makeEnv(mockDb());
      const res = await app.request("/me", {
        headers: { Authorization: "Bearer tome_abc123" },
      }, env);
      expect(res.status).toBe(200);
      const body = await res.json() as any;
      expect(body.email).toBe("test@example.com");
      expect(body.plan).toBe("community");
      expect(body.hasBillingAccount).toBe(false);
    });

    it("reports a linked billing account on Community without exposing the customer ID", async () => {
      const user = { ...testUser, stripe_customer_id: "cus_existing" };
      const res = await makeApp().request("/me", {
        headers: { Authorization: "Bearer tome_abc123" },
      }, makeEnv(mockDb({ user })));
      const body = await res.json();
      expect(body).toMatchObject({ plan: "community", hasBillingAccount: true });
      expect(JSON.stringify(body)).not.toContain("cus_existing");
    });

    it("returns 401 when not authenticated", async () => {
      const app = makeApp();
      const env = makeEnv(mockDb({ user: null }));
      const res = await app.request("/me", {}, env);
      expect(res.status).toBe(401);
    });

    it("returns 401 with invalid token", async () => {
      const app = makeApp();
      const env = makeEnv(mockDb({ user: null }));
      const res = await app.request("/me", {
        headers: { Authorization: "Bearer invalid" },
      }, env);
      expect(res.status).toBe(401);
    });
  });

  describe("POST /oauth/callback", () => {
    it("rejects missing provider or code", async () => {
      const app = makeApp();
      const env = makeEnv(mockDb());
      const res = await app.request("/oauth/callback", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider: "", code: "" }),
      }, env);
      expect(res.status).toBe(400);
    });

    it("rejects unknown provider", async () => {
      const app = makeApp();
      const env = makeEnv(mockDb());
      const res = await app.request("/oauth/callback", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider: "twitter", code: "abc", redirectUri: "http://localhost" }),
      }, env);
      expect(res.status).toBe(400);
      const body = await res.json() as any;
      expect(body.error).toContain("Unknown provider");
    });
  });
});

describe("OAuth sign-in with local D1", () => {
  const EXISTING = { id: "existing", email: "owner@example.test", token: "tome_existing" };
  const GITHUB_ID = 5001;
  let env: Env;
  let dispose: () => Promise<void>;

  beforeAll(async () => {
    ({ env, dispose } = await createLocalEnv());
  });

  afterAll(() => dispose());

  beforeEach(async () => {
    await env.TOME_DB.prepare("DELETE FROM users").run();
    await env.TOME_DB.prepare("INSERT INTO users (id, email, api_token) VALUES (?, ?, ?)")
      .bind(EXISTING.id, EXISTING.email, EXISTING.token).run();
  });

  afterEach(() => vi.unstubAllGlobals());

  function stubProviders(responses: Record<string, unknown>) {
    vi.stubGlobal("fetch", async (url: string) => {
      const body = responses[url];
      return body ? Response.json(body) : Response.json({ message: "Not Found" }, { status: 404 });
    });
  }

  function stubGitHub(
    emails: Array<{ email: string; primary: boolean; verified: boolean }>,
    profile: { id?: number; email?: string | null } = {},
  ) {
    stubProviders({
      "https://github.com/login/oauth/access_token": { access_token: "fake-oauth-token", token_type: "bearer" },
      "https://api.github.com/user": { id: GITHUB_ID, login: "owner", name: "Owner", email: null, ...profile },
      "https://api.github.com/user/emails": emails,
    });
  }

  function stubGoogle(profile: Record<string, unknown>) {
    stubProviders({
      "https://oauth2.googleapis.com/token": { access_token: "fake-oauth-token" },
      "https://www.googleapis.com/oauth2/v2/userinfo": { id: "1", name: "Owner", ...profile },
    });
  }

  async function signIn(provider: "github" | "google", extra: Record<string, unknown> = {}) {
    const res = await makeApp().request("/oauth/callback", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ provider, code: "code", redirectUri: "http://localhost", ...extra }),
    }, env);
    return { status: res.status, body: await res.json() as { token?: string; email?: string; error?: string } };
  }

  async function githubUserIdOf(email: string) {
    return env.TOME_DB.prepare("SELECT github_user_id FROM users WHERE email = ?")
      .bind(email).first("github_user_id");
  }

  async function userCount() {
    return env.TOME_DB.prepare("SELECT COUNT(*) AS total FROM users").first("total");
  }

  it("refuses a GitHub account whose only email is not verified", async () => {
    stubGitHub([{ email: EXISTING.email, primary: true, verified: false }]);

    const { status, body } = await signIn("github");

    expect.soft(status).toBe(400);
    expect.soft(body.error).toContain("verified email");
    expect.soft(body.token).toBeUndefined();
    expect(await githubUserIdOf(EXISTING.email)).toBeNull();
  });

  it("ignores a public profile email that is not in the verified list", async () => {
    stubGitHub([
      { email: EXISTING.email, primary: false, verified: false },
      { email: "attacker@example.test", primary: true, verified: true },
    ], { email: EXISTING.email });

    const { status, body } = await signIn("github");

    expect(status).toBe(200);
    expect.soft(body.email).toBe("attacker@example.test");
    expect(body.token).not.toBe(EXISTING.token);
  });

  it("keeps matching an account by its verified public profile email", async () => {
    stubGitHub([
      { email: "primary@example.test", primary: true, verified: true },
      { email: EXISTING.email, primary: false, verified: true },
    ], { email: EXISTING.email });

    const { status, body } = await signIn("github");

    expect(status).toBe(200);
    expect(body.token).toBe(EXISTING.token);
  });

  it("uses the verified primary email when the profile email is private", async () => {
    stubGitHub([
      { email: "other@example.test", primary: false, verified: true },
      { email: EXISTING.email, primary: true, verified: true },
    ]);

    expect((await signIn("github")).body.token).toBe(EXISTING.token);
  });

  it("falls back to any verified email when the primary email is not verified", async () => {
    stubGitHub([
      { email: "primary@example.test", primary: true, verified: false },
      { email: EXISTING.email, primary: false, verified: true },
    ]);

    expect((await signIn("github")).body.token).toBe(EXISTING.token);
  });

  it("records the GitHub account id for a new user and never reads it from the client", async () => {
    stubGitHub([{ email: "new@example.test", primary: true, verified: true }]);

    const { status } = await signIn("github", { githubUserId: 9999, github_user_id: 9999 });

    expect(status).toBe(200);
    expect(await githubUserIdOf("new@example.test")).toBe(GITHUB_ID);
    const account = await env.TOME_DB.prepare("SELECT api_token, verified_token, needs_email_check FROM users WHERE github_user_id = ?")
      .bind(GITHUB_ID).first();
    expect(account).toEqual({ api_token: expect.stringMatching(/^tome_/), verified_token: null, needs_email_check: 0 });
    expect((await signIn("github")).body.token).toBe(account?.api_token);
  });

  it("links an existing account by verified email on first GitHub sign-in", async () => {
    stubGitHub([{ email: EXISTING.email, primary: true, verified: true }]);

    const { status, body } = await signIn("github");

    expect(status).toBe(200);
    expect(body.token).toBe(EXISTING.token);
    expect(await githubUserIdOf(EXISTING.email)).toBe(GITHUB_ID);
  });

  it("issues a stable separate token without exchanging the saved deploy token", async () => {
    await env.TOME_DB.prepare("UPDATE users SET needs_email_check = 1").run();
    stubGitHub([{ email: EXISTING.email, primary: true, verified: true }]);
    const { body } = await signIn("github");
    expect(body.token).toMatch(/^tome_/);
    expect(body.token).not.toBe(EXISTING.token);
    expect((await signIn("github")).body.token).toBe(body.token);
    expect(await env.TOME_DB.prepare("SELECT api_token, verified_token, needs_email_check FROM users").first())
      .toEqual({ api_token: EXISTING.token, verified_token: body.token, needs_email_check: 1 });
    const app = makeApp();
    for (const token of [EXISTING.token, body.token]) {
      const check = await app.request("/token", { method: "POST", body: JSON.stringify({ token }) }, env);
      expect(await check.json()).toEqual({ token, userId: EXISTING.id, email: EXISTING.email });
      const profile = await app.request("/me", { headers: { Authorization: `Bearer ${token}` } }, env);
      const data = await profile.json();
      expect(data).toMatchObject({ needsEmailCheck: token === EXISTING.token });
      expect(JSON.stringify(data)).not.toContain(body.token);
    }
  });

  it.each([0, 1])("keeps linked GitHub sign-in and email check %i when the list fails", async flag => {
    await env.TOME_DB.prepare("UPDATE users SET github_user_id = ?, needs_email_check = ?").bind(GITHUB_ID, flag).run();
    stubProviders({
      "https://github.com/login/oauth/access_token": { access_token: "fake" },
      "https://api.github.com/user": { id: GITHUB_ID },
    });
    expect(await signIn("github")).toMatchObject({ status: 200, body: { token: EXISTING.token } });
    expect(await env.TOME_DB.prepare("SELECT needs_email_check, verified_token FROM users").first())
      .toEqual({ needs_email_check: flag, verified_token: null });
  });

  it("signs in by linked ID without a verified address", async () => {
    await env.TOME_DB.prepare("UPDATE users SET github_user_id = ?, needs_email_check = 1").bind(GITHUB_ID).run();
    stubGitHub([]);
    expect(await signIn("github")).toMatchObject({ status: 200, body: { token: EXISTING.token } });
  });

  it("returns the same account after the GitHub email changes", async () => {
    stubGitHub([{ email: EXISTING.email, primary: true, verified: true }]);
    await signIn("github");
    stubGitHub([{ email: "changed@example.test", primary: true, verified: true }]);

    const { status, body } = await signIn("github");

    expect(status).toBe(200);
    expect.soft(body.email).toBe(EXISTING.email);
    expect(body.token).toBe(EXISTING.token);
    expect(await userCount()).toBe(1);
    expect(await env.TOME_DB.prepare("SELECT needs_email_check FROM users").first("needs_email_check")).toBe(1);
  });

  it("refuses to link a second GitHub id without changing the account", async () => {
    await env.TOME_DB.prepare("UPDATE users SET github_user_id = ?").bind(GITHUB_ID).run();
    const before = await env.TOME_DB.prepare("SELECT * FROM users").first();
    stubGitHub([{ email: EXISTING.email, primary: true, verified: true }], { id: 5002 });

    const { status, body } = await signIn("github");

    expect(status).toBe(409);
    expect(body.error).toContain("different GitHub account");
    expect(body.token).toBeUndefined();
    expect(await userCount()).toBe(1);
    expect(await env.TOME_DB.prepare("SELECT * FROM users").first()).toEqual(before);
  });

  it("allows multiple unlinked accounts but enforces unique GitHub ids in D1", async () => {
    await env.TOME_DB.prepare(
      "INSERT INTO users (id, email, api_token) VALUES ('other', 'other@example.test', 'other-token')",
    ).run();
    await expect(env.TOME_DB.prepare("UPDATE users SET github_user_id = ?").bind(GITHUB_ID).run())
      .rejects.toThrow("UNIQUE constraint failed: users.github_user_id");
  });

  it("does not sign in when GitHub returns no account id", async () => {
    stubGitHub([{ email: EXISTING.email, primary: true, verified: true }], { id: undefined });

    const { status, body } = await signIn("github");

    expect(status).toBe(500);
    expect(body.token).toBeUndefined();
  });

  it.each([false, undefined, "true"])("refuses a Google account when verified_email is %s", async (verified) => {
    stubGoogle({ email: EXISTING.email, verified_email: verified });

    const { status, body } = await signIn("google");

    expect.soft(status).toBe(400);
    expect.soft(body.error).toContain("not verified");
    expect.soft(body.token).toBeUndefined();
    expect(await userCount()).toBe(1);
  });

  it("signs in with a verified Google email and leaves the GitHub id empty", async () => {
    stubGoogle({ email: EXISTING.email, verified_email: true });

    const { status, body } = await signIn("google");

    expect(status).toBe(200);
    expect(body.token).toBe(EXISTING.token);
    expect(await githubUserIdOf(EXISTING.email)).toBeNull();
  });
});
