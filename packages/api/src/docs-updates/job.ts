import type { Env } from "../types.js";
import { PLAN_LIMITS } from "../plan-limits.js";

export const MAX_ATTEMPTS = 6;

export interface Run {
  id: number;
  user_id: string;
  repository: string;
  branch: string;
  pr: number;
  lease: string;
  attempts: number;
  charged_month: string | null;
  commit_sha: string | null;
  pull_body: string | null;
}

export class Stop extends Error {
  constructor(message: string, readonly state: "skipped" | "failed" | "unchanged" = "failed") {
    super(message);
  }
}

export class Temporary extends Error {}

export class Job {
  readonly signal = AbortSignal.timeout(120_000);
  constructor(readonly env: Env, readonly run: Run) {}

  async current() {
    this.signal.throwIfAborted();
    const user = await this.env.TOME_DB.prepare(`SELECT u.github_user_id, u.plan
      FROM docs_runs r JOIN projects p ON p.id = r.project_id JOIN users u ON p.user_id = u.id
      WHERE r.id = ? AND r.lease = ? AND r.generation = p.docs_generation AND p.docs_updates = 1
        AND r.user_id = p.user_id AND p.github_repo = r.repository AND p.github_branch = r.branch`)
      .bind(this.run.id, this.run.lease).first<{ github_user_id: number | null; plan: string }>();
    if (!user || !PLAN_LIMITS[user.plan]?.docsUpdates) {
      throw new Stop("The plan, repository, branch or Docs updates setting changed.", "skipped");
    }
    if (!this.env.CHAT_API_KEY?.trim()) throw new Stop("Docs updates is unavailable.");
    return user;
  }

  async charge() {
    const { plan } = await this.current();
    if (this.run.charged_month) return;
    const month = new Date().toISOString().slice(0, 7);
    // The trigger increments usage in this same write transaction.
    const result = await this.env.TOME_DB.prepare(`UPDATE docs_runs SET charged_month = ?
      WHERE id = ? AND lease = ? AND charged_month IS NULL
      AND EXISTS (SELECT 1 FROM projects WHERE id = docs_runs.project_id AND docs_updates = 1
                  AND docs_generation = docs_runs.generation) AND
      COALESCE((SELECT used FROM docs_usage WHERE user_id = ? AND month = ?), 0) < ?`)
      .bind(month, this.run.id, this.run.lease, this.run.user_id, month, PLAN_LIMITS[plan].docsUpdates).run();
    if (!result.meta.changes) throw new Stop("The account reached its monthly limit.", "skipped");
    this.run.charged_month = month;
  }
}
