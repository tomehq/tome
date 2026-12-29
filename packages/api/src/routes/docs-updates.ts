import { Hono } from "hono";
import { MAX_ATTEMPTS } from "../docs-updates/job.js";
import { PLAN_LIMITS } from "../plan-limits.js";
import type { Env, User } from "../types.js";

interface Project {
  id: string;
  github_repo: string | null;
  github_branch: string | null;
  docs_updates: number;
  docs_generation: number;
}

const insertRun = `INSERT INTO docs_runs(project_id, user_id, repository, branch, generation, pr)
  SELECT p.id, p.user_id, p.github_repo, p.github_branch, p.docs_generation, ?
  FROM projects p JOIN users u ON u.id = p.user_id
  WHERE p.docs_updates = 1 AND u.plan IN ('cloud','team')`;
const uniqueRun = ` ON CONFLICT(project_id, repository, pr) DO UPDATE SET
  state = 'waiting', reason = '', branch = excluded.branch, generation = excluded.generation
  WHERE state = 'skipped' AND charged_month IS NULL AND user_id = excluded.user_id
    AND attempts < ${MAX_ATTEMPTS}`;
const retryable = `state = 'failed' AND attempts < ${MAX_ATTEMPTS}
  AND user_id = ? AND repository = ? AND branch = ?`;

export async function enqueueMerge(env: Env, repository: string, branch: string, pr: number) {
  if (!env.CHAT_API_KEY?.trim() || !Number.isSafeInteger(pr) || pr < 1) return;
  await env.TOME_DB.prepare(insertRun + " AND p.github_repo = ? COLLATE NOCASE AND p.github_branch = ?" + uniqueRun)
    .bind(pr, repository, branch).run();
}

export const docsUpdates = new Hono<{ Bindings: Env; Variables: { user: User; project: Project } }>();

docsUpdates.use("/:slug/*", async (c, next) => {
  c.header("Cache-Control", "no-store");
  const project = await c.env.TOME_DB.prepare(`SELECT id, github_repo, github_branch, docs_updates, docs_generation
    FROM projects WHERE slug = ? AND user_id = ?`).bind(c.req.param("slug"), c.get("user").id).first<Project>();
  if (!project) return c.json({ error: "Project not found." }, 404);
  c.set("project", project);
  await next();
});

async function usage(db: D1Database, user: User) {
  const month = new Date().toISOString().slice(0, 7);
  const used = await db.prepare("SELECT used FROM docs_usage WHERE user_id = ? AND month = ?")
    .bind(user.id, month).first<number>("used");
  return { used: used ?? 0, limit: PLAN_LIMITS[user.plan]?.docsUpdates ?? 0 };
}

docsUpdates.get("/:slug/status", async c => {
  const p = c.get("project");
  const db = c.env.TOME_DB;
  const { results } = await db.prepare(`SELECT id, repository, pr, state, reason, result_pr, charged_month IS NOT NULL AS charged,
    COALESCE(${retryable}, 0) AS can_retry
    FROM docs_runs WHERE project_id = ? ORDER BY id DESC LIMIT 20`)
    .bind(c.get("user").id, p.github_repo, p.github_branch, p.id).all();
  return c.json({
    enabled: !!p.docs_updates, available: !!c.env.CHAT_API_KEY?.trim(), connected: !!(p.github_repo && p.github_branch),
    provider: c.env.CHAT_PROVIDER ?? "openai", runs: results, ...await usage(db, c.get("user")),
  });
});

docsUpdates.post("/:slug/:action", async c => {
  const p = c.get("project");
  const user = c.get("user");
  const db = c.env.TOME_DB;
  const action = c.req.param("action");
  const body = await c.req.json<{ enabled?: boolean; number?: number; id?: number }>().catch(() => null);
  if (!body) return c.json({ error: "Invalid request." }, 400);
  const disabling = action === "settings" && body.enabled === false;
  const { used, limit } = await usage(db, user);
  if (!disabling) {
    if (!limit) return c.json({ error: "Docs updates requires Cloud or Team." }, 403);
    if (!p.github_repo || !p.github_branch) return c.json({ error: "Connect a repository first." }, 409);
    if (!c.env.CHAT_API_KEY?.trim()) return c.json({ error: "Docs updates is unavailable." }, 503);
  }
  if (action === "settings" && typeof body.enabled === "boolean") {
    const result = await db.prepare("UPDATE projects SET docs_updates = ? WHERE id = ? AND user_id = ? AND docs_generation = ?")
      .bind(Number(body.enabled), p.id, user.id, p.docs_generation).run();
    if (!result.meta.changes) return c.json({ error: "The project changed. Reload and try again." }, 409);
    return c.json({ ok: true });
  }
  if (!p.docs_updates) return c.json({ error: "Turn on Docs updates first." }, 409);
  if (action === "retry" && Number.isSafeInteger(body.id)) {
    const result = await db.prepare(`UPDATE docs_runs SET state = 'waiting', generation = ?, reason = ''
      WHERE id = ? AND project_id = ? AND ${retryable} AND (charged_month IS NOT NULL OR ? < ?)
        AND EXISTS (SELECT 1 FROM projects WHERE id = docs_runs.project_id AND docs_updates = 1 AND docs_generation = ?)`)
      .bind(p.docs_generation, body.id, p.id, user.id, p.github_repo, p.github_branch,
        used, limit, p.docs_generation).run();
    if (!result.meta.changes) return c.json({ error: "This check can’t be retried." }, 409);
    return c.json({ ok: true });
  }
  if (action !== "start" || !Number.isSafeInteger(body.number) || !body.number || body.number < 1) {
    return c.json({ error: "Enter a pull request number." }, 400);
  }
  if (used >= limit) return c.json({ error: "You’ve reached this month’s limit." }, 409);
  const result = await db.prepare(insertRun + " AND p.id = ? AND p.docs_generation = ?" + uniqueRun)
    .bind(body.number, p.id, p.docs_generation).run();
  if (!result.meta.changes) return c.json({ error: "This pull request is already in the history or the connection changed." }, 409);
  return c.json({ ok: true }, 202);
});
