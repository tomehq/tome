import { cleanupHosting, storageSql } from "./snapshots.js";
import { activeFile } from "./active-file.js";
import { afterAll, beforeAll, expect, it } from "vitest";
import { createHash } from "node:crypto";
import app from "./index.js";
import { createLocalEnv } from "./test-support/local-env.js";
import type { Env } from "./types.js";

let env: Env;
let dispose: () => Promise<void>;
beforeAll(async () => {
  ({ env, dispose } = await createLocalEnv(async (file, env) => {
    if (file !== "0014_hosting.sql") return;
    await env.TOME_DB.prepare(`INSERT INTO users (id, email, api_token, plan) VALUES
      ('owner','owner@example.test','alice','cloud'), ('other','other@example.test','bob','community')`).run();
    const db = env.TOME_DB;
    await db.prepare(`INSERT INTO projects (id, user_id, slug, name, active_deployment_id)
      VALUES ('legacy','owner','legacy','Legacy','old')`).run();
    await db.prepare(`INSERT INTO deployments (id, user_id, project_id, status)
      VALUES ('old','owner','legacy','live')`).run();
    await env.TOME_BUCKET.put("sites/legacy/index.html", "home", { customMetadata: { hash: hash("new") } });
    await env.TOME_BUCKET.put("sites/legacy/deleted.html", "before");
  }));
});
afterAll(() => dispose());

function api(path: string, body?: object, token = "alice", method = body ? "POST" : "GET") {
  return app.request("/api/deploy/" + path, {
    method, headers: { Host: "localhost", Authorization: "Bearer " + token },
    body: body && JSON.stringify(body),
  }, env);
}

function hash(content: string) {
  return createHash("sha256").update(content).digest("hex");
}

function upload(id: string, path: string, body: string, digest = hash(body)) {
  return app.request("/api/deploy/upload", {
    method: "POST", headers: { Host: "localhost", Authorization: "Bearer alice",
      "X-Deployment-Id": id, "X-File-Path": path, "X-File-Hash": digest },
    body,
  }, env);
}

async function start(slug: string, files: Record<string, string>, options = {}) {
  const manifest = Object.fromEntries(Object.entries(files).map(([path, body]) => [path, hash(body)]));
  const response = await api("start", { slug, files: manifest, ...options });
  expect(response.status).toBe(200);
  return await response.json() as { deploymentId: string; needed: string[] };
}

async function publish(slug: string, files: Record<string, string>, options = {}) {
  const { deploymentId, needed } = await start(slug, files, options);
  for (const path of needed) expect((await upload(deploymentId, path, files[path])).status).toBe(200);
  expect((await api("finalize", { deploymentId })).status).toBe(200);
  return deploymentId;
}

function visit(slug: string, path = "/", bindings = env) {
  return app.request(path, { headers: { Host: slug + ".tome.center" } }, bindings);
}

it("counts origin reads for public pages", async () => {
  await publish("reads", { "index.html": "home", "guide/index.html": "guide" });
  for (const path of ["/", "/guide"]) {
    let d1 = 0, r2 = 0;
    const response = await visit("reads", path, {
      ...env,
      TOME_DB: { prepare(sql: string) { d1++; return env.TOME_DB.prepare(sql); } } as D1Database,
      TOME_BUCKET: { get(key: string) { r2++; return env.TOME_BUCKET.get(key); } } as R2Bucket,
    });
    expect(await response.text()).toBe(path === "/" ? "home" : "guide");
    console.log(path, { d1, r2 });
    expect(d1).toBe(1);
    expect(r2).toBe(1);
  }
});

function restore(slug: string, id: string, token?: string) {
  return api(`projects/${slug}/deployments/${id}/restore`, {}, token);
}

