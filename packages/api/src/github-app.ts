/**
 * GitHub App utilities for Tome Cloud auto-deploy.
 *
 * The GitHub App receives push/PR webhooks and triggers deployments.
 * Since Cloudflare Workers can't run builds, the App dispatches a
 * workflow_dispatch event to run the build via GitHub Actions in the
 * user's own repository.
 */

import type { Env } from "./types.js";
import { base64url } from "./utils.js";

type GitHubAppCredentials = Pick<Env, "GITHUB_APP_ID" | "GITHUB_APP_PRIVATE_KEY">;

/** The workflow file in the customer's repository that builds and deploys the site. */
const DEPLOY_WORKFLOW = "tome-deploy.yml";

/** A repository that a user may write to, with the App's token for it. */
export interface RepoGrant {
  owner: string;
  repo: string;
  installationId: number;
  token: string;
}

export type RepoAccess =
  | { allowed: true; grant: RepoGrant }
  | { allowed: false; reason: string };

export type DispatchResult =
  | { dispatched: true }
  | { dispatched: false; reason: string };

/** Send a request to the GitHub REST API as the App (JWT) or as an installation (token). */
export function githubRequest(
  credential: string,
  path: string,
  init: { method?: string; body?: unknown; signal?: AbortSignal } = {},
): Promise<Response> {
  const hasBody = init.body !== undefined;
  return fetch(`https://api.github.com${path}`, {
    method: init.method ?? "GET",
    ...(init.signal ? { signal: init.signal, redirect: "error" as const } : {}),
    headers: {
      Authorization: `Bearer ${credential}`,
      Accept: "application/vnd.github+json",
      "User-Agent": "Tome-Deploy-Bot",
      "X-GitHub-Api-Version": "2022-11-28",
      ...(hasBody ? { "Content-Type": "application/json" } : {}),
    },
    ...(hasBody ? { body: JSON.stringify(init.body) } : {}),
  });
}

export class GitHubRateLimit extends Error {
  constructor() {
    super("GitHub’s rate limit was reached.");
  }
}

export async function checkRateLimit(response: Response) {
  if (response.status === 429 || (response.status === 403 && (
    response.headers.has("retry-after") || response.headers.get("x-ratelimit-remaining") === "0" ||
    /rate limit/i.test(await response.clone().text())
  ))) {
    void response.body?.cancel();
    throw new GitHubRateLimit();
  }
}

async function getFromGitHub<T>(credential: string, path: string, signal?: AbortSignal): Promise<T> {
  const res = await githubRequest(credential, path, { signal });
  await checkRateLimit(res);
  if (!res.ok) throw new Error(`GitHub answered ${res.status} to GET ${path}`);
  return res.json() as Promise<T>;
}

/**
 * Decide whether a Tome user may use a repository.
 *
 * The answer comes only from GitHub and the account id stored at sign-in.
 * Any GitHub error or missing value means no access.
 */
export async function checkRepoAccess(
  credentials: GitHubAppCredentials,
  githubUserId: number | null | undefined,
  repository: string,
  signal?: AbortSignal,
): Promise<RepoAccess> {
  if (!githubUserId) {
    return {
      allowed: false,
      reason: "Sign in to Tome with GitHub first. Tome uses your GitHub account to confirm your access to the repository.",
    };
  }

  try {
    const grant = await findWriteGrant(credentials, githubUserId, repository, signal);
    if (grant) return { allowed: true, grant };
  } catch (err) {
    if (err instanceof GitHubRateLimit) {
      if (signal) throw err;
      return { allowed: false, reason: err.message };
    }
    console.error(`GitHub access check failed for ${repository}:`, err);
  }

  return {
    allowed: false,
    reason: `GitHub did not confirm write access to ${repository}. Install the Tome Deploy app on the repository and make sure that your GitHub account can write to it.`,
  };
}

async function findWriteGrant(
  credentials: GitHubAppCredentials,
  githubUserId: number,
  repository: string,
  signal?: AbortSignal,
): Promise<RepoGrant | null> {
  const parsed = parseRepoUrl(repository);
  if (!parsed) return null;
  const { owner, repo } = parsed;
  const { GITHUB_APP_ID: appId, GITHUB_APP_PRIVATE_KEY: privateKey } = credentials;
  if (!appId || !privateKey) throw new Error("GitHub App credentials not configured");

  const jwt = await generateAppJwt(appId, privateKey);
  const installation = await getFromGitHub<{ id?: number }>(jwt, `/repos/${owner}/${repo}/installation`, signal);
  if (!installation.id) return null;

  const token = await getInstallationToken(installation.id, repo, jwt, signal);

  // Logins can change and be reused, so resolve the current one from the stored id.
  const account = await getFromGitHub<{ login?: string }>(token, `/user/${githubUserId}`, signal);
  if (!account.login) return null;

  const collaborator = await getFromGitHub<{ permission?: string; user?: { id?: number } | null }>(
    token,
    `/repos/${owner}/${repo}/collaborators/${encodeURIComponent(account.login)}/permission`, signal,
  );
  const canWrite = collaborator.permission === "write" || collaborator.permission === "admin";
  if (!canWrite || collaborator.user?.id !== githubUserId) return null;

  return { owner, repo, installationId: installation.id, token };
}

/**
 * Generate a JWT for GitHub App authentication.
 * JWTs are used to get installation access tokens.
 * Uses Web Crypto API (available in Cloudflare Workers).
 */
