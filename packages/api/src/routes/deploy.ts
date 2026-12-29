import { previewResult } from "../preview-builds.js";
import { deletePrefix, drainRetired, measureLegacy, pruneLegacy, publishSnapshot, storageSql } from "../snapshots.js";
import { Hono } from "hono";
import type { Env, User } from "../types.js";
import { isProjectSlug, previewBranchSlug, sitePrefix, siteUrl } from "../site-address.js";
import { PLAN_LIMITS, PLAN_NAMES } from "../plan-limits.js";

const deploy = new Hono<{ Bindings: Env; Variables: { user: User } }>();

interface Deployment {
  id: string;
  slug: string;
  project_id: string;
  branch_slug: string | null;
  status: string;
  display_status: string;
  pr_number: number | null;
  commit_sha: string | null;
  file_count: number;
  total_size: number;
  created_at: string;
  finalized_at: string | null;
}

function ownedDeployment(db: D1Database, id: string, userId: string) {
  return db.prepare(
    `SELECT d.*, p.slug, CASE
       WHEN d.status = 'live' AND d.branch_slug IS NULL AND p.active_deployment_id IS NOT d.id THEN 'archived'
       WHEN d.status = 'live' AND d.expires_at <= strftime('%Y-%m-%dT%H:%M:%fZ','now') THEN 'expired'
       WHEN d.status = 'uploading' AND datetime(d.created_at) <= datetime('now','-1 hour') THEN 'failed'
       ELSE d.status END AS display_status FROM deployments d JOIN projects p ON d.project_id = p.id
     WHERE d.id = ? AND d.user_id = ? AND p.user_id = ?`
  ).bind(id, userId, userId).first<Deployment>();
}

function previewExpiry(value: unknown): string | null {
  if (value === undefined) return new Date(Date.now() + 7 * 86400000).toISOString();
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}(?:T|$)/.test(value)) return null;
  const day = value.slice(0, 10);
  const time = Date.parse(value);
  // Date.parse normalizes impossible dates such as February 30.
  if (!Number.isFinite(time) || new Date(day).toISOString().slice(0, 10) !== day) return null;
  return new Date(time).toISOString();
}