it("serves old files until the first complete snapshot, then removes deleted pages", async () => {
  expect(await (await visit("legacy")).text()).toBe("home");
  const { deploymentId, needed } = await start("legacy", { "index.html": "new", "404.html": "missing" });
  expect(needed.sort()).toEqual(["404.html", "index.html"]);
  expect((await upload(deploymentId, "index.html", "new")).status).toBe(200);
  expect((await upload(deploymentId, "index.html", "replacement")).status).toBe(409);
  expect((await api("finalize", { deploymentId })).status).toBe(400);
  expect(await (await visit("legacy")).text()).toBe("home");
  expect(await (await visit("legacy", "/deleted")).text()).toBe("before");
  expect((await upload(deploymentId, "404.html", "missing")).status).toBe(200);
  expect((await api("finalize", { deploymentId })).status).toBe(200);
  expect(await (await visit("legacy")).text()).toBe("new");
  const gone = await visit("legacy", "/deleted");
  expect(gone.status).toBe(404);
  expect(await gone.text()).toBe("missing");
  expect((await restore("legacy", "old")).status).toBe(409);
  expect((await env.TOME_BUCKET.list({ prefix: "sites/legacy/" })).objects).toHaveLength(0);
});

it("serializes concurrent publishes and restores without creating another deployment", async () => {
  const slug = "race";
  const ids = await Promise.all(["one", "two"].map(async content => {
    const { deploymentId } = await start(slug, { "index.html": content, "next.md": content });
    for (const path of ["index.html", "next.md"]) expect((await upload(deploymentId, path, content)).status).toBe(200);
    return deploymentId;
  }));
  const responses = await Promise.all(ids.map(deploymentId => api("finalize", { deploymentId })));
  expect(responses.map(r => r.status)).toEqual([200, 200]);
  const home = await (await visit(slug)).text();
  expect(["one", "two"]).toContain(home);
  expect(await (await visit(slug, "/next.md")).text()).toBe(home);
  const live = home === "one" ? 0 : 1;
  expect((await api("projects/race/deployments/" + ids[live], undefined, "alice", "DELETE")).status).toBe(409);
  expect((await restore(slug, ids[1-live], "bob")).status).toBe(404);
  expect((await restore(slug, ids[1-live])).status).toBe(200);
  expect(await (await visit(slug)).text()).toBe(home === "one" ? "two" : "one");
  expect((await restore(slug, ids[live])).status).toBe(200);
  expect(await (await visit(slug)).text()).toBe(home);
  expect(await (await api("projects/race/deployments")).json()).toHaveLength(2);
});

it("never uses an unverified upload digest for reuse", async () => {
  const { deploymentId } = await start("liar", { "index.html": "wanted" });
  expect((await upload(deploymentId, "index.html", "lie", hash("wanted"))).status).toBe(400);
  expect((await upload(deploymentId, "index.html", "lie")).status).toBe(400);
  expect((await api("finalize", { deploymentId })).status).toBe(400);
  expect((await start("liar", { "index.html": "wanted" })).needed).toEqual(["index.html"]);
  await publish("liar", { "index.html": "wanted" });
  expect((await start("liar", { "index.html": "wanted" })).needed).toEqual([]);
});

it("pins shared objects during pruning and never reuses a queued key", async () => {
  const slug = "retain";
  const original = await publish(slug, { "index.html": "first", "shared.md": "shared" });
  const shared = await env.TOME_DB.prepare("SELECT object_key FROM deployment_files WHERE deployment_id = ? AND path = 'shared.md'")
    .bind(original).first<string>("object_key");
  const pinned = await start(slug, { "index.html": "first" });
  expect(pinned.needed).toEqual([]);
  const second = await publish(slug, { "shared.md": "shared" });
  for (let i = 0; i < 9; i++) await publish(slug, { "index.html": "page" + i });
  expect((await restore(slug, original)).status).toBe(409);
  expect((await restore(slug, second)).status).toBe(200);
  expect(await (await visit(slug, "/shared.md")).text()).toBe("shared");
  expect((await api("finalize", { deploymentId: pinned.deploymentId })).status).toBe(200);
  expect(await (await visit(slug)).text()).toBe("first");

  const garbage = await start(slug, { "expire": "discard" });
  await upload(garbage.deploymentId, "expire", "discard");
  await env.TOME_DB.prepare("UPDATE deployments SET created_at = '2021-01-01' WHERE id = ?")
    .bind(garbage.deploymentId).run();
  let during: Awaited<ReturnType<typeof start>> | undefined;
  await cleanupHosting({ ...env, TOME_BUCKET: {
    async delete(keys: string[]) {
      during = await start(slug, { "index.html": "first", "expire": "discard" });
      await upload(during.deploymentId, "expire", "discard");
      await env.TOME_BUCKET.delete(keys);
    },
  } as unknown as R2Bucket });
  expect(during?.needed).toEqual(["expire"]);
  expect((await api("finalize", { deploymentId: during!.deploymentId })).status).toBe(200);
  expect(await (await visit(slug, "/expire")).text()).toBe("discard");
  expect(await (await visit(slug)).text()).toBe("first");
  expect(await env.TOME_BUCKET.head(shared!)).toBeNull();
  expect(await env.TOME_DB.prepare("SELECT status FROM deployments WHERE id = ?")
    .bind(garbage.deploymentId).first("status")).toBe("failed");
});

