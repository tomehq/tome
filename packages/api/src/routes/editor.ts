import { Hono } from "hono";
import { stringify } from "yaml";
import type { Env, User } from "../types.js";
import { activeRole, teamEmail } from "../team.js";
import { registerComments } from "./comments.js";
import { checkRepoAccess } from "../github-app.js";
import { checkPageSize, EditorError, EditorRepository, pagePath, validPath } from "./editor-github.js";

interface Project {
  user_id: string;
  project_id: string;
  github_repo: string | null;
  github_branch: string | null;
}
interface Page extends Project {
  id: string;
  path: string;
  status: "draft" | "published";
  repository: string | null;
  branch: string | null;
  source: string | null;
  title: string;
  content: string;
  frontmatter: string;
  github_blob_sha: string | null;
  needs_review: number;
  revision: number;
}

const editor = new Hono<{ Bindings: Env; Variables: {
  user: User; page: Page; project: Project; repo: EditorRepository | null;
} }>();

async function stale(db: D1Database, page: Page) {
  const saved = await db.prepare(`SELECT coalesce(nullif(u.name,''), u.email) AS author FROM editor_pages ep
    JOIN users u ON u.id = ep.saved_by WHERE ep.id = ?`).bind(page.id).first<{ author: string }>();
  const message = saved ? `${saved.author} saved a newer version.` : "This page has changed.";
  return { stale: true, error: `${message} Download your edits before loading it.` };
}
const invalid = "Use a .md or .mdx file inside the pages folder, without dot segments.";

function sourceOf(page: Page, body = page.content) {
  // Pre-migration drafts and snapshots stored the body separately.
  const fields = JSON.parse(page.frontmatter || "{}");
  return `---\n${stringify({ ...fields, title: page.title }, { defaultStringType: "QUOTE_DOUBLE", defaultKeyType: "PLAIN", lineWidth: 0 })}---\n\n${body}`;
}

function documentOf(page: Page) {
  return {
    id: page.id, path: page.path, status: page.status, revision: page.revision,
    source: page.source ?? sourceOf(page),
  };
}

editor.onError((error, c) => {
  if (error instanceof EditorError) return c.json({ error: error.message }, error.status);
  if (error instanceof SyntaxError) return c.json({ error: "Invalid request." }, 400);
  console.error("Editor request failed", error);
  return c.json({ error: "Could not complete the editor request. Try again." }, 500);
});

editor.use("/pages", async (c, next) => {
  const slug = c.req.method === "GET" ? c.req.query("projectSlug") : (await c.req.json()).projectSlug;
  if (!slug) return c.json({ error: "Missing projectSlug" }, 400);
  const project = await c.env.TOME_DB.prepare(
    `SELECT p.id AS project_id, p.user_id, p.github_repo, p.github_branch FROM projects p
     WHERE p.slug = ? AND (p.user_id = ? OR ${activeRole} IS NOT NULL)`,
  ).bind(slug, c.get("user").id, teamEmail(c.get("user"))).first<Project>();
  if (!project) return c.json({ error: "Project not found" }, 404);
  c.set("project", project);
  await next();
});

editor.use("/pages/:id/*", async (c, next) => {
  const page = await c.env.TOME_DB.prepare(
    `SELECT ep.*, p.user_id, p.github_repo, p.github_branch FROM editor_pages ep
     JOIN projects p ON p.id = ep.project_id WHERE ep.id = ? AND (p.user_id = ? OR ${activeRole} IS NOT NULL)`,
  ).bind(c.req.param("id"), c.get("user").id, teamEmail(c.get("user"))).first<Page>();
  if (!page) return c.json({ error: "Page not found" }, 404);
  c.set("project", page);
  c.set("page", page);
  await next();
});

editor.use("*", async (c, next) => {
  const { github_repo, github_branch } = c.get("project");
  if (github_repo) {
    const access = await checkRepoAccess(c.env, c.get("user").github_user_id, github_repo);
    if (!access.allowed) return c.json({ error: access.reason }, 403);
    c.set("repo", new EditorRepository(access.grant, github_branch || "main"));
  } else c.set("repo", null);
  const page = c.get("page");
  if (page?.status === "published" && page.source === null && !page.github_blob_sha) {
    return c.json({ stale: true, error: "This draft was discarded. Open the file from the page list." }, 409);
  }
  await next();
});

editor.get("/pages", async (c) => {
  const repo = c.get("repo");
  const { folders, files } = repo ? await repo.list() : { folders: ["pages"], files: [] };
  const { results } = await c.env.TOME_DB.prepare(
    `SELECT id, path, status FROM editor_pages
     WHERE project_id = ? AND status = 'draft' ORDER BY path`,
  ).bind(c.get("project").project_id).all<{ id: string; path: string; status: string }>();
  const paths = new Set(results.map(row => row.path));
  const pages = [...results, ...files.filter(path => !paths.has(path)).map(path => ({ path, status: "published" }))];
  const project = c.get("project");
  const counts = await c.env.TOME_DB.prepare(`SELECT path, count(*) AS total FROM editor_comments
    WHERE project_id = ? AND parent_id IS NULL AND resolved_at IS NULL GROUP BY path`)
    .bind(project.project_id).all<{ path: string; total: number }>();
  const open = new Map(counts.results.map(row => [row.path, row.total]));
  return c.json({ pages: pages.map(page => ({ ...page, openComments: open.get(page.path) ?? 0 })),
    folders, branch: repo?.branch ?? null, shared: project.user_id !== c.get("user").id });
});

