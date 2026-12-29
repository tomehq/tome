import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from "vitest";
import {
  checkRepoAccess,
  dispatchWorkflow,
  verifyWebhookSignature,
  parseRepoUrl,
} from "./github-app.js";

const GITHUB_ID = 5001;
const INSTALLATION_PATH = "/repos/acme/docs/installation";
const TOKEN_PATH = "/app/installations/777/access_tokens";
const ACCOUNT_PATH = `/user/${GITHUB_ID}`;
const PERMISSION_PATH = "/repos/acme/docs/collaborators/renamed-owner/permission";

/** GitHub's answers for a user with write access, in the shapes from its REST docs. */
const WRITE_ACCESS: Record<string, unknown> = {
  [INSTALLATION_PATH]: { id: 777, account: { login: "acme" } },
  [TOKEN_PATH]: { token: "fake-installation-token", expires_at: "2030-01-01T00:00:00Z" },
  [ACCOUNT_PATH]: { id: GITHUB_ID, login: "renamed-owner", type: "User" },
  [PERMISSION_PATH]: { permission: "write", role_name: "write", user: { id: GITHUB_ID, login: "renamed-owner" } },
};

/** Answer each path with its JSON body, or run it when it is a function. Unknown paths get a 404. */
function stubGitHub(answers: Record<string, unknown>) {
  const requests: Array<{ path: string; credential: string }> = [];
  vi.stubGlobal("fetch", async (url: string, init: { headers: Record<string, string> }) => {
    const path = new URL(url).pathname;
    requests.push({ path, credential: init.headers.Authorization.replace("Bearer ", "") });
    const answer = answers[path];
    if (typeof answer === "function") return answer();
    return answer ? Response.json(answer) : Response.json({ message: "Not Found" }, { status: 404 });
  });
  return requests;
}

