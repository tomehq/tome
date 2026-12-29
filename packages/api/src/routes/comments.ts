import type { EditorRoutes } from "./editor.js";

const limit = 50;
const thread = "/pages/:id/comments";
const item = "/pages/:id/comments/:comment";

function validText(value: unknown): value is string {
  return typeof value === "string" && !!value.trim() && value.length <= 5000 && !value.includes("\0");
}

function validQuote(value: unknown) {
  if (!value || typeof value !== "object") return false;
  const quote = value as Record<string, unknown>;
  return validText(quote.text) && (quote.mode === "visual" || quote.mode === "source")
    && [quote.before, quote.after].every(part => typeof part === "string" && part.length <= 64 && !part.includes("\0"))
    && Object.keys(quote).every(key => ["mode", "text", "before", "after"].includes(key));
}

const textError = "Enter a comment of 1 to 5,000 characters.";
const missing = "Comment not found.";

export function registerComments(editor: EditorRoutes) {
  editor.get(thread, async c => {
    const page = c.get("page");
    const user = c.get("user");
    const { results } = await c.env.TOME_DB.prepare(
      `SELECT t.id, t.parent_id AS parent, t.body AS text, t.quote, t.created_at AS created,
        t.author_id, coalesce(nullif(a.name,''), a.email) AS author,
        t.resolved_at AS resolved, coalesce(nullif(r.name,''), r.email) AS resolver
       FROM editor_comments t JOIN users a ON a.id = t.author_id
       LEFT JOIN users r ON r.id = t.resolved_by
       WHERE t.project_id = ? AND t.path = ? ORDER BY t.rowid`,
    ).bind(page.project_id, page.path).all<{ quote: string | null; author_id: string }>();
    return c.json(results.map(({ quote, author_id, ...row }) => ({
      ...row, quote: quote && JSON.parse(quote), mine: author_id === user.id,
      canDelete: author_id === user.id || page.user_id === user.id,
    })));
  });

  editor.post(thread, async c => {
    const { id, text, parent = null, quote = null } = await c.req.json() ?? {};
    if (!validText(text)) return c.json({ error: textError }, 400);
    if (typeof id !== "string" || !/^[a-zA-Z0-9_-]{1,64}$/.test(id)) {
      return c.json({ error: "Supply a unique comment ID." }, 400);
    }
    if (parent !== null && typeof parent !== "string") return c.json({ error: missing }, 404);
    if (quote !== null && (parent !== null || !validQuote(quote))) {
      return c.json({ error: "Select up to 5,000 characters for a comment." }, 400);
    }
    const db = c.env.TOME_DB;
    const page = c.get("page");
    const author = c.get("user").id;
    const passage = quote && JSON.stringify(quote);
    // The same client ID survives retries. Check the cap and parent atomically.
    const result = await db.prepare(
      `INSERT INTO editor_comments (id, project_id, path, author_id, body, quote, parent_id)
       SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7
       WHERE (SELECT count(*) FROM editor_comments WHERE project_id = ?2 AND path = ?3) < ?8
       AND (?7 IS NULL OR EXISTS (SELECT 1 FROM editor_comments
         WHERE project_id = ?2 AND path = ?3 AND id = ?7 AND parent_id IS NULL))
       ON CONFLICT(id) DO NOTHING`,
    ).bind(id, page.project_id, page.path, author, text, passage, parent, limit).run();
    if (!result.meta.changes) {
      const existing = await db.prepare(`SELECT project_id = ? AND path = ? AND author_id = ?
        AND body = ? AND quote IS ? AND parent_id IS ? AS same FROM editor_comments WHERE id = ?`)
        .bind(page.project_id, page.path, author, text, passage, parent, id).first<{ same: number | null }>();
      if (existing?.same) return c.json({ id });
      if (existing) return c.json({ error: "This comment ID is already in use.", duplicate: true }, 409);
      const count = await db.prepare("SELECT count(*) AS n FROM editor_comments WHERE project_id = ? AND path = ?")
        .bind(page.project_id, page.path).first<number>("n");
      if (count !== null && count >= limit) {
        return c.json({ error: `This page has reached its limit of ${limit} comments. Delete a comment before adding more.` }, 409);
      }
      if (parent !== null) return c.json({ error: "Reply to a top-level comment on this page." }, 404);
      return c.json({ error: "Could not post this comment. Try again." }, 409);
    }
    return c.json({ id }, 201);
  });

  editor.patch(item, async c => {
    const { text, resolved } = await c.req.json() ?? {};
    const page = c.get("page");
    const user = c.get("user").id;
    const db = c.env.TOME_DB;
    const key = [page.project_id, page.path, c.req.param("comment")];
    if (typeof resolved === "boolean" && text === undefined) {
      const result = await db.prepare(`UPDATE editor_comments SET
        resolved_at = CASE WHEN ? THEN coalesce(resolved_at, datetime('now')) END,
        resolved_by = CASE WHEN ? THEN coalesce(resolved_by, ?) END
        WHERE project_id = ? AND path = ? AND id = ? AND parent_id IS NULL`)
        .bind(Number(resolved), Number(resolved), user, ...key).run();
      if (!result.meta.changes) return c.json({ error: missing }, 404);
    } else {
      if (!validText(text) || resolved !== undefined) return c.json({ error: textError }, 400);
      const result = await db.prepare(`UPDATE editor_comments SET body = ?
        WHERE project_id = ? AND path = ? AND id = ? AND author_id = ? AND body IS NOT NULL`)
        .bind(text, ...key, user).run();
      if (!result.meta.changes) return c.json({ error: missing }, 404);
    }
    return c.json({ ok: true });
  });

  editor.delete(item, async c => {
    const page = c.get("page");
    const user = c.get("user").id;
    const db = c.env.TOME_DB;
    const result = await db.batch([
      db.prepare(`UPDATE editor_comments SET body = NULL, quote = NULL
        WHERE project_id = ? AND path = ? AND id = ? AND (author_id = ? OR ?)`)
        .bind(page.project_id, page.path, c.req.param("comment"), user, Number(user === page.user_id)),
      // Leave a placeholder until the last reply is removed.
      db.prepare("DELETE FROM editor_comments WHERE project_id = ? AND path = ? AND body IS NULL AND parent_id IS NOT NULL")
        .bind(page.project_id, page.path),
      db.prepare(`DELETE FROM editor_comments WHERE project_id = ? AND path = ? AND body IS NULL
        AND NOT EXISTS (SELECT 1 FROM editor_comments child WHERE child.parent_id = editor_comments.id)`)
        .bind(page.project_id, page.path),
    ]);
    if (!result[0].meta.changes) return c.json({ error: missing }, 404);
    return c.json({ ok: true });
  });
}