// ── POST /start — create deployment, return which files to upload ──
deploy.post("/start", async (c) => {
  const user = c.get("user");
  const body = await c.req.json<{
    slug: string;
    preview?: boolean;
    branch?: string;
    prNumber?: number;
    commitSha?: string;
    expiresAt?: string;
    files: Record<string, string>; // { relativePath: sha256Hash }
  }>();

  if (!body.files || typeof body.files !== "object" || Array.isArray(body.files)
    || !Object.keys(body.files).length || Object.entries(body.files).some(([path, value]) =>
      !path || /[\\\x00-\x1f]/.test(path) || path.split("/").some(p => !p || p === "." || p === "..")
      || new TextEncoder().encode(path).length > 850 || typeof value !== "string")) {
    return c.json({ error: "Missing files manifest" }, 400);
  }

  if (!isProjectSlug(body.slug)) {
    return c.json({
      error: "Invalid project slug. Use 1–63 lowercase letters or digits with single hyphens between them. The slugs api, www and xn are reserved.",
    }, 400);
  }
  if (body.preview !== undefined && typeof body.preview !== "boolean") {
    return c.json({ error: "preview must be a boolean" }, 400);
  }

  let branchSlug: string | null = null;
  let expiresAt: string | null = null;
  if (body.preview) {
    if (typeof body.branch !== "string" || !/[a-z0-9]/i.test(body.branch)) {
      return c.json({ error: "A preview branch must contain a letter or digit" }, 400);
    }
    branchSlug = await previewBranchSlug(body.slug, body.branch);
    if (!branchSlug) {
      return c.json({ error: "Project slug is too long for this preview branch. Use a shorter slug." }, 400);
    }
    expiresAt = previewExpiry(body.expiresAt);
    if (!expiresAt) return c.json({ error: "expiresAt must be a valid ISO date" }, 400);
    if ((body.prNumber != null && !Number.isSafeInteger(body.prNumber)) ||
        (body.commitSha != null && typeof body.commitSha !== "string")) {
      return c.json({ error: "Invalid preview PR number or commit SHA" }, 400);
    }
  }

  // ── Plan enforcement: deployment count + storage ──────
  const planLimits = PLAN_LIMITS[user.plan] ?? PLAN_LIMITS.community;
  const planName = PLAN_NAMES[user.plan] ?? user.plan;

  // Check monthly deployment limit
  if (planLimits.deployments > 0) {
    const monthStart = new Date();
    monthStart.setDate(1);
    monthStart.setHours(0, 0, 0, 0);

    const deployCount = await c.env.TOME_DB.prepare(
      `SELECT COUNT(*) as count FROM deployments
       WHERE user_id = ? AND created_at >= datetime(?)`
    )
      .bind(user.id, monthStart.toISOString())
      .first<{ count: number }>();

    if ((deployCount?.count ?? 0) >= planLimits.deployments) {
      return c.json(
        {
          error: `Monthly deployment limit reached (${planLimits.deployments} for ${planName} plan)`,
          limit: planLimits.deployments,
          used: deployCount?.count ?? 0,
          requiredPlan: "cloud",
          currentPlan: user.plan,
        },
        403,
      );
    }
  }

  // Check storage limit
  if (planLimits.storage > 0) {
    await measureLegacy(c.env, user.id);
    const storageUsed = await c.env.TOME_DB.prepare(storageSql)
      .bind(user.id, new Date().toISOString())
      .first<{ total: number }>();

    const limitBytes = planLimits.storage * 1024 * 1024;
    const usedBytes = storageUsed?.total ?? 0;

    if (usedBytes >= limitBytes) {
      return c.json(
        {
          error: `Storage limit reached (${planLimits.storage}MB for ${planName} plan)`,
          limitMB: planLimits.storage,
          usedMB: Math.round(usedBytes / (1024 * 1024)),
          requiredPlan: user.plan === "community" ? "cloud" : "team",
          currentPlan: user.plan,
        },
        403,
      );
    }
  }

  const db = c.env.TOME_DB;
  await db.prepare(`INSERT INTO projects (id, user_id, slug, name, legacy_bytes)
    VALUES (?, ?, ?, ?, 0) ON CONFLICT(slug) DO NOTHING`)
    .bind(crypto.randomUUID(), user.id, body.slug, body.slug).run();
  const project = await db.prepare("SELECT id FROM projects WHERE slug = ? AND user_id = ?")
    .bind(body.slug, user.id).first<{ id: string }>();
  if (!project) return c.json({ error: "Project slug already taken" }, 409);

  // A workflow_dispatch run has GITHUB_SHA and GITHUB_REF_NAME but no
  // pull_request payload. Older CLIs therefore omit the PR number.
  if (branchSlug && body.prNumber == null && body.commitSha) {
    const builds = await db.prepare(`SELECT b.pr_number, b.sha FROM preview_builds b
      JOIN projects p ON b.project_id = p.id AND b.repository = p.github_repo
      WHERE b.project_id = ? AND b.branch = ? AND (b.sha = ? OR b.state != 'closed')
      ORDER BY b.sha = ? DESC LIMIT 2`)
      .bind(project.id, body.branch, body.commitSha, body.commitSha).all<{ pr_number: number; sha: string }>();
    // A delayed workflow may be starting after a newer push. Do not let it
    // publish as an unrelated manual preview and overwrite the newer commit.
    if (builds.results.length) {
      const [first, second] = builds.results;
      if (first.sha !== body.commitSha || second?.sha === first.sha) {
        return c.json({ error: "This preview commit is stale or matches multiple pull requests" }, 409);
      }
      body.prNumber = first.pr_number;
    }
  }
  const deploymentId = crypto.randomUUID();
  const paths = Object.keys(body.files);
  // Pin unchanged files during the same transaction that reads the active
  // deployment. Only compare against server digests for this project and path.
  const [created, files] = await db.batch<{ path: string; ready: number }>([
    db.prepare(`INSERT INTO deployments (id, project_id, user_id, status, file_count,
       branch_slug, branch, expires_at, pr_number, commit_sha, has_chat, snapshot)
       SELECT ?, ?, ?, 'uploading', ?, ?, ?, ?, ?, ?, ?, 1
       WHERE ? < 0 OR (SELECT COUNT(*) FROM deployments
         WHERE user_id = ? AND created_at >= datetime('now','start of month')) < ?`)
      .bind(deploymentId, project.id, user.id, paths.length, branchSlug, branchSlug ? body.branch : null,
        expiresAt, branchSlug ? body.prNumber ?? null : null, branchSlug ? body.commitSha ?? null : null,
        Object.hasOwn(body.files, "_tome/chat-index.json") ? 1 : 0,
        planLimits.deployments, user.id, planLimits.deployments),
    db.prepare(`INSERT INTO deployment_files (deployment_id, path, object_key, digest, bytes, ready)
      SELECT d.id, item.key, f.object_key, item.value, coalesce(f.bytes,0), coalesce(f.ready,0)
      FROM deployments d JOIN projects p ON p.id = d.project_id CROSS JOIN json_each(?) item
      LEFT JOIN deployment_files f ON d.branch_slug IS NULL AND f.deployment_id = p.active_deployment_id
        AND f.path = item.key AND f.digest = item.value AND f.ready = 1
      WHERE d.id = ? RETURNING path, ready`).bind(JSON.stringify(body.files), deploymentId),
    db.prepare(`UPDATE deployments SET total_size = (
      SELECT coalesce(sum(bytes),0) FROM deployment_files WHERE deployment_id = ?),
      redirects = (SELECT old.redirects FROM deployments old JOIN deployment_files f ON f.deployment_id = old.id
        JOIN deployment_files copy ON copy.object_key = f.object_key
        WHERE copy.deployment_id = ? AND copy.path = '_redirects' LIMIT 1)
      WHERE id = ?`).bind(deploymentId, deploymentId, deploymentId),
  ]);
  if (!created.meta.changes) return c.json({ error: "Monthly deployment limit reached" }, 403);
  const needed = files.results.filter(file => !file.ready).map(file => file.path);

  return c.json({
    deploymentId,
    ...(branchSlug && { previewUrl: siteUrl(body.slug, branchSlug) }),
    needed, // files the client should upload
    total: paths.length,
    skipped: paths.length - needed.length,
  });
});