beforeEach(() => {
  // GitHub failures are logged on purpose. Keep them out of the test output.
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

// ── checkRepoAccess ─────────────────────────────────────

describe("checkRepoAccess", () => {
  let credentials: { GITHUB_APP_ID: string; GITHUB_APP_PRIVATE_KEY: string };
  let publicKey: CryptoKey;

  beforeAll(async () => {
    const keys = await crypto.subtle.generateKey(
      { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
      true,
      ["sign", "verify"],
    ) as CryptoKeyPair;
    const der = await crypto.subtle.exportKey("pkcs8", keys.privateKey) as ArrayBuffer;
    publicKey = keys.publicKey;
    credentials = {
      GITHUB_APP_ID: "12345",
      GITHUB_APP_PRIVATE_KEY: btoa(String.fromCharCode(...new Uint8Array(der))),
    };
  });

  const check = (repository = "acme/docs") => checkRepoAccess(credentials, GITHUB_ID, repository);

  it.each(["write", "admin"])("allows a user with %s permission", async (permission) => {
    stubGitHub({ ...WRITE_ACCESS, [PERMISSION_PATH]: { permission, user: { id: GITHUB_ID } } });

    expect(await check()).toEqual({
      allowed: true,
      grant: { owner: "acme", repo: "docs", installationId: 777, token: "fake-installation-token" },
    });
  });

  it("finds the installation as the App, then asks as the installation", async () => {
    const requests = stubGitHub(WRITE_ACCESS);

    await check();

    expect(requests.map((r) => r.path)).toEqual([INSTALLATION_PATH, TOKEN_PATH, ACCOUNT_PATH, PERMISSION_PATH]);
    const [asApp, tokenRequest, ...asInstallation] = requests.map((r) => r.credential);
    expect(asInstallation).toEqual(["fake-installation-token", "fake-installation-token"]);
    for (const jwt of [asApp, tokenRequest]) {
      const [header, payload, signature] = jwt.split(".");
      const decode = (part: string) => atob(part.replace(/-/g, "+").replace(/_/g, "/"));
      expect(JSON.parse(decode(payload)).iss).toBe("12345");
      expect(await crypto.subtle.verify(
        "RSASSA-PKCS1-v1_5",
        publicKey,
        Uint8Array.from(decode(signature), (char) => char.charCodeAt(0)),
        new TextEncoder().encode(`${header}.${payload}`),
      )).toBe(true);
    }
  });

  it.each([null, undefined])("asks for a GitHub sign-in when the stored id is %s", async (githubUserId) => {
    const requests = stubGitHub(WRITE_ACCESS);

    expect(await checkRepoAccess(credentials, githubUserId, "acme/docs")).toEqual({
      allowed: false,
      reason: expect.stringContaining("Sign in to Tome with GitHub"),
    });
    expect(requests).toEqual([]);
  });

  it.each([
    ["read permission", { permission: "read", user: { id: GITHUB_ID } }],
    ["no permission", { permission: "none", user: { id: GITHUB_ID } }],
    ["another account's permission", { permission: "admin", user: { id: 9999 } }],
    ["a permission without a user", { permission: "admin", user: null }],
    ["no permission field", { user: { id: GITHUB_ID } }],
  ])("denies access for %s", async (_case, answer) => {
    stubGitHub({ ...WRITE_ACCESS, [PERMISSION_PATH]: answer });

    expect(await check()).toMatchObject({ allowed: false });
  });

  it.each([INSTALLATION_PATH, TOKEN_PATH, ACCOUNT_PATH, PERMISSION_PATH])(
    "denies access when %s fails or has no value",
    async (path) => {
      const failures = [
        () => Response.json({ message: "Not Found" }, { status: 404 }),
        () => Response.json({ message: "Server Error" }, { status: 500 }),
        () => Response.json({}),
        () => new Response("not json"),
        () => { throw new TypeError("fetch failed"); },
      ];
      for (const failure of failures) {
        stubGitHub({ ...WRITE_ACCESS, [path]: failure });
        expect(await check()).toMatchObject({ allowed: false, reason: expect.stringContaining("acme/docs") });
      }
    },
  );

  it.each(["GITHUB_APP_ID", "GITHUB_APP_PRIVATE_KEY"])("denies access when %s is missing", async (name) => {
    const requests = stubGitHub(WRITE_ACCESS);

    expect(await checkRepoAccess({ ...credentials, [name]: "" }, GITHUB_ID, "acme/docs"))
      .toMatchObject({ allowed: false });
    expect(requests).toEqual([]);
  });
});

// ── dispatchWorkflow ────────────────────────────────────

describe("dispatchWorkflow", () => {
  const grant = { owner: "acme", repo: "docs", installationId: 777, token: "fake-installation-token" };
  const DISPATCH_PATH = "/repos/acme/docs/actions/workflows/tome-deploy.yml/dispatches";

  it("reports a build that GitHub accepted", async () => {
    stubGitHub({ [DISPATCH_PATH]: () => new Response(null, { status: 204 }) });
    expect(await dispatchWorkflow(grant, "main", {})).toEqual({ dispatched: true });
  });

  it("names the workflow file only when GitHub cannot find it", async () => {
    stubGitHub({});
    expect(await dispatchWorkflow(grant, "main", {})).toEqual({
      dispatched: false,
      reason: expect.stringMatching(/^GitHub answered 404: Not Found.*tome-deploy\.yml/),
    });

    stubGitHub({ [DISPATCH_PATH]: () => Response.json({ message: "No ref found for: main" }, { status: 422 }) });
    expect(await dispatchWorkflow(grant, "main", {})).toEqual({
      dispatched: false,
      reason: "GitHub answered 422: No ref found for: main",
    });
  });

  it("reports a network failure and an answer that is not JSON", async () => {
    stubGitHub({ [DISPATCH_PATH]: () => { throw new TypeError("fetch failed"); } });
    expect(await dispatchWorkflow(grant, "main", {})).toEqual({
      dispatched: false,
      reason: "Could not reach GitHub: fetch failed",
    });

    stubGitHub({ [DISPATCH_PATH]: () => new Response("<html>", { status: 502 }) });
    expect(await dispatchWorkflow(grant, "main", {})).toEqual({
      dispatched: false,
      reason: "GitHub answered 502: no reason given",
    });
  });
});

// ── parseRepoUrl ────────────────────────────────────────

describe("parseRepoUrl", () => {
  it("parses owner/repo format", () => {
    const result = parseRepoUrl("tomehq/tome");
    expect(result).toEqual({ owner: "tomehq", repo: "tome" });
  });

  it("parses full GitHub URL", () => {
    const result = parseRepoUrl("https://github.com/tomehq/tome");
    expect(result).toEqual({ owner: "tomehq", repo: "tome" });
  });

  it("parses GitHub URL with .git suffix", () => {
    const result = parseRepoUrl("https://github.com/tomehq/tome.git");
    expect(result).toEqual({ owner: "tomehq", repo: "tome" });
  });

  it("handles repos with dots and dashes", () => {
    const result = parseRepoUrl("my-org/my-docs.io");
    expect(result).toEqual({ owner: "my-org", repo: "my-docs.io" });
  });

  it("returns null for invalid formats", () => {
    expect(parseRepoUrl("not a repo")).toBeNull();
    expect(parseRepoUrl("")).toBeNull();
    expect(parseRepoUrl("https://gitlab.com/owner/repo")).toBeNull();
  });

  it("returns null for dot segments, which would change the GitHub API path", () => {
    expect(parseRepoUrl("../docs")).toBeNull();
    expect(parseRepoUrl("acme/..")).toBeNull();
    expect(parseRepoUrl("https://github.com/./docs")).toBeNull();
  });
});

// ── verifyWebhookSignature ──────────────────────────────

describe("verifyWebhookSignature", () => {
  it("verifies a valid HMAC-SHA256 signature", async () => {
    const secret = "test-secret";
    const payload = '{"action":"push"}';

    // Generate the expected signature using Web Crypto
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
    const signature = `sha256=${hex}`;

    const result = await verifyWebhookSignature(payload, signature, secret);
    expect(result).toBe(true);
  });

  it("rejects invalid signature", async () => {
    const result = await verifyWebhookSignature(
      '{"action":"push"}',
      "sha256=0000000000000000000000000000000000000000000000000000000000000000",
      "test-secret",
    );
    expect(result).toBe(false);
  });

  it("rejects missing sha256= prefix", async () => {
    const result = await verifyWebhookSignature(
      '{"action":"push"}',
      "invalid-signature",
      "test-secret",
    );
    expect(result).toBe(false);
  });

  it("rejects empty signature", async () => {
    const result = await verifyWebhookSignature('{}', "", "secret");
    expect(result).toBe(false);
  });
});
