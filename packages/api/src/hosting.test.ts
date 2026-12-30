import { cleanupHosting, storageSql } from "./snapshots.js";
import { activeFile } from "./active-file.js";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import app from "./index.js";
import { createLocalEnv } from "./test-support/local-env.js";
import type { Env } from "./types.js";

let env: Env;
let dispose: () => Promise<void>;
beforeAll(async () => {
  // Node has no HTMLRewriter to add the analytics script. analytics-worker.test.ts covers that.
  vi.stubGlobal("HTMLRewriter", class {
    on() { return this; }
    transform(response: Response) { return response; }
  });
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
afterAll(async () => {
  vi.unstubAllGlobals();
  await dispose();
});

function api(path: string, body?: object, token = "alice", method = body ? "POST" : "GET") {
  return app.request("/api/deploy/" + path, {
    method, headers: { Host: "localhost", Authorization: "Bearer " + token },
    body: body && JSON.stringify(body),
  }, env);
}

function hash(content: string) {
  return createHash("sha256").update(content).digest("hex");
}

function upload(id: string, path: string, body: string, digest = hash(body), bindings = env) {
  return app.request("/api/deploy/upload", {
    method: "POST", headers: { Host: "localhost", Authorization: "Bearer alice",
      "X-Deployment-Id": id, "X-File-Path": path, "X-File-Hash": digest },
    body,
  }, bindings);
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
    expect(d1).toBe(1);
    expect(r2).toBe(1);
  }
});

function restore(slug: string, id: string, token?: string) {
  return api(`projects/${slug}/deployments/${id}/restore`, {}, token);
}