// ── POST /upload — receive a single file, write to R2 ──────────────
deploy.post("/upload", async (c) => {
  const deploymentId = c.req.header("X-Deployment-Id");
  const filePath = c.req.header("X-File-Path");
  const fileHash = c.req.header("X-File-Hash");

  if (!deploymentId || !filePath || !fileHash) {
    return c.json({ error: "Missing deployment headers" }, 400);
  }

  // Look up deployment to get the project slug
  const deployment = await ownedDeployment(c.env.TOME_DB, deploymentId, c.get("user").id);

  if (!deployment || !isProjectSlug(deployment.slug)) {
    return c.json({ error: "Deployment not found" }, 404);
  }
  if (deployment.display_status !== "uploading") {
    return c.json({ error: "Invalid or finalized deployment" }, 400);
  }

  const body = await c.req.arrayBuffer();
  const digest = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", body)),
    byte => byte.toString(16).padStart(2, "0")).join("");
  if (/^[0-9a-f]{64}$/i.test(fileHash) && fileHash.toLowerCase() !== digest) {
    return c.json({ error: "Content does not match file hash" }, 400);
  }
  if (filePath === "_redirects" && body.byteLength > 256 * 1024) {
    return c.json({ error: "Redirects exceed 256 KB" }, 413);
  }
  const prefix = deployment.branch_slug ? sitePrefix(deployment.slug, deployment.id)
    : `releases/${deployment.project_id}/${deployment.id}`;
  const key = prefix + "/" + filePath;
  const db = c.env.TOME_DB;
  const user = c.get("user");
  const limit = (PLAN_LIMITS[user.plan] ?? PLAN_LIMITS.community).storage * 1024 * 1024;
  // Reserve the path and its bytes before writing. A second upload cannot
  // overwrite it, even if the first request stalls until after finalize.
  const [reservation] = await db.batch([
    db.prepare(`UPDATE deployment_files SET object_key = ?3, bytes = ?4, digest = ?5
      WHERE deployment_id = ?6 AND path = ?7 AND object_key IS NULL AND (length(digest) != 64 OR lower(digest) = ?5)
      AND EXISTS (SELECT 1 FROM deployments WHERE id = ?6 AND status = 'uploading' AND datetime(created_at) > datetime('now','-1 hour'))
      AND (${storageSql}) + ?4 <= ?8`)
      .bind(user.id, new Date().toISOString(), key, body.byteLength, digest, deploymentId, filePath, limit),
    db.prepare("UPDATE deployments SET total_size = total_size + ? WHERE id = ? AND changes() = 1")
      .bind(body.byteLength, deploymentId),
  ]);
  if (!reservation.meta.changes) {
    const pending = await db.prepare(`SELECT digest FROM deployment_files
      WHERE deployment_id = ? AND path = ? AND object_key IS NULL`).bind(deploymentId, filePath).first<{ digest: string }>();
    if (pending?.digest.length === 64 && pending.digest.toLowerCase() !== digest) {
      return c.json({ error: "Content does not match deployment manifest" }, 400);
    }
    return pending ? c.json({ error: "Storage limit reached" }, 403)
      : c.json({ error: "Unexpected or already uploaded file" }, 409);
  }

  try {
    await c.env.TOME_BUCKET.put(key, body);
  } catch (error) {
    await db.prepare("UPDATE deployments SET status = 'failed' WHERE id = ? AND status = 'uploading'")
      .bind(deploymentId).run();
    throw error;
  }
  const [saved] = await db.batch([
    db.prepare(`UPDATE deployment_files SET ready = 1 WHERE deployment_id = ? AND path = ?
      AND EXISTS (SELECT 1 FROM deployments WHERE id = ? AND status = 'uploading')`)
      .bind(deploymentId, filePath, deploymentId),
    ...(filePath === "_redirects" ? [db.prepare(`UPDATE deployments SET redirects = ?
      WHERE id = ? AND changes() = 1 AND status = 'uploading'`).bind(new TextDecoder().decode(body), deploymentId)] : []),
  ]);
  if (!saved.meta.changes) {
    // The upload was removed or timed out while R2 was writing.
    await c.env.TOME_BUCKET.delete(key);
    return c.json({ error: "Deployment no longer uploading" }, 409);
  }
  return c.json({ ok: true, path: filePath, size: body.byteLength });
});

