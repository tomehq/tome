import { Hono } from "hono";
import { chatProject, questionCutoff } from "../chat.js";
import type { Env, User } from "../types.js";

export const chat = new Hono<{ Bindings: Env; Variables: { user: User } }>();

chat.get("/projects/:slug", async (c) => {
  const db = c.env.TOME_DB;
  const now = new Date();
  const project = await chatProject(db, c.req.param("slug"), now.toISOString().slice(0, 7), c.get("user").id);
  if (!project) return c.json({ error: "Project not found" }, 404);

  const outcome = c.req.query("outcome");
  const before = c.req.query("before");
  const filters = ["project_id = ?", "created_at >= ?"];
  const args = [project.id, questionCutoff()];
  if (outcome !== undefined) {
    if (!["answered", "no_answer", "stopped", "failed"].includes(outcome)) {
      return c.json({ error: "Invalid outcome" }, 400);
    }
    filters.push("outcome = ?");
    args.push(outcome);
  }
  if (before !== undefined) {
    const [time, id, extra] = before.split("_");
    if (extra !== undefined || !id || !/^[\da-f-]{36}$/.test(id) || !Number.isFinite(Date.parse(time))) {
      return c.json({ error: "Invalid cursor" }, 400);
    }
    filters.push("(created_at, id) < (?, ?)");
    args.push(time, id);
  }

  const { results } = await db.prepare(
    `SELECT id, question, outcome, page, created_at AS createdAt FROM chat_questions
     WHERE ${filters.join(" AND ")} ORDER BY created_at DESC, id DESC LIMIT 51`
  ).bind(...args).all<{ id: string; createdAt: string }>();
  const last = results[49];
  const resetsAt = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
  return c.json({
    enabled: !!project.has_chat, used: project.used, limit: project.limit, resetsAt: resetsAt.toISOString(),
    questions: results.slice(0, 50), next: results.length > 50 ? `${last.createdAt}_${last.id}` : null,
  });
});

chat.delete("/projects/:slug/questions", async (c) => {
  const db = c.env.TOME_DB;
  const project = await db.prepare("SELECT id FROM projects WHERE slug = ? AND user_id = ?")
    .bind(c.req.param("slug"), c.get("user").id).first<{ id: string }>();
  if (!project) return c.json({ error: "Project not found" }, 404);
  await db.prepare("DELETE FROM chat_questions WHERE project_id = ?").bind(project.id).run();
  return c.json({ removed: true });
});
