import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import app from "./index.js";
import { createLocalEnv } from "./test-support/local-env.js";
import type { Env } from "./types.js";

const secret = "fake-provider-key";
const question = "  Install the private-widget?  ";
const ip = "192.0.2.47";
const site = "manual.tome.center";
const index = "_tome/chat-index.json";
const sections = [{ title: "Guide", heading: "Install", text: "Run setup.", url: "/guide" }];
const provider = vi.fn<typeof fetch>();
const pending: Promise<unknown>[] = [];
const ctx = { waitUntil(work: Promise<unknown>) { pending.push(work); } } as ExecutionContext;
let local: Awaited<ReturnType<typeof createLocalEnv>>;
let env: Env;
let db: D1Database;

function api(path: string, method = "GET", body?: object, token = "owner") {
  return app.request("/api/" + path, {
    method, headers: { Host: "localhost", Authorization: "Bearer " + token },
    body: body && JSON.stringify(body),
  }, env, ctx);
}

interface Log {
  enabled: boolean;
  used: number;
  limit: number;
  resetsAt: string;
  next: string | null;
  questions: { id: string; question: string; page: string | null; outcome: string; createdAt: string }[];
}

async function log(path = "manual") {
  const response = await api("chat/projects/" + path);
  expect(response.status).toBe(200);
  expect(response.headers.get("Cache-Control")).toBe("no-store");
  return await response.json() as Log;
}

async function deploy(files: Record<string, string>, preview = false) {
  const start = await api("deploy/start", "POST", { slug: "manual", files, preview, branch: "test" });
  expect(start.status).toBe(200);
  const { deploymentId } = await start.json() as { deploymentId: string };
  for (const path of Object.keys(files)) {
    const uploaded = await app.request("/api/deploy/upload", {
      method: "POST", headers: { Host: "localhost", Authorization: "Bearer owner",
        "X-Deployment-Id": deploymentId, "X-File-Path": path, "X-File-Hash": files[path] },
      body: path === index ? JSON.stringify({ sections }) : "home",
    }, env, ctx);
    expect(uploaded.status).toBe(200);
  }
  const response = await api("deploy/finalize", "POST", { deploymentId });
  expect(response.status).toBe(200);
}

function request(method: string, host = site, content = question, origin = "https://" + host, visitor = ip) {
  return app.request("https://" + host + "/_tome/chat", {
    method,
    headers: {
      Host: host, "Content-Type": "application/json", "CF-Connecting-IP": visitor,
      ...(origin ? { Origin: origin } : {}),
    },
    body: method === "POST" ? JSON.stringify({
      messages: [{ role: "user", content }], page: "https://manual.tome.center/guide?token=hidden#install",
    }) : undefined,
  }, env, ctx);
}

async function availability(host = site) {
  const response = await request("GET", host);
  expect(response.status).toBe(200);
  expect(response.headers.get("Cache-Control")).toBe("no-store");
  return response.json();
}

async function unavailable(host = site) {
  expect(await availability(host)).toEqual({ available: false });
  const post = await request("POST", host);
  expect(post.status).toBe(404);
  expect(post.headers.get("Cache-Control")).toBe("no-store");
  expect(await post.text()).toBe("");
  expect(provider).not.toHaveBeenCalled();
}

async function expectUnavailableEvent(response: Response) {
  expect(response.status).toBe(200);
  expect(response.headers.get("Content-Type")).toBe("application/x-ndjson; charset=utf-8");
  expect(await read(response)).toBe(JSON.stringify({
    type: "error", available: false, message: "Chat isn't available right now. Try searching the docs.",
  }) + "\n");
}

async function publicChatUnavailable() {
  expect(await availability()).toEqual({ available: false });
  await expectUnavailableEvent(await request("POST"));
  expect(provider).not.toHaveBeenCalled();
}

async function flush() {
  await Promise.resolve();
  await Promise.all(pending.splice(0));
}

async function read(response: Response) {
  expect(response.headers.get("Cache-Control")).toBe("no-store");
  const text = await response.text();
  await flush();
  for (const value of [ip, question.trim(), secret]) expect(text).not.toContain(value);
  return text;
}

const answer = (content: string) => 'data: ' + JSON.stringify({ choices: [{ delta: { content } }] }) + '\n\n';
const complete = 'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n';

