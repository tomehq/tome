import { beforeAll, beforeEach, afterAll, expect, it } from "vitest";
import app from "../index.js";
import { createLocalEnv } from "../test-support/local-env.js";
import type { Env } from "../types.js";

let env: Env;
let dispose: () => Promise<void>;
beforeAll(async () => {
  ({ env, dispose } = await createLocalEnv());
});
afterAll(() => dispose());

async function sql(...queries: string[]) {
  await env.TOME_DB.batch(queries.map(q => env.TOME_DB.prepare(q)));
}

beforeEach(async () => {
  await sql("DELETE FROM editor_versions", "DELETE FROM editor_pages", "DELETE FROM project_roles",
    "DELETE FROM projects", "DELETE FROM users",
    ...["creator", "owner", "admin", "editor", "viewer", "stranger"].map(id =>
      `INSERT INTO users (id, email, api_token, plan) VALUES ('${id}', ' ${id}@EXAMPLE.test ', 'tome_${id}', 'team')`),
    "INSERT INTO projects (id, slug, user_id, name) VALUES ('p','docs','creator','Docs'), ('q','other','stranger','Other')",
    ...["viewer", "editor", "admin", "owner"].map(id =>
      `INSERT INTO project_roles (id, project_id, email, role) VALUES ('${id}', 'p', '  ${id}@Example.Test ', '${id}')`),
    `INSERT INTO editor_pages (id, project_id, path, source) VALUES
      ('one','p','pages/a.md','Hello'), ('two','q','pages/a.md','Secret')`,
    "INSERT INTO editor_versions (id, page_id, content) VALUES ('version','one','Hello')",
    "INSERT INTO editor_comments (id, project_id, path, author_id, body) VALUES ('foreign','q','pages/a.md','stranger','private')");
});

function request(user: string, path: string, method = "GET", body?: unknown) {
  return app.request("http://127.0.0.1/api/" + path, {
    method, headers: { Host: "localhost", Authorization: "Bearer tome_" + user, "Content-Type": "application/json" },
    body: body && JSON.stringify(body),
  } as RequestInit, env);
}
const pages = "editor/pages";
const page = pages + "/one";
const thread = page + "/comments";
const list = pages + "?projectSlug=docs";
const post = { id: "note", text: "<b>literal</b>\nhello",
  quote: { mode: "source", text: "Hello", before: "", after: "" } };

it("migrates case variants to the last assignment and excludes old tokens from sharing", async () => {
  const local = await createLocalEnv(async (file, bindings) => {
    if (file !== "0016_comments.sql") return;
    const db = bindings.TOME_DB;
    await db.batch([
      db.prepare("INSERT INTO users(id,email,api_token) VALUES ('a','a@example.test','old')"),
      db.prepare("INSERT INTO projects(id,user_id,slug,name) VALUES ('p','a','docs','Docs')"),
      db.prepare(`INSERT INTO project_roles(id,project_id,email,role) VALUES
        ('1','p',' B@Example.test ','owner'), ('2','p','b@example.test','viewer')`),
    ]);
  });
  try {
    const db = local.env.TOME_DB;
    expect((await db.prepare("SELECT email,role FROM project_roles").all()).results)
      .toEqual([{ email: "b@example.test", role: "viewer" }]);
    expect(await db.prepare("SELECT needs_email_check FROM users").first("needs_email_check")).toBe(1);
  } finally {
    await local.dispose();
  }
});

it("lets the dashboard preflight comment edits", async () => {
  const response = await app.request("http://127.0.0.1/api/" + thread + "/note", {
    method: "OPTIONS", headers: { Host: "localhost", Origin: "https://tome.center", "Access-Control-Request-Method": "PATCH" },
  }, env);
  expect(response.headers.get("Access-Control-Allow-Methods")).toContain("PATCH");
});

it.each(["stranger", "viewer", "editor", "admin", "owner", "creator"])("checks every editor operation for %s", async user => {
  const allowed = user !== "stranger" && user !== "viewer";
  async function check(path: string, method = "GET", body?: unknown, success = 200) {
    const response = await request(user, path, method, body);
    expect(response.status, method + " " + path + " " + await response.text()).toBe(allowed ? success : 404);
  }
  await check(list);
  await check(pages, "POST", { projectSlug: "docs", path: "new.md" }, 201);
  await check(page);
  await check(page + "/versions");
  await check(page + "/versions/version");
  await check(page, "PUT", { revision: 0, source: "Updated" });
  await check(page + "/publish", "POST", { revision: 1 }, 400);
  await check(thread);
  await check(thread, "POST", post, 201);
  await check(thread + "/note", "PATCH", { text: "Edit" });
  await check(thread + "/note", "PATCH", { resolved: true });
  await check(thread + "/note", "DELETE");
  await check(page + "?revision=1", "DELETE");
});