it("serves old files until the first complete snapshot, then removes deleted pages", async () => {
  expect(await (await visit("legacy")).text()).toBe("home");
  await env.TOME_BUCKET.put("sites/legacy/_redirects", "/ /bad 301");
  await env.TOME_BUCKET.put("sites/legacy/404.html", "never served before");
  const fallback = await visit("legacy", "/hidden");
  expect(fallback.status).toBe(200);
  expect(await fallback.text()).toBe("home");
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
  expect(await env.TOME_DB.prepare("SELECT switched_at FROM projects WHERE id = 'legacy'").first("switched_at"))
    .toEqual(expect.any(String));
  await env.TOME_DB.prepare("UPDATE projects SET switched_at = datetime('now','-13 days') WHERE id = 'legacy'").run();
  await publish("legacy", { "index.html": "second" });
  await cleanupHosting(env);
  expect(await (await env.TOME_BUCKET.get("sites/legacy/index.html"))?.text()).toBe("home");
  await env.TOME_DB.prepare("UPDATE projects SET switched_at = datetime(switched_at,'-1 day') WHERE id = 'legacy'").run();
  await cleanupHosting(env);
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

describe("a pending deployment during production history pruning", () => {
  const slug = "retain";
  let original: string;
  let second: string;
  let shared: string | null;
  let pinned: Awaited<ReturnType<typeof start>>;

  beforeAll(async () => {
    original = await publish(slug, { "index.html": "first", "shared.md": "shared" });
    shared = await env.TOME_DB.prepare("SELECT object_key FROM deployment_files WHERE deployment_id = ? AND path = 'shared.md'")
      .bind(original).first<string>("object_key");
    pinned = await start(slug, { "index.html": "first" });
    expect(pinned.needed).toEqual([]);
    second = await publish(slug, { "shared.md": "shared" });
    await Promise.all(Array.from({ length: 9 }, (_, i) => publish(slug, { "index.html": "page" + i })));
  });

  it("pins shared objects until the final reference is deleted", async () => {
    expect((await restore(slug, original)).status).toBe(409);
    expect((await restore(slug, second)).status).toBe(200);
    expect(await (await visit(slug, "/shared.md")).text()).toBe("shared");
    expect((await api("finalize", { deploymentId: pinned.deploymentId })).status).toBe(200);
    expect(await (await visit(slug)).text()).toBe("first");

    // The restore kept the second version in the last ten. Its file can
    // only be collected after removing that last reference.
    expect(await (await env.TOME_BUCKET.get(shared!))?.text()).toBe("shared");
    expect((await api("projects/retain/deployments/" + second, undefined, "alice", "DELETE")).status).toBe(200);
    expect(await env.TOME_BUCKET.head(shared!)).toBeNull();
  });
});

it("never reuses a queued key while collecting an expired upload", async () => {
  const slug = "during-cleanup";
  await publish(slug, { "index.html": "first" });
  const garbage = await start(slug, { "expire": "discard" });
  expect((await upload(garbage.deploymentId, "expire", "discard")).status).toBe(200);
  await env.TOME_DB.prepare("UPDATE deployments SET created_at = '2021-01-01' WHERE id = ?")
    .bind(garbage.deploymentId).run();
  let during: Awaited<ReturnType<typeof start>> | undefined;
  await cleanupHosting({ ...env, TOME_BUCKET: {
    async delete(keys: string[]) {
      during = await start(slug, { "index.html": "first", "expire": "discard" });
      expect((await upload(during.deploymentId, "expire", "discard")).status).toBe(200);
      await env.TOME_BUCKET.delete(keys);
    },
  } as unknown as R2Bucket });
  expect(during?.needed).toEqual(["expire"]);
  expect((await api("finalize", { deploymentId: during!.deploymentId })).status).toBe(200);
  expect(await (await visit(slug, "/expire")).text()).toBe("discard");
  expect(await (await visit(slug)).text()).toBe("first");
  expect(await env.TOME_DB.prepare("SELECT status FROM deployments WHERE id = ?")
    .bind(garbage.deploymentId).first("status")).toBe("failed");
});

it("adds up live sites and previews of one account, except the version being replaced", async () => {
  const db = env.TOME_DB;
  await db.batch([
    db.prepare("INSERT INTO users (id, email) VALUES ('sums','sums@example.test')"),
    db.prepare(`INSERT INTO projects (id, user_id, slug, name, active_deployment_id) VALUES
      ('s1','sums','sum-one','One','live-1'), ('s2','sums','sum-two','Two','live-2')`),
    db.prepare(`INSERT INTO deployments (id, project_id, user_id, status, snapshot, total_size, branch_slug, expires_at) VALUES
      ('live-1','s1','sums','live',1,1,NULL,NULL), ('kept','s1','sums','previous',1,2,NULL,NULL),
      ('live-2','s2','sums','live',0,4,NULL,NULL), ('older','s2','sums','live',0,8,NULL,NULL),
      ('preview','s1','sums','live',1,16,'one','2999-01-01'), ('second','s1','sums','live',1,32,'two','2999-01-01'),
      ('expired','s2','sums','live',1,64,'one','2021-01-01'), ('pending','s2','sums','uploading',1,128,NULL,NULL)`),
  ]);
  const used = (slug: string, branch: string | null) => db.prepare(storageSql)
    .bind("sums", new Date().toISOString(), slug, branch).first<number>("total");
  expect(await used("new-site", null)).toBe(1 + 4 + 16 + 32);
  expect(await used("sum-one", null)).toBe(4 + 16 + 32);
  expect(await used("sum-two", null)).toBe(1 + 16 + 32);
  expect(await used("sum-one", "one")).toBe(1 + 4 + 32);
});

describe("an account with ten bytes of storage left", () => {
  let large: string;
  const resize = (bytes: number) => env.TOME_DB.prepare("UPDATE deployments SET total_size = ? WHERE id = ?")
    .bind(bytes, large).run();

  beforeAll(async () => {
    large = await publish("large", { "index.html": "large" });
    await resize(0);
    const used = await env.TOME_DB.prepare(storageSql)
      .bind("owner", new Date().toISOString(), "new-site", null).first<number>("total");
    await resize(1000 * 1024 * 1024 - used! - 10);
  });
  afterAll(() => resize(0));

  it("replaces a site again and again without counting the versions it keeps", async () => {
    for (const body of ["123456", "abcdef", "0123456789", "0123456789"]) {
      await publish("limit", { "index.html": body });
    }
    const history = await (await api("projects/limit/deployments")).json() as { totalSize: number }[];
    expect(history.map(d => d.totalSize)).toEqual([10, 10, 6, 6]);
    const { deploymentId } = await start("limit", { "index.html": "abcdefghij", "small": "a" });
    expect((await upload(deploymentId, "small", "a")).status).toBe(200);
    expect((await upload(deploymentId, "index.html", "abcdefghij")).status).toBe(403);
    expect(await (await visit("limit")).text()).toBe("0123456789");
  });

  it("restores a version that no longer fits", async () => {
    const previous = await publish("limit", { "index.html": "0123456789" });
    await publish("limit", { "index.html": "small" });
    await publish("neighbor", { "index.html": "12345" });
    expect((await restore("limit", previous)).status).toBe(200);
    expect(await (await visit("limit")).text()).toBe("0123456789");
    expect((await api("start", { slug: "new-site", files: { "index.html": hash("a") } })).status).toBe(403);
    expect((await api("projects/neighbor", undefined, "alice", "DELETE")).status).toBe(200);
  });

  it("lets only one of two sites publish into the last space", async () => {
    await publish("limit", { "index.html": "123456" });
    const uploads = await Promise.all([["limit", "abcdefghij"], ["neighbor", "1234"]].map(async ([slug, body]) => {
      const { deploymentId } = await start(slug, { "index.html": body });
      expect((await upload(deploymentId, "index.html", body)).status).toBe(200);
      return deploymentId;
    }));
    const responses = await Promise.all(uploads.map(deploymentId => api("finalize", { deploymentId })));
    expect(responses.map(r => r.status).sort()).toEqual([200, 400]);
  });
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
  expect(missing.status).toBe(200);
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

describe("a project with ten production versions", () => {
  let first: string;
  let second: string;
  beforeAll(async () => {
    first = await publish("rollback", { "index.html": "good" });
    second = await publish("rollback", { "index.html": "broken" });
    await Promise.all(Array.from({ length: 8 }, (_, i) => publish("rollback", { "index.html": String(i + 3) })));
  });

  it("retains the restored first version when publishing version eleven", async () => {
    expect((await restore("rollback", first)).status).toBe(200);
    await publish("rollback", { "index.html": "eleven" });
    expect((await restore("rollback", second)).status).toBe(409);
    expect((await restore("rollback", first)).status).toBe(200);
    expect(await (await visit("rollback")).text()).toBe("good");
  });
});

it("serves app routes with 200 unless the snapshot supplies a 404 page", async () => {
  await publish("routes", { "index.html": "app" });
  for (const path of ["/api-reference", "/hidden"]) {
    const page = await visit("routes", path);
    expect(page.status).toBe(200);
    expect(await page.text()).toBe("app");
  }
  await publish("routes", { "index.html": "app", "404.html": "missing" });
  const missing = await visit("routes", "/unknown");
  expect(missing.status).toBe(404);
  expect(await missing.text()).toBe("missing");
});

it("honors simple redirects and leaves unsupported Netlify rules alone", async () => {
  const rules = [
    "# comment", "/ /docs 302", "/guide /guide/ 301", "/guide /rewrite 200",
    "/guide /other 301!", "/guide /other 302 Country=ca", "/guide /:slug", "/guide /wild/*",
    "/guide /other 305", "/guide/* /docs/:splat", "/:slug /docs", "/default /docs#start",
    "/permanent /docs 301", "/permanent /later 302", "/see /docs 303", "/temp /docs 307", "/new /docs?v=2 308",
  ];
  await publish("rules", { "index.html": "home", "guide.html": "guide", "_redirects": rules.join("\n") });
  for (const [path, status, location] of [
    ["/", 302, "/docs?q=1"], ["/default", 301, "/docs?q=1#start"], ["/permanent", 301, "/docs?q=1"],
    ["/see", 303, "/docs?q=1"], ["/temp", 307, "/docs?q=1"], ["/new", 308, "/docs?v=2"],
  ] as const) {
    const response = await visit("rules", path + "?q=1");
    expect(response.status).toBe(status);
    expect(response.headers.get("Location")).toBe(location);
  }
  const page = await visit("rules", "/guide/");
  expect(page.status).toBe(200);
  expect(await page.text()).toBe("guide");
});

it("keeps every database value of a large site under D1's 2 MB limit", async () => {
  const files = Object.fromEntries(Array.from({ length: 6000 }, (_, i) =>
    [`${('"'.repeat(200) + "/").repeat(4)}page-${i}/index.html`, hash(String(i))]));
  // Local D1 accepts larger values than production, so check them here.
  let largest = 0;
  const TOME_DB = {
    batch: (statements: D1PreparedStatement[]) => env.TOME_DB.batch(statements),
    prepare: (sql: string) => ({ bind(...values: unknown[]) {
      largest = Math.max(largest, ...values.map(value => new TextEncoder().encode(String(value)).length));
      return env.TOME_DB.prepare(sql).bind(...values);
    } }),
  } as unknown as D1Database;
  const response = await app.request("/api/deploy/start", {
    method: "POST", headers: { Host: "localhost", Authorization: "Bearer alice" },
    body: JSON.stringify({ slug: "large-site", files }),
  }, { ...env, TOME_DB });
  expect(response.status).toBe(200);
  const { needed } = await response.json() as { needed: string[] };
  expect(new Set(needed)).toEqual(new Set(Object.keys(files)));
  expect(largest).toBeGreaterThan(100_000);
  expect(largest).toBeLessThan(2_000_000);
  expect((await api("start", { slug: "large-site", files: { "index.html": "a".repeat(129) } })).status).toBe(400);
});

it("names a bad Windows path and tells the caller how to fix it", async () => {
  const path = "assets\\page.js";
  const response = await api("start", { slug: "windows", files: { [path]: hash("page") } });
  expect(response.status).toBe(400);
  const { error } = await response.json() as { error: string };
  expect(error).toContain(path);
  expect(error).toMatch(/update.*CLI/i);
});

it("resumes a reserved upload after an R2 failure and counts the bytes once", async () => {
  const { deploymentId } = await start("retry", { "index.html": "home", "second": "two" });
  expect((await upload(deploymentId, "index.html", "home")).status).toBe(200);
  const broken = { ...env, TOME_BUCKET: {
    async put() { throw new Error("R2 interrupted"); },
  } as unknown as R2Bucket };
  expect((await upload(deploymentId, "second", "two", hash("two"), broken)).status).toBe(503);
  expect((await upload(deploymentId, "second", "other")).status).toBe(409);
  for (let i = 0; i < 2; i++) expect((await upload(deploymentId, "second", "two")).status).toBe(200);
  expect((await api("finalize", { deploymentId })).status).toBe(200);
  expect((await upload(deploymentId, "second", "two")).status).toBe(200);
  expect((await upload(deploymentId, "second", "changed")).status).toBe(409);
  expect(await (await visit("retry", "/second")).text()).toBe("two");
  expect(await (await api("status/" + deploymentId)).json()).toMatchObject({ totalSize: 7 });
});

it("explains a taken name without counting a deploy or preview against the caller", async () => {
  await start("my-docs", { "index.html": "home" });
  const usage = env.TOME_DB.prepare("SELECT started, published FROM deployment_usage WHERE user_id = 'other'");
  const before = await usage.first();
  for (const options of [{}, { preview: true, branch: "feature" }]) {
    const response = await api("start", { slug: "my-docs", files: { "index.html": hash("new") }, ...options }, "bob");
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({
      error: 'The name "my-docs" is taken on Tome Cloud. Change "name" in your Tome config (usually tome.config.js), then build and deploy again.',
    });
  }
  expect(await usage.first()).toEqual(before);
});

it("counts successful deployments once even when two race for the last slot", async () => {
  const db = env.TOME_DB;
  const begin = () => api("start", { slug: "free", files: { "index.html": hash("a") } }, "bob");
  const abandoned = await Promise.all(Array.from({ length: 10 }, begin));
  for (const response of abandoned) expect(response.status).toBe(200);
  const ids = [];
  for (let i = 0; i < 2; i++) {
    const { deploymentId } = await (await begin()).json() as { deploymentId: string };
    ids.push(deploymentId);
    const response = await app.request("/api/deploy/upload", { method: "POST", body: "a",
      headers: { Host: "localhost", Authorization: "Bearer bob", "X-Deployment-Id": deploymentId,
        "X-File-Path": "index.html", "X-File-Hash": hash("a") } }, env);
    expect(response.status).toBe(200);
  }
  expect(await db.prepare("SELECT published FROM deployment_usage WHERE user_id = 'other'").first("published")).toBe(0);
  await db.prepare("UPDATE deployment_usage SET published = 9 WHERE user_id = 'other'").run();
  const responses = await Promise.all(ids.map(deploymentId => api("finalize", { deploymentId }, "bob")));
  expect(responses.map(r => r.status).sort()).toEqual([200, 400]);
  expect((await begin()).status).toBe(403);
  await db.prepare("UPDATE deployment_usage SET published = 0, started = 100 WHERE user_id = 'other'").run();
  expect((await begin()).status).toBe(403);
});

it("drains multiple batches per cron run and leaves excess work for the next run", async () => {
  await env.TOME_DB.prepare(`WITH RECURSIVE keys(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM keys WHERE n < 10001)
    INSERT INTO retired_objects SELECT 'queued/' || n FROM keys`).run();
  const removed: string[] = [];
  const bindings = { ...env, TOME_BUCKET: {
    async delete(keys: string[]) { removed.push(...keys); },
  } as unknown as R2Bucket };
  await cleanupHosting(bindings);
  expect(removed).toHaveLength(10000);
  await cleanupHosting(bindings);
  expect(new Set(removed).size).toBe(10001);
});
