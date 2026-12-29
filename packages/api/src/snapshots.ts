import type { Env } from "./types.js";
import { isProjectSlug, sitePrefix } from "./site-address.js";

// Count each shared production object once, including reservations made before
// an R2 put. Previews have separate prefixes and never share production files.
export const storageSql = `
  SELECT COALESCE(SUM(total_size), 0) AS total FROM (
    SELECT max(f.bytes) AS total_size FROM deployment_files f
      JOIN deployments d ON d.id = f.deployment_id
      WHERE d.user_id = ?1 AND d.branch_slug IS NULL AND f.object_key IS NOT NULL
      GROUP BY f.object_key
    UNION ALL
    SELECT total_size FROM deployments WHERE user_id = ?1 AND branch_slug IS NOT NULL
      AND (status = 'uploading' OR (status = 'live' AND expires_at > ?2))
    UNION ALL
    SELECT legacy_bytes FROM projects WHERE user_id = ?1
  )`;

// Legacy production rows recorded only the bytes changed on each deploy.
// Measure the prefix once, on the owner's first deployment after migration.
export async function measureLegacy(env: Env, userId: string) {
  const { results } = await env.TOME_DB.prepare(
    "SELECT id, slug FROM projects WHERE user_id = ? AND legacy_bytes IS NULL"
  ).bind(userId).all<{ id: string; slug: string }>();
  for (const project of results) {
    if (!isProjectSlug(project.slug)) continue;
    let bytes = 0;
    let cursor: string | undefined;
    do {
      const page = await env.TOME_BUCKET.list({ prefix: sitePrefix(project.slug) + "/", cursor });
      for (const object of page.objects) bytes += object.size;
      cursor = page.truncated ? page.cursor : undefined;
    } while (cursor);
    await env.TOME_DB.prepare("UPDATE projects SET legacy_bytes = ? WHERE id = ? AND legacy_bytes IS NULL")
      .bind(bytes, project.id).run();
  }
}