// ── POST /finalize — mark deployment live ──────────────────────────
deploy.post("/finalize", async (c) => {
  const body = await c.req.json<{ deploymentId: string }>();

  if (!body.deploymentId) {
    return c.json({ error: "Missing deploymentId" }, 400);
  }

  const deployment = await ownedDeployment(c.env.TOME_DB, body.deploymentId, c.get("user").id);

  if (!deployment) {
    return c.json({ error: "Deployment not found" }, 404);
  }

  if (!isProjectSlug(deployment.slug)) return c.json({ error: "Invalid project slug" }, 400);

  if (deployment.display_status !== "uploading") {
    return c.json({ error: "Deployment already finalized" }, 400);
  }

  const { slug, branch_slug, project_id } = deployment;
  const url = siteUrl(slug, branch_slug);
  if (!await publishSnapshot(c.env, deployment, url)) {
    return c.json({ error: "Deployment incomplete, expired or already finalized" }, 400);
  }
  if (branch_slug && deployment.pr_number && deployment.commit_sha) {
    try {
      await previewResult(c.env, project_id, deployment.pr_number, deployment.commit_sha, "ready");
    } catch (error) {
      console.error("Could not report preview", error);
    }
  }
  try {
    await drainRetired(c.env);
    if (!branch_slug) await pruneLegacy(c.env, project_id);
  } catch (error) {
    console.error("Could not clean up old deployment files", error);
  }

  return c.json({
    url,
    ...(branch_slug && { previewUrl: url }),
    deploymentId: body.deploymentId,
    status: "live",
  });
});

