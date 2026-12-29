import type { Env } from "./types.js";
import { isProjectSlug, sitePrefix } from "./site-address.js";

// Supplying the observed deployment ID keeps chat's access and quota checks
// tied to the same snapshot, even if the owner restores during the request.
interface FileOptions { deploymentId?: string; head?: boolean }
export function activeFile(env: Env, slug: string, path: string, options?: FileOptions & { head?: false }): Promise<R2ObjectBody | null>;
export function activeFile(env: Env, slug: string, path: string, options: FileOptions): Promise<R2Object | null>;
export async function activeFile(env: Env, slug: string, path: string,
  options: FileOptions = {}) {
  if (!isProjectSlug(slug) || path.includes("..")) return null;
  const row = await env.TOME_DB.prepare(`SELECT d.snapshot, f.object_key
    FROM projects p JOIN deployments d ON d.id = p.active_deployment_id AND d.project_id = p.id
    LEFT JOIN deployment_files f ON f.deployment_id = d.id AND f.path = ?
    WHERE p.slug = ? AND d.status = 'live' AND d.branch_slug IS NULL AND (? IS NULL OR d.id = ?)`)
    .bind(path, slug, options.deploymentId ?? null, options.deploymentId ?? null)
    .first<{ snapshot: number; object_key: string | null }>();
  if (!row) return null;
  const key = row.snapshot ? row.object_key : sitePrefix(slug) + "/" + path;
  if (!key) return null;
  return options.head ? env.TOME_BUCKET.head(key) : env.TOME_BUCKET.get(key);
}