export async function deletePrefix(bucket: R2Bucket, prefix: string) {
  let cursor: string | undefined;
  do {
    const page = await bucket.list({ prefix: prefix + "/", cursor });
    if (page.objects.length) await bucket.delete(page.objects.map(o => o.key));
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
}

// The last-reference trigger queues immutable keys. Racing collectors can
// repeat a delete, but no future deployment can acquire one of these keys.
export async function drainRetired(env: Env) {
  const { results } = await env.TOME_DB.prepare("SELECT object_key FROM retired_objects LIMIT 500")
    .all<{ object_key: string }>();
  if (!results.length) return;
  const keys = results.map(row => row.object_key);
  await env.TOME_BUCKET.delete(keys);
  await env.TOME_DB.prepare("DELETE FROM retired_objects WHERE object_key IN (SELECT value FROM json_each(?))")
    .bind(JSON.stringify(keys)).run();
}

// Only switched projects can discard the old layout. Retry from cron when
// R2 fails after publication, even if the owner never deploys again.
export async function pruneLegacy(env: Env, projectId?: string) {
  const { results } = await env.TOME_DB.prepare(`SELECT p.id, p.slug FROM projects p
    JOIN deployments d ON d.id = p.active_deployment_id AND d.project_id = p.id
    WHERE d.snapshot = 1 AND p.legacy_bytes > 0 AND (?1 IS NULL OR p.id = ?1) LIMIT 10`)
    .bind(projectId ?? null).all<{ id: string; slug: string }>();
  for (const project of results) {
    if (!isProjectSlug(project.slug)) continue;
    await deletePrefix(env.TOME_BUCKET, sitePrefix(project.slug));
    await env.TOME_DB.prepare("UPDATE projects SET legacy_bytes = 0 WHERE id = ?").bind(project.id).run();
  }
}

export async function cleanupHosting(env: Env) {
  const db = env.TOME_DB;
  await db.batch([
    db.prepare(`UPDATE deployments SET status = 'failed'
      WHERE status = 'uploading' AND datetime(created_at) <= datetime('now','-1 hour')`),
    db.prepare(`UPDATE deployments SET status = 'expired'
      WHERE branch_slug IS NOT NULL AND status = 'live' AND expires_at <= ?`).bind(new Date().toISOString()),
    db.prepare(`DELETE FROM deployment_files WHERE deployment_id IN (
      SELECT id FROM deployments WHERE status IN ('failed','expired','superseded','archived'))`),
  ]);
  const legacy = await db.prepare(`SELECT d.id, p.slug FROM deployments d JOIN projects p ON p.id = d.project_id
    WHERE snapshot = 0 AND branch_slug IS NOT NULL AND status IN ('expired','failed','superseded') LIMIT 50`)
    .all<{ id: string; slug: string }>();
  for (const row of legacy.results) {
    if (!isProjectSlug(row.slug)) continue;
    await deletePrefix(env.TOME_BUCKET, sitePrefix(row.slug, row.id));
    await db.prepare("UPDATE deployments SET snapshot = 1 WHERE id = ?").bind(row.id).run();
  }
  await drainRetired(env);
  await pruneLegacy(env);
}

export async function publishSnapshot(env: Env, deployment: {
  id: string; project_id: string; branch_slug: string | null; slug: string;
}, url: string) {
  const db = env.TOME_DB;
  const { id, project_id: project, branch_slug: branch } = deployment;
  const publishing = "EXISTS (SELECT 1 FROM deployments WHERE id = ? AND status = 'publishing')";
  // D1 batches are transactions. 'publishing' is visible only inside this
  // batch, so a losing finalize retry cannot move either pointer.
  const [claimed] = await db.batch([
    db.prepare(`UPDATE deployments SET status = 'publishing'
      WHERE id = ? AND status = 'uploading' AND snapshot = 1
      AND datetime(created_at) > datetime('now','-1 hour')
      AND file_count = (SELECT count(*) FROM deployment_files WHERE deployment_id = deployments.id AND ready = 1)
      AND NOT EXISTS (SELECT 1 FROM preview_builds b JOIN projects p ON p.id = b.project_id
        WHERE b.project_id = deployments.project_id AND b.repository = p.github_repo
        AND b.pr_number = deployments.pr_number AND (b.state = 'closed' OR b.sha IS NOT deployments.commit_sha OR b.branch IS NOT deployments.branch))`).bind(id),
    ...(branch ? [
      db.prepare(`UPDATE deployments SET status = 'superseded', redirects = NULL
        WHERE project_id = ? AND branch_slug = ? AND status = 'live' AND ${publishing}`).bind(project, branch, id),
    ] : [
      db.prepare(`UPDATE deployments SET status = CASE snapshot WHEN 1 THEN 'previous' ELSE 'archived' END
        WHERE project_id = ? AND branch_slug IS NULL AND status = 'live' AND ${publishing}`).bind(project, id),
      db.prepare(`UPDATE projects SET active_deployment_id = ?, updated_at = datetime('now')
        WHERE id = ? AND ${publishing}`).bind(id, project, id),
      db.prepare(`UPDATE deployments SET status = 'archived', redirects = NULL WHERE id IN (
        SELECT id FROM deployments WHERE project_id = ? AND status = 'previous'
        ORDER BY finalized_at DESC, rowid DESC LIMIT -1 OFFSET 9
      ) AND ${publishing}`).bind(project, id),
    ]),
    db.prepare(`UPDATE deployments SET status = 'live', finalized_at = strftime('%Y-%m-%dT%H:%M:%fZ','now'), url = ?
      WHERE id = ? AND status = 'publishing'`).bind(url, id),
    db.prepare(`DELETE FROM deployment_files WHERE deployment_id IN (
      SELECT id FROM deployments WHERE project_id = ? AND status IN ('superseded','archived'))`).bind(project),
  ]);
  return claimed.meta.changes > 0;
}