// ── GET /status/:id — check deployment status ─────────────────────
deploy.get("/status/:id", async (c) => {
  const id = c.req.param("id");

  const deployment = await ownedDeployment(c.env.TOME_DB, id, c.get("user").id);

  if (!deployment) {
    return c.json({ error: "Deployment not found" }, 404);
  }

  return c.json({
    deploymentId: deployment.id,
    status: deployment.display_status,
    fileCount: deployment.file_count,
    totalSize: deployment.total_size,
    url: deployment.display_status === "live" ? siteUrl(deployment.slug, deployment.branch_slug) : null,
    createdAt: deployment.created_at,
    finalizedAt: deployment.finalized_at,
  });
});

// ── GET /projects — list user's projects ─────────────────────────
deploy.get("/projects", async (c) => {
  const user = c.get("user");

  const { results } = await c.env.TOME_DB.prepare(
    `SELECT p.id, p.slug, p.name, p.password_required, p.created_at, p.updated_at,
            d.status as deploy_status, d.created_at as last_deploy_at,
            d.file_count, d.total_size
     FROM projects p
     LEFT JOIN deployments d ON p.active_deployment_id = d.id
     WHERE p.user_id = ?
     ORDER BY p.updated_at DESC`
  )
    .bind(user.id)
    .all();

  return c.json(
    (results ?? []).map((r) => ({
      id: r.id,
      slug: r.slug,
      name: r.name,
      passwordRequired: r.password_required === 1,
      deployStatus: r.deploy_status ?? null,
      lastDeployAt: r.last_deploy_at ?? null,
      fileCount: r.file_count ?? 0,
      totalSize: r.total_size ?? 0,
      url: r.deploy_status === "live" ? `https://${r.slug}.tome.center` : null,
      createdAt: r.created_at,
    }))
  );
});

// ── GET /projects/:slug/deployments — deployment history ─────────
deploy.get("/projects/:slug/deployments", async (c) => {
  const user = c.get("user");
  const slug = c.req.param("slug");

  const { results } = await c.env.TOME_DB.prepare(
    `SELECT d.id, CASE
       WHEN d.status = 'live' AND d.branch_slug IS NOT NULL THEN
         CASE WHEN d.expires_at > strftime('%Y-%m-%dT%H:%M:%fZ','now') THEN 'preview' ELSE 'expired' END
       WHEN d.status = 'live' AND d.id IS NOT p.active_deployment_id THEN 'archived'
       WHEN d.status = 'uploading' AND datetime(d.created_at) <= datetime('now','-1 hour') THEN 'failed'
       ELSE d.status END AS status, d.branch_slug, d.file_count, d.total_size, d.created_at, d.finalized_at
     FROM deployments d
     JOIN projects p ON d.project_id = p.id
     WHERE p.slug = ? AND p.user_id = ?
     ORDER BY d.created_at DESC, d.rowid DESC`
  )
    .bind(slug, user.id)
    .all();

  return c.json(
    (results ?? []).map((d) => ({
      id: d.id,
      status: d.status,
      fileCount: d.file_count,
      totalSize: d.total_size,
      createdAt: d.created_at,
      finalizedAt: d.finalized_at,
      url: d.status === "live" || d.status === "preview" ? siteUrl(slug, d.branch_slug as string | null) : null,
    }))
  );
});