it("includes incoming reservations in the account limit and counts reused objects once", async () => {
  const used = () => env.TOME_DB.prepare(storageSql).bind("owner", new Date().toISOString()).first<number>("total");
  const before = await used();
  await publish("limit", { "index.html": "123456" });
  await publish("limit", { "index.html": "123456" });
  expect(await used()).toBe(before! + 6);
  const history = await (await api("projects/limit/deployments")).json() as { totalSize: number }[];
  expect(history.map(d => d.totalSize)).toEqual([6, 6]);
  const left = await start("limit", { "index.html": "12345" });
  const right = await start("limit", { "index.html": "1234" });
  const space = 1000 * 1024 * 1024 - (await used())! - 6;
  await env.TOME_DB.prepare("UPDATE projects SET legacy_bytes = ? WHERE slug = 'limit'").bind(space).run();
  try {
    const uploads = await Promise.all([upload(left.deploymentId, "index.html", "12345"),
      upload(right.deploymentId, "index.html", "1234")]);
    expect(uploads.map(r => r.status).sort()).toEqual([200, 403]);
  } finally {
    await env.TOME_DB.prepare("UPDATE projects SET legacy_bytes = 0 WHERE slug = 'limit'").run();
  }
});

it("serves Markdown, extensionless HTML and safe redirects without loops", async () => {
  await publish("guide", { "index.html": "app", "intro.html": "intro", "page.md": "content",
    "bad.html": "unsafe", "_redirects": "/old  /intro  301\n/a /b 301\n/b /a 301\n/bad javascript:alert(1) 301" });
  expect((await visit("guide", "/page.md")).headers.get("Content-Type")).toContain("text/markdown");
  expect(await (await visit("guide", "/intro")).text()).toBe("intro");
  expect((await visit("guide", "/old")).headers.get("Location")).toBe("/intro");
  await publish("guide", { "index.html": "new", "intro.html": "intro", "bad.html": "unsafe",
    "_redirects": "/old  /intro  301\n/a /b 301\n/b /a 301\n/bad javascript:alert(1) 301" });
  expect((await visit("guide", "/old")).headers.get("Location")).toBe("/intro");
  for (const path of ["/bad", "/bad/", "/bad.html", "/a", "/b"]) expect((await visit("guide", path)).status).toBe(404);
  const missing = await visit("guide", "/gone");
  expect(missing.status).toBe(404);
  expect(await missing.text()).toBe("new");
});

it("deletes expired previews without touching production", async () => {
  await publish("expiry", { "index.html": "live" });
  const id = await publish("expiry", { "index.html": "old" },
    { preview: true, branch: "feature", expiresAt: "2022-01-01" });
  expect(await env.TOME_BUCKET.head("previews/expiry/" + id + "/index.html")).toBeTruthy();
  await cleanupHosting(env);
  expect(await env.TOME_BUCKET.head("previews/expiry/" + id + "/index.html")).toBeNull();
  expect(await (await visit("expiry")).text()).toBe("live");
});

it("restores the active chat index and its availability", async () => {
  const bindings = { ...env, CHAT_API_KEY: "test" };
  const index = "_tome/chat-index.json";
  const id = await publish("chat", { [index]: "chat data" });
  const off = await publish("chat", { "index.html": "disabled" });
  const available = async () => (await visit("chat", "/_tome/chat", bindings)).json();
  expect(await available()).toEqual({ available: false });
  expect(await activeFile(env, "chat", index)).toBeNull();
  expect((await restore("chat", id)).status).toBe(200);
  expect(await available()).toMatchObject({ available: true });
  expect(await (await activeFile(env, "chat", index))?.text()).toBe("chat data");
  expect((await restore("chat", off)).status).toBe(200);
  expect(await available()).toEqual({ available: false });
});
