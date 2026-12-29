import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import app from "./index.js";
import { createLocalEnv } from "./test-support/local-env.js";
import type { Env } from "./types.js";

let local: Awaited<ReturnType<typeof createLocalEnv>>;
let env: Env;
const site = "manual.tome.center";
const manifest = JSON.stringify({
  name: "Manual", version: "1", pages: [
    { title: "Install", description: "", url: "/install", headings: [], tags: [], content: "Run setup." },
  ],
});
function deploy(route: string, payload: object) {
  return app.request("/api/deploy/" + route, {
    method: "POST", headers: { Host: "localhost", Authorization: "Bearer owner" }, body: JSON.stringify(payload),
  }, env);
}

async function upload(files: Record<string, string>) {
  const names = Object.fromEntries(Object.keys(files).map(path => [path, "test"]));
  const result = await deploy("start", { slug: "manual", files: names });
  expect(result.status).toBe(200);
  const { deploymentId, needed } = await result.json() as { deploymentId: string; needed: string[] };
  for (const path of needed) {
    const response = await app.request("/api/deploy/upload", {
      method: "POST", body: files[path],
      headers: { Host: "localhost", Authorization: "Bearer owner", "X-Deployment-Id": deploymentId,
        "X-File-Path": path, "X-File-Hash": "test" },
    }, env);
    expect(response.status).toBe(200);
  }
  return deploymentId;
}

async function publish(files: Record<string, string>) {
  const deploymentId = await upload(files);
  expect((await deploy("finalize", { deploymentId })).status).toBe(200);
}

function request(host = site, method = "POST", extra = {}, path = "/mcp") {
  return app.request("https://" + host + path, {
    method, headers: { Host: host, "CF-Connecting-IP": "192.0.2.3", "content-type": "application/json",
      accept: "application/json, text/event-stream", ...extra },
    body: method === "POST" ? JSON.stringify({
      jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "get_page", arguments: { url: "/install/" } },
    }) : undefined,
  }, env);
}

async function unavailable(host = site) {
  const response = await request(host);
  expect(response.status).toBe(404);
  expect(await response.text()).not.toContain("setup");
}

beforeAll(async () => { local = await createLocalEnv(); });
afterAll(async () => { await local.dispose(); });
beforeEach(async () => {
  env = { ...local.env };
  const db = env.TOME_DB;
  await db.batch([
    db.prepare("DELETE FROM domains"), db.prepare("DELETE FROM deployments"),
    db.prepare("DELETE FROM projects"), db.prepare("DELETE FROM users"),
    db.prepare("INSERT INTO users (id, email, api_token, plan) VALUES ('u','user@example.org','owner','community')"),
  ]);
  await publish({ "mcp.json": manifest });
});

it("reads public docs on free and paid plans and uses verified custom domains for links", async () => {
  for (const plan of ["community", "cloud", "team"]) {
    await env.TOME_DB.prepare("UPDATE users SET plan = ?").bind(plan).run();
    const response = await request();
    expect(response.status).toBe(200);
    expect(await response.text()).toContain("https://manual.tome.center/install");
  }
  const host = "docs.example.org";
  await env.TOME_DB.prepare("INSERT INTO domains (id, project_id, domain) SELECT 'domain', id, ? FROM projects").bind(host).run();
  await unavailable(host);
  await env.TOME_DB.prepare("UPDATE domains SET verified = 1").run();
  expect(await (await request(host)).text()).toContain("https://docs.example.org/install");
});

it("rejects previews, unknown sites, password protection and SSO", async () => {
  await unavailable("unknown.tome.center");
  await unavailable("manual--feature.tome.center");
  await env.TOME_DB.prepare("UPDATE projects SET password_required = 1").run();
  await unavailable();
  await env.TOME_DB.prepare("UPDATE projects SET password_required = 0, sso_enabled = 1").run();
  await unavailable();
  await env.TOME_DB.prepare("UPDATE projects SET sso_enabled = 0, active_deployment_id = NULL").run();
  await unavailable();
});

it("serves a normal page at /mcp while handling MCP requests, CORS and visitor limits", async () => {
  await publish({ "mcp.json": manifest, "mcp/index.html": "Page about MCP" });
  expect(await (await request(site, "GET", { accept: "text/html" })).text()).toBe("Page about MCP");
  expect((await request(site, "GET")).status).toBe(405);
  expect((await request(site, "DELETE")).status).toBe(405);
  expect((await request(site, "POST", { origin: "null" })).status).toBe(403);
  const origin = "https://app.example.com";
  const preflight = await request(site, "OPTIONS", { origin });
  expect(preflight.status).toBe(204);
  expect(preflight.headers.get("Access-Control-Allow-Origin")).toBe(origin);
  expect(preflight.headers.has("Access-Control-Allow-Credentials")).toBe(false);
  const keys = new Set<string>();
  env.MCP_RATE_LIMIT = { async limit({ key }) {
    const success = !keys.has(key);
    keys.add(key);
    return { success };
  } };
  expect((await request()).status).toBe(200);
  expect((await request()).status).toBe(429);
  expect((await request(site, "POST", { "CF-Connecting-IP": "192.0.2.4" })).status).toBe(200);
});

it("stops serving and advertising a stale manifest only when the new build goes live", async () => {
  const paths = ["/llms.txt", "/skill.md"];
  const docs = { "llms.txt": "Docs", "skill.md": "Docs" };
  await publish({ "mcp.json": manifest, ...docs });
  for (const path of paths) {
    expect(await (await request(site, "GET", {}, path)).text()).toContain("https://manual.tome.center/mcp");
  }
  const deploymentId = await upload(docs);
  expect((await request()).status).toBe(200);
  expect((await deploy("finalize", { deploymentId })).status).toBe(200);
  await unavailable();
  for (const path of paths) expect(await (await request(site, "GET", {}, path)).text()).toBe("Docs");
});

it("refuses missing, malformed and oversized data", async () => {
  await publish({ "index.html": "Home" });
  await unavailable();
  const invalid = JSON.parse(manifest);
  invalid.pages[0].offsets = [[0, 5, "one"], [2, 7, "two"]];
  for (const data of ["{", "{}", JSON.stringify(invalid)]) {
    await publish({ "mcp.json": data });
    await unavailable();
  }
  await publish({ "mcp.json": manifest + " ".repeat(10 * 1024 * 1024) });
  await unavailable();
});