deploy.post("/projects/:slug/deployments/:id/restore", async (c) => {
  const { id, slug } = c.req.param();
  const db = c.env.TOME_DB;
  const target = await ownedDeployment(db, id, c.get("user").id);
  if (!target || target.slug !== slug) return c.json({ error: "Deployment not found" }, 404);
  const [claimed] = await db.batch([
    db.prepare(`UPDATE deployments SET status = 'restoring'
      WHERE id = ? AND status = 'previous' AND snapshot = 1 AND branch_slug IS NULL`).bind(id),
    db.prepare(`UPDATE deployments SET status = 'previous'
      WHERE project_id = ? AND branch_slug IS NULL AND status = 'live'
      AND EXISTS (SELECT 1 FROM deployments WHERE id = ? AND status = 'restoring')`).bind(target.project_id, id),
    db.prepare(`UPDATE projects SET active_deployment_id = ?, updated_at = datetime('now')
      WHERE id = ? AND EXISTS (SELECT 1 FROM deployments WHERE id = ? AND status = 'restoring')`)
      .bind(id, target.project_id, id),
    db.prepare("UPDATE deployments SET status = 'live' WHERE id = ? AND status = 'restoring'").bind(id),
  ]);
  if (!claimed.meta.changes) return c.json({ error: "Only a previous production deployment can be restored" }, 409);
  return c.json({ deploymentId: id, url: siteUrl(slug), status: "live" });
});

// ── DELETE /projects/:slug/deployments/:id — delete a single deployment ──
deploy.delete("/projects/:slug/deployments/:id", async (c) => {
  const user = c.get("user");
  const slug = c.req.param("slug");
  const id = c.req.param("id");

  // Verify project ownership
  const project = await c.env.TOME_DB.prepare(
    "SELECT id, active_deployment_id FROM projects WHERE slug = ? AND user_id = ?"
  )
    .bind(slug, user.id)
    .first<{ id: string; active_deployment_id: string | null }>();

  if (!project) {
    return c.json({ error: "Project not found" }, 404);
  }

  // Verify deployment belongs to project
  const deployment = await c.env.TOME_DB.prepare(
    "SELECT id, branch_slug FROM deployments WHERE id = ? AND project_id = ?"
  )
    .bind(id, project.id)
    .first<{ id: string; branch_slug: string | null }>();

  if (!deployment) {
    return c.json({ error: "Deployment not found" }, 404);
  }

  if (deployment.branch_slug && !isProjectSlug(slug)) {
    return c.json({ error: "Invalid project slug" }, 400);
  }

  const removed = await c.env.TOME_DB.prepare(`DELETE FROM deployments WHERE id = ? AND project_id = ?
    AND NOT EXISTS (SELECT 1 FROM projects WHERE active_deployment_id = ?)`).bind(id, project.id, id).run();
  if (!removed.meta.changes) {
    return c.json({ error: "Restore or publish another deployment before deleting the live one." }, 409);
  }
  await drainRetired(c.env);
  if (deployment.branch_slug) {
    await deletePrefix(c.env.TOME_BUCKET, sitePrefix(slug, deployment.id));
  }

  return c.json({ removed: true });
});

