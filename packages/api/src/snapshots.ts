import type { Env } from "./types.js";
import { isProjectSlug, sitePrefix } from "./site-address.js";

// Bytes of the account's live sites and previews, apart from the version that
// a deployment to ?3 (project slug) and ?4 (branch slug or NULL) replaces.
// Versions kept for a restore don't count, or every deploy would use up more
// of the plan's storage. Sites from before migration 0014 recorded only their
// changed files and count in full after their next deployment.
export const storageSql = `
  SELECT COALESCE(SUM(d.total_size), 0) AS total FROM deployments d JOIN projects p ON p.id = d.project_id
  WHERE d.user_id = ?1 AND d.status = 'live' AND (d.id = p.active_deployment_id OR d.expires_at > ?2)
    AND NOT (p.slug = ?3 AND d.branch_slug IS ?4)`;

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
export async function drainRetired(env: Env, batches = 1) {
  for (let batch = 0; batch < batches; batch++) {
    const { results } = await env.TOME_DB.prepare("SELECT object_key FROM retired_objects LIMIT 500")
      .all<{ object_key: string }>();
    if (!results.length) return;
    const keys = results.map(row => row.object_key);
    await env.TOME_BUCKET.delete(keys);
    await env.TOME_DB.prepare("DELETE FROM retired_objects WHERE object_key IN (SELECT value FROM json_each(?))")
      .bind(JSON.stringify(keys)).run();
    if (results.length < 500) return;
  }
}