beforeAll(async () => {
  local = await createLocalEnv();
  db = local.env.TOME_DB;
});

afterAll(async () => { await local.dispose(); });

beforeEach(async () => {
  env = { ...local.env, CHAT_API_KEY: secret };
  await db.batch([
    db.prepare("DELETE FROM domains"),
    db.prepare("DELETE FROM deployments"),
    db.prepare("DELETE FROM projects"),
    db.prepare("DELETE FROM users"),
    db.prepare(`INSERT INTO users (id, email, api_token, plan) VALUES
      ('u','owner@example.org','owner','cloud'),('v','other@example.org','other','team')`),
  ]);
  await deploy({ [index]: "hash" });
  await db.prepare("UPDATE projects SET name = 'My Manual'").run();
  await env.TOME_BUCKET.put("sites/manual/" + index, JSON.stringify({ sections }));
  provider.mockReset().mockImplementation(async () => new Response(answer("Run setup.") + complete));
  vi.stubGlobal("fetch", provider);
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(async () => {
  await flush();
  const messages = JSON.stringify(vi.mocked(console.error).mock.calls);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  for (const value of [ip, question.trim(), secret]) expect(messages).not.toContain(value);
});

it("checks availability without fetching the body and ignores the old index after a redeploy", async () => {
  const get = vi.fn();
  env.TOME_BUCKET = { get, head: local.env.TOME_BUCKET.head.bind(local.env.TOME_BUCKET) } as unknown as R2Bucket;
  expect(await availability()).toEqual({ available: true, saved: true });
  expect(get).not.toHaveBeenCalled();
  env.TOME_BUCKET = local.env.TOME_BUCKET;
  await deploy({ "index.html": "new" });
  expect(await env.TOME_BUCKET.head("sites/manual/" + index)).toBeTruthy();
  await publicChatUnavailable();
  expect((await log()).enabled).toBe(false);
  await deploy({ [index]: "hash" }, true);
  await publicChatUnavailable();
});

it("accepts a chat index of exactly 10 MB", async () => {
  const body = JSON.stringify({ sections }).padEnd(10 * 1024 * 1024);
  const key = await db.prepare("SELECT object_key FROM deployment_files WHERE path = ?").bind(index).first<string>("object_key");
  await env.TOME_BUCKET.put(key!, body);
  expect(await availability()).toEqual({ available: true, saved: true });
  expect(await read(await request("POST"))).toContain('"type":"done"');
  expect(provider).toHaveBeenCalledOnce();
  expect((await log()).used).toBe(1);
});

it("rejects an index one byte over 10 MB before parsing it or reserving an answer", async () => {
  const size = 10 * 1024 * 1024 + 1;
  const json = vi.fn().mockResolvedValue({ sections });
  env.TOME_BUCKET = {
    head: async () => ({ size }),
    get: async () => ({ size, json, body: new ReadableStream() }),
  } as unknown as R2Bucket;
  await publicChatUnavailable();
  expect(json).not.toHaveBeenCalled();
  expect(console.error).toHaveBeenCalledWith("Chat index too large", "manual", size);
  expect((await log()).used).toBe(0);
});

it("keeps R2 errors out of chat responses and logs", async () => {
  const failure = vi.fn().mockRejectedValue(new Error(secret + ip + question));
  env.TOME_BUCKET = { head: failure, get: failure } as unknown as R2Bucket;
  const check = await request("GET");
  expect(check.status).toBe(503);
  expect(check.headers.get("Cache-Control")).toBe("no-store");
  expect(await check.json()).toEqual({ available: false });
  await expectUnavailableEvent(await request("POST"));
  expect(provider).not.toHaveBeenCalled();
  expect(console.error).toHaveBeenCalledWith("Chat index lookup failed", "manual");
  expect((await log()).used).toBe(0);
});

it("keeps missing sites hidden on GET and POST", async () => {
  for (const method of ["GET", "POST"]) {
    const response = await request(method, "missing.tome.center");
    expect(response.status).toBe(404);
    expect(await response.text()).toBe("Site not found");
  }
  expect(provider).not.toHaveBeenCalled();
});

it("excludes previews, private sites, missing keys, Community and missing deployments", async () => {
  await deploy({ [index]: "preview" }, true);
  await unavailable("manual--test.tome.center");
  expect(await availability()).toEqual({ available: true, saved: true });
  env.CHAT_API_KEY = undefined;
  await publicChatUnavailable();
  env.CHAT_API_KEY = secret;
  await db.prepare("UPDATE projects SET password_required = 1").run();
  await unavailable();
  await db.prepare("UPDATE projects SET password_required = 0, sso_enabled = 1").run();
  await unavailable();
  await db.prepare("UPDATE projects SET sso_enabled = 0").run();
  await db.prepare("UPDATE users SET plan = 'community'").run();
  await publicChatUnavailable();
  expect(await log()).toMatchObject({ enabled: true, limit: 0 });
  await db.prepare("UPDATE users SET plan = 'team'").run();
  await db.prepare("UPDATE projects SET active_deployment_id = NULL").run();
  await unavailable();
});

it("requires the site's origin and serves verified custom domains using the project name and Worker settings", async () => {
  const host = "docs.example.org";
  await db.prepare("INSERT INTO domains (id, project_id, domain) SELECT 'custom', id, ? FROM projects").bind(host).run();
  expect((await request("GET", host)).status).toBe(404);
  await db.prepare("UPDATE domains SET verified = 1").run();
  expect(await availability(host)).toEqual({ available: true, saved: true });
  for (const origin of ["", "null", "https://" + site]) {
    expect((await request("POST", host, question, origin)).status).toBe(403);
  }
  expect(provider).not.toHaveBeenCalled();
  expect(await read(await request("POST", host))).toContain('"type":"done"');
  const [url, init] = provider.mock.calls[0];
  expect(url).toBe("https://api.openai.com/v1/chat/completions");
  const body = JSON.parse(String(init!.body));
  expect(body.model).toBe("gpt-6-luna");
  expect(JSON.parse(body.messages[1].content)).toMatchObject({ site: "My Manual", question });
  expect((await log()).questions).toEqual([{
    id: expect.any(String), createdAt: expect.any(String), question, outcome: "answered", page: "/guide",
  }]);
});

it.each([["cloud", 500], ["team", 2000]] as const)("reserves the last %s answer once across projects", async (plan, limit) => {
  await db.prepare("UPDATE users SET plan = ?").bind(plan).run();
  const month = new Date().toISOString().slice(0, 7);
  await db.prepare("INSERT INTO chat_usage VALUES ('u', ?, ?)").bind(month, limit - 1).run();
  await db.prepare("INSERT INTO projects (id, slug, name, user_id, active_deployment_id) VALUES ('p','second','Second','u','d')").run();
  await db.prepare("INSERT INTO deployments (id, project_id, user_id, has_chat, status) VALUES ('d','p','u',1,'live')").run();
  await env.TOME_BUCKET.put("sites/second/" + index, JSON.stringify({ sections }));
  expect(await availability()).toEqual({ available: true, saved: true });
  const responses = await Promise.all([request("POST"), request("POST", "second.tome.center")]);
  const replies = await Promise.all(responses.map(read));
  expect(replies.join("")).toContain("Chat isn't available right now. Try searching the docs.");
  expect(replies.join("")).toContain('"type":"done"');
  expect(provider).toHaveBeenCalledOnce();
  expect(await availability()).toEqual({ available: false });
  const exhausted = await request("POST");
  await expectUnavailableEvent(exhausted);
  expect(provider).toHaveBeenCalledOnce();
  for (const slug of ["manual", "second"]) expect(await log(slug)).toMatchObject({ used: limit, limit });
});

it("refunds failures and unusable replies once, and charges only the provider's no_answer", async () => {
  const unmatched = await request("POST", site, "quux");
  expect(await read(unmatched)).toContain('"type":"no_answer"');
  expect(provider).not.toHaveBeenCalled();
  expect(await log()).toMatchObject({ used: 0, questions: [{ question: "quux", outcome: "no_answer" }] });
  provider.mockResolvedValueOnce(new Response(answer("NO_ANSWER") + complete));
  await read(await request("POST"));
  expect((await log()).used).toBe(1);
  for (const reply of [new Response(secret + ip + question, { status: 500 }), new Response(complete)]) {
    provider.mockResolvedValueOnce(reply);
    expect(await read(await request("POST"))).toContain('"type":"error"');
    expect((await log()).used).toBe(1);
  }
  const outcomes = (await log()).questions.map(q => q.outcome).sort();
  expect(outcomes).toEqual(["failed", "failed", "no_answer", "no_answer"]);
});

it("counts a partial answer when the provider reaches its output limit", async () => {
  provider.mockResolvedValueOnce(new Response(answer("Partial") + complete.replace("stop", "length")));
  const reply = await read(await request("POST"));
  expect(reply).toContain('"text":"Partial"');
  expect(reply).toContain('"type":"error"');
  expect(await log()).toMatchObject({ used: 1, questions: [{ outcome: "failed" }] });
});

it("counts a stop and cancels the provider mid-answer", async () => {
  const cancel = vi.fn();
  provider.mockResolvedValueOnce(new Response(new ReadableStream({
    start(controller) { controller.enqueue(new TextEncoder().encode(answer("Partial"))); },
    cancel,
  })));
  const reader = (await request("POST")).body!.getReader();
  await reader.read();
  expect(new TextDecoder().decode((await reader.read()).value)).toContain("Partial");
  await reader.cancel();
  await flush();
  expect(provider.mock.calls[0][1]!.signal!.aborted).toBe(true);
  expect(cancel).toHaveBeenCalledOnce();
  expect(await log()).toMatchObject({ used: 1, questions: [{ outcome: "stopped" }] });
});

it("starts a new UTC month and rotates visitor hashes and removes old counters daily", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-31T23:59:59Z"));
  await read(await request("POST"));
  expect(await log()).toMatchObject({ used: 1, resetsAt: "2027-01-01T00:00:00.000Z" });
  const visitors = () => db.prepare("SELECT * FROM chat_visitors").all();
  const old = (await visitors()).results[0];
  expect(JSON.stringify(old)).not.toContain(ip);
  vi.setSystemTime(new Date("2027-01-01T00:00:01Z"));
  expect(await log()).toMatchObject({ used: 0, resetsAt: "2027-02-01T00:00:00.000Z" });
  await app.scheduled({ cron: "0 0 * * *" } as ScheduledController, env, ctx);
  expect((await visitors()).results).toHaveLength(0);
  await read(await request("POST"));
  await app.scheduled({ cron: "0 0 * * *" } as ScheduledController, env, ctx);
  const rows = (await visitors()).results;
  expect(rows).toHaveLength(1);
  expect(rows[0].visitor_hash).not.toBe(old.visitor_hash);
  expect(rows[0].day).toBe("2027-01-01");
});

it("limits a visitor to ten questions per minute on a site", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2027-01-01T12:34:23.500Z"));
  for (let i = 0; i < 10; i++) await read(await request("POST"));
  const blocked = await request("POST");
  expect(blocked.status).toBe(429);
  expect(blocked.headers.get("Retry-After")).toBeTruthy();
  expect(blocked.headers.get("Retry-After")).toBe("37");
  expect(provider).toHaveBeenCalledTimes(10);
  await read(await request("POST", site, question, undefined, "192.0.2.48"));
  expect(provider).toHaveBeenCalledTimes(11);
});