export async function generateAppJwt(
  appId: string,
  privateKeyPem: string,
): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const header = { alg: "RS256", typ: "JWT" };
  const payload = {
    iat: now - 60, // 60 seconds in the past for clock drift
    exp: now + 600, // 10 minutes
    iss: appId,
  };

  const headerB64 = base64url(JSON.stringify(header));
  const payloadB64 = base64url(JSON.stringify(payload));
  const signingInput = `${headerB64}.${payloadB64}`;

  // Import the RSA private key
  const key = await importPrivateKey(privateKeyPem);
  const signature = await crypto.subtle.sign(
    { name: "RSASSA-PKCS1-v1_5" },
    key,
    new TextEncoder().encode(signingInput),
  );

  const signatureB64 = base64url(signature);
  return `${signingInput}.${signatureB64}`;
}

async function getInstallationToken(installationId: number, repo: string, jwt: string, signal?: AbortSignal): Promise<string> {
  const res = await githubRequest(jwt, `/app/installations/${installationId}/access_tokens`, {
    method: "POST",
    body: { repositories: [repo] }, signal,
  });

  await checkRateLimit(res);
  if (!res.ok) {
    const err = await res.text();
    throw new Error(`Failed to get installation token (${res.status}): ${err}`);
  }

  const data = await res.json() as { token?: string };
  if (!data.token) throw new Error("GitHub returned no installation token");
  return data.token;
}

/**
 * Dispatch a workflow_dispatch event to trigger a build in the user's repo.
 * This creates a GitHub Actions workflow run.
 *
 * Inputs are visible in the run's logs, so never put a secret in them.
 */
export async function dispatchWorkflow(
  { token, owner, repo }: RepoGrant,
  ref: string,
  inputs: Record<string, string>,
): Promise<DispatchResult> {
  let res: Response;
  try {
    res = await githubRequest(token, `/repos/${owner}/${repo}/actions/workflows/${DEPLOY_WORKFLOW}/dispatches`, {
      method: "POST",
      body: { ref, inputs },
    });
  } catch (err) {
    return { dispatched: false, reason: `Could not reach GitHub: ${err instanceof Error ? err.message : String(err)}` };
  }

  // 204 = success (no content)
  if (res.status === 204) return { dispatched: true };

  const { message } = await res.json().catch(() => ({})) as { message?: string };
  const reason = `GitHub answered ${res.status}: ${message ?? "no reason given"}`;
  if (res.status === 404) {
    return {
      dispatched: false,
      reason: `${reason}. Make sure that .github/workflows/${DEPLOY_WORKFLOW} exists on the default branch.`,
    };
  }
  return { dispatched: false, reason };
}

/**
 * Post a comment on a pull request with the preview URL.
 */
export async function postPrComment(
  { token, owner, repo }: RepoGrant,
  prNumber: number,
  body: string,
  commentId?: number | null,
): Promise<number> {
  const path = commentId ? `comments/${commentId}` : `${prNumber}/comments`;
  const res = await githubRequest(token, `/repos/${owner}/${repo}/issues/${path}`, {
    method: commentId ? "PATCH" : "POST",
    body: { body },
  });
  if (!res.ok) throw new Error(`GitHub answered ${res.status} to the pull request comment`);
  return (await res.json() as { id: number }).id;
}

/**
 * Verify a GitHub webhook signature (HMAC-SHA256).
 */
export async function verifyWebhookSignature(
  payload: string,
  signature: string,
  secret: string,
): Promise<boolean> {
  if (!signature.startsWith("sha256=")) return false;
  const sigHex = signature.slice(7);

  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );

  const mac = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payload));
  const macHex = Array.from(new Uint8Array(mac))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");

  // Constant-time comparison
  if (macHex.length !== sigHex.length) return false;
  let mismatch = 0;
  for (let i = 0; i < macHex.length; i++) {
    mismatch |= macHex.charCodeAt(i) ^ sigHex.charCodeAt(i);
  }
  return mismatch === 0;
}

/**
 * Parse a GitHub repository URL into owner and repo.
 * Supports: https://github.com/owner/repo, https://github.com/owner/repo.git, owner/repo
 */
export function parseRepoUrl(url: string): { owner: string; repo: string } | null {
  const match =
    // Direct owner/repo format
    url.match(/^([a-zA-Z0-9_.-]+)\/([a-zA-Z0-9_.-]+)$/) ??
    // GitHub URL format
    url.match(/github\.com\/([a-zA-Z0-9_.-]+)\/([a-zA-Z0-9_.-]+?)(?:\.git)?$/);
  if (!match) return null;

  const [, owner, repo] = match;
  if (isDotSegment(owner) || isDotSegment(repo)) return null;
  return { owner, repo };
}

/** URL parsers resolve "." and ".." segments, so either one can point a GitHub API path at another repository. */
export function isDotSegment(segment: string): boolean {
  return segment === "." || segment === "..";
}

// ── Crypto helpers ──────────────────────────────────────

// base64url imported from ./utils.js

async function importPrivateKey(pem: string): Promise<CryptoKey> {
  // Strip PEM headers and whitespace
  const pemBody = pem
    .replace(/-----BEGIN.*?-----/g, "")
    .replace(/-----END.*?-----/g, "")
    .replace(/\s/g, "");

  const binaryDer = Uint8Array.from(atob(pemBody), (c) => c.charCodeAt(0));

  return crypto.subtle.importKey(
    "pkcs8",
    binaryDer,
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["sign"],
  );
}
