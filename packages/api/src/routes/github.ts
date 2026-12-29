/**
 * GitHub App webhook handler and repo connection routes.
 *
 * Routes:
 *   POST /github/webhook     — Receives push/PR events from GitHub
 *   POST /github/connect     — Connect a repo to a project (authenticated)
 *   DELETE /github/connect    — Disconnect a repo (authenticated)
 *   GET /github/status/:slug  — Check connection status (authenticated)
 */

import { enqueueMerge } from "./docs-updates.js";
import { Hono } from "hono";
import type { Context } from "hono";
import type { Env, User } from "../types.js";
import {
  verifyWebhookSignature,
  checkRepoAccess,
  dispatchWorkflow,
  parseRepoUrl,
} from "../github-app.js";
import type { DispatchResult } from "../github-app.js";
import { closePreview, syncComment, trackBuild, workflowCompleted, type WorkflowEvent } from "../preview-builds.js";

// ── Types ───────────────────────────────────────────────

type GitHubRouteEnv = { Bindings: Env; Variables: { user: User } };

interface PushEvent {
  ref: string;
  deleted?: boolean;
  repository: { full_name: string; default_branch: string };
  head_commit?: { id: string; message: string; author?: { name: string } };
  pusher?: { name: string };
}

interface PullRequestEvent {
  action: string;
  number: number;
  pull_request: {
    merged?: boolean;
    head: { ref: string; sha: string; repo: { id: number } | null };
    base: { ref: string; repo: { id: number } };
    title: string;
  };
  repository: { full_name: string; default_branch: string };
}

interface BuildRequest {
  /** The repository ("owner/repo") that sent the event. */
  repository: string;
  /** Projects connected to this branch are built. */
  connectedBranch: string;
  /** The branch to build. */
  ref: string;
  /** Set for a pull request, which gets a preview build. */
  prNumber?: number;
  sha?: string;
}

interface ConnectedProject {
  id: string;
  slug: string;
  github_user_id: number | null;
}

type BuildResult = { slug: string } & DispatchResult;

// ── Routes ──────────────────────────────────────────────

const github = new Hono<GitHubRouteEnv>();

/**
 * POST /github/webhook
 * Receives GitHub App webhook events (push, pull_request).
 * Not authenticated via Bearer token — uses HMAC signature verification.
 */
github.post("/webhook", async (c) => {
  const webhookSecret = c.env.GITHUB_APP_WEBHOOK_SECRET;
  if (!webhookSecret) {
    return c.json({ error: "GitHub App not configured" }, 503);
  }

  // Verify webhook signature
  const signature = c.req.header("x-hub-signature-256") || "";
  const body = await c.req.text();

  const valid = await verifyWebhookSignature(body, signature, webhookSecret);
  if (!valid) {
    return c.json({ error: "Invalid webhook signature" }, 401);
  }

  const event = c.req.header("x-github-event");
  let payload: unknown;
  try {
    payload = JSON.parse(body);
  } catch {
    return c.json({ error: "Malformed JSON payload" }, 400);
  }

  if (event === "push") {
    return handlePush(c, payload as PushEvent);
  }

  if (event === "pull_request") {
    return handlePullRequest(c, payload as PullRequestEvent);
  }

  if (event === "workflow_run") {
    await workflowCompleted(c.env, payload as WorkflowEvent);
    return c.json({ ok: true });
  }

  // Ignore other events (installation, ping, etc.)
  return c.json({ ok: true, message: `Ignored event: ${event}` });
});

/**
 * POST /github/connect
 * Connect a GitHub repository to a Tome project.
 * Requires authentication and write access to the repository on GitHub.
 */
github.post("/connect", async (c) => {
  const user = c.get("user");
  const body = await c.req.json<{
    slug: string;
    repository: string; // "owner/repo" or full URL
    branch?: string;
  }>();

  if (!body.slug || !body.repository) {
    return c.json({ error: "Missing slug or repository" }, 400);
  }

  const parsed = parseRepoUrl(body.repository);
  if (!parsed) {
    return c.json({ error: "Invalid repository format. Use owner/repo or GitHub URL." }, 400);
  }

  // Verify the project belongs to this user
  const project = await c.env.TOME_DB.prepare(
    "SELECT id FROM projects WHERE slug = ? AND user_id = ?",
  ).bind(body.slug, user.id).first<{ id: string }>();

  if (!project) {
    return c.json({ error: "Project not found or not owned by you" }, 404);
  }

  const repository = `${parsed.owner}/${parsed.repo}`;
  const access = await checkRepoAccess(c.env, user.github_user_id, repository);
  if (!access.allowed) {
    return c.json({ error: access.reason }, 403);
  }

  // Store the connection
  const branch = body.branch || "main";
  await c.env.TOME_DB.prepare(
    "UPDATE projects SET github_repo = ?, github_installation_id = ?, github_branch = ? WHERE id = ?",
  ).bind(repository, access.grant.installationId, branch, project.id).run();

  return c.json({ ok: true, repository, branch });
});

/**
 * DELETE /github/connect
 * Disconnect a GitHub repository from a Tome project.
 */