it("refuses a paid request if the site becomes private while loading the index", async () => {
  env.TOME_BUCKET = {
    async get(key: string) {
      await db.prepare("UPDATE projects SET password_required = 1").run();
      return local.env.TOME_BUCKET.get(key);
    },
  } as R2Bucket;
  expect(await read(await request("POST"))).toContain("Chat isn't available right now.");
  expect(provider).not.toHaveBeenCalled();
  expect((await log()).used).toBe(0);
});

it("preserves the full 2,000-character question and rejects longer questions without logging them", async () => {
  const content = "Install " + "🍂".repeat(1992);
  await read(await request("POST", site, content));
  expect((await request("POST", site, content + "!")).status).toBe(400);
  expect(await log()).toMatchObject({ questions: [{ question: content }], used: 1 });
});

it.each([["team", 200], ["cloud", 50]] as const)("enforces the daily %s visitor limit even when the edge permits", async (plan, limit) => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2027-01-01T22:59:59.500Z"));
  await db.prepare("UPDATE users SET plan = ?").bind(plan).run();
  await read(await request("POST"));
  await db.prepare("UPDATE chat_visitors SET questions = ?").bind(limit - 1).run();
  await read(await request("POST"));
  const blocked = await request("POST");
  expect(blocked.status).toBe(429);
  expect(blocked.headers.get("Retry-After")).toBeTruthy();
  expect(blocked.headers.get("Retry-After")).toBe("3601");
  env.CHAT_RATE_LIMIT = { limit: async () => ({ success: false }) };
  expect((await request("POST")).headers.get("Retry-After")).toBe("3601");
  expect(provider).toHaveBeenCalledTimes(2);
});