// ── DELETE /projects/:slug — delete project and all associated data ──
deploy.delete("/projects/:slug", async (c) => {
  const user = c.get("user");
  const slug = c.req.param("slug");

  // Verify project ownership
  const project = await c.env.TOME_DB.prepare(
    "SELECT id FROM projects WHERE slug = ? AND user_id = ?"
  )
    .bind(slug, user.id)
    .first<{ id: string }>();

  if (!project) {
    return c.json({ error: "Project not found" }, 404);
  }

  // Old invalid slugs may overlap another project's R2 prefix.
  if (!isProjectSlug(slug)) return c.json({ error: "Invalid project slug" }, 400);
  await deletePrefix(c.env.TOME_BUCKET, sitePrefix(slug));
  await deletePrefix(c.env.TOME_BUCKET, `previews/${slug}`);

  // 2. Clean up Cloudflare custom hostnames (best-effort)
  const { results: domainRows } = await c.env.TOME_DB.prepare(
    "SELECT cloudflare_hostname_id FROM domains WHERE project_id = ?"
  )
    .bind(project.id)
    .all<{ cloudflare_hostname_id: string | null }>();

  for (const row of domainRows ?? []) {
    if (row.cloudflare_hostname_id) {
      try {
        await fetch(
          `https://api.cloudflare.com/client/v4/zones/${c.env.CLOUDFLARE_ZONE_ID}/custom_hostnames/${row.cloudflare_hostname_id}`,
          {
            method: "DELETE",
            headers: { Authorization: `Bearer ${c.env.CLOUDFLARE_API_TOKEN}` },
          },
        );
      } catch {
        // Best-effort cleanup
      }
    }
  }

  // 3. Delete DB records (order matters — no CASCADE)
  await c.env.TOME_DB.batch([
    c.env.TOME_DB.prepare(
      "DELETE FROM editor_versions WHERE page_id IN (SELECT id FROM editor_pages WHERE project_id = ?)"
    ).bind(project.id),
    c.env.TOME_DB.prepare("DELETE FROM editor_pages WHERE project_id = ?").bind(project.id),
    c.env.TOME_DB.prepare("DELETE FROM project_roles WHERE project_id = ?").bind(project.id),
    // Projects and SSO configs reference each other.
    c.env.TOME_DB.prepare("UPDATE projects SET sso_config_id = NULL WHERE id = ?").bind(project.id),
    c.env.TOME_DB.prepare("DELETE FROM sso_configs WHERE project_id = ?").bind(project.id),
    c.env.TOME_DB.prepare("DELETE FROM domains WHERE project_id = ?").bind(project.id),
    c.env.TOME_DB.prepare("DELETE FROM deployments WHERE project_id = ?").bind(project.id),
    c.env.TOME_DB.prepare("DELETE FROM projects WHERE id = ?").bind(project.id),
  ]);
  await drainRetired(c.env);

  return c.json({ removed: true });
});

// ── POST /protect — set password protection on a project ──
deploy.post("/protect", async (c) => {
  const user = c.get("user");
  const body = await c.req.json<{ slug: string; passwordHash: string }>();

  if (!body.slug || !body.passwordHash) {
    return c.json({ error: "Missing slug or passwordHash" }, 400);
  }

  // Verify the project belongs to this user
  const project = await c.env.TOME_DB.prepare(
    "SELECT id FROM projects WHERE slug = ? AND user_id = ?"
  ).bind(body.slug, user.id).first<{ id: string }>();

  if (!project) {
    return c.json({ error: "Project not found or not owned by you" }, 404);
  }

  await c.env.TOME_DB.prepare(
    "UPDATE projects SET password_required = 1, password_hash = ? WHERE id = ?"
  ).bind(body.passwordHash, project.id).run();

  return c.json({ ok: true, message: "Password protection enabled" });
});

// ── DELETE /protect — remove password protection from a project ──
deploy.delete("/protect", async (c) => {
  const user = c.get("user");
  const body = await c.req.json<{ slug: string }>();

  if (!body.slug) {
    return c.json({ error: "Missing slug" }, 400);
  }

  const project = await c.env.TOME_DB.prepare(
    "SELECT id FROM projects WHERE slug = ? AND user_id = ?"
  ).bind(body.slug, user.id).first<{ id: string }>();

  if (!project) {
    return c.json({ error: "Project not found or not owned by you" }, 404);
  }

  await c.env.TOME_DB.prepare(
    "UPDATE projects SET password_required = 0, password_hash = NULL WHERE id = ?"
  ).bind(project.id).run();

  return c.json({ ok: true, message: "Password protection removed" });
});

export { deploy };
