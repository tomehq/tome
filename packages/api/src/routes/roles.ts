/**
 * Project role management routes for RBAC.
 *
 * All routes require Bearer auth (applied in index.ts).
 *
 *   POST   /roles          — Assign a role to an email
 *   GET    /roles/:slug    — List roles for a project
 *   DELETE /roles          — Remove a role assignment
 */

import { Hono } from "hono";
import type { Env, User } from "../types.js";
import { activeRole, roomForMember, teamEmail } from "../team.js";
import { hasRole, type Role } from "../middleware/rbac.js";

const VALID_ROLES: Role[] = ["viewer", "editor", "admin", "owner"];

const roles = new Hono<{ Bindings: Env; Variables: { user: User } }>();

// ── Helpers ──────────────────────────────────────────────

/**
 * Check if the authenticated user is an owner or admin of the project.
 * Returns the project row if authorized, null otherwise.
 */
async function authorizeManager(
  db: D1Database,
  userId: string,
  userEmail: string | null,
  projectSlug: string,
): Promise<{ id: string; user_id: string; plan: string } | null> {
  const project = await db
    .prepare("SELECT p.id, p.user_id, u.plan FROM projects p JOIN users u ON u.id = p.user_id WHERE p.slug = ?")
    .bind(projectSlug)
    .first<{ id: string; user_id: string; plan: string }>();

  if (!project) return null;

  // Project owner always has access
  if (project.user_id === userId) return project;

  // Check if user has admin role in project_roles
  const roleRow = await db
    .prepare(`SELECT ${activeRole} AS role FROM projects p WHERE p.id = ?`)
    .bind(userEmail, project.id)
    .first<{ role: string }>();

  if (roleRow && hasRole(roleRow.role, "admin")) return project;

  return null;
}

// ── POST /roles — Assign role ──────────────────────────

roles.post("/", async (c) => {
  const user = c.get("user");
  const body = await c.req.json<{
    projectSlug: string;
    email: string;
    role: string;
  }>();

  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  if (!body.projectSlug || !/^[^\s@]+@[^\s@]+$/.test(email) || !body.role) {
    return c.json({ error: "Missing projectSlug, email, or role" }, 400);
  }

  if (!VALID_ROLES.includes(body.role as Role)) {
    return c.json({ error: `Invalid role. Must be one of: ${VALID_ROLES.join(", ")}` }, 400);
  }

  const project = await authorizeManager(
    c.env.TOME_DB,
    user.id,
    teamEmail(user),
    body.projectSlug,
  );

  if (!project) {
    return c.json({ error: "Project not found or insufficient permissions" }, 403);
  }

  const creator = project.user_id === user.id;
  if (!creator && hasRole(body.role, "admin")) {
    return c.json({ error: "Only the project creator can grant admin or owner." }, 403);
  }

  // Check capacity and the previous role in the write itself. A viewer
  // promoted to editor takes a seat starting now, not when they joined SSO.
  const id = crypto.randomUUID();
  const result = await c.env.TOME_DB.prepare(
    `INSERT INTO project_roles (id, project_id, email, role, created_at)
     SELECT ?, p.id, ?, ?, strftime('%Y-%m-%d %H:%M:%f','now')
     FROM projects p JOIN users u ON u.id = p.user_id
     LEFT JOIN project_roles old ON old.project_id = p.id AND lower(trim(old.email)) = ?
     WHERE p.id = ? AND (? OR old.role IS NULL OR old.role IN ('viewer','editor'))
       AND (? = 'viewer' OR old.role <> 'viewer' OR lower(trim(u.email)) = ? OR ${roomForMember})
     ON CONFLICT DO UPDATE SET role = excluded.role, email = excluded.email,
       created_at = CASE WHEN project_roles.role = 'viewer' AND excluded.role <> 'viewer'
                         THEN excluded.created_at ELSE project_roles.created_at END`,
  ).bind(id, email, body.role, email, project.id, Number(creator), body.role, email).run();
  if (result.meta?.changes === 0) {
    const plan = project.plan === "community" ? "Cloud" : "Team";
    const protectedRole = await c.env.TOME_DB.prepare(
      "SELECT role FROM project_roles WHERE project_id = ? AND lower(trim(email)) = ?",
    ).bind(project.id, email).first<{ role: string }>();
    if (protectedRole && hasRole(protectedRole.role, "admin")) {
      return c.json({ error: "Only the project creator can change admin or owner." }, 403);
    }
    return c.json({ error: `Member limit reached. Upgrade the project creator’s plan to ${plan} to add more members.` }, 403);
  }
  return c.json({ ok: true, id });
});

// ── GET /roles/:slug — List roles ──────────────────────

roles.get("/:slug", async (c) => {
  const user = c.get("user");
  const slug = c.req.param("slug");

  const project = await authorizeManager(
    c.env.TOME_DB,
    user.id,
    teamEmail(user),
    slug,
  );

  if (!project) {
    return c.json({ error: "Project not found or insufficient permissions" }, 403);
  }

  const { results } = await c.env.TOME_DB.prepare(
    "SELECT id, email, role, created_at FROM project_roles WHERE project_id = ?",
  )
    .bind(project.id)
    .all<{ id: string; email: string; role: string; created_at: string }>();

  return c.json({ roles: results ?? [] });
});

// ── DELETE /roles — Remove role ────────────────────────

roles.delete("/", async (c) => {
  const user = c.get("user");
  const body = await c.req.json<{
    projectSlug: string;
    email: string;
  }>();

  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  if (!body.projectSlug || !/^[^\s@]+@[^\s@]+$/.test(email)) {
    return c.json({ error: "Missing projectSlug or email" }, 400);
  }

  const project = await authorizeManager(
    c.env.TOME_DB,
    user.id,
    teamEmail(user),
    body.projectSlug,
  );

  if (!project) {
    return c.json({ error: "Project not found or insufficient permissions" }, 403);
  }

  const result = await c.env.TOME_DB.prepare(
    `DELETE FROM project_roles WHERE project_id = ? AND lower(trim(email)) = ?
     AND (? OR role IN ('viewer','editor'))`,
  ).bind(project.id, email, Number(project.user_id === user.id)).run();
  if (result.meta?.changes === 0 && project.user_id !== user.id) {
    return c.json({ error: "Role not found or only the project creator can remove it." }, 403);
  }

  return c.json({ ok: true });
});

export { roles };