it("honors the binding and fails closed on limiter errors", async () => {
  const limit = vi.fn().mockResolvedValueOnce({ success: false }).mockRejectedValue(new Error(ip + secret + question));
  env.CHAT_RATE_LIMIT = { limit };
  expect((await request("POST")).status).toBe(429);
  expect((await request("POST")).status).toBe(503);
  expect(console.error).toHaveBeenCalledWith("Chat visitor limiter failed");
  expect(provider).not.toHaveBeenCalled();
  expect(JSON.stringify(limit.mock.calls)).not.toContain(ip);
});

function failInsert(table: string, failure: Error) {
  env.TOME_DB = {
    prepare(sql: string) {
      if (sql.startsWith("INSERT INTO " + table)) throw failure;
      return db.prepare(sql);
    },
  } as D1Database;
}

it("refuses questions when the D1 visitor check fails without exposing the error", async () => {
  failInsert("chat_visitors", new Error(ip + secret + question));
  const response = await request("POST");
  expect(response.status).toBe(503);
  expect(await read(response)).toBe("");
  expect(provider).not.toHaveBeenCalled();
  expect(console.error).toHaveBeenCalledWith("Chat visitor limiter failed");
});

it("keeps log write failures out of replies and refunds independently", async () => {
  const failure = new Error(ip + secret + question);
  failInsert("chat_questions", failure);
  provider.mockRejectedValueOnce(failure);
  expect(await read(await request("POST"))).toContain('"type":"error"');
  expect(console.error).toHaveBeenCalledWith("Chat logging failed");
  expect(await log()).toMatchObject({ used: 0, questions: [] });
});