function role(email: string, role: string, user = "creator") {
  return request(user, "roles", "POST", { projectSlug: "docs", email, role });
}

it("enforces the creator’s plan across listing, editing, commenting and role management", async () => {
  await sql("UPDATE users SET plan = 'cloud' WHERE id = 'creator'");
  for (const user of ["editor", "admin"]) {
    expect(await (await request(user, "deploy/projects")).json()).toEqual([{ shared: true, slug: "docs", name: "Docs" }]);
    expect((await request(user, list)).status).toBe(200);
    expect((await request(user, "deploy/projects/docs", "DELETE")).status).toBe(404);
  }
  expect(await (await request("owner", "deploy/projects")).json()).toEqual([]);
  expect((await request("owner", thread)).status).toBe(404);
  expect((await request("owner", "roles/docs")).status).toBe(403);
  expect((await role("new@example.test", "viewer", "admin")).status).toBe(200);
  const full = await role("NEW@example.test ", "editor");
  expect(full.status).toBe(403);
  expect(await full.text()).toContain("Team");
  expect((await role("CREATOR@example.test", "owner")).status).toBe(200);
  expect((await role(" EDITOR@example.test", "admin")).status).toBe(200);
  expect((await request("editor", "roles/docs")).status).toBe(200);
  await sql("UPDATE users SET plan = 'community' WHERE id = 'creator'");
  expect((await request("admin", page)).status).toBe(404);
  expect((await request("admin", "roles/docs")).status).toBe(403);
  const community = await role("new@example.test", "editor");
  expect(community.status).toBe(403);
  expect(await community.text()).toContain("Cloud");
  expect((await request("creator", page)).status).toBe(200);
  await sql("UPDATE users SET plan = 'team' WHERE id = 'creator'");
  expect((await request("owner", page)).status).toBe(200);
  expect((await role("new@example.test", "editor")).status).toBe(200);
  expect((await request("creator", "roles", "DELETE", { projectSlug: "docs", email: " NeW@example.test " })).status).toBe(200);
  expect(await env.TOME_DB.prepare("SELECT COUNT(*) AS n FROM project_roles").first("n")).toBe(5);
});

it("does not overbook the last seat on concurrent requests", async () => {
  await sql("UPDATE users SET plan = 'cloud'", "DELETE FROM project_roles WHERE role <> 'editor'");
  const responses = await Promise.all([role("a@example.test", "admin"), role("b@example.test", "editor")]);
  expect(responses.map(r => r.status).sort()).toEqual([200, 403]);
});

it("forbids an admin from granting admin to a new member", async () => {
  expect((await role("new@example.test", "admin", "admin")).status).toBe(403);
  expect((await role("new@example.test", "admin")).status).toBe(200);
});

it("allows only one simultaneous save and rejects a stale discard", async () => {
  const writers = ["creator", "editor"];
  const results = await Promise.all(writers.map(user => request(user, page, "PUT", { source: user, revision: 0 })));
  expect(results.map(r => r.status).sort()).toEqual([200, 409]);
  const winner = writers[results.findIndex(r => r.ok)];
  expect((await request("admin", page + "?revision=0", "DELETE")).status).toBe(409);
  expect(await (await request("admin", page)).json()).toMatchObject({ source: winner, revision: 1 });
  const versions = await env.TOME_DB.prepare("SELECT content FROM editor_versions WHERE page_id = 'one' ORDER BY rowid").all();
  expect(versions.results.map(row => row.content)).toEqual(["Hello", "Hello", winner]);
});

it("validates quote modes, text, context and extra fields", async () => {
  for (const invalid of [{ mode: "title" }, { mode: "description" }, { text: " " }, { text: "x".repeat(5001) },
    { before: null }, { before: "\0" }, { after: "x".repeat(65) }, { repeated: true }, { extra: false }]) {
    expect((await request("editor", thread, "POST", { ...post, quote: { ...post.quote, ...invalid } })).status).toBe(400);
  }
  expect((await request("editor", thread, "POST", post)).status).toBe(201);
  expect((await request("editor", thread, "POST", { ...post, id: "reply", parent: post.id })).status).toBe(400);
  const duplicate = await request("editor", thread, "POST", { ...post, text: "Changed" });
  expect(duplicate.status).toBe(409);
  expect(await duplicate.json()).toMatchObject({ duplicate: true });
});