github.delete("/connect", async (c) => {
  const user = c.get("user");
  const body = await c.req.json<{ slug: string }>();

  if (!body.slug) {
    return c.json({ error: "Missing slug" }, 400);
  }

  const project = await c.env.TOME_DB.prepare(
    "SELECT id FROM projects WHERE slug = ? AND user_id = ?",
  ).bind(body.slug, user.id).first<{ id: string }>();

  if (!project) {
    return c.json({ error: "Project not found or not owned by you" }, 404);
  }

  await c.env.TOME_DB.prepare(
    "UPDATE projects SET github_repo = NULL, github_installation_id = NULL, github_branch = NULL WHERE id = ?",
  ).bind(project.id).run();

  return c.json({ ok: true });
});

/**
 * GET /github/status/:slug
 * Check the GitHub connection status for a project.
 */
github.get("/status/:slug", async (c) => {
  const user = c.get("user");
  const slug = c.req.param("slug");

  const project = await c.env.TOME_DB.prepare(
    "SELECT github_repo, github_installation_id, github_branch FROM projects WHERE slug = ? AND user_id = ?",
  ).bind(slug, user.id).first<{
    github_repo: string | null;
    github_installation_id: number | null;
    github_branch: string | null;
  }>();

  if (!project) {
    return c.json({ error: "Project not found" }, 404);
  }

  return c.json({
    connected: !!project.github_repo,
    repository: project.github_repo,
    installationId: project.github_installation_id,
    branch: project.github_branch,
  });
});

// ── Event handlers ──────────────────────────────────────

function handlePush(c: Context<GitHubRouteEnv>, payload: PushEvent) {
  const prefix = "refs/heads/";
  if (payload.deleted || !payload.ref.startsWith(prefix)) {
    return c.json({ ok: true, message: "Ignored push outside a live branch" });
  }

  const branch = payload.ref.slice(prefix.length);
  return startBuilds(c, {
    repository: payload.repository.full_name,
    connectedBranch: branch,
    ref: branch,
  });
}

async function handlePullRequest(c: Context<GitHubRouteEnv>, payload: PullRequestEvent) {
  if (payload.action === "closed") {
    const { head, base } = payload.pull_request;
    if (payload.pull_request.merged === true && !head.ref.startsWith("tome/")) {
      await enqueueMerge(c.env, payload.repository.full_name, base.ref, payload.number);
    }
    if (head.repo && head.repo.id !== base.repo.id) return c.json({ ok: true });
    await closePreview(c.env, payload.repository.full_name, payload.number, head.ref, head.sha);
    return c.json({ ok: true });
  }
  if (!["opened", "synchronize", "reopened"].includes(payload.action)) {
    return c.json({ ok: true, message: `Ignored PR action: ${payload.action}` });
  }

  const { head, base } = payload.pull_request;
  if (!head.repo?.id || head.repo.id !== base.repo?.id) {
    return c.json({ ok: true, message: "Ignored PR from another or missing repository" });
  }

  return startBuilds(c, {
    repository: payload.repository.full_name,
    connectedBranch: base.ref,
    ref: head.ref,
    prNumber: payload.number,
    sha: head.sha,
  });
}

/** Start a build for each connected project whose owner may use the repository. */
async function startBuilds(c: Context<GitHubRouteEnv>, request: BuildRequest) {
  const { results: projects } = await c.env.TOME_DB.prepare(
    `SELECT p.id, p.slug, u.github_user_id FROM projects p JOIN users u ON p.user_id = u.id
     WHERE p.github_repo = ? COLLATE NOCASE AND p.github_branch = ?`,
  ).bind(request.repository, request.connectedBranch).all<ConnectedProject>();

  if (projects.length === 0) {
    return c.json({ ok: true, message: "No project connected to this repo/branch" });
  }

  if (!c.env.GITHUB_APP_ID || !c.env.GITHUB_APP_PRIVATE_KEY) {
    return c.json({ error: "GitHub App credentials not configured" }, 503);
  }

  const builds = await Promise.all(projects.map((project) => startBuild(c.env, project, request)));
  const failed = builds.filter((build) => !build.dispatched);
  if (failed.length > 0) {
    console.error(`Builds not dispatched for ${request.repository}:`, failed);
  }
  return c.json({ ok: failed.length === 0, builds });
}

async function startBuild(env: Env, project: ConnectedProject, request: BuildRequest): Promise<BuildResult> {
  const { slug } = project;
  const access = await checkRepoAccess(env, project.github_user_id, request.repository);
  if (!access.allowed) {
    return { slug, dispatched: false, reason: access.reason };
  }

  const { ref, prNumber } = request;
  if (prNumber === undefined) {
    return { slug, ...await dispatchWorkflow(access.grant, ref, { project_slug: slug }) };
  }

  await trackBuild(env, project.id, request.repository, prNumber, ref, request.sha!, "building");
  const preview = await dispatchWorkflow(access.grant, ref, {
    project_slug: slug,
    preview: "true",
    pr_number: String(prNumber),
  });
  if (!preview.dispatched) {
    await env.TOME_DB.prepare(`UPDATE preview_builds SET state = 'failed' WHERE project_id = ? AND repository = ?
      AND pr_number = ? AND sha = ? AND state = 'building'`)
      .bind(project.id, request.repository, prNumber, request.sha!).run();
  }
  await syncComment(env, project.id, prNumber, access.grant);
  return { slug, ...preview };
}

export { github };