it("paginates equal times, filters outcomes, hides expired questions and cleans them up without traffic", async () => {
  const now = new Date().toISOString();
  const expired = new Date(Date.now() - 91 * 86400000).toISOString();
  await db.batch(Array.from({ length: 54 }, (_, i) => db.prepare(
    "INSERT INTO chat_questions SELECT ?, id, ?, ?, NULL, ? FROM projects"
  ).bind(crypto.randomUUID(), String(i), i === 0 ? "failed" : "no_answer", i === 53 ? expired : now)));
  const first = await log("manual?outcome=no_answer");
  expect(first.questions).toHaveLength(50);
  expect(first.next).toBeTruthy();
  const second = await log("manual?outcome=no_answer&before=" + first.next);
  expect(second.next).toBeNull();
  const rows = [...first.questions, ...second.questions];
  expect(rows).toHaveLength(52);
  expect(new Set(rows.map(row => row.id)).size).toBe(52);
  expect(rows.every(row => row.outcome === "no_answer" && row.createdAt === now)).toBe(true);
  expect((await log("manual?outcome=failed")).questions).toHaveLength(1);
  await app.scheduled({ cron: "0 0 * * *" } as ScheduledController, env, ctx);
  expect((await log("manual?outcome=failed")).questions).toHaveLength(1);
  expect(await db.prepare("SELECT * FROM chat_questions WHERE created_at = ?").bind(expired).first()).toBeNull();
});

it("restricts log access, clears only questions and removes visitor data on project deletion", async () => {
  await read(await request("POST"));
  const path = "chat/projects/manual";
  expect((await app.request("/api/" + path, { headers: { Host: "localhost" } }, env)).status).toBe(401);
  expect((await api(path, "GET", undefined, "other")).status).toBe(404);
  expect((await api(path + "/questions", "DELETE", undefined, "other")).status).toBe(404);
  expect((await log()).questions).toHaveLength(1);
  expect((await api(path + "/questions", "DELETE")).status).toBe(200);
  expect(await log()).toMatchObject({ used: 1, questions: [] });
  await read(await request("POST"));
  expect((await api("deploy/projects/manual", "DELETE")).status).toBe(200);
  expect(await db.prepare("SELECT * FROM chat_visitors").first()).toBeNull();
  expect(await db.prepare("SELECT * FROM chat_questions").first()).toBeNull();
  expect(await db.prepare("SELECT used FROM chat_usage").first("used")).toBe(2);
});