it("protects privileged roles against grants, replacements and removals by managers", async () => {
  for (const user of ["admin", "owner"]) {
    for (const privileged of ["admin", "owner"]) {
      const email = " " + privileged + "@EXAMPLE.test ";
      expect((await role(user + "@example.test", privileged, user)).status).toBe(403);
      expect((await role(email, "viewer", user)).status).toBe(403);
      expect((await request(user, "roles", "DELETE", { projectSlug: "docs", email })).status).toBe(403);
    }
  }
  await sql("UPDATE users SET needs_email_check = 1 WHERE id = 'admin'");
  expect((await request("admin", list)).status).toBe(404);
  expect((await request("admin", "roles/docs")).status).toBe(403);
  expect(await (await request("admin", "deploy/projects")).json()).toEqual([]);
});

it("checks the member’s own GitHub access and identifies the last writer", async () => {
  await request("editor", page, "PUT", { source: "Saved", revision: 0 });
  const stale = await request("creator", page, "PUT", { source: "Late", revision: 0 });
  expect(stale.status).toBe(409);
  expect(await stale.text()).toContain("editor@EXAMPLE.test");
  await sql("UPDATE projects SET github_repo = 'org/repo' WHERE id = 'p'");
  for (const path of [list, page, thread, page + "/publish"]) {
    expect((await request("editor", path, path.endsWith("publish") ? "POST" : "GET")).status).toBe(403);
  }
});

it("scopes IDs to the page and rejects deep replies, empty or oversized input", async () => {
  const send = (body: unknown) => request("editor", thread, "POST", body);
  expect((await request("editor", pages + "/two")).status).toBe(404);
  expect((await request("editor", pages + "/two/comments")).status).toBe(404);
  expect((await request("editor", thread + "/foreign", "PATCH", { resolved: true })).status).toBe(404);
  expect((await request("creator", thread + "/foreign", "DELETE")).status).toBe(404);
  expect((await send({ id: "reply", text: "x", parent: "foreign" })).status).toBe(404);
  for (const text of [" ", "x".repeat(5001)]) expect((await send({ id: "a", text })).status).toBe(400);
  expect((await send(post)).status).toBe(201);
  expect((await send(post)).status).toBe(200);
  expect((await send({ id: "reply", text: "x".repeat(5000), parent: "note" })).status).toBe(201);
  expect((await send({ id: "nested", text: "x", parent: "reply" })).status).toBe(404);
  expect(await (await request("admin", thread)).json()).toMatchObject([{ ...post, mine: false }, { parent: "note" }]);
  expect(await (await request("admin", list)).json()).toMatchObject({ pages: [{ openComments: 1 }] });
  expect((await request("creator", thread + "/note", "PATCH", { text: "overwrite" })).status).toBe(404);
  expect((await request("admin", thread + "/note", "PATCH", { resolved: true })).status).toBe(200);
  expect(await (await request("admin", list)).json()).toMatchObject({ pages: [{ openComments: 0 }] });
  expect((await request("owner", thread + "/note", "DELETE")).status).toBe(404);
  expect((await request("creator", thread + "/note", "DELETE")).status).toBe(200);
  expect(await (await request("editor", thread)).json()).toMatchObject([{ text: null, quote: null }, { parent: "note" }]);
  expect((await request("editor", thread + "/reply", "DELETE")).status).toBe(200);
  expect(await (await request("editor", thread)).json()).toEqual([]);
});

it("caps each page and cleans up when the draft or project goes away", async () => {
  await sql(`WITH RECURSIVE n(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM n WHERE i<50)
    INSERT INTO editor_comments(id, project_id, path, author_id, body) SELECT i,'p','pages/a.md','editor','text' FROM n`);
  expect((await request("editor", thread, "POST", post)).status).toBe(409);
  expect((await request("creator", page + "?revision=0", "DELETE")).status).toBe(200);
  expect(await env.TOME_DB.prepare("SELECT count(*) AS n FROM editor_comments").first("n")).toBe(1);
  expect((await request("stranger", "deploy/projects/other", "DELETE")).status).toBe(200);
  expect(await env.TOME_DB.prepare("SELECT count(*) AS n FROM editor_comments").first("n")).toBe(0);
});
