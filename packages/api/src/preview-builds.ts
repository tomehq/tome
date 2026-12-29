import { checkRepoAccess, postPrComment, type RepoGrant } from "./github-app.js";
import { previewBranchSlug, siteUrl } from "./site-address.js";
import { drainRetired } from "./snapshots.js";
import type { Env } from "./types.js";

interface Build {
  project_id: string;
  pr_number: number;
  repository: string;
  sha: string;
  branch: string;
  state: "building" | "failed" | "ready" | "closed";
  comment_id: number | null;
}

export async function trackBuild(env: Env, project: string, repo: string, number: number,
  branch: string, sha: string, state: Build["state"]) {
  await env.TOME_DB.prepare(`INSERT INTO preview_builds(project_id, repository, pr_number, branch, sha, state)
    VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(project_id, repository, pr_number)
    DO UPDATE SET branch = excluded.branch, sha = excluded.sha, state = excluded.state`)
    .bind(project, repo, number, branch, sha, state).run();
}

// Serialize comment creation and re-read state after GitHub replies. A fast
// finalize during the initial POST must update the new comment in place.
export async function syncComment(env: Env, project: string, number: number, grant?: RepoGrant) {
  const db = env.TOME_DB;
  const row = await db.prepare(`SELECT p.slug, p.github_repo, u.github_user_id FROM projects p
    JOIN users u ON u.id = p.user_id WHERE p.id = ? AND p.github_repo IS NOT NULL`)
    .bind(project).first<{ slug: string; github_repo: string; github_user_id: number }>();
  if (!row) return;
  const args = [project, row.github_repo, number];
  const where = "project_id = ? AND repository = ? AND pr_number = ?";
  const build = await db.prepare(`UPDATE preview_builds SET posting_at = unixepoch()
    WHERE ${where} AND (posting_at IS NULL OR posting_at < unixepoch()-60) RETURNING *`)
    .bind(...args).first<Build>();
  if (!build) return;
  let comment = build.comment_id;
  try {
    if (build.state === "closed" && !comment) return;
    const branch = await previewBranchSlug(row.slug, build.branch);
    if (!branch) {
      console.error("Cannot build a preview URL for " + row.slug);
      return;
    }
    if (!grant) {
      const access = await checkRepoAccess(env, row.github_user_id, row.github_repo);
      if (!access.allowed) return;
      grant = access.grant;
    }
    const url = siteUrl(row.slug, branch);
    const message = {
      building: "Building a preview at " + url,
      failed: "Preview failed. Check the GitHub Actions log.",
      ready: "Preview ready at " + url,
      closed: "Preview removed.",
    }[build.state];
    comment = await postPrComment(grant, number,
      `## Tome Preview · ${row.slug}\n\n${message}\n\nCommit \`${build.sha}\``, comment);
  } catch (error) {
    console.error("Could not update preview comment", error);
  } finally {
    const current = await db.prepare(`UPDATE preview_builds SET comment_id = ?, posting_at = NULL
      WHERE ${where} RETURNING sha, state`).bind(comment, ...args).first<Build>();
    if (current && (current.sha !== build.sha || current.state !== build.state)) {
      await syncComment(env, project, number, grant);
    }
  }
}

export async function previewResult(env: Env, project: string, number: number, sha: string, state: "ready" | "failed") {
  const updated = await env.TOME_DB.prepare(`UPDATE preview_builds SET state = ?
    WHERE project_id = ? AND pr_number = ? AND sha = ? AND state != 'closed'
    AND (? = 'ready' OR state = 'building')
    AND repository = (SELECT github_repo FROM projects WHERE id = ?)`)
    .bind(state, project, number, sha, state, project).run();
  if (updated.meta.changes) await syncComment(env, project, number);
}

export async function closePreview(env: Env, repo: string, number: number, branch: string, sha: string) {
  const db = env.TOME_DB;
  const projects = await db.prepare(`SELECT id FROM projects p WHERE github_repo = ?1 COLLATE NOCASE
    AND (EXISTS (SELECT 1 FROM preview_builds WHERE project_id = p.id AND repository = ?1 AND pr_number = ?2)
      OR EXISTS (SELECT 1 FROM deployments WHERE project_id = p.id AND pr_number = ?2))`)
    .bind(repo, number).all<{ id: string }>();
  for (const project of projects.results) {
    await trackBuild(env, project.id, repo, number, branch, sha, "closed");
    await db.batch([
      db.prepare(`UPDATE deployments SET status = 'expired' WHERE project_id = ? AND pr_number = ?
        AND branch_slug IS NOT NULL AND status IN ('live','uploading')`).bind(project.id, number),
      db.prepare(`DELETE FROM deployment_files WHERE deployment_id IN (
        SELECT id FROM deployments WHERE project_id = ? AND pr_number = ? AND status = 'expired')`)
        .bind(project.id, number),
    ]);
    await syncComment(env, project.id, number);
  }
  await drainRetired(env);
}

export interface WorkflowEvent {
  action: string;
  repository: { full_name: string };
  workflow_run: {
    event: string; path: string; display_title: string; conclusion: string;
    head_branch: string; head_sha: string;
  };
}

export async function workflowCompleted(env: Env, payload: WorkflowEvent) {
  const run = payload.workflow_run;
  if (payload.action !== "completed" || run.event !== "workflow_dispatch" ||
      run.path !== ".github/workflows/tome-deploy.yml" || run.conclusion === "success") return;
  const match = /^Tome preview ([a-z0-9-]+) #(\d+)$/.exec(run.display_title);
  if (!match) return;
  const build = await env.TOME_DB.prepare(`SELECT b.project_id, b.pr_number FROM preview_builds b
    JOIN projects p ON p.id = b.project_id AND p.github_repo = b.repository COLLATE NOCASE
    WHERE b.repository = ? AND b.branch = ? AND b.sha = ? AND p.slug = ? AND b.pr_number = ?`)
    .bind(payload.repository.full_name, run.head_branch, run.head_sha, match[1], Number(match[2])).first<Build>();
  if (build) await previewResult(env, build.project_id, build.pr_number, run.head_sha, "failed");
}