editor.get("/pages/:id", c => c.json(documentOf(c.get("page"))));

// Opening a GitHub file records the exact source and its server-observed SHA.
// An existing draft always wins, even if another tab saved it during the read.
editor.post("/pages", async (c) => {
  const { path, title, open, folder = "pages" } = await c.req.json();
  if (!validPath(path) || !validPath(folder) || (title != null && typeof title !== "string")) return c.json({ error: invalid }, 400);
  const file = `${folder}/${path}`;
  if (!pagePath(file)) return c.json({ error: invalid }, 400);
  const db = c.env.TOME_DB;
  const repo = c.get("repo");
  const project = c.get("project");
  const { folders, head } = repo ? await repo.list() : { folders: ["pages"], head: "" };
  if (!folders.includes(folder)) return c.json({ error: invalid }, 400);
  const current = repo && await repo.read(head, file);
  if (open && !current) return c.json({ error: "File no longer exists. Reload the page list." }, 404);
  if (!open && current) return c.json({ error: "This file already exists. Open it from the list." }, 409);
  const id = crypto.randomUUID();
  const source = current?.source ?? `---\n${stringify({ title: title || "Untitled" })}---\n\n`;
  checkPageSize(new TextEncoder().encode(source).length);
  const row = await db.prepare(
    `INSERT INTO editor_pages (id, project_id, path, source, status, github_blob_sha, repository, branch, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(project_id, path) DO UPDATE SET source = excluded.source,
       github_blob_sha = excluded.github_blob_sha, repository = excluded.repository,
       branch = excluded.branch, saved_by = NULL, revision = revision + 1
     WHERE editor_pages.status = 'published' AND excluded.status = 'published' AND
       (editor_pages.github_blob_sha IS NOT excluded.github_blob_sha OR editor_pages.repository IS NOT excluded.repository
        OR editor_pages.branch IS NOT excluded.branch)`,
  ).bind(id, project.project_id, file, source, current ? "published" : "draft", current?.sha ?? null,
    project.github_repo, repo?.branch ?? null, c.get("user").id).run();
  if (!open && !row.meta.changes) return c.json({ error: "A draft already exists." }, 409);
  const page = await db.prepare("SELECT * FROM editor_pages WHERE project_id = ? AND path = ?")
    .bind(project.project_id, file).first<Page>();
  if (!page) throw new EditorError("Page no longer exists. Reload the page list.", 409);
  return c.json(documentOf(page), open ? 200 : 201);
});

editor.put("/pages/:id", async (c) => {
  const page = c.get("page");
  const { source, revision } = await c.req.json();
  if (typeof source !== "string" || source.includes("\0") || /[\uD800-\uDFFF]/u.test(source)) return c.json({ error: "Expected text." }, 400);
  checkPageSize(new TextEncoder().encode(source).length);
  if (revision !== page.revision) return c.json(await stale(c.env.TOME_DB, page), 409);
  if (source === page.source) return c.json({ ok: true, revision });
  const session = c.req.query("session") ?? "";
  if (session.length > 64) return c.json({ error: "Invalid editing session." }, 400);
  const db = c.env.TOME_DB;
  const user = c.get("user").id;
  const [, result] = await db.batch([
    // Until the first edit, the page itself holds the published or opening text.
    // Check the same revision as the update so a stale writer cannot add history.
    db.prepare(`INSERT INTO editor_versions (id, page_id, content, created_by, full_source, session_start, published)
      SELECT ?, id, ?, ?, 1, edit_session IS NOT ?, status = 'published'
      FROM editor_pages WHERE id = ? AND revision = ? AND (edit_session IS NOT ? OR status = 'published')`)
      .bind(crypto.randomUUID(), documentOf(page).source, user, session, page.id, revision, session),
    db.prepare(`UPDATE editor_pages SET source = ?, status = 'draft', revision = revision + 1,
      edit_session = ?, saved_by = ?, updated_at = datetime('now') WHERE id = ? AND revision = ?`)
      .bind(source, session, user, page.id, revision),
    // Replace the autosave in this window, keeping its start fixed even during continuous typing.
    db.prepare(`INSERT OR REPLACE INTO editor_versions (id, page_id, content, created_by, full_source, window_start)
      SELECT coalesce(previous.id, ?), ?, ?, ?, 1, coalesce(previous.window_start, unixepoch())
      FROM (SELECT 1) LEFT JOIN (
        SELECT id, window_start FROM editor_versions WHERE page_id = ? AND window_start > unixepoch() - 600
        ORDER BY rowid DESC LIMIT 1
      ) AS previous ON true WHERE changes() = 1`)
      .bind(crypto.randomUUID(), page.id, source, user, page.id),
    db.prepare(`DELETE FROM editor_versions WHERE page_id = ? AND rowid NOT IN (
      SELECT rowid FROM editor_versions WHERE page_id = ?
      ORDER BY (rowid IS (SELECT max(rowid) FROM editor_versions WHERE page_id = ? AND session_start)
             OR rowid IS (SELECT max(rowid) FROM editor_versions WHERE page_id = ? AND published)) DESC,
             rowid DESC LIMIT 30)`).bind(page.id, page.id, page.id, page.id),
  ]);
  if (!result.meta.changes) return c.json(await stale(c.env.TOME_DB, page), 409);
  return c.json({ ok: true, revision: revision + 1 });
});