// Keep the original prefix available for a Worker rollback for two weeks.
// Recheck the active layout in case the old Worker published during rollback.
async function pruneLegacy(env: Env) {
  const { results } = await env.TOME_DB.prepare(`SELECT p.id, p.slug FROM projects p
    JOIN deployments d ON d.id = p.active_deployment_id AND d.project_id = p.id
    WHERE d.snapshot = 1 AND p.switched_at <= datetime('now','-14 days') LIMIT 10`)
    .all<{ id: string; slug: string }>();
  for (const project of results) {
    if (!isProjectSlug(project.slug)) continue;
    await deletePrefix(env.TOME_BUCKET, sitePrefix(project.slug));
    await env.TOME_DB.prepare("UPDATE projects SET switched_at = NULL WHERE id = ?").bind(project.id).run();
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
  await drainRetired(env, 20);
  await pruneLegacy(env);
}

interface Manifest {
  files: Record<string, string>;
  branch?: string;
  prNumber?: number;
  commitSha?: string;
}

// D1 accepts values up to 2 MB. Paths have at most 850 bytes and digests 128
// characters, so this many files fit even if JSON escapes every character.
const FILES_PER_STATEMENT = 800;

function manifestChunks(files: Record<string, string>) {
  const entries = Object.entries(files);
  return Array.from({ length: Math.ceil(entries.length / FILES_PER_STATEMENT) }, (_, i) =>
    JSON.stringify(Object.fromEntries(entries.slice(i * FILES_PER_STATEMENT, (i + 1) * FILES_PER_STATEMENT))));
}

export async function startSnapshot(db: D1Database, body: Manifest, options: {
  userId: string; projectId: string; monthlyLimit: number; branchSlug: string | null; expiresAt: string | null;
}) {
  const { userId, projectId, monthlyLimit, branchSlug, expiresAt } = options;
  const deploymentId = crypto.randomUUID();
  // Pin unchanged files during the same transaction that reads the active
  // deployment. Only compare against server digests for this project and path.
  const [created, ...results] = await db.batch<{ path: string; ready: number }>([
    db.prepare(`INSERT INTO deployments (id, project_id, user_id, status, file_count,
       branch_slug, branch, expires_at, pr_number, commit_sha, has_chat, analytics_disabled, snapshot)
       SELECT ?, ?, ?, 'uploading', ?, ?, ?, ?, ?, ?, ?, ?, 1
       WHERE ? < 0 OR NOT EXISTS (SELECT 1 FROM deployment_usage
         WHERE user_id = ? AND month = date('now','start of month') AND (published >= ? OR started >= ?))`)
      .bind(deploymentId, projectId, userId, Object.keys(body.files).length, branchSlug, branchSlug ? body.branch ?? null : null,
        expiresAt, branchSlug ? body.prNumber ?? null : null, branchSlug ? body.commitSha ?? null : null,
        Object.hasOwn(body.files, "_tome/chat-index.json") ? 1 : 0,
        Object.hasOwn(body.files, "_tome/analytics-off") ? 1 : 0,
        monthlyLimit, userId, monthlyLimit, monthlyLimit * 10),
    ...manifestChunks(body.files).map(files => db.prepare(
      `INSERT INTO deployment_files (deployment_id, path, object_key, digest, bytes, ready)
      SELECT d.id, item.key, f.object_key, item.value, coalesce(f.bytes,0), coalesce(f.ready,0)
      FROM deployments d JOIN projects p ON p.id = d.project_id CROSS JOIN json_each(?) item
      LEFT JOIN deployment_files f ON d.branch_slug IS NULL AND f.deployment_id = p.active_deployment_id
        AND f.path = item.key AND f.digest = item.value AND f.ready = 1
      WHERE d.id = ? RETURNING path, ready`).bind(files, deploymentId)),
    db.prepare(`UPDATE deployments SET total_size = (
      SELECT coalesce(sum(bytes),0) FROM deployment_files WHERE deployment_id = ?),
      redirects = (SELECT old.redirects FROM deployments old JOIN deployment_files f ON f.deployment_id = old.id
        JOIN deployment_files copy ON copy.object_key = f.object_key
        WHERE copy.deployment_id = ? AND copy.path = '_redirects' LIMIT 1)
      WHERE id = ?`).bind(deploymentId, deploymentId, deploymentId),
  ]);
  if (!created.meta.changes) return null;
  const needed = results.flatMap(({ results }) => results).filter(file => !file.ready).map(file => file.path);
  return { deploymentId, needed };
}

interface SnapshotDeployment {
  id: string;
  project_id: string;
  branch_slug: string | null;
  slug: string;
}

export async function saveFile(env: Env, deployment: SnapshotDeployment, userId: string,
  filePath: string, body: ArrayBuffer, digest: string, limit: number) {
  const deploymentId = deployment.id;
  const prefix = deployment.branch_slug ? sitePrefix(deployment.slug, deployment.id)
    : `releases/${deployment.project_id}/${deployment.id}`;
  const key = prefix + "/" + filePath;
  const db = env.TOME_DB;
  // Reserve once before writing. Only identical contents can retry a put.
  const [reservation] = await db.batch([
    db.prepare(`UPDATE deployment_files SET object_key = ?5, bytes = ?6, digest = ?7
      WHERE deployment_id = ?8 AND path = ?9 AND object_key IS NULL AND (length(digest) != 64 OR lower(digest) = ?7)
      AND EXISTS (SELECT 1 FROM deployments WHERE id = ?8 AND status = 'uploading' AND datetime(created_at) > datetime('now','-1 hour'))
      AND (${storageSql}) + (SELECT total_size FROM deployments WHERE id = ?8) + ?6 <= ?10`)
      .bind(userId, new Date().toISOString(), deployment.slug, deployment.branch_slug,
        key, body.byteLength, digest, deploymentId, filePath, limit),
    db.prepare("UPDATE deployments SET total_size = total_size + ? WHERE id = ? AND changes() = 1")
      .bind(body.byteLength, deploymentId),
  ]);
  if (!reservation.meta.changes) {
    const file = await db.prepare(`SELECT digest, object_key, ready FROM deployment_files
      WHERE deployment_id = ? AND path = ?`).bind(deploymentId, filePath)
      .first<{ digest: string; object_key: string | null; ready: number }>();
    if (!file) return "conflict";
    if (!file.object_key) {
      if (file.digest.length === 64 && file.digest.toLowerCase() !== digest) return "mismatch";
      return "full";
    }
    if (file.digest !== digest) return "conflict";
    if (file.ready) return "saved";
    // A previous attempt reserved this exact content but didn't finish.
    if (file.object_key !== key) return "conflict";
  }

  try {
    await env.TOME_BUCKET.put(key, body);
  } catch (error) {
    console.error("Could not write deployment file", error);
    return "unavailable";
  }
  const [saved] = await db.batch([
    db.prepare(`UPDATE deployment_files SET ready = 1 WHERE deployment_id = ? AND path = ?
      AND EXISTS (SELECT 1 FROM deployments WHERE id = ? AND status = 'uploading')`)
      .bind(deploymentId, filePath, deploymentId),
    ...(filePath === "_redirects" ? [db.prepare(`UPDATE deployments SET redirects = ?
      WHERE id = ? AND changes() = 1 AND status = 'uploading'`).bind(new TextDecoder().decode(body), deploymentId)] : []),
  ]);
  if (!saved.meta.changes) {
    // A concurrent retry may already have published this key. Only discard
    // a late write if its last reference was removed during the put.
    const retained = await db.prepare("SELECT 1 FROM deployment_files WHERE object_key = ? LIMIT 1").bind(key).first();
    if (!retained) await env.TOME_BUCKET.delete(key);
    return retained ? "saved" : "conflict";
  }
  return "saved";
}

export async function publishSnapshot(env: Env, deployment: SnapshotDeployment,
  url: string, userId: string, monthlyLimit: number, storageLimit: number) {
  const db = env.TOME_DB;
  const { id, project_id: project, branch_slug: branch } = deployment;
  const publishing = "EXISTS (SELECT 1 FROM deployments WHERE id = ? AND status = 'publishing')";
  // D1 batches are transactions. 'publishing' is visible only inside this
  // batch, so a losing finalize retry cannot move either pointer.
  const [claimed] = await db.batch([
    db.prepare(`UPDATE deployments SET status = 'publishing'
      WHERE id = ?5 AND status = 'uploading' AND snapshot = 1
      AND datetime(created_at) > datetime('now','-1 hour')
      AND (?6 < 0 OR coalesce((SELECT published FROM deployment_usage
        WHERE user_id = ?1 AND month = date('now','start of month')), 0) < ?6)
      AND (${storageSql}) + total_size <= ?7
      AND file_count = (SELECT count(*) FROM deployment_files WHERE deployment_id = deployments.id AND ready = 1)
      AND NOT EXISTS (SELECT 1 FROM preview_builds b JOIN projects p ON p.id = b.project_id
        WHERE b.project_id = deployments.project_id AND b.repository = p.github_repo
        AND b.pr_number = deployments.pr_number AND (b.state = 'closed' OR b.sha IS NOT deployments.commit_sha OR b.branch IS NOT deployments.branch))`)
      .bind(userId, new Date().toISOString(), deployment.slug, branch, id, monthlyLimit, storageLimit),
    ...(branch ? [
      db.prepare(`UPDATE deployments SET status = 'superseded', redirects = NULL
        WHERE project_id = ? AND branch_slug = ? AND status = 'live' AND ${publishing}`).bind(project, branch, id),
    ] : [
      db.prepare(`UPDATE deployments SET status = CASE snapshot WHEN 1 THEN 'previous' ELSE 'archived' END
        WHERE project_id = ? AND branch_slug IS NULL AND status = 'live' AND ${publishing}`).bind(project, id),
      db.prepare(`UPDATE projects SET active_deployment_id = ?, updated_at = datetime('now'),
        switched_at = CASE WHEN EXISTS (
          SELECT 1 FROM deployments WHERE id = projects.active_deployment_id AND snapshot = 0
        ) THEN datetime('now') ELSE switched_at END
        WHERE id = ? AND ${publishing}`).bind(id, project, id),
      db.prepare(`UPDATE deployments SET status = 'archived', redirects = NULL WHERE id IN (
        SELECT id FROM deployments WHERE project_id = ? AND status = 'previous'
        ORDER BY live_order DESC LIMIT -1 OFFSET 9
      ) AND ${publishing}`).bind(project, id),
    ]),
    db.prepare(`UPDATE deployments SET status = 'live', finalized_at = strftime('%Y-%m-%dT%H:%M:%fZ','now'), url = ?
      WHERE id = ? AND status = 'publishing'`).bind(url, id),
    db.prepare(`DELETE FROM deployment_files WHERE deployment_id IN (
      SELECT id FROM deployments WHERE project_id = ? AND status IN ('superseded','archived'))`).bind(project),
  ]);
  return claimed.meta.changes > 0;
}
