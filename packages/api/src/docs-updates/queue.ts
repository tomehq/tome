import { checkRepoAccess, GitHubRateLimit } from "../github-app.js";
import { EditorError, EditorRepository } from "../routes/editor-github.js";
import type { Env } from "../types.js";
import { GitHub } from "./github.js";
import { Job, MAX_ATTEMPTS, type Run, Stop, Temporary } from "./job.js";
import { propose } from "./pages.js";

async function check(job: Job) {
  const { env, run, signal } = job;
  const owner = await job.current();
  const access = await checkRepoAccess(env, owner.github_user_id, run.repository, signal);
  if (!access.allowed) throw new Temporary(access.reason);
  const github = new GitHub(job, access.grant);
  const existing = await github.existing();
  if (existing) return existing;
  if (!run.commit_sha) {
    const source = await github.source();
    const repo = new EditorRepository(access.grant, run.branch, signal);
    const { head, changes, reason } = await propose(job, repo, source);
    await github.createBranch(head, changes, reason);
  }
  return github.open();
}

async function execute(env: Env, run: Run) {
  const job = new Job(env, run);
  let state = "opened";
  let reason = "";
  let pull: number | null = null;
  try {
    pull = await check(job);
  } catch (error) {
    if (error instanceof Stop) {
      state = error.state;
      reason = error.message;
    } else if (error instanceof EditorError && error.status !== 500) {
      state = "failed";
      reason = error.message;
    } else {
      const limit = error instanceof GitHubRateLimit ? MAX_ATTEMPTS : 3;
      state = run.attempts < limit ? "waiting" : "failed";
      reason = job.signal.aborted ? "The check timed out." :
        error instanceof Temporary || error instanceof GitHubRateLimit ? error.message : "The check could not finish. Try again.";
    }
  }
  await env.TOME_DB.prepare(`UPDATE docs_runs SET state = ?, result_pr = ?, lease = NULL,
    pull_body = CASE WHEN ? = 'opened' THEN NULL ELSE pull_body END,
    reason = CASE WHEN ? = 'opened' THEN dropped ELSE ? END
    WHERE id = ? AND lease = ?`).bind(state, pull, state, state, reason, run.id, run.lease).run();
}

export async function processDocsUpdates(env: Env) {
  const db = env.TOME_DB;
  await db.prepare(`UPDATE docs_runs SET state = CASE WHEN attempts < 3 THEN 'waiting' ELSE 'failed' END,
    lease = NULL, reason = 'The check was interrupted.'
    WHERE state = 'running' AND started_at < unixepoch() - 300`).run();
  // Projects sharing a repository also share the proposal branch for a given pull request.
  const { results } = await db.prepare(`UPDATE docs_runs SET state = 'running', started_at = unixepoch('subsec'),
    attempts = attempts + 1, lease = ?, reason = ''
    WHERE id IN (
      SELECT min(w.id) FROM docs_runs w
      WHERE w.state = 'waiting' AND w.attempts < ${MAX_ATTEMPTS}
        AND NOT EXISTS (SELECT 1 FROM docs_runs r WHERE r.state = 'running' AND r.user_id = w.user_id)
        AND NOT EXISTS (
          SELECT 1 FROM docs_runs r WHERE r.repository = w.repository AND r.pr = w.pr
            AND (r.state = 'running' OR (r.state = 'waiting' AND r.id < w.id))
        )
      GROUP BY w.user_id
      ORDER BY (SELECT max(started_at) FROM docs_runs WHERE user_id = w.user_id), min(w.id)
      LIMIT 3
    )
    RETURNING *`).bind(crypto.randomUUID()).all<Run>();
  await Promise.all(results.map(run => execute(env, run)));
}