editor.post("/pages/:id/publish", async (c) => {
  const page = c.get("page");
  if (!pagePath(page.path)) return c.json({ error: invalid }, 400);
  const repo = c.get("repo");
  if (!repo) return c.json({ error: "Connect a GitHub repository to publish, or download this file." }, 400);
  const { revision, pull, reviewed } = c.req.raw.body ? await c.req.json() : {};
  if ((page.source != null || revision != null) && revision !== page.revision) return c.json(await stale(c.env.TOME_DB, page), 409);
  if (page.repository && (page.repository !== page.github_repo || (page.branch || "main") !== repo.branch)) {
    return c.json({ error: "The connected repository or branch changed. Download your draft before switching back." }, 409);
  }
  const { folders, head } = await repo.list();
  if (!folders.some(root => page.path.startsWith(root + "/"))) return c.json({ error: invalid }, 400);
  const source = documentOf(page).source;
  const result = await repo.publish(page.path, source, page.github_blob_sha, {
    pull: pull === true, reviewed, head, needsReview: Boolean(page.needs_review),
  });
  if ("conflict" in result) {
    const error = page.needs_review
      ? "Compare this older draft with GitHub before publishing. Its original frontmatter formatting was not stored."
      : page.github_blob_sha
      ? "The file changed in GitHub since you last published or opened it."
      : "A file already exists at this path in GitHub. This editor did not create it.";
    return c.json({ error, conflict: result.conflict }, 409);
  }
  if ("pullRequest" in result) return c.json({ ok: true, pullRequest: result.pullRequest });
  const updated = await c.env.TOME_DB.prepare(
    `UPDATE editor_pages SET status = 'published', needs_review = 0, source = ?, github_blob_sha = ?, revision = revision + 1,
      repository = ?, branch = ?, saved_by = ?, updated_at = datetime('now') WHERE id = ? AND revision = ?`,
  ).bind(source, result.sha, page.github_repo, repo.branch, c.get("user").id, page.id, page.revision).run();
  if (!updated.meta.changes) return c.json({ error: "GitHub has this version. A newer draft may exist. Reload to check." }, 409);
  return c.json({ ok: true, method: "github", status: "published", revision: page.revision + 1,
    commitSha: result.commitSha, unchanged: result.unchanged });
});

editor.get("/pages/:id/versions", async (c) => {
  const { results } = await c.env.TOME_DB.prepare(
    "SELECT id, created_at FROM editor_versions WHERE page_id = ? ORDER BY rowid DESC LIMIT 30",
  ).bind(c.get("page").id).all();
  return c.json(results);
});

editor.get("/pages/:id/versions/:version", async (c) => {
  const page = c.get("page");
  const version = await c.env.TOME_DB.prepare(
    "SELECT content, full_source FROM editor_versions WHERE page_id = ? AND id = ?",
  ).bind(page.id, c.req.param("version")).first<{ content: string; full_source: number }>();
  if (!version) return c.json({ error: "Version not found." }, 404);
  return c.json({ source: version.full_source ? version.content : sourceOf(page, version.content) });
});

editor.delete("/pages/:id", async (c) => {
  const page = c.get("page");
  const db = c.env.TOME_DB;
  if (page.source != null && Number(c.req.query("revision") ?? -1) !== page.revision) return c.json(await stale(c.env.TOME_DB, page), 409);
  // Keep the discussion for a file on GitHub. Fetch its text only on the next open.
  const repo = c.get("repo");
  const exists = repo && (await repo.list()).files.includes(page.path);
  const discard = exists
    ? db.prepare(`UPDATE editor_pages SET status = 'published', source = NULL, github_blob_sha = NULL,
        revision = revision + 1, needs_review = 0, saved_by = NULL
        WHERE id = ? AND revision = ?`).bind(page.id, page.revision)
    : db.prepare("DELETE FROM editor_pages WHERE id = ? AND revision = ?").bind(page.id, page.revision);
  const [, result] = await db.batch([
    db.prepare(`DELETE FROM editor_versions WHERE page_id = ? AND EXISTS
      (SELECT 1 FROM editor_pages WHERE id = ? AND revision = ?)`).bind(page.id, page.id, page.revision),
    discard,
  ]);
  if (!result.meta.changes) return c.json(await stale(c.env.TOME_DB, page), 409);
  return c.json({ ok: true });
});

export type EditorRoutes = typeof editor;
registerComments(editor);
export { editor };
